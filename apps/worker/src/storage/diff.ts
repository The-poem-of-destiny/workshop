import {
  type CheckerFindingLike,
  computeFindingFingerprint,
  extractProjectEntries,
  type IndexedProjectContent,
  indexProjectContent,
  mapFindingToDomainEntryKey,
  type ProjectEntryKind,
  type ProjectType,
} from "@workshop/domain";
import { readFrozenReviewReport } from "./content-reviews.js";

interface EntryChange {
  entryKey: string;
  name: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  changedFields?: string[];
}

interface KindDiff {
  added: EntryChange[];
  modified: EntryChange[];
  deleted: EntryChange[];
  reordered?: Array<{ entryKey: string; name: string; beforeRank: number; afterRank: number }>;
  unchanged: number;
  entries: Array<{ entryKey: string; name: string; value: Record<string, unknown> }>;
}

interface FindingRef {
  ruleId: string;
  severity: string;
  message: string;
  file: string | null;
  line: number | null;
}

interface FindingDiff {
  accepted: FindingRef[];
  changed: FindingRef[];
  added: FindingRef[];
  removed: FindingRef[];
}

interface SubmissionDiff {
  versionId: string;
  previousVersionId: string | null;
  versionNo: number;
  previousVersionNo: number | null;
  findingBaseline: {
    versionId: string | null;
    submissionId: string | null;
    available: boolean;
    source: "stored" | "unavailable";
    checkerVersionMatches: boolean;
    reason?: "no_baseline" | "missing_report" | "report_cleaned" | "version_mismatch" | "checker_limit";
    baselineFingerprints?: string[];
  };
  metadata: { before: Record<string, unknown> | null; after: Record<string, unknown> };
  worldbook: KindDiff;
  regex: KindDiff;
  start: KindDiff;
  cover: {
    changed: boolean;
    beforeSha256: string | null;
    afterSha256: string | null;
  };
  findings: FindingDiff | null;
}

interface AssetRow {
  version_id: string;
  kind: string;
  r2_key: string;
  sha256: string;
}

function entryName(entry: Record<string, unknown>, entryKey: string): string {
  for (const value of [entry.name, entry.comment, entry.scriptName]) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return entryKey;
}

function comparable(entry: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(entry).sort()) {
    if (key === "uid") continue;
    copy[key] = entry[key];
  }
  return copy;
}

function diffKind(currentText: string | null, previousText: string | null, kind: ProjectEntryKind): KindDiff {
  const current = currentText ? extractProjectEntries(JSON.parse(currentText), kind) : [];
  const previous = previousText ? extractProjectEntries(JSON.parse(previousText), kind) : [];
  const before = new Map(previous.map((ref) => [ref.entryKey, ref]));
  const after = new Map(current.map((ref) => [ref.entryKey, ref]));
  const added: EntryChange[] = [];
  const modified: EntryChange[] = [];
  const deleted: EntryChange[] = [];
  // Compare only surviving, identifiable scripts: inserting or deleting a neighbour is not a reorder.
  const previousRanks = new Map(
    (kind === "regex"
      ? previous.filter((ref) => after.has(ref.entryKey) && !ref.entryKey.startsWith("index:"))
      : []
    ).map((ref, index) => [ref.entryKey, index + 1]),
  );
  const reordered: NonNullable<KindDiff["reordered"]> = [];
  let currentRank = 0;
  let unchanged = 0;

  for (const [key, ref] of after) {
    const old = before.get(key);
    if (!old) {
      added.push({ entryKey: key, name: entryName(ref.entry, key), before: null, after: ref.entry });
      continue;
    }
    const beforeRank = previousRanks.get(key);
    const afterRank = beforeRank === undefined ? undefined : ++currentRank;
    const moved = beforeRank !== undefined && afterRank !== undefined && beforeRank !== afterRank;
    if (moved) reordered.push({ entryKey: key, name: entryName(ref.entry, key), beforeRank, afterRank });
    const oldValue = comparable(old.entry);
    const newValue = comparable(ref.entry);
    const changedFields = Array.from(new Set([...Object.keys(oldValue), ...Object.keys(newValue)])).filter(
      (field) => JSON.stringify(oldValue[field]) !== JSON.stringify(newValue[field]),
    );
    if (changedFields.length > 0) {
      modified.push({
        entryKey: key,
        name: entryName(ref.entry, key),
        changedFields,
        before: old.entry,
        after: ref.entry,
      });
    } else if (!moved) {
      unchanged += 1;
    }
  }
  for (const [key, ref] of before) {
    if (!after.has(key))
      deleted.push({ entryKey: key, name: entryName(ref.entry, key), before: ref.entry, after: null });
  }

  const order = (a: EntryChange, b: EntryChange) => a.entryKey.localeCompare(b.entryKey);
  return {
    added: added.sort(order),
    modified: modified.sort(order),
    deleted: deleted.sort(order),
    ...(kind === "regex" ? { reordered } : {}),
    unchanged,
    entries: current.map((ref) => ({
      entryKey: ref.entryKey,
      name: entryName(ref.entry, ref.entryKey),
      value: ref.entry,
    })),
  };
}

/** Checker findings carry title/detail/book/entry rather than a message/file pair. */
function findingText(item: Record<string, unknown>): string {
  for (const field of ["title", "detail"]) {
    const value = Reflect.get(item, field);
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

/** `file` combines the book file name with the entry label so distinct entries stay distinct. */
function findingFile(item: Record<string, unknown>): string | null {
  const labels = [Reflect.get(item, "book"), Reflect.get(item, "entry")]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
  return labels.length > 0 ? labels.join(" · ") : null;
}

/** Identity of a finding inside one report: the same rule at the same line of the same entry. */
function findingKey(item: Record<string, unknown>, ruleId: string, file: string | null, line: number | null): string {
  const entryId = Reflect.get(item, "entryId");
  const entry = Reflect.get(item, "entry");
  const book = Reflect.get(item, "book");
  const scope =
    typeof entryId === "string" && entryId.trim()
      ? entryId.trim()
      : [typeof book === "string" ? book.trim() : "", typeof entry === "string" ? entry.trim() : ""]
          .filter(Boolean)
          .join("\u0000") ||
        (file ?? "");
  return JSON.stringify([ruleId, scope, line]);
}

interface FindingEntry {
  /** Location/identity key without severity so severity upgrades/downgrades show up under diff.changed. */
  matchKey: string;
  /** Full severity-sensitive fingerprint used by baseline exemption and incremental review filtering. */
  fingerprint: string;
  ref: FindingRef;
}

function findingEntries(report: unknown, contentIndex: IndexedProjectContent | null): FindingEntry[] {
  if (!report || typeof report !== "object") return [];
  const findings = Reflect.get(report, "findings");
  if (!Array.isArray(findings)) return [];
  const entries: FindingEntry[] = [];
  for (const item of findings) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const ruleId = Reflect.get(record, "ruleId");
    if (typeof ruleId !== "string") continue;
    const severity = Reflect.get(record, "severity");
    const rawLine = Reflect.get(record, "line");
    const line = typeof rawLine === "number" && Number.isFinite(rawLine) ? rawLine : null;
    const file = findingFile(record);
    const findingLike = record as unknown as CheckerFindingLike;
    const resolved = contentIndex ? mapFindingToDomainEntryKey(findingLike, contentIndex) : null;
    const fingerprint = contentIndex
      ? computeFindingFingerprint(findingLike, resolved)
      : findingKey(record, ruleId, file, line);
    const matchKey = resolved
      ? computeFindingFingerprint({ ...findingLike, severity: "*" }, resolved)
      : findingKey(record, ruleId, file, line);
    const severityStr = typeof severity === "string" ? severity : "info";
    entries.push({
      matchKey,
      fingerprint,
      ref: {
        ruleId,
        severity: severityStr,
        message: findingText(record),
        file,
        line,
      },
    });
  }
  return entries;
}

function reportHasCheckerLimit(report: unknown): boolean {
  if (!report || typeof report !== "object") return false;
  const findings = Reflect.get(report, "findings");
  if (!Array.isArray(findings)) return false;
  return findings.some(
    (item) =>
      item && typeof item === "object" && Reflect.get(item as Record<string, unknown>, "ruleId") === "CHECKER-LIMIT",
  );
}

function diffFindings(
  currentReport: unknown,
  previousReport: unknown,
  currentIndex: IndexedProjectContent | null,
  previousIndex: IndexedProjectContent | null,
): { diff: FindingDiff; baselineFingerprints: string[] } {
  const currentEntries = findingEntries(currentReport, currentIndex);
  const previousEntries = findingEntries(previousReport, previousIndex);
  const current = new Map(currentEntries.map((entry) => [entry.matchKey, entry.ref]));
  const previous = new Map(previousEntries.map((entry) => [entry.matchKey, entry.ref]));
  const diff: FindingDiff = { accepted: [], changed: [], added: [], removed: [] };
  for (const [key, ref] of current) {
    const old = previous.get(key);
    if (!old) diff.added.push(ref);
    else if (old.severity !== ref.severity || old.message !== ref.message) diff.changed.push(ref);
    else diff.accepted.push(ref);
  }
  for (const [key, ref] of previous) {
    if (!current.has(key)) diff.removed.push(ref);
  }
  return {
    diff,
    baselineFingerprints: [...new Set(previousEntries.map((entry) => entry.fingerprint))],
  };
}

function extractWorldbookContext(
  row: Record<string, unknown> | null,
): { projectTitle: string; projectType: ProjectType } | null {
  if (!row || typeof row.title !== "string" || typeof row.project_type !== "string") return null;
  return { projectTitle: row.title, projectType: row.project_type as ProjectType };
}

function resolveFindingBaselineStatus({
  previousId,
  previousSubmission,
  targetCheckerVersion,
  previousReport,
}: {
  previousId: string | null;
  previousSubmission: { report_cleaned_at: string | null; checker_version: string | null } | null;
  targetCheckerVersion: string | null;
  previousReport: unknown;
}): {
  available: boolean;
  checkerVersionMatches: boolean;
  reason?: SubmissionDiff["findingBaseline"]["reason"];
} {
  const checkerVersionMatches = Boolean(
    previousSubmission &&
      targetCheckerVersion &&
      previousSubmission.checker_version &&
      targetCheckerVersion === previousSubmission.checker_version,
  );
  let reason: SubmissionDiff["findingBaseline"]["reason"];
  if (!previousId) reason = "no_baseline";
  else if (!previousSubmission) reason = "missing_report";
  else if (previousSubmission.report_cleaned_at !== null) reason = "report_cleaned";
  else if (previousReport === null) reason = "missing_report";
  else if (!checkerVersionMatches) reason = "version_mismatch";
  else if (reportHasCheckerLimit(previousReport)) reason = "checker_limit";
  return { available: reason === undefined, checkerVersionMatches, reason };
}

export async function getSubmissionDiff(
  db: D1Database,
  r2: R2Bucket,
  submissionId: string,
): Promise<SubmissionDiff | null> {
  const target = await db
    .prepare(`
    SELECT s.version_id, s.project_id, ar.report_r2_key, ar.report_hash, ar.report_cleaned_at,
           ar.checker_version, s.base_published_version_id
    FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.id = ?
  `)
    .bind(submissionId)
    .first<{
      version_id: string;
      project_id: string;
      report_r2_key: string | null;
      report_hash: string | null;
      report_cleaned_at: string | null;
      checker_version: string | null;
      base_published_version_id: string | null;
    }>();
  if (!target) return null;
  const previousId = target.base_published_version_id;
  const previousSubmission = previousId
    ? await db
        .prepare(`
    SELECT s.id, s.version_id, ar.report_r2_key, ar.report_hash, ar.report_cleaned_at, ar.checker_version FROM submissions s
    JOIN automated_reviews ar ON ar.submission_id = s.id
    WHERE s.project_id = ? AND s.version_id = ? AND s.status = 'approved'
    ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1
  `)
        .bind(target.project_id, previousId)
        .first<{
          id: string;
          version_id: string;
          report_r2_key: string | null;
          report_hash: string | null;
          report_cleaned_at: string | null;
          checker_version: string | null;
        }>()
    : null;
  const versions = await db
    .prepare(`SELECT * FROM project_versions WHERE project_id = ? AND id IN (?, ?)`)
    .bind(target.project_id, target.version_id, previousId ?? target.version_id)
    .all<Record<string, unknown>>();
  const currentVersion = versions.results.find((row) => row.id === target.version_id);
  if (!currentVersion) return null;
  const previousVersion = versions.results.find((row) => row.id === previousId) ?? null;
  if (previousId && !previousVersion) throw new Error(`Frozen review baseline unavailable: ${previousId}`);
  const currentMetadata: Record<string, unknown> = {};
  const previousMetadata: Record<string, unknown> | null = previousVersion ? {} : null;
  for (const key of [
    "title",
    "summary",
    "changelog",
    "description",
    "project_type",
    "included_types",
    "tags",
    "schema_version",
    "version_label",
    "requirements",
    "variable_usage",
    "author_token_estimate",
    "cover_position_x",
    "cover_position_y",
    "cover_zoom",
    "discord_thread_url",
  ]) {
    currentMetadata[key] = currentVersion[key] ?? null;
    if (previousMetadata && previousVersion) previousMetadata[key] = previousVersion[key] ?? null;
  }
  const readReport = async (key: string | null, hash: string | null, cleanedAt: string | null): Promise<unknown> => {
    const text = await readFrozenReviewReport(r2, key, hash, cleanedAt);
    return text === null ? null : JSON.parse(text);
  };
  const [previousReport, currentReport] = await Promise.all([
    readReport(
      previousSubmission?.report_r2_key ?? null,
      previousSubmission?.report_hash ?? null,
      previousSubmission?.report_cleaned_at ?? null,
    ),
    readReport(target.report_r2_key, target.report_hash, target.report_cleaned_at),
  ]);

  const rows = await db
    .prepare(`
    SELECT version_id, kind, r2_key, sha256 FROM assets
    WHERE version_id IN (?, ?) AND kind IN ('worldbook', 'regex', 'start', 'cover')
  `)
    .bind(target.version_id, previousId ?? target.version_id)
    .all<AssetRow>();

  const byVersion = new Map<string, Map<string, AssetRow>>();
  for (const row of rows.results) {
    const map = byVersion.get(row.version_id) ?? new Map<string, AssetRow>();
    map.set(row.kind, row);
    byVersion.set(row.version_id, map);
  }
  const current = byVersion.get(target.version_id) ?? new Map<string, AssetRow>();
  const previous = previousId
    ? (byVersion.get(previousId) ?? new Map<string, AssetRow>())
    : new Map<string, AssetRow>();

  async function text(asset: AssetRow | undefined): Promise<string | null> {
    if (!asset) return null;
    const object = await r2.get(asset.r2_key);
    if (!object) throw new Error(`Frozen review asset unavailable: ${asset.version_id}/${asset.kind}`);
    return object.text();
  }

  const [worldbookBefore, worldbookAfter, regexBefore, regexAfter, startBefore, startAfter] = await Promise.all([
    text(previous.get("worldbook")),
    text(current.get("worldbook")),
    text(previous.get("regex")),
    text(current.get("regex")),
    text(previous.get("start")),
    text(current.get("start")),
  ]);

  const currentContentIndex = indexProjectContent([
    { kind: "worldbook", text: worldbookAfter },
    { kind: "regex", text: regexAfter },
    { kind: "start", text: startAfter },
  ]);
  const previousContentIndex = previousId
    ? indexProjectContent(
        [
          { kind: "worldbook", text: worldbookBefore },
          { kind: "regex", text: regexBefore },
          { kind: "start", text: startBefore },
        ],
        {
          normalizeWorldbookTo: extractWorldbookContext(currentVersion),
          normalizeWorldbookFrom: extractWorldbookContext(previousVersion),
        },
      )
    : null;

  const baselineStatus = resolveFindingBaselineStatus({
    previousId,
    previousSubmission,
    targetCheckerVersion: target.checker_version,
    previousReport,
  });
  const findingDiffResult =
    currentReport === null
      ? null
      : diffFindings(
          currentReport,
          baselineStatus.available ? previousReport : null,
          currentContentIndex,
          previousContentIndex,
        );
  const storedBaselineFingerprints =
    baselineStatus.available && previousReport !== null
      ? (findingDiffResult?.baselineFingerprints ?? [
          ...new Set(findingEntries(previousReport, previousContentIndex).map((entry) => entry.fingerprint)),
        ])
      : undefined;

  return {
    versionId: target.version_id,
    previousVersionId: previousId,
    versionNo: Number(currentVersion.version_no),
    previousVersionNo: previousVersion ? Number(previousVersion.version_no) : null,
    findingBaseline: {
      versionId: previousId,
      submissionId: previousSubmission?.id ?? null,
      available: baselineStatus.available,
      source: baselineStatus.available ? "stored" : "unavailable",
      checkerVersionMatches: baselineStatus.checkerVersionMatches,
      ...(baselineStatus.reason ? { reason: baselineStatus.reason } : {}),
      ...(storedBaselineFingerprints ? { baselineFingerprints: storedBaselineFingerprints } : {}),
    },
    metadata: { before: previousMetadata, after: currentMetadata },
    worldbook: diffKind(worldbookAfter, worldbookBefore, "worldbook"),
    regex: diffKind(regexAfter, regexBefore, "regex"),
    start: diffKind(startAfter, startBefore, "start"),
    cover: {
      changed: (previous.get("cover")?.sha256 ?? null) !== (current.get("cover")?.sha256 ?? null),
      beforeSha256: previous.get("cover")?.sha256 ?? null,
      afterSha256: current.get("cover")?.sha256 ?? null,
    },
    findings: findingDiffResult?.diff ?? null,
  };
}
