import type { InstallInstance } from "@workshop/contracts";

export interface BatchUpdatePlan<T extends { instance: InstallInstance }> {
  clean: T[];
  baselineUnknown: T[];
  localChanged: T[];
}

export function partitionBatchUpdateItems<T extends { instance: InstallInstance }>(
  items: readonly T[],
): BatchUpdatePlan<T> {
  const clean: T[] = [];
  const baselineUnknown: T[] = [];
  const localChanged: T[] = [];
  for (const item of items) {
    if (item.instance.state === "clean") clean.push(item);
    else if (item.instance.state === "localChanged") localChanged.push(item);
    else baselineUnknown.push(item);
  }
  return { clean, baselineUnknown, localChanged };
}

export interface BatchUpdateSelectionOptions {
  includeBaselineUnknown?: boolean;
  includeLocalChanged?: boolean;
}

export function selectBatchUpdateItems<T extends { instance: InstallInstance }>(
  plan: BatchUpdatePlan<T>,
  options: BatchUpdateSelectionOptions = {},
): T[] {
  return [
    ...plan.clean,
    ...(options.includeBaselineUnknown ? plan.baselineUnknown : []),
    ...(options.includeLocalChanged ? plan.localChanged : []),
  ];
}
