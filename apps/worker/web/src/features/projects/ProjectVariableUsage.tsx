import type { VariableUsageContract } from "@workshop/contracts";
import {
  classifyVariableWriteRisk,
  groupVariableUsage,
  isEventSignalBusPath,
  type VariableScope,
  variableEntryKey,
} from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { DETAIL_SECTION_CLASS } from "./detailStyles";
import { variableRiskBadgeLabel, variableRiskBadgeTone } from "./variableRiskLabels";

const SCOPE_BADGE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态变量",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};

export function ProjectVariableUsage({ value }: { value: VariableUsageContract | null | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  if (!value || value.entries.length === 0) return null;

  const groups = groupVariableUsage(value.entries);
  const writeCount = value.entries.filter((entry) => entry.access === "write").length;
  const readCount = value.entries.length - writeCount;
  const risks = value.entries
    .map((entry) => classifyVariableWriteRisk(entry))
    .filter((risk): risk is NonNullable<typeof risk> => risk !== null);
  const hasRootWrite = risks.some((risk) => risk.kind === "root");
  const hasCoreDomainOrWildcard = risks.some((risk) => risk.kind === "core_domain" || risk.kind === "core_wildcard");
  const hasClearContainer = risks.some((risk) => risk.tier === "high_yellow");
  const hasYellowWideWrite = risks.some((risk) => risk.tier === "yellow");

  return (
    <section className={DETAIL_SECTION_CLASS}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg text-left transition-colors hover:text-accent-strong"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 text-base font-semibold text-ink">变量影响清单</h3>
          <Badge tone="neutral" size="pill">
            {groups.length} 组路径
          </Badge>
          {writeCount > 0 ? (
            <Badge tone="warning" size="pill">
              {writeCount} 项会修改
            </Badge>
          ) : null}
          {readCount > 0 ? (
            <Badge tone="neutral" size="pill">
              {readCount} 项只读
            </Badge>
          ) : null}
          {hasRootWrite ? (
            <Badge tone="danger" size="pill">
              整树覆写
            </Badge>
          ) : null}
          {hasCoreDomainOrWildcard ? (
            <Badge tone="danger" size="pill">
              核心域整体覆写
            </Badge>
          ) : null}
          {hasClearContainer ? (
            <Badge tone="danger" size="pill">
              清空容器
            </Badge>
          ) : null}
          {hasYellowWideWrite ? (
            <Badge tone="warning" size="pill">
              含宽范围写入
            </Badge>
          ) : null}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
          <span>{expanded ? "收起" : "展开查看"}</span>
          <ChevronRight className={clsx("h-4 w-4 transition-transform", expanded && "rotate-90")} aria-hidden="true" />
        </span>
      </button>

      {expanded ? (
        <div id={panelId} className="grid gap-3 pt-1">
          <p className="m-0 text-compact leading-normal text-muted">
            由系统自动提取（并包含作者补充说明），展示本作品在运行过程中会读取或修改的变量路径，方便玩家判断是否会影响现有存档状态。
          </p>
          <div className="grid gap-2.5">
            {groups.map((group) => (
              <div key={group.id} className="grid gap-2 rounded-lg border border-border bg-surface px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
                  <strong>{group.label}</strong>
                  <Badge tone="worldbook" size="pill">
                    {SCOPE_BADGE_LABELS[group.scope]}
                  </Badge>
                  {group.kind === "custom" ? (
                    <Badge tone="accent" size="pill">
                      扩展新增
                    </Badge>
                  ) : null}
                  <Badge tone={group.hasWrite ? "warning" : "neutral"} size="pill">
                    {group.hasWrite ? "含修改" : "仅读取"}
                  </Badge>
                </div>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {group.entries.map((entry) => {
                    const risk = classifyVariableWriteRisk(entry);
                    const isSignalBus = isEventSignalBusPath(entry);
                    return (
                      <li key={variableEntryKey(entry)} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                        <Badge tone={entry.access === "write" ? "warning" : "neutral"} size="pill">
                          {entry.access === "write" ? "会修改" : "只读"}
                        </Badge>
                        <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                          {entry.path === "*"
                            ? entry.scope === "stat_data"
                              ? "全部游戏状态（*）"
                              : `${SCOPE_BADGE_LABELS[entry.scope]}（*）`
                            : entry.path}
                        </code>
                        {risk ? (
                          <Badge tone={variableRiskBadgeTone(risk)} size="pill">
                            {variableRiskBadgeLabel(risk)}
                          </Badge>
                        ) : null}
                        {isSignalBus ? (
                          <Badge tone="neutral" size="pill">
                            共享信号总线
                          </Badge>
                        ) : null}
                        {entry.note ? <span className="text-xs text-muted">{entry.note}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
