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

export function canRefreshDiscoveryOnReturn(
  read: { pending: boolean; freshUntil: number },
  now: number,
  visibility: DocumentVisibilityState,
): boolean {
  return visibility === "visible" && !read.pending && now >= read.freshUntil;
}

export function canRefreshDiscoveryPeriodically(
  read: { pending: boolean; nextPeriodicRefreshAt: number },
  now: number,
  visibility: DocumentVisibilityState,
): boolean {
  return visibility === "visible" && !read.pending && now >= read.nextPeriodicRefreshAt;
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
