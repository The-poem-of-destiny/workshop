import type {
  AuthorTokenEstimateContract,
  InstallInstance,
  InstallScan,
  InstallTokenSummary,
  TokenRangeContract,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import type { ProjectSummary } from "../../api";
import {
  type AuthorTokenEstimateCacheMap,
  hasUsableAuthorTokenEstimate,
  resolveInstanceAuthorTokenEstimate,
} from "./authorTokenEstimateCache";
import { installedVersionState } from "./version-match";

export type InstalledItem = ReturnType<typeof installedItem>;

export function installedItem(
  instance: InstallInstance,
  project: ProjectSummary | null | undefined,
  failed: boolean,
  cache: AuthorTokenEstimateCacheMap,
) {
  const versionState = installedVersionState(instance, project);
  const online = versionState === "current" ? project?.authorTokenEstimate : null;
  return {
    instance,
    project,
    failed,
    versionState,
    authorTokenEstimate: resolveInstanceAuthorTokenEstimate(instance, online, cache),
  };
}

export type InstalledSortKey = "default" | "constant-desc" | "total-desc" | "entries-desc";
export type InstalledFilterKey = "all" | "updates" | "local-changed" | "legacy" | "disabled";
export type TokenEstimateSource = "author" | "system";

export interface EffectiveInstanceTokenEstimate {
  source: TokenEstimateSource;
  normal: TokenRangeContract;
  peak: TokenRangeContract;
  authorEstimate?: AuthorTokenEstimateContract;
  systemEstimate?: WorldbookTokenEstimateContract;
}

export interface InstalledOverviewStats {
  summary: InstallTokenSummary;
  hasSourceSplit: boolean;
  authorCount: number;
  systemCount: number;
  installedNormal: TokenRangeContract;
  installedPeak: TokenRangeContract;
  otherActive: number;
  otherTotal: number;
  totalNormal: TokenRangeContract;
  totalPeak: TokenRangeContract;
}

const NUM_FMT = new Intl.NumberFormat("zh-CN");

export function formatTokenCount(tokens: number): string {
  return NUM_FMT.format(Math.max(0, Math.round(tokens)));
}

export function formatTokenRange(range: TokenRangeContract): string {
  if (range.min === range.max) return `约 ${formatTokenCount(range.min)}`;
  return `${formatTokenCount(range.min)} ~ ${formatTokenCount(range.max)}`;
}

export function rangeMidpoint(range: TokenRangeContract): number {
  return (range.min + range.max) / 2;
}

function addTokenRanges(a: TokenRangeContract, b: TokenRangeContract): TokenRangeContract {
  return { min: a.min + b.min, max: a.max + b.max };
}

export function formatPercent(part: number, whole: number): number {
  if (whole <= 0 || part <= 0) return 0;
  return Math.min(100, Math.round((part / whole) * 100));
}

export function estimateActiveTokens(estimate: WorldbookTokenEstimateContract | null | undefined): number {
  if (!estimate) return 0;
  return estimate.constantTokens + estimate.conditionalTokens;
}

export function estimateTotalTokens(estimate: WorldbookTokenEstimateContract | null | undefined): number {
  if (!estimate) return 0;
  return estimate.constantTokens + estimate.conditionalTokens + estimate.disabledTokens;
}

export function estimateEnabledCount(estimate: WorldbookTokenEstimateContract | null | undefined): number {
  if (!estimate) return 0;
  return estimate.constantCount + estimate.conditionalCount;
}

export function estimateTotalCount(estimate: WorldbookTokenEstimateContract | null | undefined): number {
  if (!estimate) return 0;
  return estimate.constantCount + estimate.conditionalCount + estimate.disabledCount;
}

export function isInstanceAllDisabled(instance: InstallInstance): boolean {
  const estimate = instance.tokenEstimate;
  if (!estimate) return false;
  const activeRegexCount = instance.enabledRegexCount ?? instance.regexCount;
  if (activeRegexCount > 0 || (instance.startCount ?? 0) > 0) return false;
  return estimate.disabledCount > 0 && estimate.constantCount === 0 && estimate.conditionalCount === 0;
}

function emptyTokenEstimate(): WorldbookTokenEstimateContract {
  return {
    schemaVersion: 1,
    constantTokens: 0,
    conditionalTokens: 0,
    disabledTokens: 0,
    constantCount: 0,
    conditionalCount: 0,
    disabledCount: 0,
    hasEjs: false,
    ejsEntryCount: 0,
  };
}

export function sumTokenEstimates(
  estimates: readonly WorldbookTokenEstimateContract[],
): WorldbookTokenEstimateContract {
  const acc = emptyTokenEstimate();
  for (const item of estimates) {
    acc.constantTokens += item.constantTokens;
    acc.conditionalTokens += item.conditionalTokens;
    acc.disabledTokens += item.disabledTokens;
    acc.constantCount += item.constantCount;
    acc.conditionalCount += item.conditionalCount;
    acc.disabledCount += item.disabledCount;
    acc.ejsEntryCount += item.ejsEntryCount;
  }
  acc.hasEjs = acc.ejsEntryCount > 0;
  return acc;
}

export function resolveEffectiveTokenEstimate(item: InstalledItem): EffectiveInstanceTokenEstimate | null {
  const author = item.authorTokenEstimate ?? item.instance.authorTokenEstimate;
  if (hasUsableAuthorTokenEstimate(author)) {
    const normal = author.constant ?? author.peak!;
    const peak = author.peak ?? author.constant!;
    return {
      source: "author",
      normal,
      peak,
      authorEstimate: author,
      systemEstimate: item.instance.tokenEstimate,
    };
  }
  const system = item.instance.tokenEstimate;
  if (!system) return null;
  const active = estimateActiveTokens(system);
  const total = estimateTotalTokens(system);
  return {
    source: "system",
    normal: { min: active, max: active },
    peak: { min: total, max: total },
    systemEstimate: system,
  };
}

export function resolveInstalledTokenSummary(
  scan: InstallScan | null,
  items: readonly InstalledItem[],
): InstallTokenSummary | null {
  if (!scan) return null;
  if (scan.tokenSummary) return scan.tokenSummary;
  const estimates = items
    .map((item) => item.instance.tokenEstimate)
    .filter((estimate): estimate is WorldbookTokenEstimateContract => Boolean(estimate));
  if (estimates.length === 0) return null;
  const installed = sumTokenEstimates(estimates);
  return {
    total: installed,
    installed,
    other: emptyTokenEstimate(),
  };
}

export function resolveInstalledOverviewStats(
  scan: InstallScan | null,
  items: readonly InstalledItem[],
): InstalledOverviewStats | null {
  if (!scan) return null;
  const summary = resolveInstalledTokenSummary(scan, items);
  let authorCount = 0;
  let systemCount = 0;
  let installedNormal: TokenRangeContract = { min: 0, max: 0 };
  let installedPeak: TokenRangeContract = { min: 0, max: 0 };

  for (const item of items) {
    const effective = resolveEffectiveTokenEstimate(item);
    if (!effective) continue;
    if (effective.source === "author") authorCount += 1;
    else systemCount += 1;

    if (!isInstanceAllDisabled(item.instance)) {
      installedNormal = addTokenRanges(installedNormal, effective.normal);
    }
    installedPeak = addTokenRanges(installedPeak, effective.peak);
  }

  if (!summary && authorCount === 0) return null;
  const resolvedSummary = summary ?? {
    total: emptyTokenEstimate(),
    installed: emptyTokenEstimate(),
    other: emptyTokenEstimate(),
  };
  const otherActive = estimateActiveTokens(resolvedSummary.other);
  const otherTotal = estimateTotalTokens(resolvedSummary.other);
  const totalNormal = addTokenRanges(installedNormal, { min: otherActive, max: otherActive });
  const totalPeak = addTokenRanges(installedPeak, { min: otherTotal, max: otherTotal });

  return {
    summary: resolvedSummary,
    hasSourceSplit: Boolean(scan.tokenSummary),
    authorCount,
    systemCount,
    installedNormal,
    installedPeak,
    otherActive,
    otherTotal,
    totalNormal,
    totalPeak,
  };
}

export type InstanceShareInfo = {
  percent: number;
  basis: "active" | "total";
};

export function computeInstanceShare(
  item: InstalledItem,
  overview: Pick<InstalledOverviewStats, "installedNormal" | "installedPeak"> | null | undefined,
): InstanceShareInfo | null {
  const effective = resolveEffectiveTokenEstimate(item);
  if (!effective || !overview) return null;
  const installedActive = rangeMidpoint(overview.installedNormal);
  if (installedActive > 0) {
    const itemActive = isInstanceAllDisabled(item.instance) ? 0 : rangeMidpoint(effective.normal);
    return {
      percent: formatPercent(itemActive, installedActive),
      basis: "active",
    };
  }
  const installedAll = rangeMidpoint(overview.installedPeak);
  if (installedAll > 0) {
    return {
      percent: formatPercent(rangeMidpoint(effective.peak), installedAll),
      basis: "total",
    };
  }
  return { percent: 0, basis: "active" };
}

export const installedFilters: Record<InstalledFilterKey, (item: InstalledItem) => boolean> = {
  all: () => true,
  updates: (item) => item.versionState === "update",
  "local-changed": ({ instance }) => instance.state === "localChanged",
  legacy: ({ instance }) => instance.source === "legacy",
  disabled: ({ instance }) => isInstanceAllDisabled(instance),
};

export function countInstalledFilters(items: readonly InstalledItem[]) {
  const counts = { all: items.length, updates: 0, "local-changed": 0, legacy: 0, disabled: 0 };
  for (const item of items)
    for (const key of ["updates", "local-changed", "legacy", "disabled"] as const)
      if (installedFilters[key](item)) counts[key]++;
  return counts;
}

function defaultPriority(item: InstalledItem): number {
  if (installedFilters.updates(item)) return 0;
  if (item.failed || item.instance.state === "baselineUnknown") return 1;
  if (item.instance.state === "localChanged") return 2;
  return 3;
}

function constantSortScore(item: InstalledItem): number {
  const effective = resolveEffectiveTokenEstimate(item);
  if (!effective) return -1;
  if (effective.source === "author") {
    return isInstanceAllDisabled(item.instance) ? 0 : effective.normal.max;
  }
  return item.instance.tokenEstimate?.constantTokens ?? -1;
}

function totalSortScore(item: InstalledItem): number {
  const effective = resolveEffectiveTokenEstimate(item);
  if (!effective) return -1;
  return effective.peak.max;
}

export function sortInstalledItems(items: readonly InstalledItem[], sort: InstalledSortKey): InstalledItem[] {
  return [...items].sort((a, b) => {
    switch (sort) {
      case "default":
        return defaultPriority(a) - defaultPriority(b);
      case "constant-desc":
        return constantSortScore(b) - constantSortScore(a) || totalSortScore(b) - totalSortScore(a);
      case "total-desc":
        return totalSortScore(b) - totalSortScore(a) || constantSortScore(b) - constantSortScore(a);
      default:
        return b.instance.entryCount - a.instance.entryCount;
    }
  });
}
