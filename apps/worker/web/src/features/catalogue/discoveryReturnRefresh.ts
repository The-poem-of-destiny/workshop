// /home's successful shared projection is at most 60 seconds. No-store
// responses still need a bounded retry window for focus/visibility events.
const HOME_FALLBACK_RETRY_MS = 60_000;
// While staying on a visible Browse tab, check for a new discovery batch hourly.
export const DISCOVERY_PERIODIC_REFRESH_MS = 60 * 60_000;

export function discoveryFreshUntil(now: number, reportedDeadline?: number): number {
  return reportedDeadline ?? now + HOME_FALLBACK_RETRY_MS;
}

export function discoveryNextPeriodicRefreshAt(now: number, freshUntil: number): number {
  return Math.max(freshUntil, now + DISCOVERY_PERIODIC_REFRESH_MS);
}

export function canRefreshDiscovery(
  pending: boolean,
  deadline: number,
  now: number,
  visibility: DocumentVisibilityState,
) {
  return visibility === "visible" && !pending && now >= deadline;
}

// A publication-triggered read can replace a pending return-triggered read. The
// replacement must still confirm discovery before it can restore editorial status.
export function needsFreshDiscovery(
  returnRequested: boolean,
  publicationRead: boolean,
  previous: { pending: boolean; returnReadRequested: boolean } | null,
): boolean {
  return returnRequested || (publicationRead && previous?.pending === true && previous.returnReadRequested);
}
