import {
  type AuthorTokenEstimateContract,
  authorTokenEstimateSchema,
  type CoverCrop,
  type DeleteProjectEntryResponse,
  type Session,
} from "@workshop/contracts";
import {
  extractProjectEntries,
  extractWorldbookEntryTokenSummaries,
  getProjectEntryKey,
  isProjectRegexEntry,
  knownTokenTotals,
  mergeWorldbookEntryTokenEstimates,
  type ProjectEntryKind,
  removeStartPackEntry,
  validateProjectContentPresence,
} from "@workshop/domain";
import { z } from "zod";
import { getWorkingVersion, parseAuthorTokenEstimate, versionValues } from "./authoring-model.js";
import { addVersion, assetKey, sha256Hex, type VersionAssetInput } from "./authoring-versions.js";

export interface UploadResult {
  kind: "worldbook" | "regex" | "start" | "cover";
  sha256: string;
  bytes: number;
  mime: string;
  r2Key: string;
  rowVersion: number;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
  unmatchedTokenEntries?: number;
  coverCrop?: CoverCrop;
}

type EntryEstimates = NonNullable<AuthorTokenEstimateContract["entries"]>;
type ReconciledEstimate = { estimate: AuthorTokenEstimateContract | null; unmatchedTokenEntries?: number };

async function annotatedWorldbookFingerprints(raw: unknown, entries: EntryEstimates) {
  const fingerprints = new Map<string, string | null>();
  const indexed = Object.keys(entries).some((key) => key.startsWith("index:"));
  const positions = new Map<string, string>();
  const encoder = new TextEncoder();
  for (const { entryKey, entry } of extractProjectEntries(raw, "worldbook")) {
    const positional = indexed && entryKey.startsWith("index:");
    if (!positional && !Object.hasOwn(entries, entryKey)) continue;
    if (fingerprints.has(entryKey)) {
      fingerprints.set(entryKey, null);
      continue;
    }
    // JSON object property order is not part of the entry payload.
    const canonical = JSON.stringify(entry, (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : value,
    );
    const hash = await sha256Hex(encoder.encode(canonical).buffer);
    if (positional) {
      // A replacement gives no evidence which of two identical unkeyed entries survived.
      const earlier = positions.get(hash);
      if (earlier) {
        fingerprints.set(earlier, null);
        fingerprints.set(entryKey, null);
        continue;
      }
      positions.set(hash, entryKey);
    }
    fingerprints.set(entryKey, hash);
  }
  return fingerprints;
}

async function reconcileWorldbookEstimate(
  entries: EntryEstimates,
  before: Awaited<ReturnType<typeof annotatedWorldbookFingerprints>>,
  next: unknown,
): Promise<AuthorTokenEstimateContract | null> {
  const after = await annotatedWorldbookFingerprints(next, entries);
  const retained = Object.fromEntries(
    Object.entries(entries).filter(([key]) => {
      const previous = before.get(key);
      return previous != null && previous === after.get(key);
    }),
  );
  return mergedWorldbookEstimate(next, retained);
}

function mergedWorldbookEstimate(next: unknown, retained: EntryEstimates): AuthorTokenEstimateContract | null {
  if (Object.keys(retained).length === 0) return null;
  const totals = mergeWorldbookEntryTokenEstimates(extractWorldbookEntryTokenSummaries(next), retained);
  const merged = authorTokenEstimateSchema.safeParse({
    schemaVersion: 1,
    ...knownTokenTotals(totals),
    entries: retained,
  });
  if (merged.success) return merged.data;
  // The existing bounds can exclude a merged total, but must not erase valid individual annotations
  // or emit an invalid/empty estimate object.
  const entriesOnly = authorTokenEstimateSchema.safeParse({ schemaVersion: 1, entries: retained });
  return entriesOnly.success ? entriesOnly.data : null;
}

function estimateAfterDeletion(raw: unknown, removedKey: string, next: unknown, entries: EntryEstimates) {
  // Unlike file replacement, removal preserves the exact order of the remaining occurrences.
  const survivors = extractProjectEntries(raw, "worldbook").filter((row) => row.entryKey !== removedKey);
  const annotations: EntryEstimates = {};
  for (const [index, row] of survivors.entries()) {
    const annotation = entries[row.entryKey];
    if (annotation) annotations[getProjectEntryKey("worldbook", row.entry, index, row.objectKey)] = annotation;
  }
  return mergedWorldbookEstimate(next, annotations);
}

export type DeleteProjectEntryFailureReason =
  "version_conflict" | "frozen" | "not_found" | "ambiguous_key" | "cannot_empty";

export type DeleteProjectEntryResult =
  { ok: true; data: DeleteProjectEntryResponse } | { ok: false; reason: DeleteProjectEntryFailureReason };

type RemoveSerializedEntryResult =
  { ok: true; text: string; entryCount: number } | { ok: false; reason: "not_found" | "ambiguous_key" };

function removeSerializedEntry(raw: unknown, kind: ProjectEntryKind, entryKey: string): RemoveSerializedEntryResult {
  if (kind === "start") {
    try {
      const removed = removeStartPackEntry(raw, entryKey);
      if (!removed.found) return { ok: false, reason: "not_found" };
      return { ok: true, text: removed.serialized, entryCount: removed.remaining };
    } catch {
      return { ok: false, reason: "not_found" };
    }
  }

  const array = z.array(z.record(z.string(), z.unknown())).safeParse(raw);
  if (array.success) {
    const next = array.data.filter((value, index) => getProjectEntryKey(kind, value, index) !== entryKey);
    const removedCount = array.data.length - next.length;
    if (removedCount === 0) return { ok: false, reason: "not_found" };
    if (removedCount > 1) return { ok: false, reason: "ambiguous_key" };
    return { ok: true, text: JSON.stringify(next), entryCount: extractProjectEntries(next, kind).length };
  }

  const container = z
    .object({
      entries: z.union([
        z.array(z.record(z.string(), z.unknown())),
        z.record(z.string(), z.record(z.string(), z.unknown())),
      ]),
    })
    .passthrough()
    .safeParse(raw);
  if (container.success && !(kind === "regex" && isProjectRegexEntry(raw))) {
    if (Array.isArray(container.data.entries)) {
      const next = container.data.entries.filter((value, index) => getProjectEntryKey(kind, value, index) !== entryKey);
      const removedCount = container.data.entries.length - next.length;
      if (removedCount === 0) return { ok: false, reason: "not_found" };
      if (removedCount > 1) return { ok: false, reason: "ambiguous_key" };
      const updated = { ...container.data, entries: next };
      return {
        ok: true,
        text: JSON.stringify(updated),
        entryCount: extractProjectEntries(updated, kind).length,
      };
    }
    const next = { ...container.data.entries };
    let removedCount = 0;
    for (const [key, value] of Object.entries(next)) {
      if (getProjectEntryKey(kind, value, 0, key) !== entryKey) continue;
      delete next[key];
      removedCount += 1;
    }
    if (removedCount === 0) return { ok: false, reason: "not_found" };
    if (removedCount > 1) return { ok: false, reason: "ambiguous_key" };
    const updated = { ...container.data, entries: next };
    return {
      ok: true,
      text: JSON.stringify(updated),
      entryCount: extractProjectEntries(updated, kind).length,
    };
  }

  const single = z.record(z.string(), z.unknown()).safeParse(raw);
  if (!single.success || kind !== "regex" || getProjectEntryKey(kind, single.data, 0) !== entryKey) {
    return { ok: false, reason: "not_found" };
  }
  return { ok: true, text: "[]", entryCount: 0 };
}

export async function deleteProjectEntry(
  db: D1Database,
  r2: R2Bucket,
  session: Session,
  projectId: string,
  versionId: string,
  kind: ProjectEntryKind,
  entryKey: string,
  expectedVersion: number,
): Promise<DeleteProjectEntryResult> {
  const current = await getWorkingVersion(db, projectId, session);
  if (!current || current.row_version !== expectedVersion || current.working_version_id !== versionId) {
    return { ok: false, reason: "version_conflict" };
  }
  if (
    current.working_version_frozen ||
    current.archived_at !== null ||
    (current.published_version_id !== null && current.visibility !== "public")
  ) {
    return { ok: false, reason: "frozen" };
  }
  const asset = await db
    .prepare(`
    SELECT r2_key, mime FROM assets WHERE version_id = ? AND kind = ?
  `)
    .bind(versionId, kind)
    .first<{ r2_key: string; mime: string }>();
  if (!asset) return { ok: false, reason: "not_found" };
  const object = await r2.get(asset.r2_key);
  if (!object) return { ok: false, reason: "not_found" };
  let raw: unknown;
  try {
    raw = JSON.parse(await object.text());
  } catch {
    return { ok: false, reason: "not_found" };
  }
  const removed = removeSerializedEntry(raw, kind, entryKey);
  if (!removed.ok) return { ok: false, reason: removed.reason };

  const sourceCounts = await db
    .prepare("SELECT worldbook_count, regex_count, start_count FROM project_versions WHERE id = ?")
    .bind(versionId)
    .first<{ worldbook_count: number; regex_count: number; start_count: number }>();
  if (!sourceCounts) return { ok: false, reason: "version_conflict" };
  const retained = await db
    .prepare(`
    SELECT kind, r2_key, sha256, bytes, mime FROM assets
    WHERE version_id = ? AND kind <> ?
  `)
    .bind(versionId, kind)
    .all<RetainedAssetRow>();
  const retainedKinds = new Set(retained.results.map((item) => item.kind));
  const nextCounts = {
    worldbook:
      kind === "worldbook" ? removed.entryCount : retainedKinds.has("worldbook") ? sourceCounts.worldbook_count : 0,
    regex: kind === "regex" ? removed.entryCount : retainedKinds.has("regex") ? sourceCounts.regex_count : 0,
    start: kind === "start" ? removed.entryCount : retainedKinds.has("start") ? sourceCounts.start_count : 0,
  };
  if (removed.entryCount === 0) {
    const content = validateProjectContentPresence({
      worldbook: nextCounts.worldbook > 0,
      regex: nextCounts.regex > 0,
      start: nextCounts.start > 0,
    });
    if (!content.valid) return { ok: false, reason: "cannot_empty" };
  }

  const nextVersionId = crypto.randomUUID();
  const assets: VersionAssetInput[] = [];
  for (const retainedAsset of retained.results) {
    // R2 objects are immutable and content-addressed; reuse the same object
    // instead of copying every retained asset into a new revision prefix.
    if (!(await r2.head(retainedAsset.r2_key))) throw new Error(`Retained asset is missing: ${retainedAsset.r2_key}`);
    assets.push({
      kind: retainedAsset.kind,
      r2Key: retainedAsset.r2_key,
      sha256: retainedAsset.sha256,
      bytes: retainedAsset.bytes,
      mime: retainedAsset.mime,
    });
  }
  if (removed.entryCount > 0) {
    const body = new TextEncoder().encode(removed.text).buffer;
    const sha256 = await sha256Hex(body);
    const contentKey = assetKey(projectId, kind, sha256, asset.mime);
    await r2.put(contentKey, body, { httpMetadata: { contentType: asset.mime } });
    assets.push({ kind, r2Key: contentKey, sha256, bytes: body.byteLength, mime: asset.mime });
  }

  const values = versionValues(current, {});
  let authorTokenEstimate: DeleteProjectEntryResponse["authorTokenEstimate"];
  if (kind === "worldbook") {
    authorTokenEstimate = parseAuthorTokenEstimate(values.authorTokenEstimate, {
      table: "project_versions",
      column: "author_token_estimate",
      rowId: versionId,
      versionId,
    });
    if (authorTokenEstimate?.entries && Object.keys(authorTokenEstimate.entries).length > 0) {
      const next: unknown = removed.entryCount > 0 ? JSON.parse(removed.text) : null;
      authorTokenEstimate = estimateAfterDeletion(raw, entryKey, next, authorTokenEstimate.entries);
      values.authorTokenEstimate = authorTokenEstimate ? JSON.stringify(authorTokenEstimate) : null;
    }
  }
  const revision = await addVersion(db, session, current, expectedVersion, values, {
    versionId: nextVersionId,
    counts: nextCounts,
    assets,
  });
  // Failed CAS leaves an immutable orphan; never delete a key another version may share.
  if (!revision) return { ok: false, reason: "version_conflict" };
  return {
    ok: true,
    data: {
      ...revision,
      entryCount: removed.entryCount,
      ...(authorTokenEstimate === undefined ? {} : { authorTokenEstimate }),
    },
  };
}

interface RetainedAssetRow {
  kind: string;
  r2_key: string;
  sha256: string;
  bytes: number;
  mime: string;
}

export async function upsertStreamedAsset(
  db: D1Database,
  r2: R2Bucket,
  projectId: string,
  versionId: string,
  expectedVersion: number,
  kind: UploadResult["kind"],
  sha256: string,
  bytes: number,
  mime: string,
  entryCount: number | undefined,
  copyTo: (key: string, options?: R2PutOptions) => Promise<void>,
  coverCrop?: CoverCrop,
): Promise<UploadResult | null> {
  const worldbook =
    kind === "worldbook"
      ? await db
          .prepare(`SELECT r.author_token_estimate, a.r2_key
          FROM projects p JOIN project_versions r ON r.id = p.working_version_id
          LEFT JOIN assets a ON a.version_id = r.id AND a.kind = 'worldbook'
          WHERE p.id = ? AND p.row_version = ? AND r.id = ?`)
          .bind(projectId, expectedVersion, versionId)
          .first<{ author_token_estimate: string | null; r2_key: string | null }>()
      : undefined;
  if (worldbook === null) return null;

  const r2Key = assetKey(projectId, kind, sha256, mime);
  await copyTo(r2Key, { httpMetadata: { contentType: mime } });
  const estimate = worldbook ? await reconcileUploadedWorldbook(r2, worldbook, versionId, r2Key) : undefined;
  return registerAsset(
    db,
    projectId,
    versionId,
    expectedVersion,
    kind,
    sha256,
    r2Key,
    bytes,
    mime,
    entryCount,
    estimate,
    coverCrop,
  );
}

async function reconcileUploadedWorldbook(
  r2: R2Bucket,
  previous: { author_token_estimate: string | null; r2_key: string | null },
  versionId: string,
  key: string,
): Promise<ReconciledEstimate> {
  const estimate = parseAuthorTokenEstimate(previous.author_token_estimate, {
    table: "project_versions",
    column: "author_token_estimate",
    rowId: versionId,
    versionId,
  });
  if (!estimate?.entries || Object.keys(estimate.entries).length === 0 || previous.r2_key === key) return { estimate };
  // A failed read of a prior book does not make this a first upload.
  const before = previous.r2_key ? await readWorldbookFingerprints(r2, previous.r2_key, estimate.entries) : null;
  if (previous.r2_key && !before) return { estimate: null };
  const nextObject = await r2.get(key);
  if (!nextObject) throw new Error("Validated worldbook upload was not stored");
  const next: unknown = await nextObject.json();
  if (before) return { estimate: await reconcileWorldbookEstimate(estimate.entries, before, next) };

  // A preannotated draft has no prior book to compare. Bind only exact, unambiguous
  // keys to the first book; keep the strict fingerprint rule for replacements.
  const fingerprints = await annotatedWorldbookFingerprints(next, estimate.entries);
  const requested = Object.entries(estimate.entries);
  const retained = requested.filter(([entryKey]) => fingerprints.get(entryKey) != null);
  const unmatchedTokenEntries = requested.length - retained.length;
  if (!unmatchedTokenEntries && (estimate.constant || estimate.peak)) return { estimate };
  return {
    estimate: mergedWorldbookEstimate(next, Object.fromEntries(retained)),
    ...(unmatchedTokenEntries ? { unmatchedTokenEntries } : {}),
  };
}

async function readWorldbookFingerprints(r2: R2Bucket, key: string | null, entries: EntryEstimates) {
  const book = key ? await r2.get(key) : null;
  if (!book) return null;
  let raw: unknown;
  try {
    raw = await book.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  return annotatedWorldbookFingerprints(raw, entries);
}

async function registerAsset(
  db: D1Database,
  projectId: string,
  versionId: string,
  expectedVersion: number,
  kind: UploadResult["kind"],
  sha256: string,
  r2Key: string,
  bytes: number,
  mime: string,
  entryCount?: number,
  reconciled?: ReconciledEstimate,
  coverCrop?: CoverCrop,
): Promise<UploadResult | null> {
  if (kind !== "cover" && (!Number.isInteger(entryCount) || (entryCount ?? 0) < 0)) {
    throw new Error("Validated entry count is required for content uploads");
  }

  const { estimate, unmatchedTokenEntries } = reconciled ?? {};
  const assetId = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [
    db
      .prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM projects
        WHERE id = ? AND deleted_at IS NULL AND archived_at IS NULL AND working_version_id = ? AND row_version = ?
          AND (published_version_id IS NULL OR (published_version_id <> working_version_id AND visibility = 'public'))
          AND NOT EXISTS (SELECT 1 FROM submissions WHERE version_id = ?)
      )
      ON CONFLICT(version_id, kind) DO UPDATE SET
        id = excluded.id, r2_key = excluded.r2_key, sha256 = excluded.sha256,
        bytes = excluded.bytes, mime = excluded.mime, created_at = excluded.created_at`)
      .bind(
        assetId,
        projectId,
        versionId,
        kind,
        r2Key,
        sha256,
        bytes,
        mime,
        now,
        projectId,
        versionId,
        expectedVersion,
        versionId,
      ),
  ];

  if (kind !== "cover") {
    const column = kind === "worldbook" ? "worldbook_count" : kind === "regex" ? "regex_count" : "start_count";
    const setEstimate = estimate === undefined ? "" : ", author_token_estimate = ?";
    const estimateBinding = estimate === undefined ? [] : [estimate === null ? null : JSON.stringify(estimate)];
    statements.push(
      db
        .prepare(`UPDATE project_versions SET ${column} = ?${setEstimate}
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM assets WHERE id = ? AND project_id = ? AND version_id = ? AND kind = ?
        )`)
        .bind(entryCount, ...estimateBinding, versionId, assetId, projectId, versionId, kind),
    );
  } else if (coverCrop) {
    // Only the winning If-Match write inserts this unique asset id. A stale upload cannot move the previous image.
    statements.push(
      db
        .prepare(`UPDATE project_versions SET cover_position_x = ?, cover_position_y = ?, cover_zoom = ?
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM assets WHERE id = ? AND project_id = ? AND version_id = ? AND kind = 'cover'
        )`)
        .bind(
          coverCrop.coverPositionX,
          coverCrop.coverPositionY,
          coverCrop.coverZoom,
          versionId,
          assetId,
          projectId,
          versionId,
        ),
    );
  }

  statements.push(
    db
      .prepare(`UPDATE projects SET row_version = row_version + 1, updated_at = ?
      WHERE id = ? AND EXISTS (
        SELECT 1 FROM assets WHERE id = ? AND project_id = ? AND version_id = ? AND kind = ?
      )`)
      .bind(now, projectId, assetId, projectId, versionId, kind),
  );
  const results = await db.batch(statements);
  if ((results.at(-1)?.meta.changes ?? 0) === 0) return null;
  return {
    kind,
    sha256,
    bytes,
    mime,
    r2Key,
    rowVersion: expectedVersion + 1,
    ...(estimate !== undefined ? { authorTokenEstimate: estimate } : {}),
    ...(unmatchedTokenEntries ? { unmatchedTokenEntries } : {}),
    ...(kind === "cover" && coverCrop ? { coverCrop } : {}),
  };
}

export async function getVersionAsset(
  db: D1Database,
  projectId: string,
  versionId: string,
  kind: "worldbook" | "regex" | "start" | "cover",
): Promise<{ kind: "missing_revision" } | { kind: "missing_asset" } | { kind: "ok"; r2_key: string; mime: string }> {
  const revision = await db
    .prepare("SELECT id FROM project_versions WHERE id = ? AND project_id = ?")
    .bind(versionId, projectId)
    .first<{ id: string }>();
  if (!revision) return { kind: "missing_revision" };
  const asset = await db
    .prepare("SELECT r2_key, mime FROM assets WHERE project_id = ? AND version_id = ? AND kind = ?")
    .bind(projectId, revision.id, kind)
    .first<{ r2_key: string; mime: string }>();
  return asset ? { kind: "ok", ...asset } : { kind: "missing_asset" };
}
