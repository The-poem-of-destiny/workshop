import type { VariableUsageContract } from "@workshop/contracts";
import {
  classifyVariableWriteRisk,
  groupVariableUsage,
  isEventSignalBusPath,
  type VariableScope,
  type VariableUsageEntry,
  variableEntryKey,
} from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { DETAIL_SECTION_CLASS } from "./detailStyles";
import { variableRiskBadgeLabel, variableRiskBadgeTone } from "./variableRiskLabels";

const SCOPE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};

function entryRiskRank(entry: VariableUsageEntry): number {
  const risk = classifyVariableWriteRisk(entry);
  if (risk?.tier === "red") return 0;
  if (risk?.tier === "high_yellow") return 1;
  if (risk?.tier === "yellow") return 2;
  return entry.access === "write" ? 3 : 4;
}

export function ProjectVariableUsage({ value }: { value: VariableUsageContract | null | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  if (!value || value.entries.length === 0) return null;

  const groups = groupVariableUsage(value.entries).map((group) => ({
    ...group,
    entries: [...group.entries].sort((left, right) => entryRiskRank(left) - entryRiskRank(right)),
  }));
  const writeCount = value.entries.filter((entry) => entry.access === "write").length;
  const readCount = value.entries.length - writeCount;
  const risks = value.entries
    .map((entry) => classifyVariableWriteRisk(entry))
    .filter((risk): risk is NonNullable<typeof risk> => risk !== null);
  const hasRootWrite = risks.some((risk) => risk.kind === "root");
  const hasCoreDomainOrWildcard = risks.some((risk) => risk.kind === "core_domain" || risk.kind === "core_wildcard");
  const hasClearContainer = risks.some((risk) => risk.tier === "high_yellow");
  const hasYellowWideWrite = risks.some((risk) => risk.tier === "yellow");

  const summaryParts = [
    writeCount > 0 ? `${writeCount} 项修改` : null,
    readCount > 0 ? `${readCount} 项读取` : null,
  ].filter(Boolean);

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
          <span className="text-xs text-muted">{summaryParts.join(" · ")}</span>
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
        <div id={panelId} className="grid gap-2.5 pt-1">
          <p className="m-0 text-xs leading-normal text-muted">
            由系统自动提取，重点标出宽范围或清空容器写入，便于判断是否会影响现有存档。
          </p>
          <div className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface">
            {groups.map((group) => (
              <div key={group.id} className="grid gap-2 px-3.5 py-3">
                <div className="flex items-baseline gap-2">
                  <strong className="text-xs font-semibold text-ink">{group.label}</strong>
                  {group.kind === "custom" ? <span className="text-[11px] text-accent-strong">扩展新增</span> : null}
                </div>
                <ul className="m-0 grid list-none gap-1.5 p-0">
                  {group.entries.map((entry) => {
                    const risk = classifyVariableWriteRisk(entry);
                    const isSignalBus = isEventSignalBusPath(entry);
                    return (
                      <li key={variableEntryKey(entry)} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span
                          className={clsx(
                            "w-7 shrink-0 text-[11px] font-medium",
                            entry.access === "write" ? "text-warning" : "text-dim",
                          )}
                        >
                          {entry.access === "write" ? "修改" : "读取"}
                        </span>
                        <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-ink [overflow-wrap:anywhere]">
                          {entry.path === "*"
                            ? entry.scope === "stat_data"
                              ? "全部游戏状态（*）"
                              : `${SCOPE_LABELS[entry.scope]}（*）`
                            : entry.path}
                        </code>
                        {risk ? (
                          <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                            {variableRiskBadgeLabel(risk)}
                          </Badge>
                        ) : null}
                        {isSignalBus ? <span className="text-[11px] text-dim">共享信号总线</span> : null}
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
