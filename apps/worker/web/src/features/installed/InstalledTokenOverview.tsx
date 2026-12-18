import type { InstallTokenSummary } from "@workshop/contracts";
import { estimateActiveTokens, estimateTotalCount, formatPercent, formatTokenCount } from "./installedStats";

type MetricTileProps = {
  label: string;
  value: string;
  sub: string;
  breakdown?: string;
};

function MetricTile({ label, value, sub, breakdown }: MetricTileProps) {
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-raised)]/60 px-3.5 py-3">
      <div className="text-[length:var(--fs-xs)] text-[var(--muted)]">{label}</div>
      <div className="mt-1 text-[length:var(--fs-base)] font-semibold text-[var(--text)] tabular-nums">{value}</div>
      <div className="mt-0.5 text-[length:var(--fs-xs)] text-[var(--dim)]">{sub}</div>
      {breakdown ? <div className="mt-1 text-[length:var(--fs-xs)] text-[var(--muted)]">{breakdown}</div> : null}
    </div>
  );
}

export function InstalledTokenOverview({
  summary,
  worldbookCount,
  hasSourceSplit,
}: {
  summary: InstallTokenSummary;
  worldbookCount: number;
  hasSourceSplit: boolean;
}) {
  const { total, installed, other } = summary;
  const totalActive = estimateActiveTokens(total);
  const installedActive = estimateActiveTokens(installed);
  const otherActive = estimateActiveTokens(other);
  const installedPct = formatPercent(installedActive, totalActive);
  const otherPct = totalActive > 0 ? Math.max(0, 100 - installedPct) : 0;
  const totalEntryCount = estimateTotalCount(total);

  return (
    <section
      className="flex flex-col gap-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4"
      aria-label="上下文占用估算"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[length:var(--fs-sm)] font-semibold text-[var(--text)]">上下文占用估算</h2>
        <span className="text-[length:var(--fs-xs)] text-[var(--dim)]">
          已扫 {worldbookCount} 本世界书 · 共 {formatTokenCount(totalEntryCount)} 条
          {total.hasEjs ? ` · 含 ${formatTokenCount(total.ejsEntryCount)} 条动态脚本` : ""}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <MetricTile
          label="常驻占用（蓝灯启用）"
          value={`约 ${formatTokenCount(total.constantTokens)} token`}
          sub={`${formatTokenCount(total.constantCount)} 条每轮固定发送`}
          breakdown={
            hasSourceSplit
              ? `工坊模组约 ${formatTokenCount(installed.constantTokens)} · 基础及其他约 ${formatTokenCount(other.constantTokens)}`
              : undefined
          }
        />
        <MetricTile
          label="按需触发（绿灯启用）"
          value={`约 ${formatTokenCount(total.conditionalTokens)} token`}
          sub={`${formatTokenCount(total.conditionalCount)} 条命中关键词时发送`}
          breakdown={
            hasSourceSplit
              ? `工坊模组约 ${formatTokenCount(installed.conditionalTokens)} · 基础及其他约 ${formatTokenCount(other.conditionalTokens)}`
              : undefined
          }
        />
        <MetricTile
          label="已关闭条目"
          value={`${formatTokenCount(total.disabledCount)} 条`}
          sub={`约 ${formatTokenCount(total.disabledTokens)} token（当前不计入上下文）`}
          breakdown={
            hasSourceSplit && total.disabledCount > 0
              ? `工坊模组 ${formatTokenCount(installed.disabledCount)} 条 · 基础及其他 ${formatTokenCount(other.disabledCount)} 条`
              : undefined
          }
        />
      </div>

      {hasSourceSplit && totalActive > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)] text-[var(--muted)]">
            <span>已启用条目构成（共约 {formatTokenCount(totalActive)} token）</span>
            <span className="tabular-nums">
              工坊模组约 {formatTokenCount(installedActive)}（{installedPct}%） · 基础及其他约{" "}
              {formatTokenCount(otherActive)}（{otherPct}%）
            </span>
          </div>
          <div
            className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--surface-raised)]"
            role="img"
            aria-label={`已启用条目中工坊模组占 ${installedPct}%，基础世界书及其他占 ${otherPct}%`}
          >
            {installedPct > 0 ? (
              <div
                className="h-full bg-[var(--accent)] transition-[width] duration-200"
                style={{ width: `${installedPct}%` }}
              />
            ) : null}
            {otherPct > 0 ? (
              <div
                className="h-full bg-[var(--dim)]/55 transition-[width] duration-200"
                style={{ width: `${otherPct}%` }}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <p className="m-0 text-[length:var(--fs-xs)] text-[var(--dim)]">
        按通用分词规则在本地估算，不同模型分词略有差异；含动态脚本的条目以实际发送内容为准，开局设定与正则不计入世界书占用。
      </p>
    </section>
  );
}
