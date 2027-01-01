import { resolveProjectTokenRanges } from "@workshop/domain";
import { Gauge } from "lucide-react";
import type { ProjectDetail } from "../../api";
import { Badge } from "../../components/ui/badge";
import { formatTokenRange, TOKEN_SOURCE_LABEL } from "../../lib/token-format";
import { RAIL_SECTION_CLASS } from "./detailStyles";

export function TokenEstimateRailSection({
  tokenEstimate,
  authorTokenEstimate,
  aiTokenEstimate,
}: Pick<ProjectDetail, "tokenEstimate" | "authorTokenEstimate" | "aiTokenEstimate">) {
  const ranges = resolveProjectTokenRanges(tokenEstimate, authorTokenEstimate, aiTokenEstimate);
  const authorEntries = Object.values(authorTokenEstimate?.entries ?? {});
  const aiEntries = Object.values(aiTokenEstimate?.entries ?? {});
  const hasEntries = authorEntries.length + aiEntries.length > 0;
  if (!ranges.constant && !ranges.peak && !hasEntries) return null;

  const hasOverride = ranges.constantSource !== "system" || ranges.peakSource !== "system";
  const mixed = ranges.constant && ranges.peak && ranges.constantSource !== ranges.peakSource;
  const mainSource = ranges.constant ? ranges.constantSource : ranges.peakSource;
  const enabled = tokenEstimate ? tokenEstimate.constantCount + tokenEstimate.conditionalCount : 0;
  const reference = resolveProjectTokenRanges(tokenEstimate);
  const dynamic = tokenEstimate?.hasEjs && !reference.constant?.max;
  const peakDynamic = dynamic || tokenEstimate?.hasDisabledDynamic;

  return (
    <section className={`${RAIL_SECTION_CLASS} gap-2`} aria-label="Token 占用估算">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Gauge className="size-3.5 text-accent" aria-hidden="true" />
          <span>Token 估算</span>
        </h3>
        {!mixed && (ranges.constant || ranges.peak) ? (
          <Badge tone={hasOverride ? "accent" : "neutral"} size="xs">
            {TOKEN_SOURCE_LABEL[mainSource]}
          </Badge>
        ) : null}
      </div>
      <dl className="m-0 flex flex-col gap-1.5">
        {(["constant", "peak"] as const).map((key) => {
          const range = ranges[key];
          if (!range) return null;
          const source = key === "constant" ? ranges.constantSource : ranges.peakSource;
          const annotations = source === "ai" ? aiEntries : authorEntries;
          const missingDynamic =
            dynamic &&
            annotations.length > 0 &&
            !range.max &&
            annotations.filter((entry) => entry[key] ?? entry.constant).length < enabled;
          return (
            <div key={key} className="flex items-center justify-between gap-2">
              <dt className="text-compact text-muted">
                {key === "constant" ? "常态占用" : "最高占用"}
                {mixed ? `（${TOKEN_SOURCE_LABEL[source]}）` : ""}
              </dt>
              <dd className="m-0 text-compact font-semibold tabular-nums text-ink">
                {formatTokenRange(
                  range,
                  (source === "system" && (key === "peak" ? peakDynamic : dynamic)) || missingDynamic,
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {tokenEstimate && reference.constant && reference.peak ? (
        <p className="m-0 border-t border-dashed border-border pt-1.5 text-xs leading-snug tabular-nums text-muted">
          {hasOverride
            ? `系统估算 · 常态${formatTokenRange(reference.constant, dynamic)} · 最高${formatTokenRange(reference.peak, peakDynamic)}。`
            : ""}
          默认开启 {enabled} 条，关闭 {tokenEstimate.disabledCount} 条。
        </p>
      ) : null}
      {hasEntries ? (
        <p className="m-0 text-xs text-muted">
          {authorEntries.length ? `${authorEntries.length} 条有作者标注。` : ""}
          {aiEntries.length ? `${aiEntries.length} 条有 AI 估算。` : ""}
          {!hasOverride ? "缺少可靠合计，请在预览中逐条查看。" : ""}
        </p>
      ) : null}
      <p className="m-0 text-xs leading-snug text-muted">
        系统按字符粗略模拟 Gemini 计数。部分旧版本仍保留原来的系统估算。
        {tokenEstimate?.hasEjs
          ? `含 ${tokenEstimate.ejsEntryCount} 条动态脚本（EJS），实际占用随存档状态变化。`
          : "常态按默认开启条目累加，最高按全部条目累加。不同模型略有差异。"}
      </p>
    </section>
  );
}
