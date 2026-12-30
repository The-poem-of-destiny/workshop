import type { AuthorTokenEstimateContract, WorldbookTokenEstimateContract } from "@workshop/contracts";
import { resolveProjectTokenRanges } from "@workshop/domain";
import { Gauge } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { formatTokenRange } from "../../lib/token-format";
import { RAIL_SECTION_CLASS } from "./detailStyles";

export function TokenEstimateRailSection({
  tokenEstimate,
  authorTokenEstimate,
}: {
  tokenEstimate?: WorldbookTokenEstimateContract | null;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
}) {
  const ranges = resolveProjectTokenRanges(tokenEstimate, authorTokenEstimate);
  if (!ranges.constant && !ranges.peak) return null;

  const hasAuthor = Boolean(authorTokenEstimate?.constant || authorTokenEstimate?.peak);
  const enabled = tokenEstimate ? tokenEstimate.constantCount + tokenEstimate.conditionalCount : 0;
  const annotated = Object.keys(authorTokenEstimate?.entries ?? {}).length;
  const reference = resolveProjectTokenRanges(tokenEstimate);
  const dynamic = tokenEstimate?.hasEjs && !reference.constant?.max;

  return (
    <section className={`${RAIL_SECTION_CLASS} gap-2`} aria-label="Token 占用估算">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Gauge className="size-3.5 text-accent" aria-hidden="true" />
          <span>Token 估算</span>
        </h3>
        <Badge tone={hasAuthor ? "accent" : "neutral"} size="xs">
          {hasAuthor ? "作者标注" : "系统估算"}
        </Badge>
      </div>
      <dl className="m-0 flex flex-col gap-1.5">
        {(["constant", "peak"] as const).map((key) => {
          const range = ranges[key];
          if (!range) return null;
          const fallback = !authorTokenEstimate?.[key];
          return (
            <div key={key} className="flex items-center justify-between gap-2">
              <dt className="text-compact text-muted">
                {key === "constant" ? "常态占用" : "最高占用"}
                {hasAuthor && fallback ? "（系统）" : ""}
              </dt>
              <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
                {formatTokenRange(range, fallback && dynamic)}
              </dd>
            </div>
          );
        })}
      </dl>
      {tokenEstimate && reference.constant && reference.peak ? (
        <p className="m-0 border-t border-dashed border-border pt-1.5 text-xs leading-snug tabular-nums text-muted">
          {hasAuthor
            ? `系统参考 · 常态${formatTokenRange(reference.constant, dynamic)} · 最高${formatTokenRange(reference.peak, dynamic)}。`
            : ""}
          默认开启 {enabled} 条，关闭 {tokenEstimate.disabledCount} 条。
          {annotated > 0 ? `其中 ${annotated} 条有作者标注。` : ""}
        </p>
      ) : null}
      <p className="m-0 text-xs leading-snug text-muted">
        {tokenEstimate?.hasEjs
          ? `含 ${tokenEstimate.ejsEntryCount} 条动态脚本（EJS），实际占用随存档状态变化。`
          : "常态按默认开启条目累加，最高按全部条目累加。不同模型略有差异。"}
      </p>
    </section>
  );
}
