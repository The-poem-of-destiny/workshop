import { clsx } from "clsx";
import { RefreshCcw } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import type { ProjectExternalLinksSummary } from "../../lib/checkerWorkerProtocol";
import { WorkshopLink } from "../../lib/WorkshopLink";
import { DETAIL_SUBTLE_BTN_CLASS } from "./detailStyles";
import { externalLinkHighestRiskBadge } from "./externalLinkRiskLabels";

const SOURCE_LABELS: Record<string, string> = {
  description: "作品介绍",
  requirements: "依赖说明",
  discordThreadUrl: "社区讨论帖",
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
  charInfoMedia: "角色立绘",
  ejs: "脚本",
};

function trustedGroupLabel(group: ProjectExternalLinksSummary["hostGroups"][number]): string {
  const hasDiscord = group.links.some((link) => link.sources.includes("discordThreadUrl"));
  if (hasDiscord && group.links.every((link) => link.sources.includes("discordThreadUrl"))) {
    return "可信社区链接";
  }
  return hasDiscord ? "可信来源" : "可信媒体来源";
}

export function ProjectExternalLinks({
  summary,
  error,
  retry,
}: {
  summary: ProjectExternalLinksSummary;
  error?: string;
  retry: () => void;
}) {
  const highestRiskBadge = externalLinkHighestRiskBadge(summary.highestRisk);
  return (
    <div className="grid min-h-0 content-start gap-3 overflow-y-auto overscroll-contain p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 text-compact text-muted">
          {summary.hostCount} 个域名 · {summary.totalLinks} 条链接
          {summary.untrustedCount > 0 ? ` · ${summary.untrustedCount} 条非可信` : null}
        </p>
        {highestRiskBadge ? (
          <Badge tone={highestRiskBadge.tone} size="pill" title={highestRiskBadge.description}>
            {highestRiskBadge.label}
          </Badge>
        ) : null}
      </div>
      {summary.totalLinks > 0 && (
        <p className="m-0 text-xs text-muted">
          {summary.hasScriptLinks
            ? "检测到脚本或网络类外部链接，请重点核对脚本行为与目标域名；加载远程资源时，第三方网站可能收到你的 IP 地址。"
            : "打开链接或加载远程资源时，第三方网站可能收到你的 IP 地址。请核对域名和来源。"}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
        >
          <span>仅展示公开说明中的链接。{error}</span>
          <button type="button" className={DETAIL_SUBTLE_BTN_CLASS} onClick={retry}>
            <RefreshCcw aria-hidden="true" />
            重试
          </button>
        </div>
      )}
      {summary.hostGroups.length === 0 ? (
        error ? null : (
          <p className="m-0 text-compact text-muted">在已检查的内容中未检测到外部链接。</p>
        )
      ) : (
        <div className="grid gap-2.5">
          {summary.hostGroups.map((group) => (
            <div
              key={group.hostname}
              className={clsx(
                "grid gap-2 rounded-lg border bg-surface px-3.5 py-3",
                group.hasScriptLinks ? "border-danger-border" : "border-border",
              )}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <strong className="font-mono text-compact text-ink">{group.hostname}</strong>
                <Badge tone="neutral" size="pill">
                  {group.links.length} 条
                </Badge>
                {group.hasScriptLinks ? (
                  <Badge tone="danger" size="pill">
                    含脚本外链
                  </Badge>
                ) : group.trustedOnly ? (
                  <Badge tone="worldbook" size="pill">
                    {trustedGroupLabel(group)}
                  </Badge>
                ) : (
                  <Badge tone="warning" size="pill">
                    非可信
                  </Badge>
                )}
              </div>
              <ul className="m-0 grid list-none gap-1.5 p-0">
                {group.links.map((link) => (
                  <li
                    key={link.url}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/60 pt-1.5 text-xs first:border-t-0 first:pt-0"
                  >
                    <WorkshopLink
                      href={link.url}
                      className="break-all font-mono text-accent-strong underline-offset-2 hover:underline"
                    >
                      {link.url}
                    </WorkshopLink>
                    <div className="flex flex-wrap items-center gap-1">
                      {link.sources.map((src) => (
                        <Badge key={src} tone="muted" size="xs">
                          {SOURCE_LABELS[src] ?? src}
                        </Badge>
                      ))}
                      {link.hasScriptLinks ? (
                        <Badge tone="danger" size="xs">
                          脚本高风险
                        </Badge>
                      ) : link.trusted ? (
                        <Badge tone="worldbook" size="xs">
                          {link.sources.includes("discordThreadUrl") ? "可信社区链接" : "可信"}
                        </Badge>
                      ) : (
                        <Badge tone="warning" size="xs">
                          非可信
                        </Badge>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
