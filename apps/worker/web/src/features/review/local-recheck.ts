import type { CheckerFile, CheckerReport, RouteGate } from "@workshop/content";
import bundleManifest from "@workshop/content/bundle-manifest";
import {
  type CheckerFindingLike,
  computeFindingFingerprint,
  type IndexedProjectContent,
  indexProjectContent,
  isDynamicExecOrIoFinding,
  isRedVariableFinding,
  mapFindingToDomainEntryKey,
  type ProjectEntryKind,
} from "@workshop/domain";
import type { AdminSubmissionDetail, SubmissionDiff } from "../../api";
import { type CheckFinding, type CheckReport, isBlockingFinding, parseCheckReport } from "./check-report";

export type LocalRecheckAssetKind = "worldbook" | "regex" | "start";

/** Revision hash of the checker bundle shipped in this web client; matches server REVIEW_CHECKER_VERSION. */
export const LOCAL_CHECKER_REVISION = bundleManifest.revision;

interface LocalRecheckBinding {
  submissionId: string;
  versionId: string;
  manifestHash: string | null;
  checkReportHash: string | null;
  sessionGeneration: number;
}

type LocalRecheckTier = "clean" | "inspect";

export interface LocalRecheckResult {
  binding: LocalRecheckBinding;
  tier: LocalRecheckTier;
  localGate: RouteGate;
  report: CheckerReport;
  parsedReport: CheckReport;
  contentIndex: IndexedProjectContent | null;
  fileCount: number;
  checkedAllAssets: boolean;
  metadataGate: string | null;
  metadataUnverified: boolean;
  elapsedMs: number;
  quickApproveReason: string | null;
}

export interface IncrementalFindingsPartition {
  incrementalFindings: CheckFinding[];
  baselineFindings: CheckFinding[];
  incrementalBlockingCount: number;
  baselineBlockingCount: number;
  /** Number of current findings that could not be mapped to a domain entry key (kept in incremental for fail-open safety). */
  unmappedCount: number;
}

export function buildLocalRecheckBinding(
  detail: AdminSubmissionDetail,
  sessionGeneration: number,
): LocalRecheckBinding {
  return {
    submissionId: detail.submission.id,
    versionId: detail.version.id,
    manifestHash: detail.version.manifestHash,
    checkReportHash: detail.submission.checkReportHash,
    sessionGeneration,
  };
}

export function localRecheckBindingKey(binding: LocalRecheckBinding): string {
  return `${binding.submissionId}:${binding.versionId}:${binding.manifestHash ?? ""}:${binding.checkReportHash ?? ""}:${binding.sessionGeneration}`;
}

export function isSameLocalRecheckBinding(a: LocalRecheckBinding | null, b: LocalRecheckBinding | null): boolean {
  if (!a || !b) return false;
  return (
    a.submissionId === b.submissionId &&
    a.versionId === b.versionId &&
    a.manifestHash === b.manifestHash &&
    a.checkReportHash === b.checkReportHash &&
    a.sessionGeneration === b.sessionGeneration
  );
}

/**
 * Offer local browser full check as Step 1 for every pending submission.
 */
export function shouldOfferLocalRecheck(
  detail: AdminSubmissionDetail | null,
  _serverReport?: CheckReport | null,
  _serverRouteGate?: string | null,
): boolean {
  return Boolean(detail && detail.submission.status === "pending");
}

/**
 * Auto-run local browser check on pending submissions that have checkable content assets
 * and are not currently running a server-side check.
 */
export function shouldAutoRunLocalRecheck(detail: AdminSubmissionDetail | null, checking: boolean): boolean {
  if (!detail || detail.submission.status !== "pending" || checking) return false;
  if (detail.submission.checkStatus === "queued" || detail.submission.checkStatus === "running") return false;
  return extractRecheckAssetKinds(detail.assets).length > 0;
}

export function extractRecheckAssetKinds(assets: AdminSubmissionDetail["assets"]): LocalRecheckAssetKind[] {
  const seen = new Set<LocalRecheckAssetKind>();
  const kinds: LocalRecheckAssetKind[] = [];
  for (const asset of assets) {
    if (asset.kind === "worldbook" || asset.kind === "regex" || asset.kind === "start") {
      if (!seen.has(asset.kind)) {
        seen.add(asset.kind);
        kinds.push(asset.kind);
      }
    }
  }
  return kinds;
}

function buildQuickApproveReason(report: CheckerReport, manifestHash: string | null): string {
  return `[本地完整复核通过] checker=${report.engine}/${report.policyVersion} manifest=${(manifestHash ?? "").slice(0, 8)} findings=0`;
}

function buildParsedLocalReport(
  localReport: CheckerReport,
  localGate: RouteGate,
  serverReport: CheckReport | null,
): CheckReport {
  const parsed = parseCheckReport({
    ...localReport,
    routeGate: localGate,
    metadata: serverReport?.metadata ?? null,
  });
  return (
    parsed ?? {
      gate: localReport.gate,
      audit: localReport.audit,
      certification: localReport.certification,
      engine: localReport.engine,
      parserCompatibility: localReport.parserCompatibility,
      generatedAt: localReport.generatedAt,
      routeGate: localGate,
      metadata: serverReport?.metadata ?? null,
      files: [],
      findings: [],
      removedFindings: [],
      raw: localReport,
    }
  );
}

export function classifyLocalRecheck({
  binding,
  localReport,
  localGate,
  checkerFiles,
  fileCount,
  checkedAllAssets,
  serverReport,
  elapsedMs,
}: {
  binding: LocalRecheckBinding;
  localReport: CheckerReport;
  localGate: RouteGate;
  checkerFiles?: readonly CheckerFile[];
  fileCount: number;
  checkedAllAssets: boolean;
  serverReport: CheckReport | null;
  elapsedMs: number;
}): LocalRecheckResult {
  const hasNotableFindings = localReport.findings.some(
    (finding) => finding.severity === "high" || finding.severity === "warn" || finding.severity === "hint",
  );
  const metadataGate = serverReport?.metadata?.gate ?? null;
  const metadataUnverified = metadataGate === null;
  const metadataClean = metadataGate === "pass";
  const isClean = localGate === "pass" && !hasNotableFindings && fileCount > 0 && checkedAllAssets && metadataClean;
  const contentIndex =
    checkerFiles && checkerFiles.length > 0
      ? indexProjectContent(checkerFiles.map((file) => ({ kind: file.type as ProjectEntryKind, text: file.text })))
      : null;

  return {
    binding,
    tier: isClean ? "clean" : "inspect",
    localGate,
    report: localReport,
    parsedReport: buildParsedLocalReport(localReport, localGate, serverReport),
    contentIndex,
    fileCount,
    checkedAllAssets,
    metadataGate,
    metadataUnverified,
    elapsedMs,
    quickApproveReason: isClean ? buildQuickApproveReason(localReport, binding.manifestHash) : null,
  };
}

/**
 * Determine which content kinds existed in the published baseline version based on diff counts.
 * Any baseline entry must appear in unchanged, modified, or deleted.
 */
export function inferBaselineAssetKinds(diff: SubmissionDiff): LocalRecheckAssetKind[] {
  const kinds: LocalRecheckAssetKind[] = [];
  for (const kind of ["worldbook", "regex", "start"] as const) {
    const group = diff[kind];
    if (group.unchanged > 0 || group.modified.length > 0 || group.deleted.length > 0) {
      kinds.push(kind);
    }
  }
  return kinds;
}

export function reportHasCheckerLimit(
  report: { findings: ReadonlyArray<{ ruleId: string }> } | null | undefined,
): boolean {
  if (!report) return false;
  return report.findings.some((finding) => finding.ruleId === "CHECKER-LIMIT");
}

/**
 * Returns true when the regex execution sequence changed (added, deleted, or reordered scripts).
 * Mirrors backend Tier 1 fail-closed policy so the review workbench keeps regex findings visible.
 */
export function hasRegexSequenceChangedInDiff(diff: SubmissionDiff | null | undefined): boolean {
  if (!diff) return false;
  return diff.regex.added.length > 0 || diff.regex.deleted.length > 0 || (diff.regex.reordered?.length ?? 0) > 0;
}

/**
 * Collect composite `${kind}:${entryKey}` keys for every entry added or modified in `diff`.
 */
export function collectChangedEntryKeysFromDiff(diff: SubmissionDiff | null | undefined): ReadonlySet<string> {
  const keys = new Set<string>();
  if (!diff) return keys;
  for (const kind of ["worldbook", "regex", "start"] as const) {
    for (const item of diff[kind].added) keys.add(`${kind}:${item.entryKey}`);
    for (const item of diff[kind].modified) keys.add(`${kind}:${item.entryKey}`);
  }
  return keys;
}

export function hasStartPackHeaderChangedInDiff(diff: SubmissionDiff | null | undefined): boolean {
  return Boolean(diff?.start.headerChanged);
}

function hasIndexFallbackRegexInDiff(diff: SubmissionDiff | null | undefined): boolean {
  if (!diff) return false;
  return (
    diff.regex.entries.some((entry) => entry.entryKey.startsWith("index:")) ||
    diff.regex.added.some((entry) => entry.entryKey.startsWith("index:")) ||
    diff.regex.modified.some((entry) => entry.entryKey.startsWith("index:")) ||
    diff.regex.deleted.some((entry) => entry.entryKey.startsWith("index:"))
  );
}

/**
 * Whether ReviewDecisionDialog may split blocking findings into "new/changed" vs "carried over from baseline".
 * Excludes regex sequence changes, `index:` fallback regex scripts, and CHECKER-LIMIT reports (fail-open).
 */
export function canSplitReviewDecisionBaselineBlocking(
  diff: SubmissionDiff | null | undefined,
  serverReport?: { findings: ReadonlyArray<{ ruleId: string }> } | null,
): boolean {
  return Boolean(
    diff?.previousVersionId &&
      diff.findings &&
      diff.findingBaseline.available &&
      diff.findingBaseline.checkerVersionMatches &&
      !hasRegexSequenceChangedInDiff(diff) &&
      !hasIndexFallbackRegexInDiff(diff) &&
      !reportHasCheckerLimit(serverReport),
  );
}

/**
 * Reuse server-computed baseline fingerprints only when the server baseline report, the current
 * submission's server report, and the browser's bundled checker all ran the exact same revision
 * and neither report hit checker limits.
 */
export function canReuseServerBaselineFingerprints({
  detail,
  diff,
  diffError,
  serverReport,
  activeResult,
  localCheckerRevision = LOCAL_CHECKER_REVISION,
}: {
  detail: AdminSubmissionDetail;
  diff: SubmissionDiff | null;
  diffError?: string | null;
  serverReport: CheckReport | null;
  activeResult: LocalRecheckResult | null;
  localCheckerRevision?: string;
}): boolean {
  return Boolean(
    diff &&
      diff.previousVersionId !== null &&
      !diffError &&
      activeResult?.contentIndex &&
      diff.findingBaseline.available &&
      diff.findingBaseline.checkerVersionMatches &&
      detail.submission.checkerVersion === localCheckerRevision &&
      Array.isArray(diff.findingBaseline.baselineFingerprints) &&
      serverReport !== null &&
      serverReport.engine === activeResult.report.engine &&
      !reportHasCheckerLimit(serverReport) &&
      !reportHasCheckerLimit(activeResult.report),
  );
}

/**
 * Partition parsed findings into incremental (new/changed/unmapped/modified-entry/high-risk)
 * vs baseline-identical low-risk findings on unmodified entries.
 * Fail-open:
 * - findings that cannot be mapped to a domain entry key stay in incrementalFindings
 * - findings whose primary entryKey or any relatedEntryKeys is in changedEntryKeys (or start when start header changed) stay in incrementalFindings
 * - high-risk capability findings (M1-M4, red-tier VAR1/VAR3) NEVER fold into baselineFindings even on unmodified entries
 */
export function partitionIncrementalFindings({
  parsedFindings,
  rawFindings,
  contentIndex,
  baselineFingerprints,
  regexSequenceChanged = false,
  changedEntryKeys,
  startPackHeaderChanged = false,
}: {
  parsedFindings: readonly CheckFinding[];
  rawFindings?: readonly CheckerFindingLike[] | null;
  contentIndex: IndexedProjectContent | null;
  baselineFingerprints: ReadonlySet<string>;
  /** When regex scripts were added, deleted, or reordered, keep regex findings in incremental view (fail-open). */
  regexSequenceChanged?: boolean;
  /** Composite `${kind}:${entryKey}` keys for entries added or modified in diff. */
  changedEntryKeys?: ReadonlySet<string>;
  /** When the start pack header changed, keep all start findings in incremental view. */
  startPackHeaderChanged?: boolean;
}): IncrementalFindingsPartition {
  const incrementalFindings: CheckFinding[] = [];
  const baselineFindings: CheckFinding[] = [];
  let incrementalBlockingCount = 0;
  let baselineBlockingCount = 0;
  let unmappedCount = 0;

  for (let i = 0; i < parsedFindings.length; i += 1) {
    const parsed = parsedFindings[i]!;
    const raw =
      rawFindings && rawFindings.length === parsedFindings.length
        ? rawFindings[i]!
        : (parsed as unknown as CheckerFindingLike);
    const resolved = contentIndex ? mapFindingToDomainEntryKey(raw, contentIndex) : null;
    if (!resolved) {
      unmappedCount += 1;
      incrementalFindings.push(parsed);
      if (isBlockingFinding(parsed)) incrementalBlockingCount += 1;
      continue;
    }
    const isHighRiskCapability = isDynamicExecOrIoFinding(raw) || isRedVariableFinding(raw);
    const touchesChangedEntry = Boolean(
      changedEntryKeys &&
        (changedEntryKeys.has(`${resolved.carrierKind}:${resolved.entryKey}`) ||
          resolved.relatedEntryKeys?.some((relKey) => changedEntryKeys.has(`${resolved.carrierKind}:${relKey}`))),
    );
    const startHeaderAffected = resolved.carrierKind === "start" && startPackHeaderChanged;
    const unsafeRegexCarry =
      resolved.carrierKind === "regex" && (regexSequenceChanged || resolved.entryKey.startsWith("index:"));
    const fingerprint = computeFindingFingerprint(raw, resolved);
    if (
      !isHighRiskCapability &&
      !touchesChangedEntry &&
      !startHeaderAffected &&
      !unsafeRegexCarry &&
      baselineFingerprints.has(fingerprint)
    ) {
      baselineFindings.push(parsed);
      if (isBlockingFinding(parsed)) baselineBlockingCount += 1;
    } else {
      incrementalFindings.push(parsed);
      if (isBlockingFinding(parsed)) incrementalBlockingCount += 1;
    }
  }

  return {
    incrementalFindings,
    baselineFindings,
    incrementalBlockingCount,
    baselineBlockingCount,
    unmappedCount,
  };
}
