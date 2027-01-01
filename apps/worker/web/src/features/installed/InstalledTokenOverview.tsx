import { Cpu, UserRound } from "lucide-react";
import { formatTokenCount, formatTokenRange, TOKEN_SOURCE_LABEL } from "../../lib/token-format";
import {
  estimateTotalCount,
  formatPercent,
  type InstalledOverviewStats,
  rangeMidpoint,
  type TokenEstimateSource,
} from "./installedStats";

export function TokenEstimateSourceBadge({ source, label }: { source: TokenEstimateSource; label?: string }) {
  const isAuthor = source === "author";
  const Icon = isAuthor ? UserRound : Cpu;
  return (
    <span
      className={
        isAuthor
          ? "inline-flex items-center gap-1 rounded-full border border-emerald-400/55 bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-200"
          : "inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/18 px-2.5 py-0.5 text-xs font-semibold text-amber-200"
      }
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {label || TOKEN_SOURCE_LABEL[source]}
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
    <div className="rounded-lg border border-border bg-surface-raised/60 px-3.5 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-base font-semibold text-ink tabular-nums">{value}</div>
      <div className="mt-0.5 text-xs text-dim">{sub}</div>
      {breakdown ? <div className="mt-1 text-xs text-muted">{breakdown}</div> : null}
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
    aiCount,
    systemCount,
    normalDynamic,
    peakDynamic,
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

  const activeTotalVal = rangeMidpoint(totalNormal);
  const activeInstalledVal = rangeMidpoint(installedNormal);
  const activeOtherVal = otherActive;
  const installedPct = formatPercent(activeInstalledVal, activeTotalVal);
  const otherPct = activeTotalVal > 0 ? Math.max(0, 100 - installedPct) : 0;

  const badgeLabel = [
    hasAuthor && `${authorCount} 项含作者标注`,
    aiCount > 0 && `${aiCount} 项含 AI 估算`,
    systemCount > 0 && `${systemCount} 项仅用系统估算`,
  ]
    .filter(Boolean)
    .join(" · ");
  const otherDynamic = other.hasEjs && !otherActive;
  const otherPeakDynamic = otherDynamic || other.hasDisabledDynamic;
  const totalActiveText = formatTokenRange(totalNormal, normalDynamic || otherDynamic);
  const installedActiveText = formatTokenRange(installedNormal, normalDynamic);
  const tiles: MetricTileProps[] = [
    {
      label: "常态占用（已启用）",
      value: `${totalActiveText} token`,
      sub: `已启用 ${formatTokenCount(total.constantCount + total.conditionalCount)} 条（常驻 ${total.constantCount} 条 · 按需 ${total.conditionalCount} 条）`,
      breakdown: hasSourceSplit
        ? `工坊模组 ${installedActiveText} · 基础及其他${otherDynamic ? "随运行变化" : `约 ${formatTokenCount(otherActive)}`}`
        : undefined,
    },
    {
      label: "最高占用估算",
      value: `${formatTokenRange(totalPeak, peakDynamic || otherPeakDynamic)} token`,
      sub: "按全部条目开启估算",
      breakdown: hasSourceSplit
        ? `工坊模组 ${formatTokenRange(installedPeak, peakDynamic)} · 基础及其他${formatTokenRange({ min: otherTotal, max: otherTotal }, otherPeakDynamic)}`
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
  ];

  return (
    <section
      className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface p-4"
      aria-label="上下文占用估算"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-sm font-semibold text-ink">上下文占用估算</h2>
          <TokenEstimateSourceBadge source={hasAuthor ? "author" : aiCount ? "ai" : "system"} label={badgeLabel} />
        </div>
        <span className="text-xs text-dim">
          已扫 {worldbookCount} 本世界书 · 共 {formatTokenCount(totalEntryCount)} 条
          {total.hasEjs ? ` · 含 ${formatTokenCount(total.ejsEntryCount)} 条动态脚本` : ""}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {tiles.map((tile) => (
          <MetricTile key={tile.label} {...tile} />
        ))}
      </div>

      {hasSourceSplit && activeTotalVal > 0 && !normalDynamic && !otherDynamic ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>已启用条目构成（共 {totalActiveText} token）</span>
            <span className="tabular-nums">
              工坊模组 {installedActiveText}（{installedPct}%） · 基础及其他约 {formatTokenCount(activeOtherVal)}（
              {otherPct}%）
            </span>
          </div>
          <div
            className="flex h-2 w-full overflow-hidden rounded-full bg-surface-raised"
            role="img"
            aria-label={`已启用条目中工坊模组占 ${installedPct}%，基础世界书及其他占 ${otherPct}%`}
          >
            {installedPct > 0 ? (
              <div
                className={
                  hasAuthor
                    ? "h-full bg-emerald-400 transition-[width] duration-200"
                    : "h-full bg-accent transition-[width] duration-200"
                }
                style={{ width: `${installedPct}%` }}
              />
            ) : null}
            {otherPct > 0 ? (
              <div className="h-full bg-dim/55 transition-[width] duration-200" style={{ width: `${otherPct}%` }} />
            ) : null}
          </div>
        </div>
      ) : null}

      <p className="m-0 text-xs text-dim">
        {hasAuthor || aiCount
          ? "优先采用已装版本的作者标注，缺少时依次采用 AI 估算、系统估算。更改开关或内容后按条目重算，正文有改动的条目用系统估算。正则与开局设定不计入占用。"
          : "按通用分词规则在本地估算，不同模型分词略有差异；含动态脚本的条目以实际发送内容为准，开局设定与正则不计入世界书占用。"}
      </p>
    </section>
  );
}
