import assert from "node:assert/strict";
import test from "node:test";
import {
  artifactFormat,
  changeChannelRelease,
  checkChannelAliases,
  digest,
  releaseMarker,
} from "../scripts/client-release.mjs";

const old = Buffer.from("old release");
const next = Buffer.from("next release");
const legacy = { revision: digest(old), version: "1.0.0", buildTokenHash: digest("old-token") };
const build = { revision: digest(next), version: "1.0.1", buildTokenHash: digest("next-token") };

function deployment({ fail } = {}) {
  let selected = legacy;
  const artifacts = new Map();
  const served = () => (selected.artifactFormat === artifactFormat ? artifacts.get(selected.revision) : old);
  const run = (rollback = false) =>
    changeChannelRelease({
      build,
      bytes: next,
      rollback,
      expectedRevision: build.revision,
      readCurrent: () => JSON.stringify(selected),
      checkAliases: () => {
        if (fail === "routing") throw new Error("bypasses Worker");
        return served();
      },
      ensureArtifact: async (revision, bytes) => {
        if (fail === "upload") throw new Error("R2 unavailable");
        if (bytes) artifacts.set(revision, bytes);
        assert.equal(digest(artifacts.get(revision)), revision);
      },
      compareAndSwap: async (before, after) => {
        if (fail === "switch") return false;
        if (JSON.stringify(selected) !== before) return false;
        selected = after;
        return true;
      },
      now: () => "2026-12-19T00:00:00.000Z",
    });
  return { run, served, selected: () => selected, artifacts };
}

test("a routing error, artifact failure or rejected switch leaves the old build consumable", async () => {
  for (const [fail, reason] of [
    ["routing", /bypasses Worker/],
    ["upload", /R2 unavailable/],
    ["switch", /changed during publication/],
  ]) {
    const deploy = deployment({ fail });
    await assert.rejects(deploy.run(), reason);
    assert.deepEqual(deploy.selected(), legacy);
    assert.deepEqual(deploy.served(), old);
    assert.equal(deploy.artifacts.has(build.revision), fail === "switch");
  }
});

test("publishing retains original bytes and rollback selects them without rebuilding", async () => {
  const deploy = deployment();
  await deploy.run();
  assert.deepEqual(deploy.served(), next);
  assert.equal(deploy.selected().buildTokenHash, build.buildTokenHash);
  assert.deepEqual(deploy.artifacts.get(legacy.revision), old);
  const selected = deploy.selected();
  await deploy.run();
  assert.deepEqual(deploy.selected(), selected);
  await deploy.run(true);
  assert.deepEqual(deploy.served(), old);
  assert.equal(deploy.selected().buildTokenHash, legacy.buildTokenHash);
  await assert.rejects(deploy.run(true), /does not match the rollback request/);
  assert.deepEqual(deploy.served(), old);
});

test("a legacy query alias bypassing the Worker blocks publication before storage changes", async () => {
  const origins = ["https://workshop.example", "https://assets.example"];
  const seen = new Set();
  const checkAliases = () =>
    checkChannelAliases({
      origins,
      path: "/client/stable/index.js",
      fetchAlias: async (url) => {
        const { origin, search } = new URL(url);
        seen.add(origin + search);
        const bypass = origin === origins[1] && search !== "";
        return new Response(old, {
          headers: bypass
            ? { "cache-control": "public, max-age=300" }
            : {
                "cache-control": "no-store",
                "x-workshop-client-release": releaseMarker,
                "x-workshop-client-authority": origins[0],
              },
        });
      },
    });
  await assert.rejects(
    changeChannelRelease({
      build,
      bytes: next,
      readCurrent: () => JSON.stringify(legacy),
      checkAliases,
      ensureArtifact: () => assert.fail("routing failure must not stage any object"),
      compareAndSwap: () => assert.fail("routing failure must not switch D1"),
    }),
    /assets\.example\/client\/stable\/index\.js\?v=/,
  );
  assert.deepEqual(seen, new Set(origins.flatMap((origin) => [origin, origin + "?v=workshop-release-probe"])));
});

test("query aliases must serve the same bytes even when both hosts report the pointer Worker", async () => {
  const origins = ["https://workshop.example", "https://assets.example"];
  const response = (bytes) =>
    new Response(bytes, {
      headers: {
        "cache-control": "no-store",
        "x-workshop-client-release": releaseMarker,
        "x-workshop-client-authority": origins[0],
      },
    });
  const base = { origins, path: "/client/stable/index.js" };
  await assert.rejects(
    checkChannelAliases({
      ...base,
      fetchAlias: async (url) => response(new URL(url).search && url.startsWith(origins[1]) ? old : next),
    }),
    /do not serve the same build/,
  );
  assert.deepEqual(await checkChannelAliases({ ...base, fetchAlias: async () => response(next) }), next);
});
