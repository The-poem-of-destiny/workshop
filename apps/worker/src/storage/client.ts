export interface ClientChannel {
  revision: string;
  version: string;
  buildTokenHash?: string;
  size?: number;
  sha256?: string;
  publishedAt?: string;
}

const BUILD_TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
const BUILD_TOKEN_PATTERN = /^[0-9A-Za-z_-]{16,128}$/;

export async function verifyClientBuildToken(
  expectedHash: string | undefined,
  token: string | undefined,
): Promise<boolean> {
  if (!expectedHash || !BUILD_TOKEN_HASH_PATTERN.test(expectedHash)) return false;
  if (!token || !BUILD_TOKEN_PATTERN.test(token)) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const actualHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actualHash.length !== expectedHash.length) return false;
  let mismatch = 0;
  for (let index = 0; index < actualHash.length; index += 1) {
    mismatch |= actualHash.charCodeAt(index) ^ expectedHash.charCodeAt(index);
  }
  return mismatch === 0;
}

type ClientChannels = Record<string, ClientChannel>;

async function getClientChannels(db: D1Database): Promise<ClientChannels> {
  const row = await db
    .prepare("SELECT value FROM site_settings WHERE key = 'client_channels'")
    .first<{ value: string }>();
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as ClientChannels;
  } catch {
    return {};
  }
}

export async function getClientChannel(db: D1Database, channel: string): Promise<ClientChannel | null> {
  if (channel !== "stable" && channel !== "staging") return null;
  const channels = await getClientChannels(db);
  return Object.hasOwn(channels, channel) ? (channels[channel] ?? null) : null;
}
