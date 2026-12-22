import type { ProjectEntryKind } from "@workshop/domain";
import type { RunTarget } from "../data/contracts.js";
import { autoPublishNotificationStatement } from "./notifications.js";

interface ContentAsset {
  kind: ProjectEntryKind;
  r2_key: string;
  sha256: string;
}

interface SubmissionMetadataRow {
  title: string;
  project_type: string;
  summary: string | null;
  changelog: string | null;
  description: string | null;
  requirements: string | null;
  discord_thread_url: string | null;
  variable_usage: string | null;
  version_label: string | null;
  tags: string;
  cover_position_x: number;
  cover_position_y: number;
  cover_zoom: number;
}

interface VersionLinkMetadataRow {
  id: string;
  project_id: string;
  description: string | null;
  requirements: string | null;
  discord_thread_url: string | null;
}

export interface BaselineReviewMeta {
  versionId: string;
  title: string;
  projectType: string;
  variableUsage: string | null;
  assetHashes: Record<ProjectEntryKind, string | null>;
  approvedSubmission: {
    id: string;
    checkerVersion: string | null;
    reportR2Key: string | null;
    reportHash: string | null;
    reportCleanedAt: string | null;
  } | null;
}

const LEASE_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3;

export async function getContentReviewTarget(db: D1Database, submissionId: string): Promise<RunTarget | null> {
  return db
    .prepare(`SELECT s.id, s.project_id, s.version_id, s.base_published_version_id, s.status,
    a.status AS check_status, a.attempts AS check_attempts, a.lease_token, a.lease_until, a.client_gate, a.checker_version AS checker_version
    FROM submissions s JOIN automated_reviews a ON a.submission_id = s.id WHERE s.id = ?`)
    .bind(submissionId)
    .first<RunTarget>();
}

export async function claimContentReview(db: D1Database, submissionId: string): Promise<string | null> {
  const now = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
  const token = crypto.randomUUID();
  const claimed = await db
    .prepare(`UPDATE automated_reviews
    SET status = 'running', lease_until = ?, lease_token = ?, attempts = attempts + 1, error = NULL
    WHERE submission_id = ? AND status IN ('queued','running')
      AND (status = 'queued' OR lease_until IS NULL OR lease_until < ?) AND attempts < ?
      AND EXISTS(SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status IN ('checking','pending'))`)
    .bind(leaseUntil, token, submissionId, now, MAX_ATTEMPTS)
    .run();
  return claimed.meta.changes !== 0 ? token : null;
}

async function readContentFiles(r2: R2Bucket, assets: ContentAsset[]) {
  const files: { kind: ProjectEntryKind; text: string | null; sha256: string }[] = [];
  for (const asset of assets) {
    const object = await r2.get(asset.r2_key);
    files.push({ kind: asset.kind, text: object ? await object.text() : null, sha256: asset.sha256 });
    if (!object) break;
  }
  return files;
}

export async function loadSubmissionContent(db: D1Database, r2: R2Bucket, versionId: string) {
  const assets = await db
    .prepare(`SELECT kind, r2_key, sha256 FROM assets WHERE version_id = ?
    AND kind IN ('worldbook', 'regex', 'start') ORDER BY kind`)
    .bind(versionId)
    .all<ContentAsset>();
  const files = await readContentFiles(r2, assets.results);
  const metadata = await db
    .prepare(`SELECT title, project_type, summary, changelog, description, requirements, discord_thread_url, variable_usage, version_label, tags,
    cover_position_x, cover_position_y, cover_zoom FROM project_versions WHERE id = ?`)
    .bind(versionId)
    .first<SubmissionMetadataRow>();
  return { files, metadata };
}

export async function loadVersionLinkMetadata(
  db: D1Database,
  versionId: string,
  projectId: string,
): Promise<VersionLinkMetadataRow | null> {
  return db
    .prepare(`SELECT id, project_id, description, requirements, discord_thread_url
      FROM project_versions WHERE id = ? AND project_id = ?`)
    .bind(versionId, projectId)
    .first<VersionLinkMetadataRow>();
}

export async function listBackfillExternalLinksTargets(
  db: D1Database,
  options: { limit: number; projectId?: string; onlyPublished: boolean },
): Promise<{ targets: VersionLinkMetadataRow[]; totalMissing: number }> {
  if (options.projectId) {
    const query = options.onlyPublished
      ? `SELECT r.id, r.project_id, r.description, r.requirements, r.discord_thread_url
         FROM projects p
         JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
         WHERE p.id = ? AND p.deleted_at IS NULL AND r.external_links_summary IS NULL
         LIMIT ?`
      : `SELECT r.id, r.project_id, r.description, r.requirements, r.discord_thread_url
         FROM project_versions r
         WHERE r.project_id = ? AND r.external_links_summary IS NULL
         ORDER BY r.id ASC
         LIMIT ?`;
    const rows = await db.prepare(query).bind(options.projectId, options.limit).all<VersionLinkMetadataRow>();
    const countQuery = options.onlyPublished
      ? `SELECT COUNT(*) AS n FROM projects p
         JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
         WHERE p.id = ? AND p.deleted_at IS NULL AND r.external_links_summary IS NULL`
      : `SELECT COUNT(*) AS n FROM project_versions r
         WHERE r.project_id = ? AND r.external_links_summary IS NULL`;
    const count = await db.prepare(countQuery).bind(options.projectId).first<{ n: number }>();
    return { targets: rows.results, totalMissing: count?.n ?? 0 };
  }
  const query = options.onlyPublished
    ? `SELECT r.id, r.project_id, r.description, r.requirements, r.discord_thread_url
       FROM projects p
       JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
       WHERE p.deleted_at IS NULL AND r.external_links_summary IS NULL
       ORDER BY r.id ASC
       LIMIT ?`
    : `SELECT r.id, r.project_id, r.description, r.requirements, r.discord_thread_url
       FROM project_versions r
       WHERE r.external_links_summary IS NULL
       ORDER BY r.id ASC
       LIMIT ?`;
  const countQuery = options.onlyPublished
    ? `SELECT COUNT(*) AS n FROM projects p
       JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
       WHERE p.deleted_at IS NULL AND r.external_links_summary IS NULL`
    : `SELECT COUNT(*) AS n FROM project_versions r
       WHERE r.external_links_summary IS NULL`;
  const [rows, count] = await db.batch([db.prepare(query).bind(options.limit), db.prepare(countQuery)]);
  return {
    targets: (rows?.results ?? []) as unknown as VersionLinkMetadataRow[],
    totalMissing: (count?.results[0] as { n?: number } | undefined)?.n ?? 0,
  };
}

export async function saveBackfilledExternalLinksSummary(
  db: D1Database,
  versionId: string,
  summaryJson: string,
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE project_versions SET external_links_summary = ? WHERE id = ? AND external_links_summary IS NULL")
    .bind(summaryJson, versionId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function loadVersionContent(db: D1Database, r2: R2Bucket, versionId: string, projectId: string) {
  const assets = await db
    .prepare(`SELECT kind, r2_key, sha256 FROM assets WHERE version_id = ? AND project_id = ?
    AND kind IN ('worldbook', 'regex', 'start') ORDER BY kind`)
    .bind(versionId, projectId)
    .all<ContentAsset>();
  return readContentFiles(r2, assets.results);
}

export async function loadBaselineReviewMeta(
  db: D1Database,
  projectId: string,
  basePublishedVersionId: string,
): Promise<BaselineReviewMeta | null> {
  const [versionRow, assetRows, approvedSubmission] = await Promise.all([
    db
      .prepare(`SELECT id, title, project_type, variable_usage FROM project_versions WHERE id = ? AND project_id = ?`)
      .bind(basePublishedVersionId, projectId)
      .first<{ id: string; title: string; project_type: string; variable_usage: string | null }>(),
    db
      .prepare(`SELECT kind, sha256 FROM assets WHERE version_id = ? AND project_id = ?
      AND kind IN ('worldbook', 'regex', 'start')`)
      .bind(basePublishedVersionId, projectId)
      .all<{ kind: ProjectEntryKind; sha256: string }>(),
    db
      .prepare(`SELECT s.id, ar.checker_version, ar.report_r2_key, ar.report_hash, ar.report_cleaned_at
      FROM submissions s
      JOIN automated_reviews ar ON ar.submission_id = s.id
      WHERE s.project_id = ? AND s.version_id = ? AND s.status = 'approved'
      ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1`)
      .bind(projectId, basePublishedVersionId)
      .first<{
        id: string;
        checker_version: string | null;
        report_r2_key: string | null;
        report_hash: string | null;
        report_cleaned_at: string | null;
      }>(),
  ]);
  if (!versionRow) return null;
  const assetHashes: Record<ProjectEntryKind, string | null> = { worldbook: null, regex: null, start: null };
  for (const row of assetRows.results) {
    assetHashes[row.kind] = row.sha256;
  }
  return {
    versionId: versionRow.id,
    title: versionRow.title,
    projectType: versionRow.project_type,
    variableUsage: versionRow.variable_usage,
    assetHashes,
    approvedSubmission: approvedSubmission
      ? {
          id: approvedSubmission.id,
          checkerVersion: approvedSubmission.checker_version,
          reportR2Key: approvedSubmission.report_r2_key,
          reportHash: approvedSubmission.report_hash,
          reportCleanedAt: approvedSubmission.report_cleaned_at,
        }
      : null,
  };
}

export async function loadBaselineStoredReport(
  r2: R2Bucket,
  key: string | null,
  hash: string | null,
  cleanedAt: string | null,
): Promise<string | null> {
  try {
    return await readFrozenReviewReport(r2, key, hash, cleanedAt);
  } catch {
    return null;
  }
}

export async function recordContentReviewRun(
  db: D1Database,
  r2: R2Bucket,
  submissionId: string,
  leaseToken: string,
  checkerVersion: string,
  route: "block" | "warn" | "pass",
  report: string,
  hash: string,
  durationMs: number,
  checkedAt: string,
  syncedVariableUsage?: string | null,
  externalLinksSummary?: string | null,
): Promise<boolean> {
  const key = `reports/${submissionId}/${hash}.json`;
  await r2.put(key, report, { httpMetadata: { contentType: "application/json" } });
  const updateRun = db
    .prepare(`UPDATE automated_reviews SET checker_version = ?, route_gate = ?, report_r2_key = ?,
    report_hash = ?, report_cleaned_at = NULL, duration_ms = ?, checked_at = ? WHERE submission_id = ? AND status = 'running' AND lease_token = ?
    AND EXISTS(SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status IN ('checking','pending'))`)
    .bind(checkerVersion, route, key, hash, durationMs, checkedAt, submissionId, leaseToken);
  const versionSetClauses: string[] = [];
  const versionBindings: unknown[] = [];
  if (syncedVariableUsage !== undefined) {
    versionSetClauses.push("variable_usage = ?");
    versionBindings.push(syncedVariableUsage);
  }
  if (externalLinksSummary !== undefined) {
    versionSetClauses.push("external_links_summary = ?");
    versionBindings.push(externalLinksSummary);
  }
  if (versionSetClauses.length === 0) {
    const result = await updateRun.run();
    return result.meta.changes !== 0;
  }
  const results = await db.batch([
    updateRun,
    db
      .prepare(`UPDATE project_versions SET ${versionSetClauses.join(", ")}
      WHERE id = (SELECT version_id FROM submissions WHERE id = ? AND status IN ('checking','pending'))
        AND EXISTS(SELECT 1 FROM automated_reviews a WHERE a.submission_id = ? AND a.status = 'running' AND a.lease_token = ?)`)
      .bind(...versionBindings, submissionId, submissionId, leaseToken),
  ]);
  return (results[0]?.meta.changes ?? 0) !== 0;
}

export async function markContentReviewNeedsHuman(
  db: D1Database,
  submissionId: string,
  message: string,
  leaseToken: string | null,
): Promise<void> {
  await db.batch([
    db
      .prepare(`UPDATE automated_reviews SET status = 'needs_human', lease_until = NULL, error = ?
      WHERE submission_id = ? AND lease_token IS ? AND EXISTS(SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status IN ('checking','pending'))`)
      .bind(message, submissionId, leaseToken),
    db
      .prepare(`UPDATE submissions SET status = 'pending' WHERE id = ? AND status IN ('checking','pending')
      AND EXISTS(SELECT 1 FROM automated_reviews a WHERE a.submission_id = submissions.id AND a.status = 'needs_human' AND a.lease_token IS ?)`)
      .bind(submissionId, leaseToken),
  ]);
}

export async function requeueContentReview(
  db: D1Database,
  submissionId: string,
  message: string,
  leaseToken: string,
): Promise<void> {
  await db
    .prepare(`UPDATE automated_reviews SET status = 'queued', lease_until = NULL, error = ?
    WHERE submission_id = ? AND status = 'running' AND lease_token = ?
      AND EXISTS(SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status IN ('checking','pending'))`)
    .bind(message, submissionId, leaseToken)
    .run();
}

export async function autoPublishContentReview(db: D1Database, target: RunTarget, leaseToken: string) {
  const now = new Date().toISOString();
  const results = await db.batch([
    // Publish before resolving the submission. All later writes are
    // conditional on this successful pointer transition.
    db
      .prepare(`
      UPDATE projects
      SET published_version_id = ?, published_at = CASE WHEN published_version_id IS NULL THEN COALESCE(published_at, ?) ELSE published_at END, published_updated_at = ?, published_cover_asset_id = NULL,
          visibility = CASE WHEN published_version_id IS NULL THEN 'public' ELSE visibility END,
          row_version = row_version + 1, updated_at = ?
      FROM submissions s
      JOIN project_versions r ON r.id = s.version_id
      WHERE projects.id = s.project_id
        AND s.id = ? AND s.status = 'checking'
        AND EXISTS(SELECT 1 FROM automated_reviews a WHERE a.submission_id = s.id AND a.status = 'running' AND a.lease_token = ?)
        AND s.version_id = ?
        AND projects.deleted_at IS NULL
        AND (projects.published_version_id IS NULL OR projects.visibility = 'public')
        AND projects.published_version_id IS s.base_published_version_id
        AND projects.published_version_id IS NOT s.version_id
    `)
      .bind(target.version_id, now, now, now, target.id, leaseToken, target.version_id),
    db
      .prepare(`
      UPDATE submissions
      SET status = 'approved', resolved_at = ?, auto_published_at = ?
      WHERE id = ? AND status = 'checking'
        AND EXISTS (SELECT 1 FROM automated_reviews a WHERE a.submission_id = submissions.id AND a.status = 'running' AND a.lease_token = ?)
        AND EXISTS (SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL AND published_version_id = ?)
    `)
      .bind(now, now, target.id, leaseToken, target.project_id, target.version_id),
    db
      .prepare(`UPDATE automated_reviews SET status = 'done',lease_until = NULL,error = NULL
      WHERE submission_id = ? AND lease_token = ? AND EXISTS(SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status = 'approved')`)
      .bind(target.id, leaseToken),
    autoPublishNotificationStatement(db, target.id, now),
  ]);
  if ((results[1]?.meta.changes ?? 0) !== 0) return true;

  // A competing publication or deletion invalidated the captured baseline.
  // Keep that outcome as history instead of retrying a stale publication.
  await db.batch([
    db
      .prepare(`
        UPDATE submissions
        SET status = 'superseded', resolved_at = ?
        WHERE id = ? AND status = 'checking'
          AND EXISTS(SELECT 1 FROM automated_reviews a WHERE a.submission_id = submissions.id AND a.status = 'running' AND a.lease_token = ?)
          AND (
            NOT EXISTS (SELECT 1 FROM projects WHERE id = ?)
            OR EXISTS (
              SELECT 1 FROM projects
              WHERE id = ? AND (
                deleted_at IS NOT NULL OR published_version_id IS NOT ?
                OR (published_version_id IS NOT NULL AND visibility <> 'public')
              )
            )
          )
      `)
      .bind(now, target.id, leaseToken, target.project_id, target.project_id, target.base_published_version_id),
    db
      .prepare(`
        UPDATE automated_reviews
        SET status = 'done', lease_until = NULL, error = NULL
        WHERE submission_id = ? AND lease_token = ?
          AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status = 'superseded')
      `)
      .bind(target.id, leaseToken),
  ]);
  return false;
}

export async function findDueContentSubmissions(db: D1Database, scheduledTime: number): Promise<string[]> {
  const now = new Date(scheduledTime).toISOString();
  await db.batch([
    db
      .prepare(`UPDATE automated_reviews SET status = 'needs_human', lease_until = NULL, lease_token = NULL,
      error = COALESCE(error, '检查超时次数已达上限，转人工审核。')
      WHERE status IN ('queued','running') AND attempts >= ? AND (lease_until IS NULL OR lease_until < ?)
        AND EXISTS(SELECT 1 FROM submissions s WHERE s.id = submission_id AND s.status IN ('checking','pending'))`)
      .bind(MAX_ATTEMPTS, now),
    db.prepare(`UPDATE submissions SET status = 'pending' WHERE status = 'checking'
      AND EXISTS(SELECT 1 FROM automated_reviews a WHERE a.submission_id = submissions.id AND a.status = 'needs_human')`),
  ]);

  const due = await db
    .prepare(`
    SELECT s.id FROM submissions s JOIN automated_reviews a ON a.submission_id = s.id
    WHERE s.status IN ('checking', 'pending')
      AND a.status IN ('queued', 'running')
      AND a.attempts < ?
      AND (a.lease_until IS NULL OR a.lease_until < ?)
    ORDER BY s.submitted_at ASC
    LIMIT 20
  `)
    .bind(MAX_ATTEMPTS, now)
    .all<{ id: string }>();
  return due.results.map((row) => row.id);
}

export async function readFrozenReviewReport(
  r2: R2Bucket,
  key: string | null,
  hash: string | null,
  cleanedAt: string | null,
): Promise<string | null> {
  if (key === null && hash === null && cleanedAt === null) return null;
  if (key === null && hash && cleanedAt && /^[a-f0-9]{64}$/.test(hash)) return null;
  if (!key || !hash || cleanedAt !== null || !/^[a-f0-9]{64}$/.test(hash) || !key.endsWith(`/${hash}.json`)) {
    throw new Error("Invalid frozen review report reference");
  }
  const object = await r2.get(key);
  if (!object) throw new Error(`Frozen review report unavailable: ${key}`);
  const bytes = await object.arrayBuffer();
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (actual !== hash) throw new Error(`Frozen review report hash mismatch: ${key}`);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  JSON.parse(text);
  return text;
}
