import type {
  InstallInstance,
  InstallScan,
  InstallTokenSummary,
  TokenRangeContract,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { mergeWorldbookEntryTokenEstimates, resolveProjectTokenRanges } from "@workshop/domain";
import type { ProjectSummary } from "../../api";
import { hasPublishedUpdate } from "./version-match";

export interface InstalledItem extends Pick<InstallInstance, "authorTokenEstimate" | "aiTokenEstimate"> {
  instance: InstallInstance;
  project: ProjectSummary | null | undefined;
  failed: boolean;
}

export type InstalledSortKey = "default" | "constant-desc" | "total-desc" | "entries-desc";
export type InstalledFilterKey = "all" | "updates" | "local-changed" | "legacy" | "disabled";
export type TokenEstimateSource = ReturnType<typeof resolveProjectTokenRanges>["constantSource"];

export interface EffectiveInstanceTokenEstimate {
  source: TokenEstimateSource;
  normal: TokenRangeContract | undefined;
  peak: TokenRangeContract | undefined;
  normalSources: ReadonlySet<TokenEstimateSource>;
  peakSources: ReadonlySet<TokenEstimateSource>;
  reference?: ReturnType<typeof resolveProjectTokenRanges>;
  normalDynamic: boolean;
  peakDynamic: boolean;
  systemEstimate?: WorldbookTokenEstimateContract;
}

export interface InstalledOverviewStats {
  summary: InstallTokenSummary;
  hasSourceSplit: boolean;
  authorCount: number;
  aiCount: number;
  normalDynamic: boolean;
  peakDynamic: boolean;
  systemCount: number;
  installedNormal: TokenRangeContract | undefined;
  installedPeak: TokenRangeContract | undefined;
  otherActive: number;
  otherTotal: number;
  totalNormal: TokenRangeContract | undefined;
  totalPeak: TokenRangeContract | undefined;
}

export function rangeMidpoint(range: TokenRangeContract | undefined): number {
  if (!range) return 0;
  return (range.min + range.max) / 2;
}

function addTokenRanges(a: TokenRangeContract | undefined, b: TokenRangeContract | undefined) {
  if (!a || !b) return undefined;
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
  const activeRegexCount = instance.enabledRegexCount ?? instance.regexCount;
  if (activeRegexCount > 0 || (instance.startCount ?? 0) > 0) return false;
  const estimate = instance.tokenEstimate;
  if (!estimate) return instance.entryCount === 0 && instance.regexCount > 0;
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
    if (item.hasDisabledDynamic) acc.hasDisabledDynamic = true;
  }
  acc.hasEjs = acc.ejsEntryCount > 0;
  return acc;
}

export function resolveEffectiveTokenEstimate(item: InstalledItem): EffectiveInstanceTokenEstimate | null {
  const { instance } = item;
  if (instance.entryCount === 0) return null;
  const author = item.authorTokenEstimate === undefined ? instance.authorTokenEstimate : item.authorTokenEstimate;
  const ai = item.aiTokenEstimate === undefined ? instance.aiTokenEstimate : item.aiTokenEstimate;
  const { tokenEstimate: system, tokenEntries } = instance;
  const unchanged =
    (instance.worldbookUnchanged ?? instance.state === "clean") &&
    (!tokenEntries || tokenEntries.every((row) => row.contentMatches));
  const entries = tokenEntries?.length
    ? mergeWorldbookEntryTokenEstimates(tokenEntries, author?.entries, ai?.entries)
    : null;
  const ranges = resolveProjectTokenRanges(system, unchanged ? author : null, unchanged ? ai : null);
  if (!ranges.constant && !ranges.peak && !entries) return null;
  function select(field: "constant" | "peak") {
    const source = ranges[`${field}Source`];
    // Only an explicit author value for this field supersedes an AI total, never a peak inferred from normal.
    const authorEntries = source === "ai" && author?.entries;
    const authorField =
      authorEntries &&
      tokenEntries?.some((row) => (field === "peak" || row.enabled) && authorEntries[row.entryKey]?.[field]);
    if (entries && (source === "system" || authorField)) {
      return { range: entries[field], dynamic: entries[`${field}Dynamic`], sources: entries[`${field}Sources`] };
    }
    const range = ranges[field];
    // Older automatic totals could report zero for unestimated dynamic rows.
    const dynamic =
      (field === "peak" && source === "system" && system?.hasDisabledDynamic === true) ||
      (range?.max === 0 &&
        Boolean(
          source === "system"
            ? system?.hasEjs
            : (source === "author" ? author : ai)?.entries && entries?.[`${field}Dynamic`],
        ));
    return { range, dynamic, sources: new Set(range ? [source] : []) };
  }
  const disabled = entries
    ? entries.enabledCount === 0
    : system && system.disabledCount > 0 && estimateEnabledCount(system) === 0;
  const normal = disabled
    ? { range: { min: 0, max: 0 }, dynamic: false, sources: new Set<TokenEstimateSource>() }
    : select("constant");
  const peak = select("peak");
  const has = (source: TokenEstimateSource) => normal.sources.has(source) || peak.sources.has(source);
  const reference = !unchanged ? resolveProjectTokenRanges(undefined, author, ai) : null;
  return {
    source: has("author") ? "author" : has("ai") ? "ai" : "system",
    normal: normal.range,
    peak: peak.range,
    normalSources: normal.sources,
    peakSources: peak.sources,
    normalDynamic: normal.dynamic,
    peakDynamic: peak.dynamic,
    reference: reference?.constant || reference?.peak ? reference : undefined,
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
  let aiCount = 0;
  let normalDynamic = false;
  let peakDynamic = false;
  let systemCount = 0;
  let installedNormal: TokenRangeContract | undefined = { min: 0, max: 0 };
  let installedPeak: TokenRangeContract | undefined = { min: 0, max: 0 };

  for (const item of items) {
    const effective = resolveEffectiveTokenEstimate(item);
    if (!effective) continue;
    if (effective.source === "author") authorCount += 1;
    if (effective.normalSources.has("ai") || effective.peakSources.has("ai")) aiCount += 1;
    if (effective.source === "system") systemCount += 1;

    normalDynamic ||= effective.normalDynamic;
    peakDynamic ||= effective.peakDynamic;
    installedNormal = addTokenRanges(installedNormal, effective.normal);
    installedPeak = addTokenRanges(installedPeak, effective.peak);
  }

  if (!summary && authorCount === 0 && aiCount === 0) return null;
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
    aiCount,
    normalDynamic,
    peakDynamic,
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
  effective: EffectiveInstanceTokenEstimate | null,
  overview:
    | (Pick<InstalledOverviewStats, "installedNormal" | "installedPeak"> &
        Partial<Pick<InstalledOverviewStats, "normalDynamic" | "peakDynamic">>)
    | null
    | undefined,
): InstanceShareInfo | null {
  if (!effective?.normal || !overview?.installedNormal || overview.normalDynamic || effective.normalDynamic)
    return null;
  const installedActive = rangeMidpoint(overview.installedNormal);
  if (installedActive > 0) {
    const itemActive = rangeMidpoint(effective.normal);
    return {
      percent: formatPercent(itemActive, installedActive),
      basis: "active",
    };
  }
  if (!effective.peak || !overview.installedPeak || overview.peakDynamic || effective.peakDynamic) return null;
  const installedAll = rangeMidpoint(overview.installedPeak);
  if (installedAll > 0) {
    return {
      percent: formatPercent(rangeMidpoint(effective.peak), installedAll),
      basis: "total",
    };
  }
  return { percent: 0, basis: "active" };
}

export function matchesInstalledFilter(item: InstalledItem, filter: InstalledFilterKey): boolean {
  switch (filter) {
    case "all":
      return true;
    case "updates":
      return hasPublishedUpdate(item.instance, item.project);
    case "local-changed":
      return item.instance.state === "localChanged";
    case "legacy":
      return item.instance.source === "legacy";
    case "disabled":
      return isInstanceAllDisabled(item.instance);
  }
}

export function countInstalledFilters(items: readonly InstalledItem[]): Record<InstalledFilterKey, number> {
  const counts: Record<InstalledFilterKey, number> = {
    all: items.length,
    updates: 0,
    "local-changed": 0,
    legacy: 0,
    disabled: 0,
  };
  for (const item of items) {
    if (hasPublishedUpdate(item.instance, item.project)) counts.updates += 1;
    if (item.instance.state === "localChanged") counts["local-changed"] += 1;
    if (item.instance.source === "legacy") counts.legacy += 1;
    if (isInstanceAllDisabled(item.instance)) counts.disabled += 1;
  }
  return counts;
}

function defaultPriority(item: InstalledItem): number {
  if (hasPublishedUpdate(item.instance, item.project)) return 0;
  if (item.failed || item.instance.state === "baselineUnknown") return 1;
  if (item.instance.state === "localChanged") return 2;
  return 3;
}

export function sortInstalledItems(items: readonly InstalledItem[], sort: InstalledSortKey): InstalledItem[] {
  const indexed = items.map((item, index) => {
    const estimate = sort === "constant-desc" || sort === "total-desc" ? resolveEffectiveTokenEstimate(item) : null;
    return { item, index, normal: estimate?.normal?.max ?? -1, peak: estimate?.peak?.max ?? -1 };
  });
  indexed.sort((left, right) => {
    if (sort === "default") {
      const diff = defaultPriority(left.item) - defaultPriority(right.item);
      return diff !== 0 ? diff : left.index - right.index;
    }
    if (sort === "constant-desc") {
      const diff = right.normal - left.normal;
      if (diff !== 0) return diff;
      const totalDiff = right.peak - left.peak;
      return totalDiff !== 0 ? totalDiff : left.index - right.index;
    }
    if (sort === "total-desc") {
      const diff = right.peak - left.peak;
      if (diff !== 0) return diff;
      const constDiff = right.normal - left.normal;
      return constDiff !== 0 ? constDiff : left.index - right.index;
    }
    const diff = right.item.instance.entryCount - left.item.instance.entryCount;
    return diff !== 0 ? diff : left.index - right.index;
  });
  return indexed.map(({ item }) => item);
}
