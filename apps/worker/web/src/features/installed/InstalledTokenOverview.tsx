import { Cpu, UserRound } from "lucide-react";
import {
  estimateActiveTokens,
  estimateTotalCount,
  formatPercent,
  formatTokenCount,
  formatTokenRange,
  type InstalledOverviewStats,
  rangeMidpoint,
} from "./installedStats";

export function TokenEstimateSourceBadge({ source, label }: { source: "author" | "system"; label?: string }) {
  const isAuthor = source === "author";
  const Icon = isAuthor ? UserRound : Cpu;
  return (
    <span
      className={
        isAuthor
          ? "inline-flex items-center gap-1 rounded-full border border-emerald-400/55 bg-emerald-500/20 px-2.5 py-0.5 text-[length:var(--fs-xs)] font-semibold text-emerald-200"
          : "inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/18 px-2.5 py-0.5 text-[length:var(--fs-xs)] font-semibold text-amber-200"
      }
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {label ?? (isAuthor ? "人工估算" : "系统估算")}
    </span>
  );
}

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
  stats,
  worldbookCount,
}: {
  stats: InstalledOverviewStats;
  worldbookCount: number;
}) {
  const {
    summary,
    hasSourceSplit,
    authorCount,
    systemCount,
    installedNormal,
    installedPeak,
    otherActive,
    otherTotal,
    totalNormal,
    totalPeak,
  } = stats;
  const { total, installed, other } = summary;
  const hasAuthor = authorCount > 0;
  const totalEntryCount = estimateTotalCount(total);

  const activeTotalVal = hasAuthor ? rangeMidpoint(totalNormal) : estimateActiveTokens(total);
  const activeInstalledVal = hasAuthor ? rangeMidpoint(installedNormal) : estimateActiveTokens(installed);
  const activeOtherVal = hasAuthor ? otherActive : estimateActiveTokens(other);
  const installedPct = formatPercent(activeInstalledVal, activeTotalVal);
  const otherPct = activeTotalVal > 0 ? Math.max(0, 100 - installedPct) : 0;

  const badgeLabel = hasAuthor
    ? systemCount === 0 && otherTotal === 0
      ? "人工估算"
      : systemCount > 0
        ? `含人工估算（${authorCount} 项人工 · ${systemCount} 项系统）`
        : `含人工估算（${authorCount} 项人工 · 基础世界书系统估算）`
    : "系统估算";

  const tiles: MetricTileProps[] = hasAuthor
    ? [
        {
          label: "常态占用（已启用）",
          value: `${formatTokenRange(totalNormal)} token`,
          sub: `已启用 ${formatTokenCount(total.constantCount + total.conditionalCount)} 条（已优先采用人工估算）`,
          breakdown: hasSourceSplit
            ? `工坊模组 ${formatTokenRange(installedNormal)} · 基础及其他约 ${formatTokenCount(otherActive)}`
            : undefined,
        },
        {
          label: "最高占用估算",
          value: `${formatTokenRange(totalPeak)} token`,
          sub: "含全部条目及动态脚本峰值范围",
          breakdown: hasSourceSplit
            ? `工坊模组 ${formatTokenRange(installedPeak)} · 基础及其他约 ${formatTokenCount(otherTotal)}`
            : undefined,
        },
        {
          label: "已关闭条目",
          value: `${formatTokenCount(total.disabledCount)} 条`,
          sub: "当前不计入常态占用",
          breakdown:
            hasSourceSplit && total.disabledCount > 0
              ? `工坊模组 ${formatTokenCount(installed.disabledCount)} 条 · 基础及其他 ${formatTokenCount(other.disabledCount)} 条`
              : undefined,
        },
      ]
    : [
        {
          label: "常驻占用（蓝灯启用）",
          value: `约 ${formatTokenCount(total.constantTokens)} token`,
          sub: `${formatTokenCount(total.constantCount)} 条每轮固定发送`,
          breakdown: hasSourceSplit
            ? `工坊模组约 ${formatTokenCount(installed.constantTokens)} · 基础及其他约 ${formatTokenCount(other.constantTokens)}`
            : undefined,
        },
        {
          label: "按需触发（绿灯启用）",
          value: `约 ${formatTokenCount(total.conditionalTokens)} token`,
          sub: `${formatTokenCount(total.conditionalCount)} 条命中关键词时发送`,
          breakdown: hasSourceSplit
            ? `工坊模组约 ${formatTokenCount(installed.conditionalTokens)} · 基础及其他约 ${formatTokenCount(other.conditionalTokens)}`
            : undefined,
        },
        {
          label: "已关闭条目",
          value: `${formatTokenCount(total.disabledCount)} 条`,
          sub: `约 ${formatTokenCount(total.disabledTokens)} token（当前不计入上下文）`,
          breakdown:
            hasSourceSplit && total.disabledCount > 0
              ? `工坊模组 ${formatTokenCount(installed.disabledCount)} 条 · 基础及其他 ${formatTokenCount(other.disabledCount)} 条`
              : undefined,
        },
      ];

  const totalActiveText = hasAuthor ? formatTokenRange(totalNormal) : `约 ${formatTokenCount(activeTotalVal)}`;
  const installedActiveText = hasAuthor
    ? formatTokenRange(installedNormal)
    : `约 ${formatTokenCount(activeInstalledVal)}`;

  return (
    <section
      className="flex flex-col gap-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4"
      aria-label="上下文占用估算"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-[length:var(--fs-sm)] font-semibold text-[var(--text)]">上下文占用估算</h2>
          <TokenEstimateSourceBadge source={hasAuthor ? "author" : "system"} label={badgeLabel} />
        </div>
        <span className="text-[length:var(--fs-xs)] text-[var(--dim)]">
          已扫 {worldbookCount} 本世界书 · 共 {formatTokenCount(totalEntryCount)} 条
          {total.hasEjs ? ` · 含 ${formatTokenCount(total.ejsEntryCount)} 条动态脚本` : ""}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {tiles.map((tile) => (
          <MetricTile key={tile.label} {...tile} />
        ))}
      </div>

      {hasSourceSplit && activeTotalVal > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)] text-[var(--muted)]">
            <span>已启用条目构成（共 {totalActiveText} token）</span>
            <span className="tabular-nums">
              工坊模组 {installedActiveText}（{installedPct}%） · 基础及其他约 {formatTokenCount(activeOtherVal)}（
              {otherPct}%）
            </span>
          </div>
          <div
            className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--surface-raised)]"
            role="img"
            aria-label={`已启用条目中工坊模组占 ${installedPct}%，基础世界书及其他占 ${otherPct}%`}
          >
            {installedPct > 0 ? (
              <div
                className={
                  hasAuthor
                    ? "h-full bg-emerald-400 transition-[width] duration-200"
                    : "h-full bg-[var(--accent)] transition-[width] duration-200"
                }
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
        {hasAuthor
          ? "标注「人工估算」的模组优先采用本地保存的对应版本作者估算，未标注模组及基础世界书采用本地系统估算；开局设定与正则不计入世界书占用。"
          : "按通用分词规则在本地估算，不同模型分词略有差异；含动态脚本的条目以实际发送内容为准，开局设定与正则不计入世界书占用。"}
      </p>
    </section>
  );
}
