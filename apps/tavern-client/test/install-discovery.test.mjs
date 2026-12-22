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

test("ordinary comments or prose mentioning poem-workshop-meta: do not trigger false legacy conflicts or corruption", () => {
  const commentNote = "<%# poem-workshop-meta: 这里是普通注释示例 %>";

  // 1. Unowned entry with prose and ordinary comment mentioning poem-workshop-meta:
  const plainScan = scan({
    uid: 3,
    name: "文档说明",
    content: `旧版元数据前缀是 poem-workshop-meta:，示例：\n${commentNote}`,
  });
  assert.equal(plainScan.ambiguousBooks.size, 0);
  assert.equal(plainScan.scan.ambiguous.length, 0);
  assert.equal(plainScan.scan.instances.length, 0);

  // 2. Native entry with ordinary comment mentioning poem-workshop-meta:
  const nativeScan = scan({
    uid: 4,
    name: "[工坊]说明条目",
    content: `${commentNote}\n正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-native\n  entry_key: k1\n  version_id: v1\n%>`,
  });
  assert.equal(nativeScan.ambiguousBooks.size, 0);
  assert.equal(nativeScan.scan.instances.length, 1);
  assert.equal(nativeScan.scan.instances[0].source, "native");
  assert.equal(nativeScan.scan.instances[0].projectId, "proj-native");

  // 3. Legacy EJS-block entry and extra-backed legacy entry with ordinary comment mentioning poem-workshop-meta:
  const legacyBlockScan = scan({
    uid: 5,
    name: "[WS]旧块条目",
    content: `${ejs(meta)}\n${commentNote}`,
  });
  assert.equal(legacyBlockScan.ambiguousBooks.size, 0);
  assert.equal(legacyBlockScan.scan.instances.length, 1);
  assert.equal(legacyBlockScan.scan.instances[0].source, "legacy");

  const legacyExtraScan = scan({
    uid: 6,
    name: "[WS]旧字段条目",
    content: `${commentNote}\n正文`,
    extra: meta,
  });
  assert.equal(legacyExtraScan.ambiguousBooks.size, 0);
  assert.equal(legacyExtraScan.scan.instances.length, 1);
  assert.equal(legacyExtraScan.scan.instances[0].source, "legacy");

  // 4. Genuine conflicting or broken v1-start/v1-end markers are still flagged
  const conflictingNative = scan({
    uid: 7,
    name: "[工坊]冲突条目",
    content: `${ejs({ ...meta, cw_project_id: "other" })}\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-native\n  entry_key: k1\n  version_id: v1\n%>`,
  });
  assert.ok(conflictingNative.ambiguousBooks.has("A"));

  const brokenLegacy = scan({
    uid: 8,
    name: "[WS]残缺块",
    content: "<%# poem-workshop-meta:v1-start\n{}\n%>",
  });
  assert.ok(brokenLegacy.ambiguousBooks.has("A"));
});
