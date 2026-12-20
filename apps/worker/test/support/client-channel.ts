import { sha256Hex } from "../../src/storage/identity";

export async function seedClientChannel(db: D1Database, now: string, publishedAt?: string) {
  const clientBuildToken = "valid_build_token_123456";
  const clientBuildHash = await sha256Hex(clientBuildToken);
  await db
    .prepare("INSERT INTO site_settings (key, value, updated_at) VALUES ('client_channels', ?, ?)")
    .bind(
      JSON.stringify({ stable: { revision: "r1", version: "1.0.0", buildTokenHash: clientBuildHash, publishedAt } }),
      now,
    )
    .run();
  return {
    "x-client-version": "1.0.0",
    "x-client-channel": "stable",
    "x-client-build-token": clientBuildToken,
  };
}
