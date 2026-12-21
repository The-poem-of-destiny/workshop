import type { CheckerFile, CheckerFinding, CheckerReport } from "@workshop/content";
import {
  isWideScopeVariableWrite,
  MAX_VARIABLE_PATH_LENGTH,
  normalizeVariablePath,
  VARIABLE_SCOPES,
  type VariableScope,
  type VariableUsageEntry,
  variableEntryKey,
} from "@workshop/domain";

export interface WideScopeConfirmation {
  key: string;
  path: string;
  kind: "root" | "core_domain";
  detail: string;
  location: string;
  suggestion: string;
  confirmEntry: VariableUsageEntry;
}

export type VariableDeclarationPreview =
  | { status: "loading" }
  | { status: "incomplete"; message: string; retryable?: boolean }
  | {
      status: "ready";
      wideScopeConfirmations: WideScopeConfirmation[];
      extractedEntries: VariableUsageEntry[];
      dynamicWriteCount: number;
      fileCount: number;
    };

const INCOMPLETE_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL", "EJS-PARSE", "JS-PARSE"]);

function parseValidTarget({ riskEvidence }: CheckerFinding): { scope: VariableScope; path: string } | null {
  const scope = VARIABLE_SCOPES.find((value) => value === riskEvidence?.variableScope);
  if (!scope || typeof riskEvidence?.variablePath !== "string") return null;
  const path = normalizeVariablePath(riskEvidence.variablePath, scope);
  if (!path || path !== riskEvidence.variablePath || path.length > MAX_VARIABLE_PATH_LENGTH) return null;
  return { scope, path };
}

function makeWideScopeConfirmation(finding: CheckerFinding): WideScopeConfirmation | null {
  if (finding.ruleId !== "VAR1" && finding.ruleId !== "VAR3") return null;
  const target = parseValidTarget(finding);
  if (!target || target.scope !== "stat_data") return null;
  const confirmEntry: VariableUsageEntry = {
    scope: "stat_data",
    path: target.path,
    access: "write",
    source: "manual",
  };
  const kind = isWideScopeVariableWrite(confirmEntry);
  if (!kind) return null;
  return {
    key: variableEntryKey(confirmEntry),
    path: target.path,
    kind,
    detail: finding.detail,
    location: [finding.book, finding.entry, "第 " + finding.line + " 行"].filter(Boolean).join(" · "),
    suggestion: finding.suggestion,
    confirmEntry,
  };
}

function collectWideScopeConfirmations(findings: readonly CheckerFinding[]): WideScopeConfirmation[] {
  const items = new Map<string, WideScopeConfirmation>();
  for (const finding of findings) {
    const confirmation = makeWideScopeConfirmation(finding);
    if (!confirmation || items.has(confirmation.key)) continue;
    items.set(confirmation.key, confirmation);
  }
  return [...items.values()];
}

export function previewVariableDeclarations(files: CheckerFile[], report: CheckerReport): VariableDeclarationPreview {
  if (report.findings.some(({ ruleId, bookOrder }) => ruleId === "L7" && files[bookOrder]?.type === "start")) {
    return {
      status: "incomplete",
      message: "开局设定不能使用 EJS 模板或可执行脚本。请移除这些内容；EJS 逻辑可放到世界书中。",
    };
  }
  if (
    report.findings.some(
      ({ ruleId, bookOrder }) =>
        INCOMPLETE_RULES.has(ruleId) && (ruleId === "CHECKER-LIMIT" || files[bookOrder]?.type !== "regex"),
    )
  ) {
    return {
      status: "incomplete",
      message: "有文件无法完成检查。请在「版本更新与文件」查看提示，修正后重新检查。",
    };
  }
  return {
    status: "ready",
    wideScopeConfirmations: collectWideScopeConfirmations(report.findings),
    extractedEntries: report.extractedVariables?.entries ?? [],
    dynamicWriteCount: report.extractedVariables?.dynamicWriteCount ?? 0,
    fileCount: files.filter((file) => file.type !== "regex").length,
  };
}
