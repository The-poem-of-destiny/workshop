import { type AnalyzeCodeOptions, analyzeProjectCodeV2, type CheckerFile, type CheckerReport } from "@workshop/content";
import bundleManifest from "@workshop/content/bundle-manifest";

export const REVIEW_CHECKER_VERSION = bundleManifest.revision;

export type RouteGate = "pass" | "warn" | "block";

/**
 * Frozen translation from the legacy checker's three independent dimensions
 * into the routing gate. The legacy report is never discarded: the full
 * report, including gate/audit/certification, is stored on the submission.
 */
export function routeGate(report: CheckerReport): RouteGate {
  if (report.gate === "reject") return "block";
  if (
    report.findings.some(
      (f) =>
        /^M[1-4]$/.test(f.ruleId) ||
        f.ruleId === "FILE" ||
        f.ruleId === "CHECKER-LIMIT" ||
        f.ruleId === "CHECKER-INTERNAL",
    )
  ) {
    return "block";
  }
  if (report.certification === "fail" || report.certification === "review") return "warn";
  if (report.audit === "yellow") return "warn";
  return "pass";
}

export function analyzeFiles(files: CheckerFile[], options?: AnalyzeCodeOptions): CheckerReport {
  return analyzeProjectCodeV2(files, options);
}
