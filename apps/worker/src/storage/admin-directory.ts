import {
  type AdminAuditEvent,
  type AdminBanRequest,
  type AuditAction,
  adminAuditEventSchema,
  auditActionSchema,
  type ProjectType,
  serializeAuditDetail,
} from "@workshop/contracts";
import { parseIncludedTypes, parseTags } from "./authoring-model.js";
import { literalLikePattern } from "./literal-like-pattern.js";
import {
  memberRoleChangedNotificationStatement,
  memberUnbannedNotificationStatement,
  projectAdminActionNotificationStatement,
} from "./notifications.js";
import { logStorageParseError } from "./stored-json.js";

const INVALID_STORED_JSON = Symbol("invalid_stored_json");

function parseAuditDetailJson(row: AuditEventRow): unknown {
  if (row.detail === null) return null;
  try {
    return JSON.parse(row.detail) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON";
    logStorageParseError({ table: "audit_events", column: "detail", rowId: row.id }, reason);
    return INVALID_STORED_JSON;
  }
}

function encodeCursor(offset: number): string {
  return btoa(String(offset));
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const offset = Number(atob(cursor));
    return Number.isInteger(offset) && offset >= 0 ? offset : 0;
  } catch {
    return 0;
  }
}

interface ProjectRow {
  id: string;
  version_id: string;
  author_id: string;
  author_name: string;
  title: string;
  description: string | null;
  project_type: ProjectType;
  included_types: string;
  search_tags: string;
  visibility: "public" | "private";
  working_version_id: string | null;
  published_version_id: string | null;
  archived_at: string | null;
  published_at: string | null;
  downloads_count: number;
  likes_count: number;
  subscriptions_count: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface MemberRow {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  role: "member" | "reviewer" | "owner";
  banned_at: string | null;
  ban_reason: string | null;
  created_at: string;
  updated_at: string;
}

export async function listAdminProjects(
  db: D1Database,
  limit: number,
  cursor?: string,
  filters: { search?: string; projectType?: ProjectType; includeDeleted?: boolean } = {},
) {
  const offset = decodeCursor(cursor);
  const where: string[] = [];
  const bindings: unknown[] = [];
  if (!filters.includeDeleted) where.push("p.deleted_at IS NULL");
  if (filters.projectType) {
    where.push("v.project_type = ?");
    bindings.push(filters.projectType);
  }
  if (filters.search) {
    where.push(
      "(v.title LIKE ? ESCAPE '\\' OR v.description LIKE ? ESCAPE '\\' OR u.global_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')",
    );
    const pattern = literalLikePattern(filters.search);
    bindings.push(pattern, pattern, pattern, pattern);
  }
  const result = await db
    .prepare(`
    SELECT p.id, v.id AS version_id, p.author_id, COALESCE(u.global_name, u.username) AS author_name,
           v.title, v.description, v.project_type, v.included_types,
           v.tags AS search_tags, p.visibility, p.archived_at, p.working_version_id, p.published_version_id,
           p.published_at, p.downloads_count, p.likes_count, p.subscriptions_count,
           p.row_version, p.created_at, p.updated_at, p.deleted_at
    FROM projects p JOIN users u ON u.id = p.author_id
    JOIN project_versions v ON v.id = COALESCE(p.working_version_id, p.published_version_id) AND v.project_id = p.id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY p.updated_at DESC, p.id DESC
    LIMIT ? OFFSET ?
  `)
    .bind(...bindings, limit + 1, offset)
    .all<ProjectRow>();
  return {
    items: result.results.slice(0, limit).map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      projectType: row.project_type,
      includedTypes: parseIncludedTypes(row.included_types, {
        table: "project_versions",
        column: "included_types",
        rowId: row.version_id,
        versionId: row.version_id,
      }),
      searchTags: parseTags(row.search_tags),
      visibility: row.visibility,
      author: { id: row.author_id, name: row.author_name },
      workingVersionId: row.working_version_id,
      publishedVersionId: row.published_version_id,
      archivedAt: row.archived_at,
      publishedAt: row.published_at,
      counts: { downloads: row.downloads_count, likes: row.likes_count, subscriptions: row.subscriptions_count },
      rowVersion: row.row_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
    })),
    nextCursor: result.results.length > limit ? encodeCursor(offset + limit) : null,
  };
}

export async function listAdminMembers(db: D1Database, limit: number, cursor?: string) {
  const offset = decodeCursor(cursor);
  const result = await db
    .prepare(`
    SELECT id, username, global_name, avatar, role, banned_at, ban_reason, created_at, updated_at
    FROM users ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?
  `)
    .bind(limit + 1, offset)
    .all<MemberRow>();
  return {
    items: result.results.slice(0, limit).map((row) => ({
      id: row.id,
      username: row.username,
      globalName: row.global_name,
      avatar: row.avatar,
      role: row.role,
      bannedAt: row.banned_at,
      banReason: row.ban_reason,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    nextCursor: result.results.length > limit ? encodeCursor(offset + limit) : null,
  };
}

export async function restoreAdminProject(db: D1Database, projectId: string, expectedVersion: number, actorId: string) {
  const existing = await db
    .prepare("SELECT id, deleted_at, row_version FROM projects WHERE id = ?")
    .bind(projectId)
    .first<{ id: string; deleted_at: string | null; row_version: number }>();
  if (!existing) return { kind: "not_found" as const };
  if (existing.deleted_at === null) return { kind: "not_deleted" as const };
  if (existing.row_version !== expectedVersion) {
    return { kind: "version_conflict" as const, actual: existing.row_version };
  }

  const now = new Date().toISOString();
  const nextVersion = expectedVersion + 1;
  const auditId = crypto.randomUUID();
  const results = await db.batch([
    db
      .prepare(`
      UPDATE projects
      SET deleted_at = NULL, visibility = 'private', row_version = row_version + 1, updated_at = ?
      WHERE id = ? AND deleted_at IS NOT NULL AND row_version = ?
    `)
      .bind(now, projectId, expectedVersion),
    db
      .prepare(`
      INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'project.restore', 'project', ?, ?, ?, ?
      WHERE changes() = 1
    `)
      .bind(auditId, projectId, actorId, serializeAuditDetail("project.restore", { rowVersion: nextVersion }), now),
    projectAdminActionNotificationStatement(db, {
      auditId,
      projectId,
      actorId,
      action: "restored",
      now,
    }),
  ]);
  if ((results[0]?.meta.changes ?? 0) === 0) {
    const latest = await db
      .prepare("SELECT deleted_at, row_version FROM projects WHERE id = ?")
      .bind(projectId)
      .first<{ deleted_at: string | null; row_version: number }>();
    if (!latest) return { kind: "not_found" as const };
    if (latest.deleted_at === null) return { kind: "not_deleted" as const };
    return { kind: "version_conflict" as const, actual: latest.row_version };
  }
  return { kind: "ok" as const, rowVersion: nextVersion, visibility: "private" as const };
}

export async function setAdminMemberBan(
  db: D1Database,
  targetUserId: string,
  actor: { userId: string; role: "reviewer" | "owner" },
  input: AdminBanRequest,
) {
  if (targetUserId === actor.userId) return { kind: "cannot_ban_self" as const };
  const target = await db
    .prepare("SELECT id, role, banned_at, ban_reason FROM users WHERE id = ?")
    .bind(targetUserId)
    .first<{
      id: string;
      role: "member" | "reviewer" | "owner";
      banned_at: string | null;
      ban_reason: string | null;
    }>();
  if (!target) return { kind: "not_found" as const };
  if (target.role === "owner") return { kind: "forbidden_target" as const };
  if (actor.role === "reviewer" && target.role !== "member") return { kind: "forbidden_target" as const };

  const now = new Date().toISOString();
  if (input.banned) {
    const reason = input.reason?.trim() || null;
    const results = await db.batch([
      db
        .prepare(`
        UPDATE users
        SET banned_at = ?, ban_reason = ?, banned_by = ?, updated_at = ?
        WHERE id = ? AND role = ?
      `)
        .bind(now, reason, actor.userId, now, targetUserId, target.role),
      db
        .prepare(`
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        SELECT ?, 'member.ban', 'user', ?, ?, ?, ?
        WHERE changes() = 1
      `)
        .bind(crypto.randomUUID(), targetUserId, actor.userId, serializeAuditDetail("member.ban", { reason }), now),
    ]);
    if ((results[0]?.meta.changes ?? 0) === 0) return { kind: "forbidden_target" as const };
    return { kind: "ok" as const, bannedAt: now, banReason: reason };
  }

  const unbanAuditId = crypto.randomUUID();
  const unbanStatements: D1PreparedStatement[] = [
    db
      .prepare(`
      UPDATE users
      SET banned_at = NULL, ban_reason = NULL, banned_by = NULL, updated_at = ?
      WHERE id = ? AND role = ?
    `)
      .bind(now, targetUserId, target.role),
    db
      .prepare(`
      INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'member.unban', 'user', ?, ?, ?, ?
      WHERE changes() = 1
    `)
      .bind(
        unbanAuditId,
        targetUserId,
        actor.userId,
        serializeAuditDetail("member.unban", { previousReason: target.ban_reason }),
        now,
      ),
  ];
  if (target.banned_at !== null) {
    unbanStatements.push(
      memberUnbannedNotificationStatement(db, {
        auditId: unbanAuditId,
        targetUserId,
        previousBannedAt: target.banned_at,
        now,
      }),
    );
  }
  const results = await db.batch(unbanStatements);
  if ((results[0]?.meta.changes ?? 0) === 0) return { kind: "forbidden_target" as const };
  return { kind: "ok" as const, bannedAt: null, banReason: null };
}

export async function changeAdminMemberRole(
  db: D1Database,
  targetUserId: string,
  role: "member" | "reviewer" | "owner",
  actorId: string,
) {
  const target = await db
    .prepare("SELECT id, role FROM users WHERE id = ?")
    .bind(targetUserId)
    .first<{ id: string; role: "member" | "reviewer" | "owner" }>();
  if (!target) return { kind: "not_found" as const };

  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();
  const results = await db.batch([
    db
      .prepare(`
      UPDATE users SET role = ?, updated_at = ?
      WHERE id = ? AND role = ?
        AND (role <> 'owner' OR ? = 'owner' OR (SELECT COUNT(*) FROM users WHERE role = 'owner') > 1)
    `)
      .bind(role, now, targetUserId, target.role, role),
    db
      .prepare(`
      INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'member.role_change', 'user', ?, ?, ?, ? WHERE changes() = 1
    `)
      .bind(
        auditId,
        targetUserId,
        actorId,
        serializeAuditDetail("member.role_change", { from: target.role, to: role }),
        now,
      ),
    db
      .prepare(`
      UPDATE sessions SET session_version = session_version + 1, revoked_at = ?
      WHERE user_id = ? AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
      .bind(now, targetUserId, auditId),
    ...(target.role !== role
      ? [
          memberRoleChangedNotificationStatement(db, {
            auditId,
            targetUserId,
            fromRole: target.role,
            toRole: role,
            now,
          }),
        ]
      : []),
  ]);
  if (results[0]?.meta.changes === 0) return { kind: "last_owner" as const };
  return { kind: "ok" as const };
}
interface AuditEventRow {
  id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  detail: string | null;
  created_at: string;
}

export async function listAdminAuditEvents(
  db: D1Database,
  limit: number,
  cursor: string | undefined,
  action?: AuditAction,
) {
  const offset = decodeCursor(cursor);
  if (action !== undefined) auditActionSchema.parse(action);
  const where = action ? "WHERE e.action = ?" : "";
  const result = await db
    .prepare(`
    SELECT e.id, e.action, e.target_type, e.target_id, e.actor_id, e.detail, e.created_at,
           CASE WHEN u.id IS NULL THEN NULL ELSE COALESCE(u.global_name, u.username) END AS actor_name
    FROM audit_events e
    LEFT JOIN users u ON u.id = e.actor_id
    ${where}
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT ? OFFSET ?
  `)
    .bind(...(action ? [action] : []), limit + 1, offset)
    .all<AuditEventRow>();
  const items: AdminAuditEvent[] = [];
  for (const row of result.results.slice(0, limit)) {
    const detail = parseAuditDetailJson(row);
    if (detail === INVALID_STORED_JSON) continue;
    const parsed = adminAuditEventSchema.safeParse({
      id: row.id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      actorId: row.actor_id,
      actorName: row.actor_name,
      detail,
      createdAt: row.created_at,
    });
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 10).map((issue) => {
        const issuePath = issue.path.length > 0 ? issue.path.join(".") : "$";
        return `${issuePath}: ${issue.message}`;
      });
      logStorageParseError(
        { table: "audit_events", column: "detail", rowId: row.id },
        `Schema validation failed (${issues.join("; ")})`,
        issues,
      );
      continue;
    }
    items.push(parsed.data);
  }
  return {
    items,
    nextCursor: result.results.length > limit ? encodeCursor(offset + limit) : null,
  };
}
