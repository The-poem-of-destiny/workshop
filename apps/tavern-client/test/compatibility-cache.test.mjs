import assert from "node:assert/strict";
import test from "node:test";
import { loadClient } from "./load-client.mjs";

const { createCompatibilityCache, COMPATIBILITY_CACHE_TTL_MS } = await loadClient("compatibility-cache");

test("caches compatible results for 5 minutes and re-fetches after expiry", async () => {
  let time = 1_000;
  let calls = 0;
  const cache = createCompatibilityCache({ now: () => time });
  const loader = async () => {
    calls += 1;
    return { state: "compatible" };
  };

  assert.deepEqual(await cache.get("https://workshop.test", loader), { state: "compatible" });
  time += COMPATIBILITY_CACHE_TTL_MS - 1;
  assert.deepEqual(await cache.get("https://workshop.test", loader), { state: "compatible" });
  assert.equal(calls, 1);

  time += 1;
  assert.deepEqual(await cache.get("https://workshop.test", loader), { state: "compatible" });
  assert.equal(calls, 2);
});

test("does not cache non-compatible results or rejected promises", async () => {
  let calls = 0;
  const cache = createCompatibilityCache();

  await cache.get("https://workshop.test", async () => {
    calls += 1;
    return { state: "unverified" };
  });
  await cache.get("https://workshop.test", async () => {
    calls += 1;
    return { state: "version_mismatch", required: "0.9.0" };
  });
  await assert.rejects(
    cache.get("https://workshop.test", async () => {
      calls += 1;
      throw new Error("network");
    }),
  );
  await cache.get("https://workshop.test", async () => {
    calls += 1;
    return { state: "compatible" };
  });
  assert.equal(calls, 4);
});

test("coalesces concurrent in-flight probes for the same origin", async () => {
  let calls = 0;
  let resolveLoader;
  const cache = createCompatibilityCache();
  const loader = () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveLoader = resolve;
    });
  };

  const p1 = cache.get("https://workshop.test", loader);
  const p2 = cache.get("https://workshop.test", loader);
  resolveLoader({ state: "compatible" });

  assert.deepEqual(await Promise.all([p1, p2]), [{ state: "compatible" }, { state: "compatible" }]);
  assert.equal(calls, 1);
});

test("prevents stale in-flight response from refilling cache after invalidation", async () => {
  let calls = 0;
  let resolveStale;
  const cache = createCompatibilityCache();

  const stale = cache.get("https://workshop.test", () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveStale = resolve;
    });
  });

  cache.invalidate();
  resolveStale({ state: "compatible" });
  assert.deepEqual(await stale, { state: "compatible" });

  const fresh = await cache.get("https://workshop.test", async () => {
    calls += 1;
    return { state: "version_mismatch", required: "1.0.0" };
  });
  assert.deepEqual(fresh, { state: "version_mismatch", required: "1.0.0" });
  assert.equal(calls, 2);
});

test("origin switch invalidates prior origin and prevents stale in-flight response from refilling cache", async () => {
  let resolveA;
  let callsA = 0;
  let callsB = 0;
  const cache = createCompatibilityCache();

  const slowA = cache.get("https://a.test", () => {
    callsA += 1;
    return new Promise((resolve) => {
      resolveA = resolve;
    });
  });

  const fastB = await cache.get("https://b.test", async () => {
    callsB += 1;
    return { state: "compatible", publishedAt: "b" };
  });
  assert.deepEqual(fastB, { state: "compatible", publishedAt: "b" });

  // Late origin-A result must not evict origin-B's cached entry.
  resolveA({ state: "compatible", publishedAt: "a-stale" });
  assert.deepEqual(await slowA, { state: "compatible", publishedAt: "a-stale" });

  const cachedB = await cache.get("https://b.test", async () => {
    callsB += 1;
    return { state: "version_mismatch", required: "9.9.9" };
  });
  assert.deepEqual(cachedB, { state: "compatible", publishedAt: "b" });
  assert.equal(callsB, 1);

  // Switching back to A must re-fetch instead of reading the stale A response.
  const freshA = await cache.get("https://a.test", async () => {
    callsA += 1;
    return { state: "compatible", publishedAt: "a-fresh" };
  });
  assert.deepEqual(freshA, { state: "compatible", publishedAt: "a-fresh" });
  assert.equal(callsA, 2);
});
