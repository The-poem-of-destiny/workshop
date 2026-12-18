import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { DataEnv } from "../src/data/storage-guard";
import type { Env } from "../src/env";
import worker from "../src/index";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const sha = "abcdef0123456789";
const now = "2026-10-21T00:00:00.000Z";
const stableBuildToken = "stable_build_token_123456";
const stagingBuildToken = "staging_build_token_123456";

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  await bindings.DB.exec("DELETE FROM site_settings;");
  const [stableHash, stagingHash] = await Promise.all([sha256Hex(stableBuildToken), sha256Hex(stagingBuildToken)]);
  await bindings.DB.prepare("INSERT INTO site_settings (key, value, updated_at) VALUES ('client_channels', ?, ?)")
    .bind(
      JSON.stringify({
        stable: { revision: sha, version: "1.0.0", buildTokenHash: stableHash, publishedAt: now },
        staging: { revision: sha, version: "1.1.0-rc.1", buildTokenHash: stagingHash, publishedAt: now },
      }),
      now,
    )
    .run();
  await bindings.R2.put(`client/v/${sha}/index.js`, "globalThis.CreativeWorkshop={version:'1.0.0'};");
  await bindings.R2.put("client/stable/index.js", "globalThis.CreativeWorkshop={version:'1.0.0'};");
  await bindings.R2.put("client/staging/index.js", "globalThis.CreativeWorkshop={version:'1.1.0-rc.1'};");
});

describe("client distribution", () => {
  it("serves channel pointers without caching and rejects removed versioned client URLs", async () => {
    const versioned = await SELF.fetch(new URL(`/client/v/${sha}/index.js`, "https://workshop.test").toString(), {
      headers: { origin: "https://tavern.example" },
    });
    expect(versioned.status).toBe(404);
    expect(versioned.headers.get("cache-control")).toContain("no-store");

    const stable = await SELF.fetch(new URL("/client/stable/index.js", "https://workshop.test").toString(), undefined);
    expect(stable.status).toBe(200);
    expect(stable.headers.get("cache-control")).toBe("no-store");
    expect(stable.headers.get("cloudflare-cdn-cache-control")).toBeNull();
    expect(stable.headers.get("cache-tag")).toBeNull();
    expect(stable.headers.get("access-control-allow-origin")).toBe("*");
    await expect(stable.text()).resolves.toContain("CreativeWorkshop");
    const stableEtag = stable.headers.get("etag");
    expect(stableEtag).toBeTruthy();
    for (const ifNoneMatch of [stableEtag!, `W/${stableEtag!}`, `"other", W/${stableEtag!}`]) {
      const notModified = await SELF.fetch(new URL("/client/stable/index.js", "https://workshop.test").toString(), {
        headers: { "if-none-match": ifNoneMatch },
      });
      expect(notModified.status).toBe(304);
      expect(notModified.headers.get("etag")).toBe(stableEtag);
    }

    for (const channel of ["other", "__proto__", "constructor"]) {
      expect(
        (await SELF.fetch(new URL(`/client/${channel}/index.js`, "https://workshop.test").toString(), undefined))
          .status,
      ).toBe(404);
      const invalidVersion = await SELF.fetch(
        new URL(`/api/v1/client/version?channel=${channel}`, "https://workshop.test").toString(),
        undefined,
      );
      expect(invalidVersion.status).toBe(404);
      expect(invalidVersion.headers.get("cache-control")).toContain("no-store");
    }

    await bindings.R2.put("client/compatibility/index.js", "// CreativeWorkshop compatibility bundle");
    const compatBundle = await SELF.fetch(
      new URL("/client/compatibility/index.js", "https://workshop.test").toString(),
      undefined,
    );
    expect(compatBundle.status).toBe(200);
    await expect(compatBundle.text()).resolves.toContain("compatibility bundle");
  });

  it("serves both legacy URLs from the selected immutable artifact after a pointer switch", async () => {
    const oldBytes = "globalThis.CreativeWorkshop={version:'1.0.0'};";
    const nextBytes = "globalThis.CreativeWorkshop={version:'1.0.1'};";
    const next = await sha256Hex(nextBytes);
    const previous = await sha256Hex(oldBytes);
    const oldToken = await sha256Hex(stableBuildToken);
    const nextToken = await sha256Hex(stagingBuildToken);
    const channelPaths = ["https://workshop.test", "https://assets.workshop.test"].flatMap((origin) =>
      ["", "?v=3"].map((query) => `${origin}/client/stable/index.js${query}`),
    );
    for (const url of channelPaths) {
      const legacy = await SELF.fetch(url);
      expect(legacy.headers.get("x-workshop-client-release")).toBe("d1-pointer-v1");
      await expect(legacy.text()).resolves.toBe(oldBytes);
    }
    await bindings.R2.put(`client/v/${next}/index.js`, nextBytes);
    await bindings.R2.put(`client/v/${previous}/index.js`, oldBytes);
    async function select(revision: string, version: string, buildTokenHash: string) {
      await bindings.DB.prepare(
        "UPDATE site_settings SET value=json_set(value,'$.stable',json(?)) WHERE key='client_channels'",
      )
        .bind(
          JSON.stringify({
            revision,
            version,
            buildTokenHash,
            artifactFormat: "sha256-v1",
            previous: { revision: previous, version: "1.0.0", buildTokenHash: oldToken, artifactFormat: "sha256-v1" },
          }),
        )
        .run();
    }
    async function expectAliases(bytes: string) {
      for (const url of channelPaths) {
        const response = await SELF.fetch(url);
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        await expect(response.text()).resolves.toBe(bytes);
      }
    }
    await select(next, "1.0.1", nextToken);
    await expectAliases(nextBytes);
    const version = await SELF.fetch("https://workshop.test/api/v1/client/version?channel=stable");
    const metadata = await version.json();
    expect(metadata).toMatchObject({ revision: next, version: "1.0.1" });
    expect(metadata).not.toHaveProperty("previous");
    expect(metadata).not.toHaveProperty("buildTokenHash");
    const compatible = await SELF.fetch(
      `https://workshop.test/api/v1/client/compatibility?channel=stable&version=1.0.1&token=${stagingBuildToken}`,
    );
    await expect(compatible.json()).resolves.toMatchObject({ compatible: true, revision: next });
    await bindings.R2.delete(`client/v/${next}/index.js`);
    for (const url of channelPaths) expect((await SELF.fetch(url)).status).toBe(404);
    await select(previous, "1.0.0", oldToken);
    await expectAliases(oldBytes);
  });

  it("forwards suffix paths captured by the assets-origin wildcard to their original origin", async () => {
    const request = new Request("https://assets.workshop.test/client/stable/index.js.map?v=3");
    const upstream = vi.fn(async () => new Response("unchanged object", { headers: { "cache-control": "public" } }));
    vi.stubGlobal("fetch", upstream);
    try {
      const response = await worker.fetch(
        request as Parameters<typeof worker.fetch>[0],
        { PUBLIC_ASSETS_BASE_URL: "https://assets.workshop.test" } as Env,
        {} as ExecutionContext,
      );
      expect(upstream).toHaveBeenCalledExactlyOnceWith(request, { redirect: "manual" });
      expect(response.headers.get("cache-control")).toBe("public");
      await expect(response.text()).resolves.toBe("unchanged object");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("serves pinned checker bundles immutably and rejects unknown files", async () => {
    const checkerSha = "1234567890abcdef";
    await bindings.R2.put(`checker/v/${checkerSha}/browser-checker.js`, "globalThis.PoemEjsChecker={};");
    await bindings.R2.put(`checker/v/${checkerSha}/NOTICES.txt`, "notices");
    const response = await SELF.fetch(
      new URL(`/client/checker/v/${checkerSha}/browser-checker.js`, "https://workshop.test").toString(),
      undefined,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("immutable");
    await expect(response.text()).resolves.toContain("PoemEjsChecker");
    const notices = await SELF.fetch(
      new URL(`/client/checker/v/${checkerSha}/NOTICES.txt`, "https://workshop.test").toString(),
      undefined,
    );
    expect(notices.status).toBe(200);
    await expect(notices.text()).resolves.toBe("notices");
    expect(
      (
        await SELF.fetch(
          new URL(`/client/checker/v/${checkerSha}/..%2Fsecret`, "https://workshop.test").toString(),
          undefined,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await SELF.fetch(
          new URL("/client/checker/v/nothex/browser-checker.js", "https://workshop.test").toString(),
          undefined,
        )
      ).status,
    ).toBe(404);
  });

  it("returns channel records without leaking buildTokenHash and enforces version plus build token compatibility", async () => {
    const version = await SELF.fetch(
      new URL("/api/v1/client/version?channel=staging", "https://workshop.test").toString(),
      undefined,
    );
    expect(version.status).toBe(200);
    expect(version.headers.get("cache-control")).toBe("public, max-age=5, stale-if-error=0");
    const versionBody = (await version.json()) as Record<string, unknown>;
    expect(versionBody).toMatchObject({
      channel: "staging",
      revision: sha,
      version: "1.1.0-rc.1",
    });
    expect(versionBody).not.toHaveProperty("buildToken");
    expect(versionBody).not.toHaveProperty("buildTokenHash");

    const exact = await SELF.fetch(
      new URL(
        `/api/v1/client/compatibility?version=1.0.0&token=${stableBuildToken}`,
        "https://workshop.test",
      ).toString(),
      {
        headers: { origin: "https://tavern.example" },
      },
    );
    expect(exact.headers.get("access-control-allow-origin")).toBe("*");
    expect(exact.headers.get("cache-control")).toBe("public, max-age=5, stale-if-error=0");
    const exactBody = (await exact.json()) as Record<string, unknown>;
    expect(exactBody).toMatchObject({ compatible: true, required: "1.0.0", publishedAt: now, reason: null });
    expect(exactBody).not.toHaveProperty("buildToken");
    expect(exactBody).not.toHaveProperty("buildTokenHash");

    for (const badTokenQuery of ["version=1.0.0", "version=1.0.0&token=wrong_build_token_123456"]) {
      const unverified = await SELF.fetch(
        new URL(`/api/v1/client/compatibility?${badTokenQuery}`, "https://workshop.test").toString(),
        undefined,
      );
      expect(unverified.headers.get("cache-control")).toBe("public, max-age=5, stale-if-error=0");
      await expect(unverified.json()).resolves.toMatchObject({
        compatible: false,
        required: "1.0.0",
        publishedAt: now,
        reason: "client_unverified",
      });
    }

    const invalid = await SELF.fetch(
      new URL("/api/v1/client/compatibility?channel=constructor", "https://workshop.test").toString(),
      undefined,
    );
    expect(invalid.status).toBe(404);
    expect(invalid.headers.get("cache-control")).toContain("no-store");

    for (const query of [`version=1.0.1&token=${stableBuildToken}`, `version=0.9.0&token=${stableBuildToken}`, ""]) {
      const response = await SELF.fetch(
        new URL(`/api/v1/client/compatibility?${query}`, "https://workshop.test").toString(),
        undefined,
      );
      expect(response.headers.get("cache-control")).toBe("public, max-age=5, stale-if-error=0");
      await expect(response.json()).resolves.toMatchObject({ compatible: false, required: "1.0.0" });
    }
  });

  it("returns distinct cacheable representations for channel, version and token parameters", async () => {
    const staging = await SELF.fetch(
      new URL(
        `/api/v1/client/compatibility?channel=staging&version=1.1.0-rc.1&token=${stagingBuildToken}`,
        "https://workshop.test",
      ).toString(),
      undefined,
    );
    expect(staging.headers.get("cache-control")).toBe("public, max-age=5, stale-if-error=0");
    await expect(staging.json()).resolves.toMatchObject({
      channel: "staging",
      compatible: true,
      required: "1.1.0-rc.1",
    });

    const crossChannelToken = await SELF.fetch(
      new URL(
        `/api/v1/client/compatibility?channel=staging&version=1.1.0-rc.1&token=${stableBuildToken}`,
        "https://workshop.test",
      ).toString(),
      undefined,
    );
    await expect(crossChannelToken.json()).resolves.toMatchObject({
      channel: "staging",
      compatible: false,
      required: "1.1.0-rc.1",
      reason: "client_unverified",
    });

    const differentVersion = await SELF.fetch(
      new URL(
        `/api/v1/client/compatibility?channel=staging&version=1.0.0&token=${stagingBuildToken}`,
        "https://workshop.test",
      ).toString(),
      undefined,
    );
    expect(differentVersion.headers.get("cache-control")).toBe("public, max-age=5, stale-if-error=0");
    await expect(differentVersion.json()).resolves.toMatchObject({
      channel: "staging",
      compatible: false,
      required: "1.1.0-rc.1",
    });
  });

  it("returns bootstrap without asserting install compatibility when no channel record exists", async () => {
    await bindings.DB.exec("DELETE FROM site_settings;");
    const response = await SELF.fetch(
      new URL("/api/v1/client/compatibility?version=anything", "https://workshop.test").toString(),
      undefined,
    );
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(response.json()).resolves.toMatchObject({
      compatible: false,
      bootstrap: true,
      required: null,
      revision: null,
      reason: "channel_unavailable",
    });
    const version = await SELF.fetch(new URL("/api/v1/client/version", "https://workshop.test").toString(), undefined);
    expect(version.status).toBe(404);
    expect(version.headers.get("cache-control")).toContain("no-store");
  });
});
