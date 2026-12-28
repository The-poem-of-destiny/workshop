import type { CheckerFile, CheckerFinding, CheckerReport } from "@workshop/content";
import {
  classifyVariableWriteRisk,
  MAX_VARIABLE_PATH_LENGTH,
  normalizeVariablePath,
  VARIABLE_SCOPES,
  type VariableScope,
  type VariableUsageEntry,
  type VariableWriteRisk,
  variableEntryKey,
} from "@workshop/domain";

export interface WideScopeWarningItem {
  key: string;
  scope: VariableScope;
  path: string;
  risk: VariableWriteRisk;
  detail: string;
  location: string;
  suggestion: string;
  clearContainer?: boolean;
  confirmEntry?: VariableUsageEntry;
}

export type VariableDeclarationPreview =
  | { status: "loading" }
  | { status: "incomplete"; message: string; retryable?: boolean }
  | {
      status: "ready";
      redWideScopeWarnings: WideScopeWarningItem[];
      highYellowConfirmations: WideScopeWarningItem[];
      yellowConfirmations: WideScopeWarningItem[];
      extractedEntries: VariableUsageEntry[];
      dynamicWriteCount: number;
      fileCount: number;
      partialParseWarning?: string;
    };

const HARD_INCOMPLETE_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL"]);
const PARSE_INCOMPLETE_RULES = new Set(["EJS-PARSE", "JS-PARSE"]);

function parseValidTarget({ riskEvidence }: CheckerFinding): { scope: VariableScope; path: string } | null {
  const scope = VARIABLE_SCOPES.find((value) => value === riskEvidence?.variableScope);
  if (!scope || typeof riskEvidence?.variablePath !== "string") return null;
  const path = normalizeVariablePath(riskEvidence.variablePath, scope);
  if (!path || path !== riskEvidence.variablePath || path.length > MAX_VARIABLE_PATH_LENGTH) return null;
  return { scope, path };
}

function makeWideScopeWarning(finding: CheckerFinding): WideScopeWarningItem | null {
  if (finding.ruleId !== "VAR1" && finding.ruleId !== "VAR3") return null;
  const target = parseValidTarget(finding);
  if (!target) return null;
  const clearContainer = finding.riskEvidence?.clearContainer === true;
  const candidate: VariableUsageEntry = {
    scope: target.scope,
    path: target.path,
    access: "write",
    source: "manual",
    ...(clearContainer ? { clearContainer: true } : {}),
  };
  const risk = classifyVariableWriteRisk(candidate);
  if (!risk) return null;
  const canConfirm =
    risk.tier !== "red" &&
    (finding.riskEvidence?.variableDeclarationAction === "confirm_wide_scope" ||
      finding.riskEvidence?.wideScopeTier !== "red");
  return {
    key: variableEntryKey(candidate),
    scope: target.scope,
    path: target.path,
    risk,
    detail: finding.detail,
    location: [finding.book, finding.entry, "第 " + finding.line + " 行"].filter(Boolean).join(" · "),
    suggestion: finding.suggestion,
    ...(clearContainer ? { clearContainer: true } : {}),
    ...(canConfirm ? { confirmEntry: candidate } : {}),
  };
}

function collectTieredWideScopeItems(findings: readonly CheckerFinding[]): {
  redWideScopeWarnings: WideScopeWarningItem[];
  highYellowConfirmations: WideScopeWarningItem[];
  yellowConfirmations: WideScopeWarningItem[];
} {
  const byKey = new Map<string, WideScopeWarningItem>();
  for (const finding of findings) {
    const item = makeWideScopeWarning(finding);
    if (!item) continue;
    const prev = byKey.get(item.key);
    if (!prev) {
      byKey.set(item.key, item);
    } else if (item.risk.tier === "high_yellow" && prev.risk.tier === "yellow") {
      byKey.set(item.key, item);
    }
  }
  const redWideScopeWarnings: WideScopeWarningItem[] = [];
  const highYellowConfirmations: WideScopeWarningItem[] = [];
  const yellowConfirmations: WideScopeWarningItem[] = [];
  for (const item of byKey.values()) {
    if (item.risk.tier === "red") redWideScopeWarnings.push(item);
    else if (item.risk.tier === "high_yellow") highYellowConfirmations.push(item);
    else yellowConfirmations.push(item);
  }
  return { redWideScopeWarnings, highYellowConfirmations, yellowConfirmations };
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
        HARD_INCOMPLETE_RULES.has(ruleId) && (ruleId === "CHECKER-LIMIT" || files[bookOrder]?.type !== "regex"),
    )
  ) {
    return {
      status: "incomplete",
      message: "有文件无法完成检查。请在「版本更新与文件」查看提示，修正后重新检查。",
    };
  }
  const hasParseError = report.findings.some(
    ({ ruleId, bookOrder }) => PARSE_INCOMPLETE_RULES.has(ruleId) && files[bookOrder]?.type !== "regex",
  );
  const tiered = collectTieredWideScopeItems(report.findings);
  return {
    status: "ready",
    ...tiered,
    extractedEntries: report.extractedVariables?.entries ?? [],
    dynamicWriteCount: report.extractedVariables?.dynamicWriteCount ?? 0,
    fileCount: files.filter((file) => file.type !== "regex").length,
    ...(hasParseError
      ? {
          partialParseWarning:
            "部分条目存在语法解析错误，以下变量识别结果可能不完整；请先在「提交前本地自检」修复语法错误后复核。",
        }
      : {}),
  };
}
