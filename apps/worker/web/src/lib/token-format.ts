import type { TokenRangeContract } from "@workshop/contracts";
import type { resolveWorldbookEntryTokenRanges } from "@workshop/domain";

const NUM_FMT = new Intl.NumberFormat("zh-CN");
export const TOKEN_SOURCE_LABEL = { author: "作者标注", ai: "AI 估算", system: "系统估算" };

export function formatTokenCount(tokens: number): string {
  return NUM_FMT.format(Math.max(0, Math.round(tokens)));
}

export function formatTokenRange(range: TokenRangeContract | undefined, dynamic = false): string {
  if (!range) return "暂无估算";
  if (dynamic && range.max === 0) return "随运行变化";
  const value =
    range.min === range.max
      ? `约 ${formatTokenCount(range.min)}`
      : `${formatTokenCount(range.min)} ~ ${formatTokenCount(range.max)}`;
  return dynamic ? `${value} + 动态内容` : value;
}

export function formatEntryTokenRanges(tokens: ReturnType<typeof resolveWorldbookEntryTokenRanges>, enabled: boolean) {
  const peak = formatTokenRange(tokens.peak, tokens.peakDynamic);
  const peakLabel = TOKEN_SOURCE_LABEL[tokens.peakSource];
  if (!enabled) return `${peakLabel} · 开启后最高 ${peak}`;
  const normal = formatTokenRange(tokens.constant, tokens.constantDynamic);
  const source = TOKEN_SOURCE_LABEL[tokens.constantSource];
  if (source === peakLabel && normal === peak) return `${source} ${normal}`;
  return `${source}常态 ${normal} · ${source === peakLabel ? "" : peakLabel}最高 ${peak}`;
}
