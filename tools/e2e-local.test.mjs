import assert from "node:assert/strict";
import test from "node:test";
import { BROWSER_SUITES, parseArgs, partitionSuitesIntoShards, resolveSelectedSuites } from "./e2e-local.mjs";

test("parseArgs supports --list, --only, --concurrency, and rejects invalid combinations", () => {
  assert.deepEqual(parseArgs(["--only", "tavern"]), {
    list: false,
    httpOnly: false,
    only: ["tavern"],
    concurrency: 1,
    shardSeedOnlyHttp: false,
    shardEmitResult: false,
  });
  assert.deepEqual(parseArgs(["--only=public,installed", "--concurrency=3"]), {
    list: false,
    httpOnly: false,
    only: ["public", "installed"],
    concurrency: 3,
    shardSeedOnlyHttp: false,
    shardEmitResult: false,
  });
  assert.throws(() => parseArgs(["--http-only", "--only", "tavern"]), /cannot be combined/);
  assert.throws(() => parseArgs(["--http-only", "--concurrency", "2"]), /cannot be combined/);
  assert.throws(() => parseArgs(["--concurrency", "0"]), /between 1 and 16/);
  assert.throws(() => parseArgs(["--bogus"]), /Unknown option/);
});

test("resolveSelectedSuites auto-includes transitive dependencies in canonical order", () => {
  const { suites, addedDeps } = resolveSelectedSuites(["collection"]);
  assert.deepEqual(
    suites.map((suite) => suite.name),
    ["authoring-draft", "admin-review", "revise-rejected", "collection"],
  );
  assert.deepEqual(addedDeps, ["admin-review", "revise-rejected", "authoring-draft"]);

  const withdraw = resolveSelectedSuites(["withdraw-delete"]);
  assert.deepEqual(
    withdraw.suites.map((suite) => suite.name),
    ["authoring-draft", "withdraw-delete"],
  );

  const tavernOnly = resolveSelectedSuites(["tavern"]);
  assert.deepEqual(
    tavernOnly.suites.map((suite) => suite.name),
    ["tavern"],
  );
  assert.deepEqual(tavernOnly.addedDeps, []);

  assert.throws(() => resolveSelectedSuites(["does-not-exist"]), /Unknown E2E suite/);
});

test("partitionSuitesIntoShards covers every suite exactly once and preserves dependency chains within one shard", () => {
  for (const concurrency of [2, 3, 4]) {
    const shards = partitionSuitesIntoShards(BROWSER_SUITES, concurrency);
    assert.equal(shards.length, concurrency);

    const seen = new Map();
    for (let shardIdx = 0; shardIdx < shards.length; shardIdx += 1) {
      const shard = shards[shardIdx];
      assert.ok(shard.length > 0, `shard ${shardIdx} must be non-empty`);
      for (let pos = 0; pos < shard.length; pos += 1) {
        const suite = shard[pos];
        assert.equal(seen.has(suite.name), false, `suite ${suite.name} duplicated across shards`);
        seen.set(suite.name, { shardIdx, pos });
      }
    }

    assert.equal(seen.size, BROWSER_SUITES.length, "all suites must be assigned to a shard");

    for (const suite of BROWSER_SUITES) {
      const target = seen.get(suite.name);
      for (const dep of suite.deps) {
        const depLoc = seen.get(dep);
        assert.equal(depLoc.shardIdx, target.shardIdx, `dep ${dep} must share shard with ${suite.name}`);
        assert.ok(depLoc.pos < target.pos, `dep ${dep} must precede ${suite.name} inside shard`);
      }
    }
  }
});
