import {
  type AuthorCollection,
  type AuthorProfileResponse,
  authorCollectionSchema,
  authorProfileResponseSchema,
  type CollectionListQuery,
  type CollectionListResponse,
  type CollectionSummary,
  type CreateCollection,
  collectionListResponseSchema,
  collectionSummarySchema,
  type PatchCollection,
  type ProjectCollectionBadge,
  projectCollectionBadgeSchema,
  type Session,
  serializeAuditDetail,
} from "@workshop/contracts";
import { COLLECTION_LIMITS, discordAvatarUrl, validateCollectionMetadata } from "@workshop/domain";
import { literalLikePattern } from "./literal-like-pattern.js";

const PUBLIC_PROJECT_SQL = `
  p.visibility = 'public'
  AND p.published_version_id IS NOT NULL
  AND p.deleted_at IS NULL
`;

const avatarUrl = discordAvatarUrl;

interface CollectionRow {
  id: string;
  author_id: string;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
}

async function hydrateAuthorCollections(db: D1Database, rows: CollectionRow[]): Promise<AuthorCollection[]> {
  if (rows.length === 0) return [];
  const members = await db
    .prepare(`
      SELECT cp.collection_id, cp.project_id,
             CASE WHEN ${PUBLIC_PROJECT_SQL} THEN 1 ELSE 0 END AS is_public
      FROM collection_projects cp
      JOIN projects p ON p.id = cp.project_id
      WHERE cp.collection_id IN (SELECT value FROM json_each(?)) AND p.deleted_at IS NULL
      ORDER BY cp.position ASC, cp.added_at ASC, cp.project_id ASC
    `)
    .bind(JSON.stringify(rows.map((row) => row.id)))
    .all<{ collection_id: string; project_id: string; is_public: number }>();

  const byCollection = new Map<string, { projectIds: string[]; publicCount: number }>();
  for (const member of members.results) {
    const entry = byCollection.get(member.collection_id) ?? { projectIds: [], publicCount: 0 };
    entry.projectIds.push(member.project_id);
    if (member.is_public === 1) entry.publicCount += 1;
    byCollection.set(member.collection_id, entry);
  }

  return rows.map((row) => {
    const entry = byCollection.get(row.id) ?? { projectIds: [], publicCount: 0 };
    return authorCollectionSchema.parse({
      id: row.id,
      title: row.title,
      description: row.description,
      projectIds: entry.projectIds,
      publicProjectCount: entry.publicCount,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  });
}

async function verifyOwnedProjects(db: D1Database, authorId: string, projectIds: string[]): Promise<boolean> {
  if (projectIds.length === 0) return true;
  const owned = await db
    .prepare(
      "SELECT COUNT(*) AS count FROM projects WHERE author_id = ? AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))",
    )
    .bind(authorId, JSON.stringify(projectIds))
    .first<{ count: number }>();
  return (owned?.count ?? 0) === projectIds.length;
}

export async function listAuthorCollections(db: D1Database, userId: string): Promise<AuthorCollection[]> {
  const rows = await db
    .prepare(`
      SELECT id, author_id, title, description, created_at, updated_at
      FROM collections
      WHERE author_id = ? AND deleted_at IS NULL
      ORDER BY updated_at DESC, id DESC
    `)
    .bind(userId)
    .all<CollectionRow>();
  return hydrateAuthorCollections(db, rows.results);
}

export async function createAuthorCollection(db: D1Database, session: Session, input: CreateCollection) {
  const validation = validateCollectionMetadata({ title: input.title, description: input.description });
  if (!validation.ok) return { kind: "invalid" as const, message: validation.message };

  const countRow = await db
    .prepare("SELECT COUNT(*) AS count FROM collections WHERE author_id = ? AND deleted_at IS NULL")
    .bind(session.userId)
    .first<{ count: number }>();
  if ((countRow?.count ?? 0) >= COLLECTION_LIMITS.maxCollectionsPerAuthor) {
    return {
      kind: "invalid" as const,
      message: `每位作者最多创建 ${COLLECTION_LIMITS.maxCollectionsPerAuthor} 个合集`,
    };
  }

  if (!(await verifyOwnedProjects(db, session.userId, input.projectIds))) {
    return { kind: "forbidden_project" as const };
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = input.title.trim();
  const description = input.description.trim();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`
        INSERT INTO collections (id, author_id, title, description, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .bind(id, session.userId, title, description, now, now),
  ];
  for (let index = 0; index < input.projectIds.length; index++) {
    statements.push(
      db
        .prepare(`
          INSERT INTO collection_projects (collection_id, project_id, position, added_at)
          VALUES (?, ?, ?, ?)
        `)
        .bind(id, input.projectIds[index]!, index, now),
    );
  }
  statements.push(
    db
      .prepare(`
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        VALUES (?, 'collection.create', 'collection', ?, ?, ?, ?)
      `)
      .bind(crypto.randomUUID(), id, session.userId, serializeAuditDetail("collection.create", { title }), now),
  );
  await db.batch(statements);

  const [created] = await hydrateAuthorCollections(db, [
    { id, author_id: session.userId, title, description, created_at: now, updated_at: now },
  ]);
  return { kind: "ok" as const, data: created! };
}

export async function patchAuthorCollection(
  db: D1Database,
  session: Session,
  collectionId: string,
  input: PatchCollection,
) {
  const existing = await db
    .prepare(`
      SELECT id, author_id, title, description, created_at, updated_at
      FROM collections
      WHERE id = ? AND deleted_at IS NULL
    `)
    .bind(collectionId)
    .first<CollectionRow>();
  if (!existing || (existing.author_id !== session.userId && session.role !== "owner")) {
    return { kind: "not_found" as const };
  }

  const expected = input.expected;
  const title = input.title?.trim() ?? expected?.title ?? existing.title;
  const description = input.description?.trim() ?? expected?.description ?? existing.description;
  const validation = validateCollectionMetadata({ title, description });
  if (!validation.ok) return { kind: "invalid" as const, message: validation.message };

  const now = new Date().toISOString();
  const fields: string[] = [];
  if (input.title !== undefined && title !== existing.title) fields.push("title");
  if (input.description !== undefined && description !== existing.description) fields.push("description");
  if (input.projectIds !== undefined) fields.push("projectIds");

  // Compare the author's editable snapshot, not just updated_at: removing a
  // project can change membership without touching the collection timestamp.
  // Keep the ordering identical to hydrateAuthorCollections.
  const eligibility = `
    WITH target AS (
      SELECT title, description FROM collections
      WHERE id = ?1 AND author_id = ?2 AND deleted_at IS NULL
    ), members AS (
      SELECT cp.project_id FROM collection_projects cp
      JOIN projects p ON p.id = cp.project_id
      WHERE cp.collection_id = ?1 AND p.deleted_at IS NULL
      ORDER BY cp.position, cp.added_at, cp.project_id
    ), eligibility AS (
      SELECT CASE
        WHEN NOT EXISTS (SELECT 1 FROM target) THEN 'not_found'
        WHEN NOT EXISTS (SELECT 1 FROM target WHERE title = ?3 AND description = ?4)
          OR (?5 IS NOT NULL AND (SELECT json_group_array(project_id) FROM members) <> ?5) THEN 'stale'
        WHEN ?6 IS NOT NULL AND (
          SELECT COUNT(*) FROM projects WHERE author_id = ?2 AND deleted_at IS NULL
            AND id IN (SELECT value FROM json_each(?6))
        ) <> json_array_length(?6) THEN 'forbidden_project'
        ELSE 'ok'
      END AS kind
    )
  `;
  const args = [
    collectionId,
    existing.author_id,
    expected?.title ?? existing.title,
    expected?.description ?? existing.description,
    expected ? JSON.stringify(expected.projectIds) : null,
    input.projectIds ? JSON.stringify(input.projectIds) : null,
  ];
  const auditId = crypto.randomUUID();
  // The conditional audit row is the success marker for every subsequent
  // mutation in this single D1 transaction. Rejections leave no audit or edits.
  const statements = [
    db.prepare(`${eligibility} SELECT kind FROM eligibility`).bind(...args),
    db
      .prepare(`
        ${eligibility}
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        SELECT ?7, 'collection.update', 'collection', ?1, ?8, ?9, ?10 FROM eligibility WHERE kind = 'ok'
      `)
      .bind(
        ...args,
        auditId,
        session.userId,
        serializeAuditDetail("collection.update", { fields: fields.length ? fields : ["touch"] }),
        now,
      ),
    db
      .prepare(`
        UPDATE collections SET title = ?, description = ?, updated_at = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
      `)
      .bind(title, description, now, collectionId, auditId),
  ];
  if (input.projectIds !== undefined) {
    statements.push(
      db
        .prepare(`
          DELETE FROM collection_projects
          WHERE collection_id = ? AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
        `)
        .bind(collectionId, auditId),
      db
        .prepare(`
          INSERT INTO collection_projects (collection_id, project_id, position, added_at)
          SELECT ?, value, key, ? FROM json_each(?)
          WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
        `)
        .bind(collectionId, now, JSON.stringify(input.projectIds), auditId),
    );
  }
  const [result] = await db.batch<{ kind: "not_found" | "stale" | "forbidden_project" | "ok" }>(statements);
  const { kind } = result!.results[0]!;
  if (kind === "not_found") return { kind };
  if (kind === "stale") return { kind };
  if (kind === "forbidden_project") return { kind };

  const [updated] = await hydrateAuthorCollections(db, [{ ...existing, title, description, updated_at: now }]);
  return { kind: "ok" as const, data: updated! };
}

export async function softDeleteAuthorCollection(
  db: D1Database,
  session: Session,
  collectionId: string,
  options?: { onlyAuthor?: boolean },
) {
  const existing = await db
    .prepare("SELECT id, author_id FROM collections WHERE id = ? AND deleted_at IS NULL")
    .bind(collectionId)
    .first<{ id: string; author_id: string }>();
  if (!existing) {
    return { kind: "not_found" as const };
  }
  if (options?.onlyAuthor) {
    if (existing.author_id !== session.userId) return { kind: "banned" as const };
  } else if (existing.author_id !== session.userId && session.role !== "owner") {
    return { kind: "not_found" as const };
  }
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare("UPDATE collections SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(now, now, existing.id),
    db.prepare("DELETE FROM collection_projects WHERE collection_id = ?").bind(existing.id),
    db
      .prepare(`
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        VALUES (?, 'collection.delete', 'collection', ?, ?, ?, ?)
      `)
      .bind(
        crypto.randomUUID(),
        existing.id,
        session.userId,
        serializeAuditDetail("collection.delete", { soft: true }),
        now,
      ),
  ]);
  return { kind: "ok" as const };
}

export async function setProjectCollections(
  db: D1Database,
  session: Session,
  projectId: string,
  collectionIds: string[],
  expectedCollectionIds?: string[],
) {
  type Eligibility = "ok" | "not_found" | "stale" | "forbidden_collection" | "invalid";

  const delta = `
    WITH project AS (
      SELECT author_id FROM projects
      WHERE id = ?1 AND deleted_at IS NULL AND (author_id = ?2 OR ?3)
    ), requested AS (
      SELECT value AS id FROM json_each(?4)
    ), targets AS (
      SELECT c.id FROM collections c JOIN project p ON p.author_id = c.author_id
      WHERE c.deleted_at IS NULL AND c.id IN (SELECT id FROM requested)
    ), current_memberships AS (
      SELECT cp.collection_id AS id FROM collection_projects cp
      JOIN collections c ON c.id = cp.collection_id
      JOIN project p ON p.author_id = c.author_id
      WHERE cp.project_id = ?1 AND c.deleted_at IS NULL
    ), removed AS (
      SELECT id FROM current_memberships EXCEPT SELECT id FROM targets
    ), added AS (
      SELECT id FROM targets EXCEPT SELECT id FROM current_memberships
    )
  `;
  const eligibility = `
    ${delta}, expected AS (
      SELECT value AS id FROM json_each(?6)
    ), eligibility AS (
      SELECT CASE
        WHEN NOT EXISTS (SELECT 1 FROM project) THEN 'not_found'
        WHEN ?6 IS NOT NULL AND (
          EXISTS (SELECT id FROM current_memberships EXCEPT SELECT id FROM expected)
          OR EXISTS (SELECT id FROM expected EXCEPT SELECT id FROM current_memberships)
        ) THEN 'stale'
        WHEN (SELECT COUNT(*) FROM targets) <> (SELECT COUNT(*) FROM requested) THEN 'forbidden_collection'
        WHEN EXISTS (
          SELECT 1 FROM targets t WHERE (
            SELECT COUNT(*) FROM collection_projects cp
            JOIN projects p2 ON p2.id = cp.project_id
            WHERE cp.collection_id = t.id AND cp.project_id <> ?1 AND p2.deleted_at IS NULL
          ) >= ?5
        ) THEN 'invalid'
        ELSE 'ok'
      END AS kind
    )
  `;
  const changed = "SELECT id FROM removed UNION ALL SELECT id FROM added";
  const args = [projectId, session.userId, session.role === "owner" ? 1 : 0, JSON.stringify(collectionIds)];
  const guardArgs = [
    ...args,
    COLLECTION_LIMITS.maxProjectsPerCollection,
    expectedCollectionIds ? JSON.stringify(expectedCollectionIds) : null,
  ];
  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();
  const allowed = "EXISTS (SELECT 1 FROM audit_events WHERE id = ?5)";

  // The first actual delta audit row marks success for this D1 batch. A later
  // statement cannot recheck the snapshot after deleting a membership, and a
  // no-op or rejected request must not create an audit row or touch timestamps.
  const [result] = await db.batch<{ kind: Eligibility }>([
    db.prepare(`${eligibility} SELECT kind FROM eligibility`).bind(...guardArgs),
    db
      .prepare(`
        ${eligibility}
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        SELECT CASE WHEN row_number() OVER (ORDER BY id) = 1 THEN ?7 ELSE lower(hex(randomblob(16))) END,
               'collection.update', 'collection', id, ?2, ?8, ?9
        FROM (${changed}) WHERE (SELECT kind FROM eligibility) = 'ok'
      `)
      .bind(...guardArgs, auditId, serializeAuditDetail("collection.update", { fields: ["projectIds"] }), now),
    db
      .prepare(`
        ${delta}
        UPDATE collections SET updated_at = ?6 WHERE ${allowed} AND id IN (${changed})
      `)
      .bind(...args, auditId, now),
    db
      .prepare(`
        ${delta}
        DELETE FROM collection_projects WHERE project_id = ?1 AND ${allowed} AND collection_id IN (SELECT id FROM removed)
      `)
      .bind(...args, auditId),
    db
      .prepare(`
        ${delta}
        INSERT INTO collection_projects (collection_id, project_id, position, added_at)
        SELECT a.id, ?1, COALESCE((SELECT MAX(position) + 1 FROM collection_projects WHERE collection_id = a.id), 0), ?6
        FROM added a WHERE ${allowed}
      `)
      .bind(...args, auditId, now),
  ]);

  const { kind } = result!.results[0]!;
  if (kind === "invalid") {
    return { kind, message: `单个合集最多包含 ${COLLECTION_LIMITS.maxProjectsPerCollection} 个项目` };
  }
  if (kind === "not_found") return { kind };
  if (kind === "stale") return { kind };
  if (kind === "forbidden_collection") return { kind };
  return { kind, collectionIds };
}

export async function listAuthorCollectionIdsByProjects(
  db: D1Database,
  projectIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (projectIds.length === 0) return map;
  const rows = await db
    .prepare(`
      SELECT cp.project_id, cp.collection_id
      FROM collection_projects cp
      JOIN collections c ON c.id = cp.collection_id
      WHERE cp.project_id IN (SELECT value FROM json_each(?)) AND c.deleted_at IS NULL
      ORDER BY c.updated_at DESC, c.id DESC
    `)
    .bind(JSON.stringify(projectIds))
    .all<{ project_id: string; collection_id: string }>();
  for (const row of rows.results) {
    const list = map.get(row.project_id) ?? [];
    list.push(row.collection_id);
    map.set(row.project_id, list);
  }
  return map;
}

export interface PublicCollectionBadgeRow {
  id: string;
  title: string;
  description: string;
  project_count: number;
}

export function preparePublicCollectionsForProject(db: D1Database, projectId: string): D1PreparedStatement {
  return db
    .prepare(`
      SELECT c.id, c.title, c.description,
             (
               SELECT COUNT(*)
               FROM collection_projects cp2
               JOIN projects p ON p.id = cp2.project_id
               WHERE cp2.collection_id = c.id AND ${PUBLIC_PROJECT_SQL}
             ) AS project_count
      FROM collection_projects cp
      JOIN collections c ON c.id = cp.collection_id
      WHERE cp.project_id = ? AND c.deleted_at IS NULL
      ORDER BY c.updated_at DESC, c.id DESC
    `)
    .bind(projectId);
}

export function mapPublicCollectionBadges(rows: PublicCollectionBadgeRow[]): ProjectCollectionBadge[] {
  return rows
    .filter((row) => row.project_count > 0)
    .map((row) =>
      projectCollectionBadgeSchema.parse({
        id: row.id,
        title: row.title,
        description: row.description,
        projectCount: row.project_count,
      }),
    );
}

export async function getPublicCollection(db: D1Database, collectionId: string): Promise<CollectionSummary | null> {
  const row = await db
    .prepare(`
      SELECT c.id, c.title, c.description, c.updated_at,
             u.id AS author_id, COALESCE(u.global_name, u.username) AS author_name, u.avatar AS author_avatar,
             (
               SELECT COUNT(*)
               FROM collection_projects cp
               JOIN projects p ON p.id = cp.project_id
               WHERE cp.collection_id = c.id AND ${PUBLIC_PROJECT_SQL}
             ) AS project_count
      FROM collections c
      JOIN users u ON u.id = c.author_id
      WHERE c.id = ? AND c.deleted_at IS NULL
    `)
    .bind(collectionId)
    .first<{
      id: string;
      title: string;
      description: string;
      updated_at: string;
      author_id: string;
      author_name: string;
      author_avatar: string | null;
      project_count: number;
    }>();
  if (!row || row.project_count <= 0) return null;
  return collectionSummarySchema.parse({
    id: row.id,
    title: row.title,
    description: row.description,
    author: {
      id: row.author_id,
      name: row.author_name,
      avatarUrl: avatarUrl(row.author_id, row.author_avatar),
    },
    projectCount: row.project_count,
    updatedAt: row.updated_at,
  });
}

export async function getPublicAuthorProfile(db: D1Database, authorId: string): Promise<AuthorProfileResponse | null> {
  const [authorResult, collectionResult] = await db.batch([
    db
      .prepare(`
        SELECT u.id, COALESCE(u.global_name, u.username) AS name, u.avatar,
               (SELECT COUNT(*) FROM projects p WHERE p.author_id = u.id AND ${PUBLIC_PROJECT_SQL}) AS project_count
        FROM users u
        WHERE u.id = ?
      `)
      .bind(authorId),
    db
      .prepare(`
        SELECT c.id, c.title, c.description, c.updated_at,
               (
                 SELECT COUNT(*)
                 FROM collection_projects cp
                 JOIN projects p ON p.id = cp.project_id
                 WHERE cp.collection_id = c.id AND ${PUBLIC_PROJECT_SQL}
               ) AS project_count
        FROM collections c
        WHERE c.author_id = ? AND c.deleted_at IS NULL
        ORDER BY c.updated_at DESC, c.id DESC
      `)
      .bind(authorId),
  ]);
  const authorRow = authorResult?.results[0] as
    | { id: string; name: string; avatar: string | null; project_count: number }
    | undefined;
  if (!authorRow || authorRow.project_count <= 0) return null;

  const collectionRows = (collectionResult?.results ?? []) as Array<{
    id: string;
    title: string;
    description: string;
    updated_at: string;
    project_count: number;
  }>;

  const author = {
    id: authorRow.id,
    name: authorRow.name,
    avatarUrl: avatarUrl(authorRow.id, authorRow.avatar),
  };

  return authorProfileResponseSchema.parse({
    author,
    projectCount: authorRow.project_count,
    collections: collectionRows
      .filter((row) => row.project_count > 0)
      .map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        author,
        projectCount: row.project_count,
        updatedAt: row.updated_at,
      })),
  });
}

function encodeCollectionCursor(updatedAt: string, id: string): string {
  return btoa(JSON.stringify({ u: updatedAt, i: id }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function decodeCollectionCursor(cursor: string): { updatedAt: string; id: string } | null {
  try {
    const padded = cursor
      .replaceAll("-", "+")
      .replaceAll("_", "/")
      .padEnd(Math.ceil(cursor.length / 4) * 4, "=");
    const parsed = JSON.parse(atob(padded)) as { u?: unknown; i?: unknown };
    if (typeof parsed.u !== "string" || typeof parsed.i !== "string" || !parsed.u || !parsed.i) return null;
    return { updatedAt: parsed.u, id: parsed.i };
  } catch {
    return null;
  }
}

export async function listPublicCollections(
  db: D1Database,
  query: CollectionListQuery,
): Promise<{ ok: true; data: CollectionListResponse } | { ok: false; error: "invalid_cursor" }> {
  const limit = query.limit ?? 24;
  const where: string[] = ["c.deleted_at IS NULL"];
  const binds: unknown[] = [];

  const search = query.search?.trim();
  if (search) {
    const pattern = literalLikePattern(search);
    where.push(
      "(c.title LIKE ? ESCAPE '\\' OR c.description LIKE ? ESCAPE '\\' OR COALESCE(u.global_name, u.username) LIKE ? ESCAPE '\\')",
    );
    binds.push(pattern, pattern, pattern);
  }

  if (query.cursor) {
    const decoded = decodeCollectionCursor(query.cursor);
    if (!decoded) return { ok: false, error: "invalid_cursor" };
    where.push("(c.updated_at < ? OR (c.updated_at = ? AND c.id < ?))");
    binds.push(decoded.updatedAt, decoded.updatedAt, decoded.id);
  }

  binds.push(limit + 1);

  const rows = await db
    .prepare(`
      SELECT c.id, c.title, c.description, c.updated_at,
             u.id AS author_id, COALESCE(u.global_name, u.username) AS author_name, u.avatar AS author_avatar,
             COUNT(p.id) AS project_count
      FROM collections c
      JOIN users u ON u.id = c.author_id
      JOIN collection_projects cp ON cp.collection_id = c.id
      JOIN projects p ON p.id = cp.project_id AND ${PUBLIC_PROJECT_SQL}
      WHERE ${where.join(" AND ")}
      GROUP BY c.id, c.title, c.description, c.updated_at, u.id, u.global_name, u.username, u.avatar
      ORDER BY c.updated_at DESC, c.id DESC
      LIMIT ?
    `)
    .bind(...binds)
    .all<{
      id: string;
      title: string;
      description: string;
      updated_at: string;
      author_id: string;
      author_name: string;
      author_avatar: string | null;
      project_count: number;
    }>();

  const hasMore = rows.results.length > limit;
  const page = hasMore ? rows.results.slice(0, limit) : rows.results;
  const last = page.at(-1);

  return {
    ok: true,
    data: collectionListResponseSchema.parse({
      items: page.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        author: {
          id: row.author_id,
          name: row.author_name,
          avatarUrl: avatarUrl(row.author_id, row.author_avatar),
        },
        projectCount: row.project_count,
        updatedAt: row.updated_at,
      })),
      nextCursor: hasMore && last ? encodeCollectionCursor(last.updated_at, last.id) : null,
    }),
  };
}
