import type {
  AuthorTokenEstimateContract,
  TokenRangeContract,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { Gauge } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { RAIL_SECTION_CLASS } from "./detailStyles";

const NUM_FMT = new Intl.NumberFormat("zh-CN");

function formatRange(range: TokenRangeContract): string {
  if (range.min === range.max) return `约 ${NUM_FMT.format(range.min)}`;
  return `${NUM_FMT.format(range.min)} ~ ${NUM_FMT.format(range.max)}`;
}

export function TokenEstimateRailSection({
  tokenEstimate,
  authorTokenEstimate,
}: {
  tokenEstimate?: WorldbookTokenEstimateContract | null;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
}) {
  if (!tokenEstimate && !authorTokenEstimate) return null;

  const hasAuthor = Boolean(authorTokenEstimate && (authorTokenEstimate.constant || authorTokenEstimate.peak));
  const systemNormalTokens = tokenEstimate ? tokenEstimate.constantTokens + tokenEstimate.conditionalTokens : 0;
  const systemPeakTokens = tokenEstimate
    ? tokenEstimate.constantTokens + tokenEstimate.conditionalTokens + tokenEstimate.disabledTokens
    : 0;
  const systemEnabledCount = tokenEstimate ? tokenEstimate.constantCount + tokenEstimate.conditionalCount : 0;
  const systemTotalCount = tokenEstimate ? systemEnabledCount + tokenEstimate.disabledCount : 0;
  const annotatedEntriesCount = authorTokenEstimate?.entries ? Object.keys(authorTokenEstimate.entries).length : 0;

  return (
    <section className={`${RAIL_SECTION_CLASS} gap-2`} aria-label="Token 占用估算">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Gauge className="size-3.5 text-accent" aria-hidden="true" />
          <span>Token 估算</span>
        </h3>
        <Badge tone={hasAuthor ? "accent" : "neutral"} size="xs">
          {hasAuthor ? (annotatedEntriesCount > 0 ? "条目合并" : "作者标注") : "系统估算"}
        </Badge>
      </div>

      {hasAuthor && authorTokenEstimate ? (
        <>
          <dl className="m-0 flex flex-col gap-1.5">
            {authorTokenEstimate.constant ? (
              <div className="flex items-center justify-between gap-2">
                <dt className="inline-flex items-center gap-1.5 text-compact text-muted">常态占用</dt>
                <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
                  {formatRange(authorTokenEstimate.constant)}
                </dd>
              </div>
            ) : null}
            {authorTokenEstimate.peak ? (
              <div className="flex items-center justify-between gap-2">
                <dt className="inline-flex items-center gap-1.5 text-compact text-muted">最高占用</dt>
                <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
                  {formatRange(authorTokenEstimate.peak)}
                </dd>
              </div>
            ) : null}
          </dl>
          {tokenEstimate ? (
            <p className="m-0 border-t border-dashed border-border pt-1.5 text-xs leading-snug tabular-nums text-muted">
              系统静态参考：常态约 {NUM_FMT.format(systemNormalTokens)}（开启 {systemEnabledCount} 条）· 最高约{" "}
              {NUM_FMT.format(systemPeakTokens)}（共 {systemTotalCount} 条）
            </p>
          ) : null}
        </>
      ) : tokenEstimate ? (
        <dl className="m-0 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <dt className="inline-flex items-center gap-1.5 text-compact text-muted">常态占用</dt>
            <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
              约 {NUM_FMT.format(systemNormalTokens)}
              <span className="text-xs font-normal text-muted"> · 开启 {systemEnabledCount} 条</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="inline-flex items-center gap-1.5 text-compact text-muted">最高占用</dt>
            <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
              约 {NUM_FMT.format(systemPeakTokens)}
              <span className="text-xs font-normal text-muted"> · 共 {systemTotalCount} 条</span>
            </dd>
          </div>
          {tokenEstimate.disabledCount > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="inline-flex items-center gap-1.5 text-compact text-muted">默认关闭</dt>
              <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
                <span className="text-xs font-normal text-muted">{tokenEstimate.disabledCount} 条（仅计入最高）</span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      <p className="m-0 text-xs leading-snug text-muted">
        {tokenEstimate?.hasEjs
          ? `含 ${tokenEstimate.ejsEntryCount} 条动态脚本（EJS），实际占用随存档状态变化。`
          : "常态按默认开启条目累加，最高按全部条目累加；不同模型略有差异。"}
      </p>
    </section>
  );
}
