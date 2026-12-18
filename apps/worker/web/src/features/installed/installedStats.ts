import type {
  InstallInstance,
  InstallScan,
  InstallTokenSummary,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import type { ProjectSummary } from "../../api";
import { hasPublishedUpdate } from "./version-match";

export interface InstalledItem {
  instance: InstallInstance;
  project: ProjectSummary | null | undefined;
  failed: boolean;
}

export type InstalledSortKey = "default" | "constant-desc" | "total-desc" | "entries-desc";
export type InstalledFilterKey = "all" | "updates" | "local-changed" | "legacy" | "disabled";

const NUM_FMT = new Intl.NumberFormat("zh-CN");

export function formatTokenCount(tokens: number): string {
  return NUM_FMT.format(Math.max(0, Math.round(tokens)));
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

export type InstanceShareInfo = {
  percent: number;
  basis: "active" | "total";
};

export function computeInstanceShare(
  instance: InstallInstance,
  installedTotal: WorldbookTokenEstimateContract | null | undefined,
): InstanceShareInfo | null {
  if (!instance.tokenEstimate || !installedTotal) return null;
  const installedActive = estimateActiveTokens(installedTotal);
  if (installedActive > 0) {
    return {
      percent: formatPercent(estimateActiveTokens(instance.tokenEstimate), installedActive),
      basis: "active",
    };
  }
  const installedAll = estimateTotalTokens(installedTotal);
  if (installedAll > 0) {
    return {
      percent: formatPercent(estimateTotalTokens(instance.tokenEstimate), installedAll),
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
  const indexed = items.map((item, index) => ({ item, index }));
  indexed.sort((left, right) => {
    if (sort === "default") {
      const diff = defaultPriority(left.item) - defaultPriority(right.item);
      return diff !== 0 ? diff : left.index - right.index;
    }
    if (sort === "constant-desc") {
      const diff =
        (right.item.instance.tokenEstimate?.constantTokens ?? -1) -
        (left.item.instance.tokenEstimate?.constantTokens ?? -1);
      if (diff !== 0) return diff;
      const totalDiff =
        estimateTotalTokens(right.item.instance.tokenEstimate) - estimateTotalTokens(left.item.instance.tokenEstimate);
      return totalDiff !== 0 ? totalDiff : left.index - right.index;
    }
    if (sort === "total-desc") {
      const diff =
        estimateTotalTokens(right.item.instance.tokenEstimate) - estimateTotalTokens(left.item.instance.tokenEstimate);
      if (diff !== 0) return diff;
      const constDiff =
        (right.item.instance.tokenEstimate?.constantTokens ?? -1) -
        (left.item.instance.tokenEstimate?.constantTokens ?? -1);
      return constDiff !== 0 ? constDiff : left.index - right.index;
    }
    const diff = right.item.instance.entryCount - left.item.instance.entryCount;
    return diff !== 0 ? diff : left.index - right.index;
  });
  return indexed.map(({ item }) => item);
}
