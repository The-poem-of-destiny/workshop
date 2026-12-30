import bundleManifest from "@workshop/content/bundle-manifest";
import {
  authorTokenEstimateSchema,
  projectEntryIndexDocumentSchema,
  regexKeysSchema,
  type Session,
  type SubmitProject,
  serializeAuditDetail,
  worldbookTokenEstimateSchema,
} from "@workshop/contracts";
import {
  extractProjectEntries,
  invalidTokenPeakField,
  matchRegexKeys,
  mergeWorldbookEntryTokenEstimates,
  type ProjectEntryKind,
  type RegexRuleFingerprint,
  regexIdentityName,
  serializeRegexBehavior,
  validateProjectContentPresence,
} from "@workshop/domain";
import type { PrevalidatedContent } from "../data/contracts.js";
import { getWorkingVersion, parseAuthorTokenEstimateForSummary, type WorkingVersionRow } from "./authoring-model.js";
import { sha256Hex } from "./authoring-versions.js";
import { parseStoredJson } from "./stored-json.js";

const REVIEW_CHECKER_VERSION = bundleManifest.revision;

// Entries supplied after upload have no totals. Use the already validated book without another R2 read.
function completeAuthorEstimate(current: WorkingVersionRow, rows: PrevalidatedContent["tokenEntries"]) {
  const stored = current.version_author_token_estimate;
  if (!stored || !rows?.length || !current.working_version_id) return stored;
  const author = parseAuthorTokenEstimateForSummary(stored, {
    table: "project_versions",
    column: "author_token_estimate",
    rowId: current.working_version_id,
    versionId: current.working_version_id,
  });
  if (!author?.entries || (author.constant && author.peak)) return stored;
  const merged = mergeWorldbookEntryTokenEstimates(rows, author.entries);
  if (!merged.annotatedCount) return stored;
  const completed = authorTokenEstimateSchema.safeParse({
    ...author,
    constant: author.constant ?? (merged.constantDynamic ? undefined : merged.constant),
    peak: author.peak ?? (merged.peakDynamic ? undefined : merged.peak),
  });
  return completed.success && !invalidTokenPeakField(completed.data, author) ? JSON.stringify(completed.data) : stored;
}

export type SubmitVersionResult =
  | {
      ok: true;
      submissionId: string;
      status: "pending" | "checking";
      checkStatus: "queued" | "needs_human";
      rowVersion: number;
    }
  | { ok: false; code: "not_found" | "invalid_content" | "conflict"; message: string };

interface VersionAssetRow {
  kind: string;
  r2_key: string;
  sha256: string;
}

function assetSnapshotCondition(versionId: string, assets: readonly VersionAssetRow[]) {
  if (assets.length === 0) {
    return {
      sql: "(SELECT COUNT(*) FROM assets WHERE version_id = ?) = 0",
      bindings: [versionId],
    };
  }
  return {
    sql: `(SELECT COUNT(*) FROM assets WHERE version_id = ?) = ?
      AND NOT EXISTS (
        SELECT 1 FROM assets
        WHERE version_id = ? AND NOT (${assets.map(() => "(kind = ? AND r2_key = ? AND sha256 = ?)").join(" OR ")})
      )`,
    bindings: [
      versionId,
      assets.length,
      versionId,
      ...assets.flatMap((asset) => [asset.kind, asset.r2_key, asset.sha256]),
    ],
  };
}

function validateSubmissionContent(assets: readonly VersionAssetRow[], prevalidated: PrevalidatedContent) {
  const presence: Record<ProjectEntryKind, boolean> = { worldbook: false, regex: false, start: false };
  const counts: Record<ProjectEntryKind, number> = { worldbook: 0, regex: 0, start: 0 };
  let validationError = prevalidated.error;
  for (const kind of ["worldbook", "regex", "start"] as const) {
    const asset = assets.find((item) => item.kind === kind);
    if (
      Boolean(asset) !== Boolean(prevalidated.presence[kind]) ||
      (asset && prevalidated.hashes[kind] !== asset.sha256)
    ) {
      validationError = "内容在检查期间发生变化，请重新提交";
      break;
    }
    presence[kind] = Boolean(prevalidated.presence[kind]) && (prevalidated.counts[kind] ?? 0) > 0;
    counts[kind] = prevalidated.counts[kind] ?? 0;
  }
  if (!validationError) {
    const policy = validateProjectContentPresence(presence);
    if (!policy.valid) validationError = policy.error;
  }
  if (!validationError) {
    for (const kind of ["worldbook", "regex", "start"] as const) {
      if (prevalidated.entries.filter((entry) => entry.kind === kind).length !== counts[kind]) {
        validationError = "项目文件在建立索引时发生变化，请重新提交";
        break;
      }
    }
  }
  return { counts, validationError };
}

async function freezeRegexKeys(
  db: D1Database,
  r2: R2Bucket,
  projectId: string,
  baseVersionId: string | null,
  sha256: string,
  current: RegexRuleFingerprint[],
  projectTitle: string,
): Promise<string[] | null> {
  const freshKey = () => crypto.randomUUID().replaceAll("-", "");
  if (!baseVersionId) return current.map(freshKey);
  const base = await db
    .prepare(`SELECT v.regex_keys, v.regex_count, v.title, a.r2_key, a.sha256
      FROM project_versions v LEFT JOIN assets a ON a.version_id = v.id AND a.project_id = v.project_id AND a.kind = 'regex'
      WHERE v.project_id = ? AND v.id = ?`)
    .bind(projectId, baseVersionId)
    .first<{
      regex_keys: string | null;
      regex_count: number;
      title: string;
      r2_key: string | null;
      sha256: string | null;
    }>();
  if (!base) return null;
  if (base.regex_keys === null) return current.map(freshKey);
  if (!base.r2_key || !base.sha256) return null;
  const previous = parseStoredJson(base.regex_keys, regexKeysSchema, {
    table: "project_versions",
    column: "regex_keys",
    rowId: baseVersionId,
    versionId: baseVersionId,
  });
  if (previous.length !== base.regex_count) return null;
  if (base.sha256 === sha256) return previous.length === current.length ? previous : null;

  // The public entry index does not store regex behavior hashes. Compare
  // against the immutable published file instead of reusing a partial match.
  const bytes = await (await r2.get(base.r2_key))?.arrayBuffer();
  if (!bytes || (await sha256Hex(bytes)) !== base.sha256) return null;
  const entries = extractProjectEntries(JSON.parse(new TextDecoder().decode(bytes)), "regex");
  if (entries.length !== previous.length) return null;
  const before: RegexRuleFingerprint[] = [];
  for (const { entry } of entries) {
    before.push({
      name:
        typeof entry.scriptName === "string" && entry.scriptName.trim()
          ? regexIdentityName(entry.scriptName, { projectTitle: base.title })
          : "",
      behavior: await sha256Hex(new TextEncoder().encode(serializeRegexBehavior(entry)).buffer),
    });
  }
  const next = current.map(({ name, behavior }) => ({
    name: regexIdentityName(name, { projectTitle }, base.title),
    behavior,
  }));
  return matchRegexKeys(next, before, previous).map((key) => key ?? freshKey());
}

export async function submitVersion(
  db: D1Database,
  session: Session,
  projectId: string,
  versionId: string,
  expectedVersion: number,
  basePublishedVersionId: string | null,
  input: SubmitProject,
  prevalidated: PrevalidatedContent,
  r2: R2Bucket,
): Promise<SubmitVersionResult> {
  const current = await getWorkingVersion(db, projectId, session);
  if (!current || current.working_version_id !== versionId) {
    return { ok: false, code: "not_found", message: "Working revision not found" };
  }
  if (
    current.row_version !== expectedVersion ||
    current.published_version_id !== basePublishedVersionId ||
    current.working_version_frozen
  ) {
    return { ok: false, code: "conflict", message: "Revision is no longer editable" };
  }

  const assets = await db
    .prepare("SELECT kind, r2_key, sha256 FROM assets WHERE version_id = ? ORDER BY kind")
    .bind(versionId)
    .all<VersionAssetRow>();
  const { counts, validationError } = validateSubmissionContent(assets.results, prevalidated);
  if (validationError) return { ok: false, code: "invalid_content", message: validationError };
  const entries = prevalidated.entries;
  const parsedIndex = projectEntryIndexDocumentSchema.safeParse({ schemaVersion: 1, entries });
  if (!parsedIndex.success)
    return { ok: false, code: "invalid_content", message: "Entry index is invalid or exceeds 512000 bytes" };
  const index = JSON.stringify(parsedIndex.data);
  let regexKeys: string | null = null;
  if (counts.regex) {
    const hashes = prevalidated.regexBehaviorHashes;
    const names = prevalidated.regexScriptNames;
    if (
      !hashes ||
      hashes.length !== counts.regex ||
      hashes.some((hash) => !/^[a-f0-9]{64}$/.test(hash)) ||
      !names ||
      names.length !== counts.regex ||
      names.some((name) => typeof name !== "string" || !name.trim())
    ) {
      return { ok: false, code: "invalid_content", message: "正则校验结果不完整，请重新提交" };
    }
    const rules = hashes.map((behavior, index) => ({ name: names[index]!, behavior }));
    const keys = await freezeRegexKeys(
      db,
      r2,
      projectId,
      basePublishedVersionId,
      prevalidated.hashes.regex!,
      rules,
      current.version_title,
    );
    const parsedKeys = regexKeysSchema.safeParse(keys);
    if (!parsedKeys.success || parsedKeys.data.length !== counts.regex) {
      return { ok: false, code: "invalid_content", message: "无法核对上一版正则，请稍后再试" };
    }
    regexKeys = JSON.stringify(parsedKeys.data);
  }
  const parsedTokenEstimate =
    prevalidated.tokenEstimate != null ? worldbookTokenEstimateSchema.safeParse(prevalidated.tokenEstimate) : null;
  if (parsedTokenEstimate && !parsedTokenEstimate.success) {
    return { ok: false, code: "invalid_content", message: "Token estimate payload is invalid" };
  }
  const tokenEstimate = parsedTokenEstimate ? JSON.stringify(parsedTokenEstimate.data) : null;

  const manifest = assets.results.map((asset) => `${asset.kind}:${asset.sha256}`).join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(manifest));
  const manifestHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const submissionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const clientGate = input.gate ?? "missing";
  const checkStatus =
    clientGate === "pass" || clientGate === "warn" || (clientGate === "block" && basePublishedVersionId !== null)
      ? "queued"
      : "needs_human";
  const submissionStatus = checkStatus === "queued" ? "checking" : "pending";
  const snapshot = assetSnapshotCondition(versionId, assets.results);
  const statements: D1PreparedStatement[] = [
    // This marker row is deliberately non-queueable. Every later mutation
    // depends on its unique ID, so a failed CAS cannot write side effects.
    db
      .prepare(`INSERT INTO submissions
        (id, project_id, version_id, status, submitted_by, submitted_at, base_published_version_id)
      SELECT ?, p.id, ?, 'superseded', ?, ?, ?
      FROM projects p
      JOIN project_versions r ON r.id = ? AND r.project_id = p.id
      WHERE p.id = ? AND p.deleted_at IS NULL AND p.archived_at IS NULL AND p.working_version_id = ? AND p.row_version = ?
        AND (p.published_version_id IS NULL OR p.visibility = 'public')
        AND p.published_version_id IS ?
        AND (p.published_version_id IS NULL OR p.published_version_id <> p.working_version_id)
        AND (p.author_id = ? OR ? = 'owner')
        AND NOT EXISTS (SELECT 1 FROM submissions WHERE version_id = ?)
        AND ${snapshot.sql}`)
      .bind(
        submissionId,
        versionId,
        session.userId,
        now,
        basePublishedVersionId,
        versionId,
        projectId,
        versionId,
        expectedVersion,
        basePublishedVersionId,
        session.userId,
        session.role,
        versionId,
        ...snapshot.bindings,
      ),
    db
      .prepare(`INSERT INTO automated_reviews(submission_id,status,client_gate,client_checker_version,checker_version)
      SELECT id,?,?,?,? FROM submissions WHERE id = ? AND status = 'superseded'`)
      .bind(checkStatus, clientGate, input.checkerVersion ?? null, REVIEW_CHECKER_VERSION, submissionId),
    db
      .prepare(`UPDATE project_versions
        SET manifest_hash = ?, worldbook_count = ?, regex_count = ?, start_count = ?, entry_index = ?, regex_keys = ?, token_estimate = ?, author_token_estimate = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM submissions WHERE id = ? AND status = 'superseded')`)
      .bind(
        manifestHash,
        counts.worldbook,
        counts.regex,
        counts.start,
        index,
        regexKeys,
        tokenEstimate,
        completeAuthorEstimate(current, prevalidated.tokenEntries),
        versionId,
        submissionId,
      ),
  ];
  statements.push(
    db
      .prepare(`UPDATE automated_reviews
        SET status = CASE WHEN status IN ('queued', 'running') THEN 'failed' ELSE status END,
            lease_until = NULL,
            lease_token = NULL,
            error = CASE WHEN status IN ('queued', 'running') THEN COALESCE(error, '已被新投稿替代') ELSE error END
        WHERE submission_id IN (
          SELECT id FROM submissions WHERE project_id = ? AND id <> ? AND status IN ('pending', 'checking')
        ) AND EXISTS (SELECT 1 FROM submissions WHERE id = ? AND status = 'superseded')`)
      .bind(projectId, submissionId, submissionId),
    db
      .prepare(`UPDATE submissions SET status = 'superseded', resolved_at = ?
        WHERE project_id = ? AND id <> ? AND status IN ('pending', 'checking')
          AND EXISTS (SELECT 1 FROM submissions WHERE id = ? AND status = 'superseded')`)
      .bind(now, projectId, submissionId, submissionId),
    db
      .prepare(`UPDATE submissions SET status = ?, resolved_at = NULL
        WHERE id = ? AND status = 'superseded'`)
      .bind(submissionStatus, submissionId),
    db
      .prepare(`UPDATE projects SET row_version = row_version + 1, updated_at = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM submissions WHERE id = ? AND status = ?)`)
      .bind(now, projectId, submissionId, submissionStatus),
  );
  const results = await db.batch(statements);
  if ((results.at(-1)?.meta.changes ?? 0) === 0) {
    return { ok: false, code: "conflict", message: "Revision changed while submitting" };
  }
  return { ok: true, submissionId, status: submissionStatus, checkStatus, rowVersion: expectedVersion + 1 };
}

export async function withdrawSubmission(
  db: D1Database,
  session: Session,
  projectId: string,
  submissionId: string,
  expectedVersion: number,
): Promise<{ rowVersion: number; submissionId: string; status: "superseded"; withdrawnAt: string } | null> {
  const now = new Date().toISOString();
  const results = await db.batch([
    db
      .prepare(`UPDATE submissions
      SET status = 'superseded', resolved_at = ?, withdrawn_at = ?, withdrawn_by = ?
      WHERE id = ? AND project_id = ? AND status IN ('pending', 'checking')
        AND EXISTS (SELECT 1 FROM projects p WHERE p.id = submissions.project_id
          AND p.deleted_at IS NULL AND p.row_version = ?
          AND (p.author_id = ? OR ? = 'owner'))`)
      .bind(now, now, session.userId, submissionId, projectId, expectedVersion, session.userId, session.role),
    db
      .prepare(`UPDATE projects SET row_version = row_version + 1
      WHERE id = ? AND changes() = 1`)
      .bind(projectId),
    db
      .prepare(`INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'submission.withdraw', 'submission', ?, ?, ?, ? WHERE changes() = 1`)
      .bind(
        crypto.randomUUID(),
        submissionId,
        session.userId,
        serializeAuditDetail("submission.withdraw", { projectId }),
        now,
      ),
    db
      .prepare(`UPDATE automated_reviews
      SET status = CASE WHEN status IN ('queued', 'running') THEN 'failed' ELSE status END,
          lease_until = NULL,
          lease_token = NULL,
          error = CASE WHEN status IN ('queued', 'running') THEN COALESCE(error, '作者已撤回投稿') ELSE error END
      WHERE submission_id = ?
        AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = ? AND s.status = 'superseded' AND s.withdrawn_at = ?)`)
      .bind(submissionId, submissionId, now),
  ]);
  if ((results[0]?.meta.changes ?? 0) === 0) return null;
  return { rowVersion: expectedVersion + 1, submissionId, status: "superseded", withdrawnAt: now };
}
