import type { ProjectPeriod } from "@workshop/contracts";

export const DEFAULT_PROJECT_PERIOD: ProjectPeriod = "7d";

export function usesProjectPeriod(sort: string | undefined) {
  return sort === "downloads" || sort === "likes";
}

export function projectPeriodParam(sort: string | undefined, period: ProjectPeriod | undefined) {
  return usesProjectPeriod(sort) && period !== DEFAULT_PROJECT_PERIOD ? period : undefined;
}
