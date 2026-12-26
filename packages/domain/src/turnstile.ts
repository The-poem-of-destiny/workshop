export function resolveTurnstilePublicConfig(
  siteKeyRaw?: string | null,
  secretKeyRaw?: string | null,
): { enabled: boolean; siteKey: string | null } {
  const siteKey = siteKeyRaw?.trim() || "";
  const secretKey = secretKeyRaw?.trim() || "";
  if (!siteKey || !secretKey) {
    return { enabled: false, siteKey: null };
  }
  return { enabled: true, siteKey };
}
