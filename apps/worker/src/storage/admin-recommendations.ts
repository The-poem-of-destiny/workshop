import type { EditorialUpdate, MyRecommendationsResponse, Role } from "@workshop/contracts";
import { projectRecommendedNotificationStatement } from "./notifications.js";

const DAY_MS = 86_400_000;
export const REVIEWER_EDITORIAL_RECOMMENDATION_LIMIT = 5;

export async function updateAdminRecommendation(
  db: D1Database,
  projectId: string,
  actorId: string,
  actorRole: Role,
  update: EditorialUpdate,
) {
  const isEditorial = actorRole === "reviewer" || actorRole === "owner";
  const requireSubscription = !isEditorial;
  if (!update.comment || update.comment.trim().length === 0) {
    return { kind: "comment_required" as const };
  }
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const durationDays = update.durationDays ?? 30;
  const expiresAt = isEditorial ? new Date(nowMs + durationDays * DAY_MS).toISOString() : null;
  const id = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const qualificationParts = ["p.author_id <> u.id"];
  const qualificationBindings: unknown[] = [];
  const expectedId = update.expectedRecommendationId;
  if (expectedId !== undefined) {
    const current = "SELECT 1 FROM recommendations WHERE curator_id=u.id AND project_version_id=p.published_version_id";
    if (expectedId === null) {
      qualificationParts.push(`NOT EXISTS (${current})`);
    } else {
      qualificationParts.push(`EXISTS (${current} AND id=? AND expires_at > ?)`);
      qualificationBindings.push(expectedId, now);
    }
  }
  if (requireSubscription) {
    qualificationParts.push(
      "EXISTS (SELECT 1 FROM project_subscriptions s WHERE s.project_id=p.id AND s.user_id=u.id)",
    );
  }
  if (actorRole === "reviewer") {
    qualificationParts.push(`(
      EXISTS (
        SELECT 1 FROM recommendations cur
        WHERE cur.curator_id = u.id
          AND cur.project_version_id = p.published_version_id
          AND cur.expires_at IS NOT NULL
      )
      OR (
        SELECT COUNT(*) FROM recommendations r2
        JOIN projects p2 ON p2.id = r2.project_id AND p2.published_version_id = r2.project_version_id
        WHERE r2.curator_id = u.id
          AND p2.visibility = 'public' AND p2.deleted_at IS NULL AND p2.archived_at IS NULL
          AND p2.author_id <> u.id
          AND trim(r2.comment) <> ''
          AND r2.expires_at IS NOT NULL AND r2.expires_at > ?
          AND r2.project_version_id <> p.published_version_id
      ) < ${REVIEWER_EDITORIAL_RECOMMENDATION_LIMIT}
    )`);
    qualificationBindings.push(now);
  }
  const qualification = ` AND ${qualificationParts.join(" AND ")}`;
  const results = await db.batch([
    db
      .prepare(`INSERT INTO audit_events(id,action,target_type,target_id,actor_id,detail,created_at)
      SELECT ?, 'recommendation.update', 'project', p.id, u.id,
        json_object('before',json((SELECT json_object('projectVersionId',project_version_id,'comment',comment)
          FROM recommendations WHERE curator_id=u.id AND project_version_id=?)),
          'after',json_object('projectVersionId',?,'comment',COALESCE(?,
            (SELECT comment FROM recommendations WHERE curator_id=u.id AND project_version_id=?),''))), ?
      FROM projects p JOIN users u ON u.id=?
      WHERE p.id=? AND p.published_version_id=? AND p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL${qualification}`)
      .bind(
        auditId,
        update.projectVersionId,
        update.projectVersionId,
        update.comment ?? null,
        update.projectVersionId,
        now,
        actorId,
        projectId,
        update.projectVersionId,
        ...qualificationBindings,
      ),
    db
      .prepare(`INSERT INTO recommendations(id,curator_id,project_id,project_version_id,comment,expires_at,created_at,updated_at)
    SELECT ?,?,?,?, COALESCE(?,(SELECT comment FROM recommendations WHERE curator_id=? AND project_version_id=?),''),?,?,? FROM projects p JOIN users u ON u.id=?
    WHERE p.id=? AND p.published_version_id=? AND p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL${qualification}
    ON CONFLICT(curator_id,project_version_id) DO UPDATE SET
      comment=excluded.comment,
      expires_at=CASE
        WHEN recommendations.expires_at IS NULL AND excluded.expires_at IS NOT NULL THEN excluded.expires_at
        ELSE recommendations.expires_at
      END,
      created_at=CASE
        WHEN recommendations.expires_at IS NULL AND excluded.expires_at IS NOT NULL THEN excluded.created_at
        ELSE recommendations.created_at
      END,
      updated_at=CASE
        WHEN recommendations.comment=excluded.comment
          AND NOT (recommendations.expires_at IS NULL AND excluded.expires_at IS NOT NULL)
        THEN recommendations.updated_at
        ELSE excluded.updated_at
      END`)
      .bind(
        id,
        actorId,
        projectId,
        update.projectVersionId,
        update.comment ?? null,
        actorId,
        update.projectVersionId,
        expiresAt,
        now,
        now,
        actorId,
        projectId,
        update.projectVersionId,
        ...qualificationBindings,
      ),
    db
      .prepare(`SELECT r.id,r.comment,r.expires_at,
        (p.author_id = ?) AS is_author,
        EXISTS (SELECT 1 FROM project_subscriptions s WHERE s.project_id=p.id AND s.user_id=?) AS eligible,
        (SELECT COUNT(*) FROM recommendations r2
          JOIN projects p2 ON p2.id = r2.project_id AND p2.published_version_id = r2.project_version_id
          WHERE r2.curator_id = ? AND p2.visibility = 'public' AND p2.deleted_at IS NULL AND p2.archived_at IS NULL
            AND p2.author_id <> ? AND trim(r2.comment) <> ''
            AND r2.expires_at IS NOT NULL AND r2.expires_at > ?
            AND r2.project_version_id <> p.published_version_id) AS other_active_editorial
        FROM projects p LEFT JOIN recommendations r ON r.curator_id=? AND r.project_version_id=p.published_version_id
        WHERE p.id=? AND p.published_version_id=? AND p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL`)
      .bind(actorId, actorId, actorId, actorId, now, actorId, projectId, update.projectVersionId),
    projectRecommendedNotificationStatement(db, auditId, projectId, actorId, update.projectVersionId, now),
  ]);
  const row = results[2]!.results[0] as
    | {
        id: string | null;
        comment: string | null;
        expires_at: string | null;
        is_author: number;
        eligible: number;
        other_active_editorial: number;
      }
    | undefined;
  if (!row) return { kind: "not_found" as const };
  if (row.is_author) return { kind: "self_recommendation" as const };
  if (requireSubscription && !row.eligible) return { kind: "forbidden" as const };
  if (expectedId !== undefined && !results[1]!.meta.changes && (row.id !== null || expectedId !== null)) {
    return { kind: "recommendation_changed" as const };
  }
  if (
    actorRole === "reviewer" &&
    row.other_active_editorial >= REVIEWER_EDITORIAL_RECOMMENDATION_LIMIT &&
    !results[1]!.meta.changes
  ) {
    return { kind: "quota_exceeded" as const };
  }
  if (!results[1]!.meta.changes || !row.id) throw new Error("Recommendation mutation did not retain its result");
  return {
    kind: "ok" as const,
    id: row.id,
    projectVersionId: update.projectVersionId,
    comment: row.comment,
    expiresAt: row.expires_at,
  };
}

export async function listMyEditorialRecommendations(
  db: D1Database,
  userId: string,
  role: Role,
): Promise<MyRecommendationsResponse> {
  if (role !== "reviewer" && role !== "owner") {
    return { limit: null, items: [] };
  }
  const now = new Date().toISOString();
  const rows = await db
    .prepare(`
      SELECT r.id, r.project_id, r.project_version_id, pv.title AS project_title,
             r.comment, r.created_at, r.expires_at
      FROM recommendations r
      JOIN projects p ON p.id = r.project_id AND p.published_version_id = r.project_version_id
      JOIN project_versions pv ON pv.id = r.project_version_id
      WHERE r.curator_id = ?
        AND p.visibility = 'public'
        AND p.deleted_at IS NULL
        AND p.archived_at IS NULL
        AND p.author_id <> r.curator_id
        AND trim(r.comment) <> ''
        AND r.expires_at IS NOT NULL
        AND r.expires_at > ?
      ORDER BY r.expires_at ASC, r.id ASC
    `)
    .bind(userId, now)
    .all<{
      id: string;
      project_id: string;
      project_version_id: string;
      project_title: string;
      comment: string;
      created_at: string;
      expires_at: string;
    }>();
  return {
    limit: role === "reviewer" ? REVIEWER_EDITORIAL_RECOMMENDATION_LIMIT : null,
    items: rows.results.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      projectVersionId: row.project_version_id,
      projectTitle: row.project_title,
      comment: row.comment,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    })),
  };
}

export async function deleteAdminRecommendation(
  db: D1Database,
  projectId: string,
  actorId: string,
  projectVersionId?: string,
  recommendationId?: string,
) {
  const now = new Date().toISOString();
  if (recommendationId !== undefined) {
    const results = await db.batch([
      db
        .prepare(`INSERT INTO audit_events(id,action,target_type,target_id,actor_id,detail,created_at)
        SELECT lower(hex(randomblob(16))), 'recommendation.delete', 'project', project_id, ?,
        json_object('before',json_object('projectVersionId',project_version_id,'comment',comment,'curatorId',curator_id)), ?
        FROM recommendations WHERE project_id=? AND id=?`)
        .bind(actorId, now, projectId, recommendationId),
      db.prepare(`DELETE FROM recommendations WHERE project_id=? AND id=?`).bind(projectId, recommendationId),
    ]);
    return { kind: results[1]!.meta.changes ? ("ok" as const) : ("not_found" as const) };
  }
  const condition = projectVersionId ? " AND project_version_id=?" : "";
  const values = projectVersionId ? [projectId, actorId, projectVersionId] : [projectId, actorId];
  const results = await db.batch([
    db
      .prepare(`INSERT INTO audit_events(id,action,target_type,target_id,actor_id,detail,created_at)
      SELECT lower(hex(randomblob(16))), 'recommendation.delete', 'project', project_id, ?,
      json_object('before',json_object('projectVersionId',project_version_id,'comment',comment,'curatorId',curator_id)), ?
      FROM recommendations WHERE project_id=? AND curator_id=?${condition}`)
      .bind(actorId, now, ...values),
    db.prepare(`DELETE FROM recommendations WHERE project_id=? AND curator_id=?${condition}`).bind(...values),
  ]);
  return { kind: results[1]!.meta.changes ? ("ok" as const) : ("not_found" as const) };
}
