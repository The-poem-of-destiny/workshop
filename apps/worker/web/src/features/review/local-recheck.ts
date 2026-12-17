import type { CheckerReport, RouteGate } from "@workshop/content";
import type { AdminSubmissionDetail } from "../../api";
import type { CheckReport } from "./check-report";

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
 * Only offer local full recheck for pending submissions where the server check
 * hit CHECKER-LIMIT, failed, or ended in needs_human without a usable routeGate.
 */
export function shouldOfferLocalRecheck(
  detail: AdminSubmissionDetail | null,
  serverReport: CheckReport | null,
  serverRouteGate: string | null,
): boolean {
  if (!detail || detail.submission.status !== "pending") return false;
  if (detail.submission.checkStatus === "failed") return true;
  if (detail.submission.checkStatus === "needs_human" && serverRouteGate === null) return true;
  return Boolean(serverReport?.findings.some((finding) => finding.ruleId === "CHECKER-LIMIT"));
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
  const metadataClean = !metadataUnverified && metadataGate !== "block" && metadataGate !== "warn";
  const isClean = localGate === "pass" && !hasNotableFindings && checkedAllAssets && metadataClean;

  return {
    binding,
    tier: isClean ? "clean" : "inspect",
    localGate,
    report: localReport,
    fileCount,
    checkedAllAssets,
    metadataGate,
    metadataUnverified,
    elapsedMs,
    quickApproveReason: isClean ? buildQuickApproveReason(localReport, binding.manifestHash) : null,
  };
}
