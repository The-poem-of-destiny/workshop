import assert from "node:assert/strict";
import test from "node:test";
import { artifactFormat, changeChannelRelease, digest } from "../scripts/client-release.mjs";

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
