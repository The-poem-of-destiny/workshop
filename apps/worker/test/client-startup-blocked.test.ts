import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { DataEnv } from "../src/data/storage-guard";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;

interface StartupBlockRow {
  day: string;
  source: string;
  engine: string;
  major: number;
  platform: string;
  count: number;
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  await bindings.DB.exec("DELETE FROM startup_block_daily;");
});

describe("client startup blocked telemetry", () => {
  it("aggregates matching UA posts into a single daily bucket without storing raw UA text", async () => {
    const uniqueMarker = "UniqueDeviceModelXYZ";
    const userAgent = `Mozilla/5.0 (Linux; Android 11; ${uniqueMarker}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 Mobile Safari/537.36`;
    const url = new URL("/api/v1/client/startup-blocked", "https://workshop.test").toString();
    const expectedDay = new Date().toISOString().slice(0, 10);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await SELF.fetch(url, {
        method: "POST",
        headers: {
          origin: "https://tavern.example",
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": userAgent,
        },
        body: JSON.stringify({ source: "script", check: "layout" }),
      });
      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    const { results } = await bindings.DB.prepare(
      "SELECT day, source, engine, major, platform, count FROM startup_block_daily",
    ).all<StartupBlockRow>();

    expect(results).toEqual([
      {
        day: expectedDay,
        source: "script",
        engine: "chromium",
        major: 95,
        platform: "android",
        count: 2,
      },
    ]);
    const serialized = JSON.stringify(results);
    expect(serialized).not.toContain(uniqueMarker);
    expect(serialized).not.toContain("Mozilla");
  });

  it("rejects invalid payloads with 400 and writes no row", async () => {
    const url = new URL("/api/v1/client/startup-blocked", "https://workshop.test").toString();
    const invalidBodies = [
      "",
      "not-json",
      JSON.stringify({ source: "other", check: "layout" }),
      JSON.stringify({ source: "web", check: "other" }),
      JSON.stringify({ source: "web", check: "layout", extra: true }),
      JSON.stringify({ source: "web", check: "layout", pad: "x".repeat(250) }),
    ];

    for (const body of invalidBodies) {
      const response = await SELF.fetch(url, {
        method: "POST",
        headers: {
          origin: "https://tavern.example",
          "content-type": "text/plain;charset=UTF-8",
        },
        body,
      });
      expect(response.status).toBe(400);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "bad_request" },
      });
    }

    const countRow = await bindings.DB.prepare("SELECT COUNT(*) AS n FROM startup_block_daily").first<{ n: number }>();
    expect(countRow?.n).toBe(0);
  });
});
