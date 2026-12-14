import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-discovery-"));
const outfile = path.join(dir, "discovery.mjs");
await build({
  entryPoints: [path.resolve("src/install-discovery.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
const { discover, selectedCharacter } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));

test("only a selected card identifies a character, including index zero and a card named like the system", () => {
  const characters = [
    { name: "SillyTavern System", avatar: "first.png" },
    { name: "Alice", avatar: "second.png" },
  ];
  const context = { name2: "SillyTavern System", characters };
  for (const characterId of [undefined, null, "", " ", false, -1, 3]) {
    assert.equal(selectedCharacter({ ...context, characterId }), null);
  }
  for (const characterId of [0, "0", 1, "1"]) {
    assert.deepEqual(selectedCharacter({ ...context, characterId }), characters[Number(characterId)]);
  }
});

const meta = { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "k" };
const ejs = (identity) =>
  `<%# poem-workshop-meta:v1-start\n${JSON.stringify({ ...identity, cw_project_name_display: "P", cw_name_format_version: 4 })}\npoem-workshop-meta:v1-end %>body`;
const scan = (row) =>
  discover({
    names: ["A"],
    character: null,
    books: new Map([["A", [row]]]),
    regex: [],
    failures: [],
    bindings: {},
    records: {},
  });

test("conflicting legacy identity carriers make the whole book ambiguous without changing legacy lookup", () => {
  for (const row of [
    { content: ejs(meta), extra: { ...meta, cw_project_id: "other" } },
    { content: "body", extra: meta, extensions: { ...meta, cw_entry_key: "other" } },
    { content: ejs(meta), extensions: { ...meta, cw_project_version: "2" } },
    { content: "body", extra: { ...meta, cw_instance_id: "one" }, extensions: { ...meta, cw_instance_id: "two" } },
  ]) {
    const result = scan(row);
    assert.ok(result.ambiguousBooks.has("A"));
    assert.ok(result.scan.ambiguous.some((item) => item.location.startsWith("A /")));
  }
  assert.equal(scan({ content: ejs(meta), extra: meta, extensions: meta }).ambiguousBooks.size, 0);
  assert.equal(scan({ content: ejs(meta), extra: { unrelated: true } }).ambiguousBooks.size, 0);
});

test("native workshop_entry YAML without records is classified as native rather than legacy", () => {
  const nativeRow = {
    uid: 1,
    name: "[工坊]新条目",
    content:
      "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-native\n  entry_key: k1\n  version_id: v1\n%>",
  };
  const nativeScan = scan(nativeRow);
  assert.equal(nativeScan.ambiguousBooks.size, 0);
  assert.equal(nativeScan.scan.instances.length, 1);
  assert.equal(nativeScan.scan.instances[0].source, "native");
  assert.equal(nativeScan.scan.instances[0].projectId, "proj-native");

  const legacyRow = {
    uid: 2,
    name: "[WS]旧条目",
    content: "正文",
    extra: { cw_project_id: "proj-legacy", cw_project_version: "v1", cw_entry_key: "k1" },
  };
  const legacyScan = scan(legacyRow);
  assert.equal(legacyScan.scan.instances.length, 1);
  assert.equal(legacyScan.scan.instances[0].source, "legacy");
});
