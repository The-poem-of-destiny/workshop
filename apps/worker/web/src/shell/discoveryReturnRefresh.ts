// /home's successful shared projection is at most 60 seconds. No-store
// responses still need a bounded retry window for focus/visibility events.
const HOME_FALLBACK_RETRY_MS = 60_000;

export function discoveryFreshUntil(now: number, reportedDeadline?: number): number {
  return reportedDeadline ?? now + HOME_FALLBACK_RETRY_MS;
}

export function canRefreshDiscoveryOnReturn(
  read: { pending: boolean; freshUntil: number },
  now: number,
  visibility: DocumentVisibilityState,
): boolean {
  return visibility === "visible" && !read.pending && now >= read.freshUntil;
}
