import type { ExternalLinksHighestRisk } from "@workshop/contracts";

export function externalLinksHighestRiskBadge(
  highestRisk: ExternalLinksHighestRisk,
): { tone: "danger" | "warning"; label: string; shortLabel: string; description: string } | null {
  if (highestRisk === "high") {
    return {
      tone: "danger",
      label: "含脚本外链",
      shortLabel: "高风险",
      description: "包含脚本发起的非可信外部链接或远程脚本加载，安装前请仔细核对",
    };
  }
  if (highestRisk === "medium") {
    return {
      tone: "warning",
      label: "需留意",
      shortLabel: "需留意",
      description: "包含非可信域名的外部链接，建议安装前核对域名与来源",
    };
  }
  return null;
}
