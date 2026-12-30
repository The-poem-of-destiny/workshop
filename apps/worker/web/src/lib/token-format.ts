import type { TokenRangeContract } from "@workshop/contracts";

const NUM_FMT = new Intl.NumberFormat("zh-CN");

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
