import {
  type RecommendationBatchResult,
  type RecommendationMetadata,
  recommendationBatchResultSchema,
} from "@workshop/contracts";
import {
  deriveOpportunityWindows,
  discordAvatarUrl,
  MAX_RECOMMENDATION_CANDIDATES,
  type RecommendationCandidate,
  selectRecommendations,
  type TrafficProfile,
} from "@workshop/domain";
import { z } from "zod";
import { discoveryFeaturedNotificationsStatement } from "./notifications.js";
import { getPublishedProjectsByIds } from "./projects.js";
import { loadEstimatedOpportunities } from "./recommendation-opportunities";

const budgetSchema = z
  .object({
    recommended: z.number().nonnegative().default(0),
    verified: z.number().nonnegative(),
    hot: z.number().nonnegative(),
    new: z.number().nonnegative(),
    underexposed: z.number().nonnegative(),
  })
  .strict()
  .refine((value) => {
    const sum = Object.values(value).reduce((a, b) => a + b, 0);
    return Number.isFinite(sum) && sum > 0;
  });
const policySchema = z
  .object({
    temperature: z.number().min(0.1).max(4).default(0.7),
    authorCap: z.number().int().min(1).max(24).default(2),
    discoveryLimit: z.number().int().min(1).max(24).default(15),
    budget: budgetSchema.default({ recommended: 4, verified: 3, hot: 3, new: 2, underexposed: 3 }),
  })
  .strict();

/** Invalid operator configuration fails the batch instead of silently changing scoring. */
function recommendationPolicy(raw?: string) {
  return policySchema.parse(raw ? JSON.parse(raw) : {});
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STALE_BUILD_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;

const DAY_MS = 86_400_000;

interface CandidateRow {
  project_id: string;
  project_version_id: string;
  author_id: string;
  project_type: string;
  published_at: string | null;
  updated_at: string;
  total_downloads: number;
  total_likes: number;
  downloads: number;
  likes_delta: number;
  previous_downloads: number;
}

interface EndorsementRow {
  id: string;
  project_id: string;
  project_version_id: string;
  curator_id: string;
  comment: string;
  updated_at: string;
  curator_name: string;
  curator_avatar: string | null;
  curator_role: "member" | "reviewer" | "owner";
  is_featured_creator: number;
  expires_at: string | null;
}

function endorsementTier(
  row: Pick<EndorsementRow, "curator_role" | "is_featured_creator">,
): RecommendationMetadata["tier"] {
  if (row.curator_role === "reviewer" || row.curator_role === "owner") return "editorial";
  if (row.is_featured_creator) return "creator";
  return "player";
}

function isActiveEditorial(row: Pick<EndorsementRow, "curator_role" | "expires_at">, now: number): boolean {
  if ((row.curator_role !== "reviewer" && row.curator_role !== "owner") || !row.expires_at) return false;
  const expiresAtMs = Date.parse(row.expires_at);
  return Number.isFinite(expiresAtMs) && expiresAtMs > now;
}

function endorsementSortRank(row: EndorsementRow, now: number): number {
  if (row.curator_role === "reviewer" || row.curator_role === "owner") {
    return isActiveEditorial(row, now) ? 0 : 1;
  }
  if (row.is_featured_creator) return 2;
  return 3;
}

function endorsementAttributionWeight(row: EndorsementRow, now: number): number {
  const roleWeight =
    row.curator_role === "reviewer" || row.curator_role === "owner" ? 3 : row.is_featured_creator ? 2 : 1;
  const createdMs = Date.parse(row.updated_at);
  const ageDays = Number.isFinite(createdMs) ? Math.max(0, (now - createdMs) / DAY_MS) : Number.POSITIVE_INFINITY;
  if (!Number.isFinite(ageDays)) return 0;
  return roleWeight * Math.exp(-ageDays / 45);
}

async function endorsementSnapshot(db: D1Database, now: number, projectIds: readonly string[]) {
  if (projectIds.length === 0) return new Map<string, EndorsementRow[]>();
  const rows = await db
    .prepare(`SELECT rec.id,rec.project_id,rec.project_version_id,rec.curator_id,rec.comment,rec.created_at AS updated_at,
    COALESCE(u.global_name,u.username) AS curator_name,u.avatar AS curator_avatar,
    u.role AS curator_role,u.is_featured_creator,rec.expires_at
    FROM recommendations rec JOIN users u ON u.id=rec.curator_id
    JOIN projects p ON p.id=rec.project_id AND p.published_version_id=rec.project_version_id
    WHERE p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL AND rec.curator_id<>p.author_id AND rec.created_at>=?
        AND rec.project_id IN (SELECT value FROM json_each(?))
    ORDER BY rec.created_at DESC, rec.id ASC LIMIT 50001`)
    .bind(new Date(now - 90 * DAY_MS).toISOString(), JSON.stringify(projectIds))
    .all<EndorsementRow>();
  if (rows.results.length > 50000) throw new Error("Recommendation endorsement snapshot exceeds 50000 rows");
  const byProject = new Map<string, EndorsementRow[]>();
  for (const row of rows.results) {
    if (row.comment.trim().length === 0) continue;
    const group = byProject.get(row.project_id) ?? [];
    group.push(row);
    byProject.set(row.project_id, group);
  }
  for (const group of byProject.values()) {
    group.sort((left, right) => {
      const rankDiff = endorsementSortRank(left, now) - endorsementSortRank(right, now);
      if (rankDiff !== 0) return rankDiff;
      if (left.updated_at !== right.updated_at) return left.updated_at > right.updated_at ? -1 : 1;
      return left.id.localeCompare(right.id);
    });
  }
  return byProject;
}

async function candidateSnapshot(db: D1Database, start: string, end: string, previous: string) {
  const rows = await db
    .prepare(`SELECT candidate.*,
    COALESCE(SUM(CASE WHEN m.day_key >= ? THEN m.downloads ELSE 0 END),0) AS downloads,
    COALESCE(SUM(CASE WHEN m.day_key >= ? THEN m.likes_delta ELSE 0 END),0) AS likes_delta,
    COALESCE(SUM(CASE WHEN m.day_key < ? THEN m.downloads ELSE 0 END),0) AS previous_downloads
    FROM (
      SELECT p.id AS project_id,p.published_version_id AS project_version_id,
      p.author_id,r.project_type,p.published_at,r.created_at AS updated_at,
      p.downloads_count AS total_downloads,p.likes_count AS total_likes
      FROM projects p JOIN project_versions r ON r.id=p.published_version_id AND r.project_id=p.id
      WHERE p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL
      ORDER BY COALESCE(p.published_at, '') DESC, p.id DESC LIMIT ?
    ) candidate
    LEFT JOIN project_metrics_daily m ON m.project_id=candidate.project_id AND m.day_key>=? AND m.day_key<?
    GROUP BY candidate.project_id ORDER BY candidate.project_id`)
    .bind(start, start, start, MAX_RECOMMENDATION_CANDIDATES, previous, end)
    .all<CandidateRow>();
  return rows.results.map(
    (row): RecommendationCandidate => ({
      projectId: row.project_id,
      projectVersionId: row.project_version_id,
      authorId: row.author_id,
      projectType: row.project_type,
      publishedAt: row.published_at ?? "",
      updatedAt: row.updated_at,
      totalDownloads: row.total_downloads,
      totalLikes: row.total_likes,
      downloads: row.downloads,
      likesDelta: row.likes_delta,
      previousDownloads: row.previous_downloads,
      estimatedOpportunity: null,
      endorsements: [],
    }),
  );
}

export async function buildRecommendationBatch(
  db: D1Database,
  referenceTime: Date | number,
  configuration: string | undefined,
  slot: { start: number; end: number },
  trafficProfile: TrafficProfile,
): Promise<void> {
  const policy = recommendationPolicy(configuration);
  const reference = new Date(referenceTime);
  const referenceIso = reference.toISOString();
  const scheduledAt = new Date(slot.start).toISOString();
  const displayEnd = new Date(slot.end).toISOString();
  const today = new Date(`${referenceIso.slice(0, 10)}T00:00:00.000Z`).getTime();
  const days = 7;
  const start = new Date(today - (days - 1) * DAY_MS).toISOString();
  const end = new Date(today + DAY_MS).toISOString();
  const changeStart = new Date(today - (30 - 1) * DAY_MS).toISOString();
  const previous = new Date(Date.parse(start) - days * DAY_MS).toISOString();
  const batchId = crypto.randomUUID();
  const admitted = await db
    .prepare(`INSERT INTO recommendation_batches(id,kind,status,scheduled_at,display_start_at,display_end_at,source_start_at,source_end_at,started_at)
    SELECT ?,'discovery','building',?,?,?,?,?,? WHERE
      (SELECT COUNT(*) FROM recommendation_batches WHERE kind='discovery' AND scheduled_at=?)<3
      AND NOT EXISTS(SELECT 1 FROM recommendation_batches WHERE kind='discovery' AND scheduled_at=? AND status IN ('building','complete'))`)
    .bind(batchId, scheduledAt, scheduledAt, displayEnd, start, end, new Date().toISOString(), scheduledAt, scheduledAt)
    .run();
  if (!admitted.meta.changes) return;
  try {
    const candidates = await candidateSnapshot(db, start.slice(0, 10), end.slice(0, 10), previous.slice(0, 10));
    const projectIds = candidates.map((candidate) => candidate.projectId);
    const opportunities = await loadEstimatedOpportunities(db, projectIds, {
      start: Date.parse(start),
      end: reference.getTime(),
    });
    const changeRows = await db
      .prepare(
        `SELECT project_version_id,changed_entries,total_entries,reported_at FROM project_change_signals
        WHERE reported_at>=? AND reported_at<? AND project_version_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(changeStart, end, JSON.stringify(candidates.map((candidate) => candidate.projectVersionId)))
      .all<{ project_version_id: string; changed_entries: number; total_entries: number; reported_at: string }>();
    const changes = new Map(changeRows.results.map((row) => [row.project_version_id, row]));
    for (const candidate of candidates) {
      candidate.estimatedOpportunity = opportunities.get(candidate.projectId) ?? null;
      const change = changes.get(candidate.projectVersionId);
      candidate.contentChange = change
        ? {
            changedEntries: change.changed_entries,
            totalEntries: change.total_entries,
            reportedAt: change.reported_at,
          }
        : null;
    }
    const endorsements = await endorsementSnapshot(db, reference.getTime(), projectIds);
    for (const candidate of candidates)
      candidate.endorsements = (endorsements.get(candidate.projectId) ?? []).map((row) => ({
        userId: row.curator_id,
        projectVersionId: row.project_version_id,
        updatedAt: row.updated_at,
        curatorRole: row.curator_role,
        isFeaturedCreator: Boolean(row.is_featured_creator),
        expiresAt: row.expires_at,
      }));
    const selected = selectRecommendations(candidates, {
      now: reference.getTime(),
      random: Math.random,
      limit: policy.discoveryLimit,
      authorCap: policy.authorCap,
      temperature: policy.temperature,
      budget: policy.budget,
    });
    const result = recommendationBatchResultSchema.parse({
      schemaVersion: 1,
      scoringVersion: "five-pool-v2",
      items: selected.map((item) => {
        const rows = endorsements.get(item.projectId) ?? [];
        const weights = rows.map((row) => endorsementAttributionWeight(row, reference.getTime()));
        const totalWeight = weights.reduce((sum, w) => sum + w, 0);
        return {
          project_id: item.projectId,
          project_version_id: item.projectVersionId,
          pool: item.pool,
          rank: item.rank,
          score: item.score,
          contributions: item.contributions,
          recommendations: rows.map((row, idx) => ({
            id: row.id,
            user_id: row.curator_id,
            comment: row.comment,
            contribution: totalWeight > 0 ? (item.contributions.endorsements * weights[idx]!) / totalWeight : 0,
          })),
        };
      }),
    });
    const completedAt = new Date().toISOString();
    if (Date.parse(completedAt) >= slot.end) throw new Error("Recommendation slot expired before activation");
    // This is the effective display start, not a claim that any impression occurred.
    // A prebuilt result becomes eligible at the boundary; a late result starts on completion.
    const activatedAt = new Date(Math.max(Date.parse(completedAt), slot.start)).toISOString();
    // Reconcile the scored snapshot with the live versions inside the activation
    // transaction. An item rejected here never had an exposure interval, so it
    // must not appear in the result without evidence (which means unknown).
    await db.batch([
      db
        .prepare(`UPDATE recommendation_batches SET status='complete',result=(
          SELECT json_set(?1,'$.items',json_group_array(json_set(candidate,'$.rank',rank) ORDER BY rank))
          FROM (
            SELECT item.value AS candidate, ROW_NUMBER() OVER (ORDER BY item.key) AS rank
            FROM json_each(?1,'$.items') item JOIN projects p ON p.id=json_extract(item.value,'$.project_id')
            WHERE p.published_version_id=json_extract(item.value,'$.project_version_id')
              AND p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL
          )
        ),error=NULL WHERE id=?2 AND status='building'`)
        .bind(JSON.stringify(result), batchId),
      db
        .prepare(`INSERT INTO recommendation_batch_activations(batch_id,hourly_mean,activated_at)
          SELECT id,?,? FROM recommendation_batches WHERE id=? AND status='complete'`)
        .bind(JSON.stringify(trafficProfile.hourlyMean), activatedAt, batchId),
      db
        .prepare(`INSERT INTO recommendation_batch_eligibility(batch_id,project_id,project_version_id)
          SELECT a.batch_id,json_extract(item.value,'$.project_id'),json_extract(item.value,'$.project_version_id')
          FROM recommendation_batch_activations a JOIN recommendation_batches b ON b.id=a.batch_id,
            json_each(b.result,'$.items') item
          WHERE a.batch_id=?`)
        .bind(batchId),
      discoveryFeaturedNotificationsStatement(db, batchId, activatedAt),
    ]);
  } catch (error) {
    await db
      .prepare("UPDATE recommendation_batches SET status='failed',error=? WHERE id=? AND status='building'")
      .bind(error instanceof Error ? error.message : String(error), batchId)
      .run();
    throw error;
  }
}

export async function readRecommendationBatch(db: D1Database, now = Date.now(), publicAssetsBaseUrl?: string) {
  const iso = new Date(now).toISOString();
  const row = await db
    .prepare(`SELECT b.id,b.scheduled_at,b.display_start_at,b.display_end_at,b.result FROM recommendation_batch_activations a
    JOIN recommendation_batches b ON b.id=a.batch_id
    WHERE a.batch_id=(SELECT a2.batch_id FROM recommendation_batch_activations a2
      WHERE a2.activated_at<=? ORDER BY a2.activated_at DESC,a2.rowid DESC LIMIT 1)
      AND (a.ended_at IS NULL OR a.ended_at>?) AND b.status='complete'
      AND b.display_start_at<=? AND b.display_end_at>?`)
    .bind(iso, iso, iso, iso)
    .first<{ id: string; scheduled_at: string; display_start_at: string; display_end_at: string; result: string }>();
  if (!row) return null;
  const result: RecommendationBatchResult = recommendationBatchResultSchema.parse(JSON.parse(row.result));
  const eligible = await db
    .prepare(`SELECT project_id,project_version_id FROM recommendation_batch_eligibility
    WHERE batch_id=? AND (ended_at IS NULL OR ended_at>?)`)
    .bind(row.id, iso)
    .all<{ project_id: string; project_version_id: string }>();
  const eligibleVersions = new Map(eligible.results.map((item) => [item.project_id, item.project_version_id]));
  const projects = await getPublishedProjectsByIds(
    db,
    result.items.map((item) => item.project_id),
    publicAssetsBaseUrl,
  );
  const currentEndorsements = await endorsementSnapshot(
    db,
    now,
    result.items.map((item) => item.project_id),
  );
  return {
    batchId: row.id,
    scheduledAt: row.scheduled_at,
    displayStartAt: row.display_start_at,
    displayEndAt: row.display_end_at,
    items: result.items.flatMap((item) => {
      const project = projects.get(item.project_id);
      if (
        !project ||
        project.archivedAt ||
        project.publishedVersionId !== item.project_version_id ||
        eligibleVersions.get(item.project_id) !== item.project_version_id
      )
        return [];
      const recommendations = (currentEndorsements.get(item.project_id) ?? []).flatMap(
        (rec): RecommendationMetadata[] =>
          rec.project_version_id === item.project_version_id && rec.comment.trim()
            ? [
                {
                  id: rec.id,
                  curator: {
                    id: rec.curator_id,
                    name: rec.curator_name,
                    avatarUrl: discordAvatarUrl(rec.curator_id, rec.curator_avatar),
                  },
                  comment: rec.comment,
                  projectVersionId: rec.project_version_id,
                  tier: endorsementTier(rec),
                  expiresAt: rec.expires_at,
                },
              ]
            : [],
      );
      return [{ ...item, project, recommendations }];
    }),
  };
}

export async function observeCleanupCandidates(db: D1Database, referenceTime: number) {
  const now = new Date(referenceTime).toISOString();
  const row = await db
    .prepare(`SELECT
    (SELECT COUNT(*) FROM projects WHERE deleted_at IS NOT NULL) AS soft_deleted_projects,
    (SELECT COUNT(*) FROM sessions WHERE expires_at < ? OR revoked_at IS NOT NULL) AS expired_sessions,
    (SELECT COUNT(*) FROM oauth_flows WHERE expires_at < ? OR consumed_at IS NOT NULL) AS completed_flows,
    (SELECT COUNT(*) FROM assets a LEFT JOIN projects p ON p.id = a.project_id WHERE p.id IS NULL) AS orphan_asset_rows,
    (SELECT MIN(submitted_at) FROM submissions WHERE status IN ('pending', 'checking')) AS oldest_pending_at`)
    .bind(now, now)
    .first<{
      soft_deleted_projects: number;
      expired_sessions: number;
      completed_flows: number;
      orphan_asset_rows: number;
      oldest_pending_at: string | null;
    }>();
  return {
    observedAt: now,
    retentionPolicy: "undecided" as const,
    softDeletedProjects: row?.soft_deleted_projects ?? 0,
    expiredSessions: row?.expired_sessions ?? 0,
    completedFlows: row?.completed_flows ?? 0,
    orphanAssetRows: row?.orphan_asset_rows ?? 0,
    oldestPendingAt: row?.oldest_pending_at ?? null,
  };
}

export async function runRecommendationSchedule(
  db: D1Database,
  timestamp: number,
  trafficProfile: TrafficProfile,
  configuration?: string,
): Promise<void> {
  if (!Number.isFinite(timestamp)) throw new Error("Invalid recommendation schedule time");
  const windows = deriveOpportunityWindows(trafficProfile);
  const dayStart = Math.floor(timestamp / DAY) * DAY;
  const hour = (timestamp - dayStart) / HOUR;
  const window = windows.find((item) => item.startHour <= hour && hour < item.endHour);
  if (!window) throw new Error("Recommendation traffic profile has no current window");
  const slots = [
    { start: dayStart + window.startHour * HOUR, end: dayStart + window.endHour * HOUR },
    (() => {
      const nextStart = dayStart + window.endHour * HOUR;
      const nextWindow = windows.find((item) => item.startHour === window.endHour % 24);
      if (!nextWindow) throw new Error("Recommendation traffic profile has no next window");
      return { start: nextStart, end: nextStart + (nextWindow.endHour - nextWindow.startHour) * HOUR };
    })(),
  ];
  for (const slot of slots) {
    const scheduledAt = new Date(slot.start).toISOString();
    // A slot's scheduled time is not a safe lease: retries can begin long after it.
    await db
      .prepare(`UPDATE recommendation_batches SET status='failed',error='Interrupted batch build'
      WHERE kind='discovery' AND scheduled_at=? AND status='building' AND started_at IS NOT NULL AND started_at<=?`)
      .bind(scheduledAt, new Date(Date.now() - STALE_BUILD_MS).toISOString())
      .run();
    const attempts = await db
      .prepare(`SELECT COUNT(*) AS count, MAX(CASE WHEN status='complete' THEN 1 ELSE 0 END) AS complete
      FROM recommendation_batches WHERE kind='discovery' AND scheduled_at=?`)
      .bind(scheduledAt)
      .first<{ count: number; complete: number | null }>();
    if ((attempts?.count ?? 0) >= MAX_ATTEMPTS || attempts?.complete) continue;
    await buildRecommendationBatch(db, timestamp, configuration, slot, trafficProfile);
  }
}
