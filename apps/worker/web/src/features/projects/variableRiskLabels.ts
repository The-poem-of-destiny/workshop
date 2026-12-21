import type { VariableWriteRisk, VariableWriteRiskKind } from "@workshop/domain";

const RISK_KIND_LABELS: Record<VariableWriteRiskKind, string> = {
  root: "整树覆写",
  core_domain: "核心域整体覆写",
  core_wildcard: "主角动态顶层写入",
  clear_container: "清空容器",
  shared_container: "共享容器写入",
  composite_container: "复合状态块写入",
  shared_wildcard: "批量动态写入",
  partner_object: "单角色整对象写入",
  news_board: "整版块写入",
};

export function variableRiskBadgeLabel(risk: VariableWriteRisk): string {
  return RISK_KIND_LABELS[risk.kind];
}

export function variableRiskBadgeTone(risk: VariableWriteRisk): "danger" | "warning" {
  return risk.tier === "red" || risk.tier === "high_yellow" ? "danger" : "warning";
}
