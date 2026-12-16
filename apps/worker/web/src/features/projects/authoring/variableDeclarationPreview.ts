import { analyzeLocalProjectCode, type CheckerFile, type CheckerFinding } from "@workshop/content";
import {
  CONTENT_CARRIER_LABELS,
  isWideScopeVariableWrite,
  MAX_VARIABLE_PATH_LENGTH,
  normalizeVariablePath,
  VARIABLE_SCOPES,
  type VariableUsage,
  type VariableUsageEntry,
  validateProjectContent,
  validateProjectContentText,
  variableEntryKey,
} from "@workshop/domain";

const VARIABLE_CARRIERS = ["worldbook", "start"] as const;
type VariableCarrier = (typeof VARIABLE_CARRIERS)[number];
export type SavedVariableFiles = Partial<Record<VariableCarrier, unknown>>;
type Sources = {
  saved: SavedVariableFiles;
  expectedCounts: Record<VariableCarrier, number>;
  selected: Partial<Record<VariableCarrier, CheckerFile>>;
};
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
  | { status: "ready"; warnings: VariableWarning[]; fileCount: number };

const INCOMPLETE_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL", "EJS-PARSE", "JS-PARSE"]);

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

function previewFiles(sources: Sources): CheckerFile[] | Extract<VariableDeclarationPreview, { status: "incomplete" }> {
  const files: CheckerFile[] = [];
  for (const kind of VARIABLE_CARRIERS) {
    const selected = sources.selected[kind];
    if (selected) {
      const validation = validateProjectContentText(selected.text, kind);
      if (!validation.valid) {
        return { status: "incomplete", message: validation.error ?? "选中的文件无法完整检查，请重新选择。" };
      }
      files.push(selected);
      continue;
    }
    const expected = sources.expectedCounts[kind];
    if (!Object.hasOwn(sources.saved, kind)) {
      if (expected > 0) {
        return {
          status: "incomplete",
          message: "无法读到已保存的" + CONTENT_CARRIER_LABELS[kind] + "。",
          retryable: true,
        };
      }
      continue;
    }
    const raw = sources.saved[kind];
    const validation = validateProjectContent(raw, kind);
    if (!validation.valid || validation.entryCount !== expected) {
      return {
        status: "incomplete",
        message: "已保存的" + CONTENT_CARRIER_LABELS[kind] + "未能完整读取，请重新检查。",
        retryable: true,
      };
    }
    files.push({ fileName: "已保存的" + CONTENT_CARRIER_LABELS[kind], type: kind, text: JSON.stringify(raw) });
  }
  return files;
}

export function previewVariableDeclarations(sources: Sources, usage: VariableUsage): VariableDeclarationPreview {
  const files = previewFiles(sources);
  if (!Array.isArray(files)) return files;
  if (files.length === 0) return { status: "ready", warnings: [], fileCount: 0 };
  const report = analyzeLocalProjectCode(files, {
    variableUsage: usage,
    enforceVariableUsage: true,
    includeDeclarationActions: true,
  });
  if (report.findings.some(({ ruleId, bookOrder }) => ruleId === "L7" && files[bookOrder]?.type === "start")) {
    return {
      status: "incomplete",
      message: "开局设定不能使用 EJS 模板或可执行脚本。请移除这些内容；EJS 逻辑可放到世界书中，补声明无法解决。",
    };
  }
  if (report.findings.some(({ ruleId }) => INCOMPLETE_RULES.has(ruleId))) {
    return {
      status: "incomplete",
      message: "有文件无法完成检查。请在「版本更新与文件」查看提示，修正后重新检查；原有声明仍保留。",
    };
  }
  return { status: "ready", warnings: addWarnings(report.findings), fileCount: files.length };
}
