import type { CheckerFile, CheckerFinding, CheckerReport } from "@workshop/content";
import {
  isWideScopeVariableWrite,
  MAX_VARIABLE_PATH_LENGTH,
  normalizeVariablePath,
  VARIABLE_SCOPES,
  type VariableUsageEntry,
  variableEntryKey,
} from "@workshop/domain";

type VariableWarning = {
  key: string;
  detail: string;
  location: string;
  suggestion: string;
  candidate: VariableUsageEntry | null;
};
export type VariableDeclarationPreview =
  | { status: "loading" }
  | { status: "incomplete"; message: string; retryable?: boolean }
  | { status: "ready"; warnings: VariableWarning[]; fileCount: number; partialParseWarning?: string };

const HARD_INCOMPLETE_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL"]);
const PARSE_INCOMPLETE_RULES = new Set(["EJS-PARSE", "JS-PARSE"]);

function makeCandidate({ riskEvidence }: CheckerFinding): VariableUsageEntry | null {
  if (riskEvidence?.variableDeclarationAction !== "add_write") return null;
  const scope = VARIABLE_SCOPES.find((value) => value === riskEvidence.variableScope);
  if (!scope || typeof riskEvidence.variablePath !== "string") return null;
  const path = normalizeVariablePath(riskEvidence.variablePath, scope);
  if (!path || path !== riskEvidence.variablePath || path.length > MAX_VARIABLE_PATH_LENGTH) return null;
  const entry = { scope, path, access: "write", source: "auto" } as const;
  return isWideScopeVariableWrite(entry) ? null : entry;
}

function addWarnings(findings: CheckerFinding[]): VariableWarning[] {
  const warnings = new Map<string, VariableWarning>();
  for (const finding of findings) {
    if (finding.ruleId !== "VAR1" && finding.ruleId !== "VAR2" && finding.ruleId !== "VAR3") continue;
    const candidate = finding.ruleId === "VAR1" ? makeCandidate(finding) : null;
    const key = candidate
      ? variableEntryKey(candidate)
      : JSON.stringify([finding.ruleId, finding.book, finding.entryId, finding.index]);
    if (warnings.has(key)) continue;
    warnings.set(key, {
      key,
      detail: finding.detail,
      location: [finding.book, finding.entry, "第 " + finding.line + " 行"].filter(Boolean).join(" · "),
      suggestion:
        finding.riskEvidence?.variableDeclarationAction === "cannot_infer"
          ? "变量名包含运行时模板，无法自动加入。请改用确定的路径，或核对实际写入范围后再决定是否送人工审核。"
          : finding.suggestion,
      candidate,
    });
  }
  return [...warnings.values()];
}

export function previewVariableDeclarations(files: CheckerFile[], report: CheckerReport): VariableDeclarationPreview {
  if (report.findings.some(({ ruleId, bookOrder }) => ruleId === "L7" && files[bookOrder]?.type === "start")) {
    return {
      status: "incomplete",
      message: "开局设定不能使用 EJS 模板或可执行脚本。请移除这些内容；EJS 逻辑可放到世界书中，补声明无法解决。",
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
      message: "有文件无法完成检查。请在「版本更新与文件」查看提示，修正后重新检查；原有声明仍保留。",
    };
  }
  const hasParseError = report.findings.some(
    ({ ruleId, bookOrder }) => PARSE_INCOMPLETE_RULES.has(ruleId) && files[bookOrder]?.type !== "regex",
  );
  const warnings = addWarnings(report.findings);
  if (hasParseError && warnings.length === 0) {
    return {
      status: "incomplete",
      message:
        "有文件存在语法解析错误，无法确认是否遗漏变量声明。请在「版本更新与文件」修正后重新检查；原有声明仍保留。",
    };
  }
  return {
    status: "ready",
    warnings,
    fileCount: files.filter((file) => file.type !== "regex").length,
    ...(hasParseError
      ? {
          partialParseWarning:
            "部分代码片段存在语法解析错误，下方仅列出已成功解析部分的变量写入；修正语法后请再次核对是否有遗漏。",
        }
      : {}),
  };
}
