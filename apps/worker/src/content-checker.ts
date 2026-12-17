import {
  type AnalyzeCodeOptions,
  analyzeProjectCodeV2,
  type CheckerFile,
  type CheckerReport,
  routeGate,
  SERVER_CHECKER_LIMITS,
} from "@workshop/content";
import bundleManifest from "@workshop/content/bundle-manifest";

export const REVIEW_CHECKER_VERSION = bundleManifest.revision;

export { routeGate };

export function analyzeFiles(files: CheckerFile[], options?: AnalyzeCodeOptions): CheckerReport {
  return analyzeProjectCodeV2(files, {
    ...options,
    limits: options?.limits ?? SERVER_CHECKER_LIMITS,
  });
}
