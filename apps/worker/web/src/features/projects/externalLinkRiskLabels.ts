import type { ExternalLinkHighestRisk } from "../../lib/checkerWorkerProtocol";

export function externalLinkHighestRiskBadge(highestRisk: ExternalLinkHighestRisk): {
  tone: "danger" | "warning";
  label: string;
  compactLabel: string;
  description: string;
} | null {
  if (highestRisk === "high") {
    return {
      tone: "danger",
      label: "含脚本外链",
      compactLabel: "高风险",
      description: "包含脚本网络请求、外链脚本或跳转行为，安装前请重点核对目标域名与用途",
    };
  }
  if (highestRisk === "medium") {
    return {
      tone: "warning",
      label: "需留意",
      compactLabel: "需留意",
      description: "包含未列入默认可信名单的外部链接，建议安装前核对域名和来源",
    };
  }
  return null;
}
