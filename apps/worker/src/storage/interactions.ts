import type { InteractionStateItem, MeStateResponse, ProjectSummary, Role } from "@workshop/contracts";
import { getPublishedProjectsByIds } from "./projects.js";

interface StateRow {
  project_id: string;
  author_id: string;
  archived_at: string | null;
  liked: number;
  subscribed: number;
  likes_count: number;
  subscriptions_count: number;
  recommendation_version_id: string | null;
  recommendation_comment: string | null;
  recommendation_expires_at: string | null;
}

export async function getInteractionState(
  db: D1Database,
  userId: string,
  projectIds: string[],
  userRole: Role = "member",
): Promise<MeStateResponse> {
  if (projectIds.length === 0) return { items: [] };
  const placeholders = projectIds.map(() => "?").join(", ");
  const rows = await db
    .prepare(`
    SELECT p.id AS project_id, p.author_id, p.archived_at, p.likes_count, p.subscriptions_count,
      EXISTS (SELECT 1 FROM project_likes l WHERE l.project_id = p.id AND l.user_id = ?) AS liked,
      EXISTS (SELECT 1 FROM project_subscriptions s WHERE s.project_id = p.id AND s.user_id = ?) AS subscribed,
      rec.project_version_id AS recommendation_version_id, rec.comment AS recommendation_comment,
      rec.expires_at AS recommendation_expires_at
    FROM projects p
    LEFT JOIN recommendations rec ON rec.project_version_id = p.published_version_id AND rec.curator_id = ?
    WHERE p.id IN (${placeholders})
      AND p.deleted_at IS NULL
      AND p.visibility = 'public'
      AND p.published_version_id IS NOT NULL
  `)
    .bind(userId, userId, userId, ...projectIds)
    .all<StateRow>();
  const byId = new Map(rows.results.map((row) => [row.project_id, row]));
  const isStaff = userRole === "reviewer" || userRole === "owner";
  const items: InteractionStateItem[] = [];
  for (const projectId of projectIds) {
    const row = byId.get(projectId);
    if (row) {
      const isAuthor = row.author_id === userId;
      items.push({
        projectId,
        liked: Boolean(row.liked),
        subscribed: Boolean(row.subscribed),
        counts: { likes: row.likes_count, subscriptions: row.subscriptions_count },
        ...(row.archived_at !== null ? { archivedAt: row.archived_at } : {}),
        recommendationEligible: row.archived_at === null && !isAuthor && (isStaff || Boolean(row.subscribed)),
        recommendation: row.recommendation_version_id
          ? {
              projectVersionId: row.recommendation_version_id,
              comment: row.recommendation_comment ?? "",
              expiresAt: row.recommendation_expires_at,
            }
          : null,
      });
    }
  }
  return { items };
}

export async function listSubscribedProjects(
  db: D1Database,
  userId: string,
  publicAssetsBaseUrl?: string,
): Promise<ProjectSummary[]> {
  const rows = await db
    .prepare(`
    SELECT s.project_id FROM project_subscriptions s
    JOIN projects p ON p.id = s.project_id
    WHERE s.user_id = ? AND p.deleted_at IS NULL
      AND p.visibility = 'public' AND p.published_version_id IS NOT NULL
    ORDER BY s.created_at DESC
  `)
    .bind(userId)
    .all<{ project_id: string }>();
  const projects = await getPublishedProjectsByIds(
    db,
    rows.results.map((row) => row.project_id),
    publicAssetsBaseUrl,
  );
  return rows.results.flatMap((row) => {
    const project = projects.get(row.project_id);
    return project ? [project] : [];
  });
}

export async function interactionProjectExists(db: D1Database, projectId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS present FROM projects
     WHERE id = ? AND deleted_at IS NULL
       AND visibility = 'public' AND published_version_id IS NOT NULL`,
    )
    .bind(projectId)
    .first<{ present: number }>();
  return Boolean(row);
}

export async function setLike(db: D1Database, userId: string, projectId: string): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO project_likes (project_id, user_id) VALUES (?, ?)")
    .bind(projectId, userId)
    .run();
}

export async function unsetLike(db: D1Database, userId: string, projectId: string): Promise<void> {
  await db.prepare("DELETE FROM project_likes WHERE project_id = ? AND user_id = ?").bind(projectId, userId).run();
}

export async function setSubscription(db: D1Database, userId: string, projectId: string): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO project_subscriptions (project_id, user_id) VALUES (?, ?)")
    .bind(projectId, userId)
    .run();
}

export async function unsetSubscription(db: D1Database, userId: string, projectId: string): Promise<void> {
  await db
    .prepare("DELETE FROM project_subscriptions WHERE project_id = ? AND user_id = ?")
    .bind(projectId, userId)
    .run();
}
