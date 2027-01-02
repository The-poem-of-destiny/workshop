import { Button } from "../../components/ui/button";
import { formatTokenRange, TOKEN_SOURCE_LABEL } from "../../lib/token-format";
import { TokenEstimateSourceBadge } from "./InstalledTokenOverview";
import {
  computeInstanceShare,
  type EffectiveInstanceTokenEstimate,
  estimateEnabledCount,
  estimateTotalCount,
  type InstalledItem,
  type InstalledOverviewStats,
  type InstanceShareInfo,
  isInstanceAllDisabled,
  resolveEffectiveTokenEstimate,
  type TokenEstimateSource,
} from "./installedStats";
import { hasPublishedUpdate, isInstalledVersionCurrent, isInstalledVersionUnknown } from "./version-match";

const BADGE_BASE = "rounded-full border border-border px-2 py-0.5 text-xs";

function sourceLabel(sources: ReadonlySet<TokenEstimateSource>) {
  return (["author", "ai", "system"] as const)
    .filter((source) => sources.has(source))
    .map((source) => TOKEN_SOURCE_LABEL[source])
    .join("、");
}

function InstalledTokenEstimateBlock({
  effective,
  share,
}: {
  effective: EffectiveInstanceTokenEstimate;
  share: InstanceShareInfo | null;
}) {
  const isAuthor = effective.source === "author";
  const { reference } = effective;
  const systemEstimate = effective.systemEstimate;
  const normalLabel = sourceLabel(effective.normalSources);
  const peakLabel = sourceLabel(effective.peakSources);
  const split = normalLabel && peakLabel && normalLabel !== peakLabel;

  return (
    <div
      className={
        isAuthor
          ? "mt-1 flex flex-col gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/[0.06] px-3 py-2"
          : "mt-1 flex flex-col gap-1.5 rounded-lg border border-border/80 bg-surface-raised/55 px-3 py-2"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {!split && <TokenEstimateSourceBadge source={effective.source} label={normalLabel || peakLabel} />}
          <span className="text-ink tabular-nums">
            常态{split ? `（${normalLabel}）` : " "}
            <strong>{formatTokenRange(effective.normal, effective.normalDynamic)}</strong> · 最高
            {split ? `（${peakLabel}）` : " "}
            <strong>{formatTokenRange(effective.peak, effective.peakDynamic)}</strong> token
          </span>
        </div>
        {systemEstimate ? (
          <span className="text-dim tabular-nums">
            已启用 {estimateEnabledCount(systemEstimate)}/{estimateTotalCount(systemEstimate)} 条
            {systemEstimate.hasEjs ? ` · 含 ${systemEstimate.ejsEntryCount} 条动态脚本` : ""}
          </span>
        ) : null}
      </div>
      {reference ? (
        <span className="text-xs text-muted">
          已按本地内容估算。默认设置参考
          {reference.constant
            ? ` · ${TOKEN_SOURCE_LABEL[reference.constantSource]}常态 ${formatTokenRange(reference.constant)}`
            : ""}
          {reference.peak
            ? ` · ${TOKEN_SOURCE_LABEL[reference.peakSource]}最高 ${formatTokenRange(reference.peak)}`
            : ""}
        </span>
      ) : null}
      {share ? (
        <div className="flex items-center gap-2">
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-border/60"
            role="img"
            aria-label={`占已装模组${share.basis === "active" ? "启用占用" : "总估算"} ${share.percent}%`}
          >
            <div
              className={
                isAuthor
                  ? "h-full rounded-full bg-emerald-400 transition-[width] duration-200"
                  : "h-full rounded-full bg-accent transition-[width] duration-200"
              }
              style={{ width: `${share.percent}%` }}
            />
          </div>
          <span className="shrink-0 text-xs text-muted tabular-nums">
            占已装模组{share.basis === "active" ? "常态" : "最高"} {share.percent}%
          </span>
        </div>
      ) : null}
    </div>
  );
}

export type InstalledRowProps = {
  item: InstalledItem;
  overviewStats: InstalledOverviewStats | null;
  mutating: boolean;
  onRetry: () => void;
  onOpen: (item: InstalledItem) => void;
  onOpenWorldbookEntries?: (item: InstalledItem) => void;
  onUpdate: (item: InstalledItem) => void;
  onUninstall: (item: InstalledItem) => void;
  onMigrate: (item: InstalledItem) => void;
};

export function InstalledRow({
  item,
  overviewStats,
  mutating,
  onRetry,
  onOpen,
  onOpenWorldbookEntries,
  onUpdate,
  onUninstall,
  onMigrate,
}: InstalledRowProps) {
  const instance = item.instance;
  const unavailable = !item.failed && item.project === null;
  const update = hasPublishedUpdate(instance, item.project);
  const versionUnknown = isInstalledVersionUnknown(instance);
  const applyCurrent =
    !update && (versionUnknown || instance.state === "localChanged") && Boolean(item.project?.publishedVersionId);
  const currentVersionText = item.project?.versionLabel ? `v${item.project.versionLabel}` : "当前线上版本";
  const installedVersionText = isInstalledVersionCurrent(instance, item.project)
    ? currentVersionText
    : update
      ? "已装旧版本"
      : versionUnknown
        ? "版本未知"
        : "本地记录版本";
  const effective = resolveEffectiveTokenEstimate(item);
  const allDisabled = isInstanceAllDisabled(instance);
  const share = computeInstanceShare(effective, overviewStats);
  const regexLabel =
    instance.regexCount > 0 && instance.enabledRegexCount !== undefined
      ? `${instance.enabledRegexCount}/${instance.regexCount} 条正则启用`
      : `${instance.regexCount} 条正则`;

  return (
    <li className="flex flex-col items-stretch justify-between gap-3 rounded-[10px] border border-border bg-surface p-4 transition-colors duration-150 hover:border-border-strong md:flex-row md:items-center md:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h2 className="m-0 break-words text-base font-semibold text-ink">
          {item.project?.title ?? (unavailable ? "线上作品暂不可用" : "未知工坊项目")}
        </h2>
        <p className="m-0 flex flex-wrap gap-x-3.5 gap-y-1 break-words text-xs text-dim">
          {instance.location.worldbook ? <span>世界书：{instance.location.worldbook}</span> : null}
          {instance.location.character ? <span>所在角色卡：{instance.location.character}</span> : null}
          <span>
            规模：{instance.entryCount} 条世界书 / {regexLabel}
            {(instance.startCount ?? 0) > 0 ? ` / ${instance.startCount} 项开局设定` : ""}
          </span>
        </p>
        <p className="m-0 flex flex-wrap gap-x-3.5 gap-y-1 break-words text-xs text-dim">
          <span>已装状态：{installedVersionText}</span>
          {item.project?.publishedVersionId ? <span>线上最新：{currentVersionText}</span> : null}
        </p>

        {effective ? <InstalledTokenEstimateBlock effective={effective} share={share} /> : null}

        <div className="flex flex-wrap gap-1.5">
          <span className={`${BADGE_BASE} text-muted`}>
            {instance.source === "legacy" ? "旧版安装格式" : "标准安装格式"}
          </span>
          <span
            className={`${BADGE_BASE} ${
              instance.state !== "localChanged" ? "text-dim" : "border-[rgba(217,182,110,0.5)] text-warning"
            }`}
          >
            {instance.state === "clean"
              ? "与安装内容一致"
              : instance.state === "localChanged"
                ? "本地内容有差异"
                : "更新前可预览改动"}
          </span>
          {allDisabled ? <span className={`${BADGE_BASE} text-dim`}>已全部停用</span> : null}
          {update ? (
            <span className={`${BADGE_BASE} border-[rgba(190,164,125,0.5)] text-accent-strong`}>有新版本可更新</span>
          ) : null}
          {item.failed ? (
            <span className={`${BADGE_BASE} border-[rgba(229,138,131,0.45)] text-danger`}>项目信息加载失败</span>
          ) : null}
        </div>

        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-dim select-none">查看内部编号</summary>
          <p className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1 break-words text-xs text-dim">
            <span>安装编号：{instance.instanceId}</span>
            <span>已装版本编号：{instance.version}</span>
            {item.project?.publishedVersionId ? <span>最新版本编号：{item.project.publishedVersionId}</span> : null}
          </p>
        </details>
        {unavailable ? (
          <p className="m-0 text-sm leading-[1.55] text-muted">暂无法获取线上版本，本地内容仍在。</p>
        ) : null}
        {item.failed ? (
          <p className="m-0 text-sm leading-[1.55] text-muted">
            暂时无法获取线上信息，不代表下架；本地已安装模组不受影响。
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-start gap-2 [&>button]:min-h-10 [&>button]:flex-1 md:shrink-0 md:justify-end md:[&>button]:min-h-0 md:[&>button]:flex-none">
        {item.failed ? (
          <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
            重试项目信息
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="secondary" disabled={!item.project} onClick={() => onOpen(item)}>
          项目详情
        </Button>
        {onOpenWorldbookEntries && instance.entryCount > 0 ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => onOpenWorldbookEntries(item)}>
            查看条目
          </Button>
        ) : null}
        {update || applyCurrent ? (
          <Button type="button" size="sm" disabled={mutating || !item.project} onClick={() => onUpdate(item)}>
            {applyCurrent ? "预览应用当前版" : "更新"}
          </Button>
        ) : null}
        {instance.location.worldbook ? (
          <Button type="button" size="sm" variant="secondary" disabled={mutating} onClick={() => onMigrate(item)}>
            迁移世界书位置
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" disabled={mutating} onClick={() => onUninstall(item)}>
          卸载
        </Button>
      </div>
    </li>
  );
}
