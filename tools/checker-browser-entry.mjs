// The standalone public artifact composes runtime-independent content analysis and domain validation.
export {
  analyzeProjectCodeV2 as analyzeProjectCode,
  auditStatus,
  certificationStatus,
  compareFindings,
  finding,
  gateStatus,
  LOCAL_CHECKER_LIMITS,
  parseCodeCheckInput,
  routeGate,
} from "../packages/content/src/index.mjs";
export { validateProjectContentText } from "../packages/domain/src/project-content.ts";
