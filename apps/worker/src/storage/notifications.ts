import {
  type NotificationItem,
  type NotificationKind,
  type NotificationsListResponse,
  type NotificationsReadRequest,
  type NotificationsReadResponse,
  type NotificationsUnreadResponse,
  notificationItemSchema,
  notificationKindSchema,
  type Role,
  UNREAD_NOTIFICATION_CAP,
  type UnreadNotificationsByKind,
  type Visibility,
} from "@workshop/contracts";
import { logStorageParseError } from "./stored-json.js";

const DISCOVERY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CURSOR_LENGTH = 512;
const MAX_REASON_LENGTH = 300;
const MAX_COMMENT_PREVIEW_LENGTH = 200;

interface NotificationRow {
  id: string;
  kind: string;
  project_id: string | null;
  payload: string;
  created_at: string;
  read_at: string | null;
}

function truncateText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const chars = Array.from(trimmed);
  if (chars.length <= maxLength) return trimmed;
  return `${chars.slice(0, maxLength).join("")}…`;
}

function encodeNotificationCursor(row: { created_at: string; id: string }): string {
  return btoa(JSON.stringify([row.created_at, row.id]))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function decodeNotificationCursor(cursor: string): [string, string] | null {
  if (cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH) return null;
  try {
    const normalized = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
    const parsed: unknown = JSON.parse(atob(padded));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [createdAt, id] = parsed;
    if (typeof createdAt !== "string" || typeof id !== "string") return null;
    if (createdAt.length === 0 || createdAt.length > 64 || !Number.isFinite(Date.parse(createdAt))) return null;
    if (id.length === 0 || id.length > 128) return null;
    return [createdAt, id];
  } catch {
    return null;
  }
}

function parseNotificationRow(row: NotificationRow): NotificationItem | null {
  let payload: unknown;
  try {
    payload = JSON.parse(row.payload) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON";
    logStorageParseError({ table: "user_notifications", column: "payload", rowId: row.id }, reason);
    return null;
  }
  const parsed = notificationItemSchema.safeParse({
    id: row.id,
    kind: row.kind,
    projectId: row.project_id,
    createdAt: row.created_at,
    readAt: row.read_at,
    payload,
  });
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 10).map((issue) => {
      const issuePath = issue.path.length > 0 ? issue.path.join(".") : "$";
      return `${issuePath}: ${issue.message}`;
    });
    logStorageParseError(
      { table: "user_notifications", column: "payload", rowId: row.id },
      `Schema validation failed (${issues.join("; ")})`,
      issues,
    );
    return null;
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Write statement builders (appended into existing atomic db.batch calls)
// ---------------------------------------------------------------------------

export function autoPublishNotificationStatement(
  db: D1Database,
  submissionId: string,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT ?, p.author_id, 'submission_approved', 'submission_approved:' || s.id, p.id,
        json_object(
          'projectId', p.id,
          'projectTitle', pv.title,
          'versionId', pv.id,
          'versionNo', pv.version_no,
          'versionLabel', pv.version_label,
          'submissionId', s.id,
          'mode', 'auto'
        ),
        ?
      FROM submissions s
      JOIN projects p ON p.id = s.project_id
      JOIN project_versions pv ON pv.id = s.version_id
      WHERE s.id = ? AND s.status = 'approved' AND s.auto_published_at = ?
    `)
    .bind(crypto.randomUUID(), now, submissionId, now);
}

export function manualReviewNotificationStatement(
  db: D1Database,
  submissionId: string,
  reviewId: string,
  decision: "approve" | "reject",
  reason: string | null | undefined,
  now: string,
): D1PreparedStatement {
  if (decision === "approve") {
    return db
      .prepare(`
        INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
        SELECT ?, p.author_id, 'submission_approved', 'submission_approved:' || s.id, p.id,
          json_object(
            'projectId', p.id,
            'projectTitle', pv.title,
            'versionId', pv.id,
            'versionNo', pv.version_no,
            'versionLabel', pv.version_label,
            'submissionId', s.id,
            'mode', 'manual'
          ),
          ?
        FROM submissions s
        JOIN projects p ON p.id = s.project_id
        JOIN project_versions pv ON pv.id = s.version_id
        WHERE s.id = ?
          AND EXISTS (SELECT 1 FROM manual_reviews mr WHERE mr.id = ? AND mr.submission_id = s.id AND mr.decision = 'approve')
      `)
      .bind(crypto.randomUUID(), now, submissionId, reviewId);
  }
  const truncatedReason = truncateText(reason, MAX_REASON_LENGTH);
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT ?, p.author_id, 'submission_rejected', 'submission_rejected:' || s.id, p.id,
        json_object(
          'projectId', p.id,
          'projectTitle', pv.title,
          'versionId', pv.id,
          'versionNo', pv.version_no,
          'versionLabel', pv.version_label,
          'submissionId', s.id,
          'reason', ?
        ),
        ?
      FROM submissions s
      JOIN projects p ON p.id = s.project_id
      JOIN project_versions pv ON pv.id = s.version_id
      WHERE s.id = ?
        AND EXISTS (SELECT 1 FROM manual_reviews mr WHERE mr.id = ? AND mr.submission_id = s.id AND mr.decision = 'reject')
    `)
    .bind(crypto.randomUUID(), truncatedReason, now, submissionId, reviewId);
}

export function discoveryFeaturedNotificationsStatement(
  db: D1Database,
  batchId: string,
  activatedAt: string,
): D1PreparedStatement {
  const activatedMs = Date.parse(activatedAt);
  const cooldownStart = new Date(activatedMs - DISCOVERY_COOLDOWN_MS).toISOString();
  const cooldownEnd = new Date(activatedMs + DISCOVERY_COOLDOWN_MS).toISOString();
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT lower(hex(randomblob(16))), p.author_id, 'discovery_featured',
        'discovery:' || a.batch_id || ':' || p.id,
        p.id,
        json_object(
          'projectId', p.id,
          'projectTitle', pv.title,
          'projectVersionId', pv.id,
          'pool', json_extract(item.value, '$.pool'),
          'batchId', a.batch_id,
          'displayStartAt', a.activated_at,
          'displayEndAt', b.display_end_at
        ),
        a.activated_at
      FROM recommendation_batch_eligibility e
      JOIN recommendation_batch_activations a ON a.batch_id = e.batch_id
      JOIN recommendation_batches b ON b.id = e.batch_id
      JOIN json_each(b.result, '$.items') item
        ON json_extract(item.value, '$.project_id') = e.project_id
       AND json_extract(item.value, '$.project_version_id') = e.project_version_id
      JOIN projects p ON p.id = e.project_id
      JOIN project_versions pv ON pv.id = e.project_version_id
      WHERE e.batch_id = ?
        AND e.ended_at IS NULL
        AND a.ended_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM user_notifications existing
          WHERE existing.user_id = p.author_id
            AND existing.kind = 'discovery_featured'
            AND existing.project_id = p.id
            AND json_extract(existing.payload, '$.pool') = json_extract(item.value, '$.pool')
            AND existing.created_at >= ?
            AND existing.created_at <= ?
        )
    `)
    .bind(batchId, cooldownStart, cooldownEnd);
}

export function projectRecommendedNotificationStatement(
  db: D1Database,
  auditId: string,
  projectId: string,
  curatorId: string,
  projectVersionId: string,
  now: string,
): D1PreparedStatement {
  const tierSql =
    "CASE WHEN u.role IN ('reviewer', 'owner') THEN 'editorial' WHEN u.is_featured_creator <> 0 THEN 'creator' ELSE 'player' END";
  const trimmedCommentSql = "trim(r.comment, char(9, 10, 13, 32))";
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT ?, p.author_id, 'project_recommended',
        'recommendation:' || (${tierSql}) || ':' || u.id || ':' || r.project_version_id,
        p.id,
        json_object(
          'projectId', p.id,
          'projectTitle', pv.title,
          'projectVersionId', r.project_version_id,
          'tier', (${tierSql}),
          'curatorName', COALESCE(u.global_name, u.username),
          'commentPreview', CASE
            WHEN length(${trimmedCommentSql}) > ? THEN substr(${trimmedCommentSql}, 1, ?) || '…'
            ELSE ${trimmedCommentSql}
          END,
          'expiresAt', r.expires_at
        ),
        ?
      FROM recommendations r
      JOIN projects p ON p.id = r.project_id
      JOIN project_versions pv ON pv.id = r.project_version_id
      JOIN users u ON u.id = r.curator_id
      WHERE r.project_id = ?
        AND r.curator_id = ?
        AND r.project_version_id = ?
        AND p.author_id <> u.id
        AND ${trimmedCommentSql} <> ''
        AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
    .bind(
      crypto.randomUUID(),
      MAX_COMMENT_PREVIEW_LENGTH,
      MAX_COMMENT_PREVIEW_LENGTH,
      now,
      projectId,
      curatorId,
      projectVersionId,
      auditId,
    );
}

export function projectAdminActionNotificationStatement(
  db: D1Database,
  input: {
    auditId: string;
    projectId: string;
    actorId: string;
    action: "deleted" | "restored" | "visibility_changed" | "archived" | "unarchived";
    visibility?: Visibility;
    now: string;
  },
): D1PreparedStatement {
  const payloadSql =
    input.action === "visibility_changed" && input.visibility
      ? "json_object('projectId', p.id, 'projectTitle', COALESCE(pv.title, '未命名作品'), 'action', ?, 'visibility', ?)"
      : "json_object('projectId', p.id, 'projectTitle', COALESCE(pv.title, '未命名作品'), 'action', ?)";
  const payloadBindings =
    input.action === "visibility_changed" && input.visibility ? [input.action, input.visibility] : [input.action];
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT ?, p.author_id, 'project_admin_action', 'project_admin:' || ?, p.id,
        ${payloadSql},
        ?
      FROM projects p
      LEFT JOIN project_versions pv ON pv.id = COALESCE(p.working_version_id, p.published_version_id)
      WHERE p.id = ?
        AND p.author_id <> ?
        AND EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
    .bind(
      crypto.randomUUID(),
      input.auditId,
      ...payloadBindings,
      input.now,
      input.projectId,
      input.actorId,
      input.auditId,
    );
}

export function memberRoleChangedNotificationStatement(
  db: D1Database,
  input: { auditId: string; targetUserId: string; fromRole: Role; toRole: Role; now: string },
): D1PreparedStatement {
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT ?, ?, 'member_role_changed', 'member_role:' || ?, NULL,
        json_object('fromRole', ?, 'toRole', ?),
        ?
      WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
    .bind(
      crypto.randomUUID(),
      input.targetUserId,
      input.auditId,
      input.fromRole,
      input.toRole,
      input.now,
      input.auditId,
    );
}

export function memberUnbannedNotificationStatement(
  db: D1Database,
  input: { auditId: string; targetUserId: string; previousBannedAt: string; now: string },
): D1PreparedStatement {
  return db
    .prepare(`
      INSERT OR IGNORE INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      SELECT ?, ?, 'member_unbanned', 'member_unban:' || ? || ':' || ?, NULL,
        json_object(),
        ?
      WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ?)
    `)
    .bind(
      crypto.randomUUID(),
      input.targetUserId,
      input.targetUserId,
      input.previousBannedAt,
      input.now,
      input.auditId,
    );
}

// ---------------------------------------------------------------------------
// Read, mark-read & scheduled retention cleanup
// ---------------------------------------------------------------------------

interface UnreadKindRow {
  kind: string;
  count: number;
}

function unreadSummaryStatement(db: D1Database, userId: string, nowIso: string): D1PreparedStatement {
  return db
    .prepare(`
      SELECT kind, COUNT(*) AS count
      FROM (
        SELECT kind FROM user_notifications
        WHERE user_id = ? AND read_at IS NULL AND created_at <= ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      )
      GROUP BY kind
    `)
    .bind(userId, nowIso, UNREAD_NOTIFICATION_CAP);
}

function summarizeUnreadRows(rows: readonly UnreadKindRow[]): NotificationsUnreadResponse {
  let unreadCount = 0;
  const unreadByKind: UnreadNotificationsByKind = {};
  for (const row of rows) {
    const count = Number(row.count ?? 0);
    if (count <= 0) continue;
    const parsed = notificationKindSchema.safeParse(row.kind);
    if (!parsed.success) continue;
    unreadByKind[parsed.data] = count;
    unreadCount += count;
  }
  return { unreadCount, unreadByKind };
}

export async function getUnreadNotificationSummary(
  db: D1Database,
  userId: string,
  nowIso: string = new Date().toISOString(),
): Promise<NotificationsUnreadResponse> {
  const result = await unreadSummaryStatement(db, userId, nowIso).all<UnreadKindRow>();
  return summarizeUnreadRows(result.results ?? []);
}

export async function listUserNotifications(
  db: D1Database,
  userId: string,
  options: {
    limit: number;
    cursor?: string;
    unreadOnly?: boolean;
    kinds?: readonly NotificationKind[];
    nowIso?: string;
  },
): Promise<{ ok: true; data: NotificationsListResponse } | { ok: false; error: "invalid_cursor" }> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const limit = Math.min(50, Math.max(1, Math.floor(options.limit)));
  const conditions = ["user_id = ?", "created_at <= ?"];
  const bindings: unknown[] = [userId, nowIso];

  if (options.unreadOnly) {
    conditions.push("read_at IS NULL");
  }
  const uniqueKinds = options.kinds?.length ? [...new Set(options.kinds)] : [];
  if (uniqueKinds.length > 0) {
    const placeholders = uniqueKinds.map(() => "?").join(",");
    conditions.push(`kind IN (${placeholders})`);
    bindings.push(...uniqueKinds);
  }
  if (options.cursor !== undefined && options.cursor !== "") {
    const decoded = decodeNotificationCursor(options.cursor);
    if (!decoded) return { ok: false, error: "invalid_cursor" };
    conditions.push("(created_at < ? OR (created_at = ? AND id < ?))");
    bindings.push(decoded[0], decoded[0], decoded[1]);
  }

  const [listResult, unreadResult] = await db.batch([
    db
      .prepare(`
        SELECT id, kind, project_id, payload, created_at, read_at
        FROM user_notifications
        WHERE ${conditions.join(" AND ")}
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `)
      .bind(...bindings, limit + 1),
    unreadSummaryStatement(db, userId, nowIso),
  ]);

  const rows = (listResult?.results ?? []) as NotificationRow[];
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const unreadSummary = summarizeUnreadRows((unreadResult?.results ?? []) as UnreadKindRow[]);

  const items = page.flatMap((row) => {
    const item = parseNotificationRow(row);
    return item ? [item] : [];
  });

  return {
    ok: true,
    data: {
      items,
      nextCursor: rows.length > limit && last ? encodeNotificationCursor(last) : null,
      unreadCount: unreadSummary.unreadCount,
      unreadByKind: unreadSummary.unreadByKind,
    },
  };
}

export async function markUserNotificationsRead(
  db: D1Database,
  userId: string,
  input: NotificationsReadRequest,
  nowMs: number = Date.now(),
): Promise<NotificationsReadResponse> {
  const nowIso = new Date(nowMs).toISOString();
  let updateStmt: D1PreparedStatement;
  if ("all" in input) {
    let cutoffMs = nowMs;
    if (input.before !== undefined) {
      const parsed = Date.parse(input.before);
      if (Number.isFinite(parsed)) cutoffMs = Math.min(parsed, nowMs);
    }
    const cutoffIso = new Date(cutoffMs).toISOString();
    const uniqueKinds = input.kinds?.length ? [...new Set(input.kinds)] : [];
    if (uniqueKinds.length > 0) {
      const placeholders = uniqueKinds.map(() => "?").join(",");
      updateStmt = db
        .prepare(`
          UPDATE user_notifications
          SET read_at = ?
          WHERE user_id = ? AND read_at IS NULL AND created_at <= ? AND kind IN (${placeholders})
        `)
        .bind(nowIso, userId, cutoffIso, ...uniqueKinds);
    } else {
      updateStmt = db
        .prepare(`
          UPDATE user_notifications
          SET read_at = ?
          WHERE user_id = ? AND read_at IS NULL AND created_at <= ?
        `)
        .bind(nowIso, userId, cutoffIso);
    }
  } else {
    const uniqueIds = [...new Set(input.ids)];
    const placeholders = uniqueIds.map(() => "?").join(",");
    updateStmt = db
      .prepare(`
        UPDATE user_notifications
        SET read_at = ?
        WHERE user_id = ? AND read_at IS NULL AND created_at <= ? AND id IN (${placeholders})
      `)
      .bind(nowIso, userId, nowIso, ...uniqueIds);
  }

  const [updateResult, unreadResult] = await db.batch([updateStmt, unreadSummaryStatement(db, userId, nowIso)]);
  const unreadSummary = summarizeUnreadRows((unreadResult?.results ?? []) as UnreadKindRow[]);
  return {
    updated: Number(updateResult?.meta.changes ?? 0),
    unreadCount: unreadSummary.unreadCount,
    unreadByKind: unreadSummary.unreadByKind,
  };
}

export async function pruneExpiredNotifications(
  db: D1Database,
  referenceTime: number = Date.now(),
  batchLimit: number = 1000,
): Promise<{ deleted: number; cutoff: string }> {
  const cutoff = new Date(referenceTime - RETENTION_DAYS * DAY_MS).toISOString();
  const result = await db
    .prepare(`
      DELETE FROM user_notifications
      WHERE id IN (
        SELECT id FROM user_notifications
        WHERE created_at < ?
        LIMIT ?
      )
    `)
    .bind(cutoff, Math.max(1, Math.floor(batchLimit)))
    .run();
  return { deleted: Number(result.meta.changes ?? 0), cutoff };
}
