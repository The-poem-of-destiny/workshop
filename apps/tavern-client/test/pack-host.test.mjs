import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-pack-host-"));
const outfile = path.join(dir, "pack-host.mjs");
await build({
  entryPoints: [path.resolve("src/pack-host.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const { readCharacterPacks, inspectExternalPackContainer, writeExternalPackSlot } = await import(
  pathToFileURL(outfile).href
);
after(() => rm(dir, { recursive: true, force: true }));

test("readCharacterPacks scopes strictly to character dp_content.external[cw:<projectId>] and handles cross-realm objects", async () => {
  // Simulate parent-window TavernHelper returning cross-realm objects with a foreign Object.prototype.
  const stored = vm.runInNewContext(
    '({ unrelatedVar: { keep: 1 }, dp_content: { user: { custom: true }, external: { other: { id: "other" } } } })',
  );
  const originalUnrelated = stored.unrelatedVar;
  const packs = readCharacterPacks((options) => {
    assert.deepEqual(options, { type: "character" });
    return stored;
  });
  assert.notEqual(packs.start, stored.dp_content);
  assert.equal(packs.unrelatedVar, undefined);

  const inspectedCrossRealm = inspectExternalPackContainer("start", stored.dp_content);
  assert.equal(inspectedCrossRealm.ok, true);

  const next = writeExternalPackSlot("start", packs.start, "proj-1", { id: "cw:proj-1", name: "[工坊] 测试" });
  assert.equal(stored.dp_content.external["cw:proj-1"], undefined);
  assert.equal(stored.unrelatedVar, originalUnrelated);
  assert.equal(stored.unrelatedVar.keep, 1);
  assert.deepEqual(next.user, { custom: true });
  assert.deepEqual(next.external.other, { id: "other" });
  assert.deepEqual(next.external["cw:proj-1"], { id: "cw:proj-1", name: "[工坊] 测试" });
});
