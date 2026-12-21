// Only call this with the authenticated, same-origin Tavern /api/users/me result.
export function manualAccountIdentity(account: unknown): readonly [string, number | "reserved"] | null {
  if (!account || typeof account !== "object" || Array.isArray(account)) return null;
  const { handle, created } = account as { handle?: unknown; created?: unknown };
  if (
    typeof handle !== "string" ||
    !handle.trim() ||
    handle.length > 160 ||
    typeof created !== "number" ||
    !Number.isSafeInteger(created) ||
    created < 0
  )
    return null;
  // Tavern protects this account handle from deletion. Its server-generated
  // creation time can change at startup in single-account mode, but it still
  // addresses the same reserved data directory.
  return [handle, handle === "default-user" ? "reserved" : created];
}
