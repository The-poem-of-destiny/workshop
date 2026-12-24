import {
  type ArchiveUpdate,
  type AuthorProject,
  type AuthorSubmission,
  type CreateProject,
  type ProjectSummary,
  type Session,
  serializeAuditDetail,
  type VisibilityUpdate,
} from "@workshop/contracts";
import { discordAvatarUrl } from "@workshop/domain";
import {
  getAuthoringProject,
  parseAuthorTokenEstimate,
  parseGallery,
  parseIncludedTypes,
  parseRequirements,
  parseTags,
  parseTokenEstimate,
  parseVariableUsage,
  type VersionValues,
} from "./authoring-model.js";
import { listAuthorCollectionIdsByProjects } from "./collections.js";
import { sha256Hex } from "./identity.js";
import { projectAdminActionNotificationStatement } from "./notifications.js";

interface SummaryRow {
  id: string;
  title: string;
  summary: string | null;
  changelog: string | null;
  description: string | null;
  project_type: ProjectSummary["projectType"];
  included_types: string;
  visibility: "public" | "private";
  archived_at: string | null;
  published_at: string | null;
  updated_at: string;
  working_version_id: string | null;
  published_version_id: string | null;
  downloads_count: number;
  likes_count: number;
  subscriptions_count: number;
  author_id: string;
  author_name: string;
  author_avatar: string | null;
  tags: string;
  worldbook_count: number;
  regex_count: number;
  start_count: number;
  schema_version: string | null;
  discord_thread_url: string | null;
  version_label: string | null;
  cover_position_x: number;
  cover_position_y: number;
  cover_zoom: number;
  cover_key: string | null;
  gallery: string;
}

export interface AuthoringProject {
  project: ProjectSummary;
  rowVersion: number;
  workingVersionId: string;
}

const avatarUrl = discordAvatarUrl;

function toSummary(row: SummaryRow): ProjectSummary {
  const versionRowId = row.working_version_id ?? row.id;
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    changelog: row.changelog,
    description: row.description,
    author: { id: row.author_id, name: row.author_name, avatarUrl: avatarUrl(row.author_id, row.author_avatar) },
    projectType: row.project_type,
    includedTypes: parseIncludedTypes(row.included_types, {
      table: "project_versions",
      column: "included_types",
      rowId: versionRowId,
      versionId: row.working_version_id,
    }),
    tags: parseTags(row.tags),
    entries: { worldbook: row.worldbook_count, regex: row.regex_count, start: row.start_count },
    schemaVersion: row.schema_version,
    discordThreadUrl: row.discord_thread_url,
    versionLabel: row.version_label,
    coverPositionX: row.cover_position_x,
    coverPositionY: row.cover_position_y,
    coverZoom: row.cover_zoom,
    coverUrl: row.cover_key ? `/api/v1/assets/${row.cover_key}` : null,
    gallery: parseGallery(row.gallery),
    counts: {
      downloads: row.downloads_count,
      likes: row.likes_count,
      subscriptions: row.subscriptions_count,
      recommendations: 0,
    },
    editorialRecommended: false,
    visibility: row.visibility,
    archivedAt: row.archived_at,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    publishedVersionId: row.published_version_id,
  };
}

const summarySql = `
  SELECT p.id, r.title, r.summary, r.changelog, r.description, r.project_type, r.included_types,
    p.visibility, p.archived_at, p.published_at, p.updated_at, p.working_version_id, p.published_version_id, p.downloads_count, p.likes_count,
    p.subscriptions_count, u.id AS author_id, COALESCE(u.global_name, u.username) AS author_name,
    u.avatar AS author_avatar, r.tags,
    r.worldbook_count, r.regex_count, r.start_count,
    r.schema_version,
    r.discord_thread_url, r.version_label,
    r.cover_position_x, r.cover_position_y, r.cover_zoom,
    (SELECT a.r2_key FROM assets a WHERE a.version_id = p.working_version_id AND a.kind = 'cover' LIMIT 1) AS cover_key,
    COALESCE(
      (SELECT json_group_array(json_object('slot', CASE g.kind WHEN 'gallery_1' THEN 0 ELSE 1 END, 'url', '/api/v1/assets/' || g.r2_key))
       FROM assets g WHERE g.project_id = p.id AND g.version_id IS NULL AND g.kind IN ('gallery_1','gallery_2')),
      '[]'
    ) AS gallery
  FROM projects p JOIN users u ON u.id = p.author_id
  LEFT JOIN project_versions r ON r.id = p.working_version_id
  WHERE p.id = ? AND p.deleted_at IS NULL
`;

export async function getProjectSummary(db: D1Database, projectId: string): Promise<ProjectSummary | null> {
  const row = await db.prepare(summarySql).bind(projectId).first<SummaryRow>();
  return row ? toSummary(row) : null;
}

// Shared by the list affordance and the atomic delete. A rejected or withdrawn
// submission is still history. The legacy importer uses legacy-revision-* IDs
// and may omit prior submissions, even when the current working version has a UUID.
function unsubmittedDraftCondition(project: "p" | "projects"): string {
  return `${project}.deleted_at IS NULL
    AND ${project}.visibility = 'private'
    AND ${project}.archived_at IS NULL
    AND ${project}.working_version_id IS NOT NULL
    AND ${project}.published_version_id IS NULL
    AND ${project}.published_at IS NULL
    AND ${project}.published_cover_asset_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM submissions WHERE project_id = ${project}.id)
    AND NOT EXISTS (
      SELECT 1 FROM project_versions WHERE project_id = ${project}.id AND id GLOB 'legacy-revision-*'
    )
    AND NOT EXISTS (SELECT 1 FROM public_cover_replicas WHERE project_id = ${project}.id)
    AND NOT EXISTS (SELECT 1 FROM public_gallery_replicas WHERE project_id = ${project}.id)`;
}

interface AuthorProjectRow extends SummaryRow {
  can_delete_unsubmitted_draft: number;
  requirements: string | null;
  variable_usage: string | null;
  token_estimate: string | null;
  author_token_estimate: string | null;
  row_version: number;
  working_version_id: string | null;
  submission_id: string | null;
  submission_version_id: string | null;
  submission_status: AuthorSubmission["status"] | null;
  submission_gate: string | null;
  submission_checker_version: string | null;
  submission_submitted_at: string | null;
  submission_resolved_at: string | null;
  submission_withdrawn_at: string | null;
  review_decision: "approve" | "reject" | null;
  review_reason: string | null;
  review_created_at: string | null;
  submission_check_status: AuthorSubmission["checkStatus"];
  submission_check_error: string | null;
  submission_checked_at: string | null;
}

function toAuthorSubmission(row: AuthorProjectRow): AuthorSubmission | null {
  if (!row.submission_id || !row.submission_version_id || !row.submission_status || !row.submission_submitted_at) {
    return null;
  }
  return {
    id: row.submission_id,
    versionId: row.submission_version_id,
    status: row.submission_status,
    gate: row.submission_gate,
    checkerVersion: row.submission_checker_version,
    submittedAt: row.submission_submitted_at,
    resolvedAt: row.submission_resolved_at,
    withdrawnAt: row.submission_withdrawn_at,
    decision: row.review_decision,
    reason: row.review_reason,
    reviewedAt: row.review_created_at,
    checkStatus: row.submission_check_status,
    checkError: row.submission_check_error,
    checkedAt: row.submission_checked_at,
  };
}

export async function listAuthorProjects(db: D1Database, session: Session): Promise<AuthorProject[]> {
  const result = await db
    .prepare(`
    SELECT p.id, r.title, r.summary, r.changelog, r.description, r.project_type, r.included_types,
      p.visibility, p.archived_at, p.published_at, p.updated_at, p.published_version_id, p.downloads_count, p.likes_count,
      p.subscriptions_count, u.id AS author_id, COALESCE(u.global_name, u.username) AS author_name,
      u.avatar AS author_avatar, r.tags,
      r.worldbook_count, r.regex_count, r.start_count,
      r.schema_version, r.version_label, r.requirements, r.variable_usage, r.token_estimate, r.author_token_estimate,
      r.cover_position_x, r.cover_position_y, r.cover_zoom, r.discord_thread_url,
      (SELECT a.r2_key FROM assets a WHERE a.version_id = p.working_version_id AND a.kind = 'cover' LIMIT 1) AS cover_key,
      COALESCE(
        (SELECT json_group_array(json_object('slot', CASE g.kind WHEN 'gallery_1' THEN 0 ELSE 1 END, 'url', '/api/v1/assets/' || g.r2_key))
         FROM assets g WHERE g.project_id = p.id AND g.version_id IS NULL AND g.kind IN ('gallery_1','gallery_2')),
        '[]'
      ) AS gallery,
      p.row_version, p.working_version_id,
      (${unsubmittedDraftCondition("p")}) AS can_delete_unsubmitted_draft,
      s.id AS submission_id, s.version_id AS submission_version_id, s.status AS submission_status,
      ar.client_gate AS submission_gate, ar.client_checker_version AS submission_checker_version,
      s.submitted_at AS submission_submitted_at, s.resolved_at AS submission_resolved_at,
      s.withdrawn_at AS submission_withdrawn_at,
      ar.status AS submission_check_status, ar.error AS submission_check_error,
      ar.checked_at AS submission_checked_at,
      rv.decision AS review_decision, rv.reason AS review_reason, rv.created_at AS review_created_at
    FROM projects p JOIN users u ON u.id = p.author_id
    LEFT JOIN project_versions r ON r.id = p.working_version_id
    LEFT JOIN submissions s ON s.id = (
      SELECT id FROM submissions WHERE project_id = p.id ORDER BY submitted_at DESC, id DESC LIMIT 1
    )
    LEFT JOIN automated_reviews ar ON ar.submission_id = s.id
    LEFT JOIN manual_reviews rv ON rv.submission_id = s.id
    WHERE p.author_id = ? AND p.deleted_at IS NULL
    ORDER BY p.updated_at DESC, p.id DESC
  `)
    .bind(session.userId)
    .all<AuthorProjectRow>();
  const collectionMap = await listAuthorCollectionIdsByProjects(
    db,
    result.results.map((row) => row.id),
  );
  return result.results.map((row) => {
    const versionRowId = row.working_version_id ?? row.id;
    return {
      project: toSummary(row),
      rowVersion: row.row_version,
      workingVersionId: row.working_version_id,
      canDeleteUnsubmittedDraft: Boolean(row.can_delete_unsubmitted_draft),
      latestSubmission: toAuthorSubmission(row),
      requirements: parseRequirements(row.requirements, {
        table: "project_versions",
        column: "requirements",
        rowId: versionRowId,
        versionId: row.working_version_id,
      }),
      variableUsage: parseVariableUsage(row.variable_usage, {
        table: "project_versions",
        column: "variable_usage",
        rowId: versionRowId,
        versionId: row.working_version_id,
      }),
      tokenEstimate: parseTokenEstimate(row.token_estimate, {
        table: "project_versions",
        column: "token_estimate",
        rowId: versionRowId,
        versionId: row.working_version_id,
      }),
      authorTokenEstimate: parseAuthorTokenEstimate(row.author_token_estimate, {
        table: "project_versions",
        column: "author_token_estimate",
        rowId: versionRowId,
        versionId: row.working_version_id,
      }),
      collectionIds: collectionMap.get(row.id) ?? [],
    };
  });
}

export async function listAuthorSubmissions(
  db: D1Database,
  session: Session,
  projectId: string,
): Promise<AuthorSubmission[] | null> {
  const project = await db
    .prepare("SELECT id FROM projects WHERE id = ? AND author_id = ? AND deleted_at IS NULL")
    .bind(projectId, session.userId)
    .first<{ id: string }>();
  if (!project) return null;
  const result = await db
    .prepare(`
    SELECT s.id, s.version_id, s.status, ar.client_gate AS gate, ar.client_checker_version AS checker_version, s.submitted_at, s.resolved_at,
      ar.status AS check_status, ar.error AS check_error, ar.checked_at, s.withdrawn_at,
      rv.decision, rv.reason, rv.created_at
    FROM submissions s LEFT JOIN automated_reviews ar ON ar.submission_id = s.id
    LEFT JOIN manual_reviews rv ON rv.submission_id = s.id
    WHERE s.project_id = ?
    ORDER BY s.submitted_at DESC, s.id DESC
  `)
    .bind(projectId)
    .all<{
      id: string;
      version_id: string;
      status: AuthorSubmission["status"];
      gate: string | null;
      checker_version: string | null;
      submitted_at: string;
      resolved_at: string | null;
      check_status: AuthorSubmission["checkStatus"];
      check_error: string | null;
      checked_at: string | null;
      withdrawn_at: string | null;
      decision: "approve" | "reject" | null;
      reason: string | null;
      created_at: string | null;
    }>();
  return result.results.map((row) => ({
    id: row.id,
    versionId: row.version_id,
    status: row.status,
    gate: row.gate,
    checkerVersion: row.checker_version,
    submittedAt: row.submitted_at,
    resolvedAt: row.resolved_at,
    decision: row.decision,
    reason: row.reason,
    reviewedAt: row.created_at,
    checkStatus: row.check_status,
    checkError: row.check_error,
    checkedAt: row.checked_at,
    withdrawnAt: row.withdrawn_at,
  }));
}

// UUIDv8: the project binds the author and intent; its first version also
// binds the validated creation payload. Neither ID is supplied by the caller.
async function intentId(parts: unknown[]): Promise<string> {
  const hash = await sha256Hex(JSON.stringify(parts));
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function createProject(db: D1Database, session: Session, input: CreateProject): Promise<AuthoringProject>;
export function createProject(
  db: D1Database,
  session: Session,
  input: CreateProject,
  key: string | undefined,
): Promise<AuthoringProject | null>;
export async function createProject(
  db: D1Database,
  session: Session,
  input: CreateProject,
  key?: string,
): Promise<AuthoringProject | null> {
  const [projectId, versionId] = key
    ? await Promise.all([
        intentId(["project", session.userId, key]),
        intentId(["first-version", session.userId, key, input]),
      ])
    : [crypto.randomUUID(), crypto.randomUUID()];
  const now = new Date().toISOString();
  const tags = JSON.stringify(input.tags);
  const values: VersionValues = {
    title: input.title,
    summary: input.summary ?? null,
    changelog: input.changelog ?? null,
    description: input.description ?? null,
    projectType: input.projectType,
    includedTypes: input.includedTypes,
    schemaVersion: input.schemaVersion ?? null,
    versionLabel: input.versionLabel ?? null,
    requirements: input.requirements == null ? null : JSON.stringify(input.requirements),
    variableUsage: input.variableUsage == null ? null : JSON.stringify(input.variableUsage),
    authorTokenEstimate: input.authorTokenEstimate == null ? null : JSON.stringify(input.authorTokenEstimate),
    coverPositionX: input.coverPositionX ?? 50,
    coverPositionY: input.coverPositionY ?? 50,
    coverZoom: input.coverZoom ?? 1,
    discordThreadUrl: input.discordThreadUrl ?? null,
    tags: input.tags,
  };
  await db.batch([
    db
      .prepare(`INSERT INTO projects
      (id, author_id, visibility, working_version_id, row_version, created_at, updated_at)
      VALUES (?, ?, 'private', ?, 1, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .bind(projectId, session.userId, versionId, now, now),
    db
      .prepare(`INSERT INTO project_versions
      (id, project_id, version_no, title, summary, changelog, description, project_type, included_types,
       schema_version, version_label, requirements, variable_usage, author_token_estimate, cover_position_x, cover_position_y, cover_zoom,
       discord_thread_url, tags, created_by, created_at)
      SELECT ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
      .bind(
        versionId,
        projectId,
        values.title,
        values.summary,
        values.changelog,
        values.description,
        values.projectType,
        JSON.stringify(values.includedTypes),
        values.schemaVersion,
        values.versionLabel,
        values.requirements,
        values.variableUsage,
        values.authorTokenEstimate,
        values.coverPositionX,
        values.coverPositionY,
        values.coverZoom,
        values.discordThreadUrl,
        tags,
        session.userId,
        now,
      ),
  ]);
  // A concurrent retry inserts neither row. Only return the untouched original
  // pair; a mismatched payload, edit, soft deletion or restore cannot reuse it.
  const row = await db
    .prepare(`${summarySql} AND p.author_id = ? AND p.working_version_id = ? AND p.row_version = 1`)
    .bind(projectId, session.userId, versionId)
    .first<SummaryRow>();
  if (!row && !key) throw new Error("Created project not found");
  if (!row) return null;
  return { project: toSummary(row), rowVersion: 1, workingVersionId: versionId };
}

export async function softDeleteProject(
  db: D1Database,
  session: Session,
  projectId: string,
  expectedVersion?: number,
  options?: { onlyAuthor?: boolean; unsubmittedDraftId?: string },
): Promise<boolean> {
  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();
  const unsubmittedDraftId = options?.unsubmittedDraftId;
  if (unsubmittedDraftId !== undefined && expectedVersion === undefined) return false;
  const authorOnly = options?.onlyAuthor || unsubmittedDraftId !== undefined;
  const ownerClause = authorOnly ? "author_id = ?" : "(author_id = ? OR ? IN ('owner', 'reviewer'))";
  const ownerBindings = authorOnly ? [session.userId] : [session.userId, session.role];
  const draftClause =
    unsubmittedDraftId === undefined ? "" : `AND working_version_id = ? AND ${unsubmittedDraftCondition("projects")}`;
  const results = await db.batch([
    db
      .prepare(`
      UPDATE projects
      SET deleted_at = ?, row_version = row_version + 1, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL
        AND ${ownerClause}
        AND (? IS NULL OR row_version = ?)
        ${draftClause}
    `)
      .bind(
        now,
        now,
        projectId,
        ...ownerBindings,
        expectedVersion ?? null,
        expectedVersion ?? null,
        ...(unsubmittedDraftId === undefined ? [] : [unsubmittedDraftId]),
      ),
    db
      .prepare(`
      INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'project.delete', 'project', ?, ?, ?, ?
      WHERE changes() = 1
    `)
      .bind(auditId, projectId, session.userId, serializeAuditDetail("project.delete", { soft: true }), now),
    db
      .prepare(`
      DELETE FROM collection_projects
      WHERE project_id = ? AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
      .bind(projectId, auditId),
    db
      .prepare(`
      UPDATE automated_reviews
      SET status = CASE WHEN status IN ('queued', 'running') THEN 'failed' ELSE status END,
          lease_until = NULL,
          lease_token = NULL,
          error = CASE WHEN status IN ('queued', 'running') THEN COALESCE(error, '项目已删除') ELSE error END
      WHERE submission_id IN (
        SELECT id FROM submissions WHERE project_id = ? AND status IN ('pending', 'checking')
      ) AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
      .bind(projectId, auditId),
    db
      .prepare(`
      UPDATE submissions
      SET status = 'superseded', resolved_at = ?
      WHERE project_id = ? AND status IN ('pending', 'checking')
        AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
      .bind(now, projectId, auditId),
    projectAdminActionNotificationStatement(db, {
      auditId,
      projectId,
      actorId: session.userId,
      action: "deleted",
      now,
    }),
  ]);
  return (results[0]?.meta.changes ?? 0) > 0;
}

export async function updateVisibility(
  db: D1Database,
  session: Session,
  projectId: string,
  expectedVersion: number,
  input: VisibilityUpdate,
): Promise<number | null> {
  const current = await getAuthoringProject(db, projectId, session, { allowReviewer: true });
  if (!current || current.row_version !== expectedVersion) return null;
  const now = new Date().toISOString();
  const nextVersion = expectedVersion + 1;
  const auditId = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE projects SET visibility = ?, row_version = row_version + 1, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL AND (author_id = ? OR ? IN ('owner', 'reviewer')) AND row_version = ?`)
      .bind(input.visibility, now, projectId, session.userId, session.role, expectedVersion),
    db
      .prepare(`
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        SELECT ?, 'project.patch', 'project', ?, ?, ?, ?
        WHERE changes() = 1
      `)
      .bind(
        auditId,
        projectId,
        session.userId,
        serializeAuditDetail("project.patch", { fields: ["visibility"], rowVersion: nextVersion }),
        now,
      ),
  ];
  if (input.visibility !== "public" && current.published_version_id !== null) {
    statements.push(
      db
        .prepare(`
        UPDATE automated_reviews
        SET status = CASE WHEN status IN ('queued', 'running') THEN 'failed' ELSE status END,
            lease_until = NULL,
            lease_token = NULL,
            error = CASE WHEN status IN ('queued', 'running') THEN COALESCE(error, '项目已设为私有') ELSE error END
        WHERE submission_id IN (
          SELECT id FROM submissions WHERE project_id = ? AND status IN ('pending', 'checking')
        ) AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
      `)
        .bind(projectId, auditId),
      db
        .prepare(`
        UPDATE submissions
        SET status = 'superseded', resolved_at = ?
        WHERE project_id = ? AND status IN ('pending', 'checking')
          AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
      `)
        .bind(now, projectId, auditId),
    );
  }
  if (current.visibility !== input.visibility) {
    statements.push(
      projectAdminActionNotificationStatement(db, {
        auditId,
        projectId,
        actorId: session.userId,
        action: "visibility_changed",
        visibility: input.visibility,
        now,
      }),
    );
  }
  const results = await db.batch(statements);
  if ((results[0]?.meta.changes ?? 0) === 0) return null;
  return nextVersion;
}

export type UpdateArchiveResult =
  | { kind: "ok"; rowVersion: number; archivedAt: string | null }
  | { kind: "not_published" }
  | { kind: "submission_pending" }
  | { kind: "conflict" };

export async function updateArchive(
  db: D1Database,
  session: Session,
  projectId: string,
  expectedVersion: number,
  input: ArchiveUpdate,
): Promise<UpdateArchiveResult> {
  const current = await getAuthoringProject(db, projectId, session, { allowReviewer: true });
  if (!current || current.row_version !== expectedVersion) return { kind: "conflict" };
  if (input.archived && !current.published_version_id) return { kind: "not_published" };
  if (input.archived) {
    const activeSubmission = await db
      .prepare("SELECT 1 FROM submissions WHERE project_id = ? AND status IN ('pending', 'checking') LIMIT 1")
      .bind(projectId)
      .first();
    if (activeSubmission) return { kind: "submission_pending" };
  }
  const now = new Date().toISOString();
  const nextArchivedAt = input.archived ? now : null;
  const nextVersion = expectedVersion + 1;
  const auditId = crypto.randomUUID();
  const guardSql = input.archived
    ? "AND published_version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM submissions WHERE project_id = projects.id AND status IN ('pending', 'checking'))"
    : "";
  const archiveStatements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE projects SET archived_at = ?, row_version = row_version + 1, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL AND (author_id = ? OR ? IN ('owner', 'reviewer')) AND row_version = ? ${guardSql}`)
      .bind(nextArchivedAt, now, projectId, session.userId, session.role, expectedVersion),
    db
      .prepare(`
        INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        SELECT ?, 'project.patch', 'project', ?, ?, ?, ?
        WHERE changes() = 1
      `)
      .bind(
        auditId,
        projectId,
        session.userId,
        serializeAuditDetail("project.patch", { fields: ["archivedAt"], rowVersion: nextVersion }),
        now,
      ),
  ];
  if (Boolean(current.archived_at) !== input.archived) {
    archiveStatements.push(
      projectAdminActionNotificationStatement(db, {
        auditId,
        projectId,
        actorId: session.userId,
        action: input.archived ? "archived" : "unarchived",
        now,
      }),
    );
  }
  const results = await db.batch(archiveStatements);
  if ((results[0]?.meta.changes ?? 0) === 0) return { kind: "conflict" };
  return { kind: "ok", rowVersion: nextVersion, archivedAt: nextArchivedAt };
}

export async function getLatestProjectSubmission(db: D1Database, projectId: string) {
  return db
    .prepare(`
      SELECT s.id, s.version_id, s.status, ar.status AS check_status, s.resolved_at, r.decision, r.reason
      FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id
      LEFT JOIN manual_reviews r ON r.submission_id = s.id
      WHERE s.project_id = ? ORDER BY s.submitted_at DESC LIMIT 1
    `)
    .bind(projectId)
    .first<{
      id: string;
      version_id: string;
      status: string;
      check_status: string;
      resolved_at: string | null;
      decision: string | null;
      reason: string | null;
    }>();
}
