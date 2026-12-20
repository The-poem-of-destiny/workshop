import type { CheckerReport, RouteGate } from "@workshop/content";
import type { AdminSubmissionDetail } from "../../api";
import { type CheckReport, parseCheckReport } from "./check-report";

export type LocalRecheckAssetKind = "worldbook" | "regex" | "start";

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
  fileCount: number;
  checkedAllAssets: boolean;
  metadataGate: string | null;
  metadataUnverified: boolean;
  elapsedMs: number;
  quickApproveReason: string | null;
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
  fileCount,
  checkedAllAssets,
  serverReport,
  elapsedMs,
}: {
  binding: LocalRecheckBinding;
  localReport: CheckerReport;
  localGate: RouteGate;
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

  return {
    binding,
    tier: isClean ? "clean" : "inspect",
    localGate,
    report: localReport,
    parsedReport: buildParsedLocalReport(localReport, localGate, serverReport),
    fileCount,
    checkedAllAssets,
    metadataGate,
    metadataUnverified,
    elapsedMs,
    quickApproveReason: isClean ? buildQuickApproveReason(localReport, binding.manifestHash) : null,
  };
}
