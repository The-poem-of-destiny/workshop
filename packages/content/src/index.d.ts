export type CheckerFileType = "worldbook" | "regex" | "start";

export interface CheckerFile {
  fileName: string;
  type: CheckerFileType;
  text: string;
}

export type CheckerRawKey =
  | { kind: "worldbook"; container: "array"; index: number }
  | { kind: "worldbook"; container: "object"; objectKey: string }
  | { kind: "regex"; index: number; singleObject: boolean }
  | { kind: "start"; section: "opening" | "content"; index: number };

export interface CheckerFinding {
  ruleId: string;
  severity: "high" | "warn" | "hint" | "info";
  title: string;
  detail: string;
  suggestion: string;
  visibility: string;
  entryId: string;
  book: string;
  entry: string;
  uid: string | number;
  line: number;
  column: number;
  index: number;
  bookOrder: number;
  entryOrder: number;
  carrierKind?: CheckerFileType;
  rawKey?: CheckerRawKey;
  relatedEntryIds?: string[];
  relatedRawKeys?: CheckerRawKey[];
  collisionSymbol?: string;
  riskEvidence?: Record<string, unknown>;
}

export interface CheckerBudgetUsage {
  entries: number;
  codeUnits: number;
  maxJavaScriptCharacters: number;
  maxJavaScriptCharactersEntry: string | null;
  maxAstNodesPerUnit: number;
  maxAstNodesPerUnitEntry: string | null;
  astNodes: number;
  maxAstDepth: number;
  maxAstDepthEntry: string | null;
}

export interface ServerBudgetBreach {
  metric: "entries" | "codeUnits" | "javaScriptCharacters" | "astNodesPerUnit" | "astNodes";
  actual: number;
  limit: number;
  entry: string | null;
}

export interface ServerBudgetEvaluation {
  exceedsServerLimits: boolean;
  exceedsLocalLimits: boolean;
  exceedsRemotePayloadCap: boolean;
  canUseRemoteFallback: boolean;
  requiresManualReview: boolean;
  deepNestingAdvisory: boolean;
  serverBreaches: ServerBudgetBreach[];
  totalBytes: number;
}

export interface CheckerVariableUsageEntry {
  scope: "stat_data" | "message" | "chat" | "global";
  path: string;
  access: "read" | "write";
  source: "auto" | "manual";
  note?: string;
  clearContainer?: boolean;
}

export interface CheckerVariableUsage {
  schemaVersion: 1;
  entries: CheckerVariableUsageEntry[];
}

export interface ExtractedVariableUsageSummary {
  entries: CheckerVariableUsageEntry[];
  dynamicWriteCount: number;
}

export interface CheckerLimits {
  readonly entries: number;
  readonly codeUnits: number;
  readonly javaScriptCharacters: number;
  readonly astNodesPerUnit: number;
  readonly astNodes: number;
  readonly browserTimeoutMs: number;
}

export type RouteGate = "pass" | "warn" | "block";

export interface AnalyzeCodeOptions {
  variableUsage?: CheckerVariableUsage | null;
  enforceVariableUsage?: boolean;
  includeDeclarationActions?: boolean;
  limits?: CheckerLimits;
}

export interface CheckerReport {
  generatedAt: string;
  tool: string;
  standard: string;
  engine: string;
  policyVersion: string;
  parserCompatibility: string;
  phase: "local" | "server";
  gate: "accept" | "reject";
  audit: "green" | "yellow" | "not_applicable";
  certification: "pass" | "review" | "fail";
  rules: string;
  files: Array<Record<string, unknown>>;
  extractedVariables?: ExtractedVariableUsageSummary;
  budgetUsage?: CheckerBudgetUsage;
  findings: CheckerFinding[];
}

export interface ParsedCheckerEntry {
  id: string;
  fileName: string;
  bookOrder: number;
  entryOrder: number;
  key: string;
  uid: string | number;
  name: string;
  rawContent?: string;
  content: string;
  isPrivate: boolean;
  decoratorIssues?: Array<{ text: string; index: number }>;
  hasEjs: boolean;
  sourceType: CheckerFileType;
  symbols: Array<Record<string, unknown>>;
  findRegex?: string;
}

export interface ParsedCheckerBook {
  fileName: string;
  size: number;
  bookOrder: number;
  type: CheckerFileType;
  entries: ParsedCheckerEntry[];
}

export type ExternalLinkUsage = "media" | "navigation" | "network" | "resource" | "unknown";
export type ExternalLinkTrust = "trusted" | "untrusted" | "unknown";

export interface ExternalLinkObservation {
  source: string;
  usage: ExternalLinkUsage;
  index?: number;
  action?: string;
  trust: ExternalLinkTrust;
  reason: string;
  authoritative?: boolean;
}

export interface ExternalLinkRecord {
  url: string;
  hostname: string;
  kind: "http" | "https";
  source: string;
  sources: string[];
  usage: ExternalLinkUsage;
  observations: ExternalLinkObservation[];
}

export interface ExternalLinkReviewItem extends ExternalLinkRecord {
  trust: ExternalLinkTrust;
  reason: string;
  reviewSources: string[];
}

export interface ExternalLinkHostnameGroup {
  hostname: string;
  links: Array<{
    url: string;
    hostname: string;
    sources: string[];
  }>;
}

export interface CollectProjectExternalLinksInput {
  description?: string | null;
  requirements?: { notes?: string | null } | null;
  discordThreadUrl?: string | null;
  allowedGuildIds?: readonly string[];
  worldbookEntries?: readonly Record<string, unknown>[];
  regexEntries?: readonly Record<string, unknown>[];
  startEntries?: readonly Record<string, unknown>[];
  limits?: CheckerLimits;
}

export const SERVER_CHECKER_LIMITS: CheckerLimits;
export const LOCAL_CHECKER_LIMITS: CheckerLimits;
export const REMOTE_CHECKER_MAX_REQUEST_BYTES: number;
export const SERVER_AST_DEPTH_ADVISORY: number;

export function evaluateServerBudgetUsage(
  budgetUsage: CheckerBudgetUsage | null | undefined,
  options?: { totalBytes?: number; remoteCheckerEnabled?: boolean },
): ServerBudgetEvaluation;
export function isBlockingFinding(finding: Pick<CheckerFinding, "ruleId" | "severity">): boolean;

export const CHECKER_VERSION: {
  engine: string;
  policyVersion: string;
  parserCompatibility: string;
};

export function analyzeProjectCodeV2(files: CheckerFile[], options?: AnalyzeCodeOptions): CheckerReport;
export function analyzeLocalProjectCode(files: CheckerFile[], options?: AnalyzeCodeOptions): CheckerReport;
export function routeGate(report: CheckerReport): RouteGate;
export function toUploaderCodeCheck(report: CheckerReport): {
  standard: string;
  engine: string;
  parserCompatibility: string;
  gate: "accept" | "reject";
  findings: CheckerFinding[];
};
export function formatUploaderCodeCheckError(report: CheckerReport): string;
export function gateStatus(findings: CheckerFinding[]): "accept" | "reject";
export function auditStatus(findings: CheckerFinding[]): "green" | "yellow" | "not_applicable";
export function certificationStatus(findings: CheckerFinding[]): "pass" | "review" | "fail";
export function compareFindings(a: CheckerFinding, b: CheckerFinding): number;
export function finding(
  ruleId: string,
  severity: CheckerFinding["severity"],
  title: string,
  entry: ParsedCheckerEntry | null,
  index: number,
  detail: string,
  suggestion: string,
  extra?: Record<string, unknown>,
): CheckerFinding;
export function inspectDecorators(entry: ParsedCheckerEntry, findings: CheckerFinding[]): void;
export function inspectLinks(
  entry: ParsedCheckerEntry,
  findings: CheckerFinding[],
  parsed: Record<string, unknown>,
): void;
export function parseCodeCheckInput(input: CheckerFile, bookOrder: number): ParsedCheckerBook;
export function collectProjectExternalLinks(input?: CollectProjectExternalLinksInput): ExternalLinkRecord[];
export function externalLinksNeedingReview(records: ExternalLinkRecord[]): ExternalLinkReviewItem[];
export function groupExternalLinksByHostname(records: ExternalLinkRecord[]): ExternalLinkHostnameGroup[];
export function isScriptLinkObservation(observation: ExternalLinkObservation): boolean;
