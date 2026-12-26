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

test("conflicting legacy identity carriers make the whole book ambiguous without changing legacy lookup", async () => {
  for (const row of [
    { content: ejs(meta), extra: { ...meta, cw_project_id: "other" } },
    { content: "body", extra: meta, extensions: { ...meta, cw_entry_key: "other" } },
    { content: ejs(meta), extensions: { ...meta, cw_project_version: "2" } },
    { content: "body", extra: { ...meta, cw_instance_id: "one" }, extensions: { ...meta, cw_instance_id: "two" } },
  ]) {
    const result = await scan(row);
    assert.ok(result.ambiguousBooks.has("A"));
    assert.ok(result.scan.ambiguous.some((item) => item.location.startsWith("A /")));
  }
  assert.equal((await scan({ content: ejs(meta), extra: meta, extensions: meta })).ambiguousBooks.size, 0);
  assert.equal((await scan({ content: ejs(meta), extra: { unrelated: true } })).ambiguousBooks.size, 0);
});

test("native workshop_entry YAML without records is classified as native rather than legacy", async () => {
  const nativeRow = {
    uid: 1,
    name: "[工坊]新条目",
    content:
      "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-native\n  entry_key: k1\n  version_id: v1\n%>",
  };
  const nativeScan = await scan(nativeRow);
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
  const legacyScan = await scan(legacyRow);
  assert.equal(legacyScan.scan.instances.length, 1);
  assert.equal(legacyScan.scan.instances[0].source, "legacy");
});

test("ordinary comments or prose mentioning poem-workshop-meta: do not trigger false legacy conflicts or corruption", async () => {
  const commentNote = "<%# poem-workshop-meta: 这里是普通注释示例 %>";

  // 1. Unowned entry with prose and ordinary comment mentioning poem-workshop-meta:
  const plainScan = await scan({
    uid: 3,
    name: "文档说明",
    content: `旧版元数据前缀是 poem-workshop-meta:，示例：\n${commentNote}`,
  });
  assert.equal(plainScan.ambiguousBooks.size, 0);
  assert.equal(plainScan.scan.ambiguous.length, 0);
  assert.equal(plainScan.scan.instances.length, 0);

  // 2. Native entry with ordinary comment mentioning poem-workshop-meta:
  const nativeScan = await scan({
    uid: 4,
    name: "[工坊]说明条目",
    content: `${commentNote}\n正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-native\n  entry_key: k1\n  version_id: v1\n%>`,
  });
  assert.equal(nativeScan.ambiguousBooks.size, 0);
  assert.equal(nativeScan.scan.instances.length, 1);
  assert.equal(nativeScan.scan.instances[0].source, "native");
  assert.equal(nativeScan.scan.instances[0].projectId, "proj-native");

  // 3. Legacy EJS-block entry and extra-backed legacy entry with ordinary comment mentioning poem-workshop-meta:
  const legacyBlockScan = await scan({
    uid: 5,
    name: "[WS]旧块条目",
    content: `${ejs(meta)}\n${commentNote}`,
  });
  assert.equal(legacyBlockScan.ambiguousBooks.size, 0);
  assert.equal(legacyBlockScan.scan.instances.length, 1);
  assert.equal(legacyBlockScan.scan.instances[0].source, "legacy");

  const legacyExtraScan = await scan({
    uid: 6,
    name: "[WS]旧字段条目",
    content: `${commentNote}\n正文`,
    extra: meta,
  });
  assert.equal(legacyExtraScan.ambiguousBooks.size, 0);
  assert.equal(legacyExtraScan.scan.instances.length, 1);
  assert.equal(legacyExtraScan.scan.instances[0].source, "legacy");

  // 4. Genuine conflicting or broken v1-start/v1-end markers are still flagged
  const conflictingNative = await scan({
    uid: 7,
    name: "[工坊]冲突条目",
    content: `${ejs({ ...meta, cw_project_id: "other" })}\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-native\n  entry_key: k1\n  version_id: v1\n%>`,
  });
  assert.ok(conflictingNative.ambiguousBooks.has("A"));

  const brokenLegacy = await scan({
    uid: 8,
    name: "[WS]残缺块",
    content: "<%# poem-workshop-meta:v1-start\n{}\n%>",
  });
  assert.ok(brokenLegacy.ambiguousBooks.has("A"));
});

test("discover cooperatively yields across worldbooks and batches while producing identical results", async () => {
  const books = new Map();
  for (let b = 0; b < 4; b += 1) {
    const rows = [];
    for (let i = 0; i < 40; i += 1) {
      rows.push({
        uid: i + 1,
        name: `[工坊]书${b}-条目${i}`,
        enabled: i % 3 !== 0,
        constant: i % 2 === 0,
        content: `世界书${b}条目${i}正文内容\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-${b}\n  entry_key: k-${i}\n  version_id: v1\n%>`,
      });
    }
    books.set(`Book-${b}`, rows);
  }
  const snapshot = {
    names: [...books.keys()],
    character: null,
    books,
    regex: [],
    failures: [],
    bindings: {},
    records: {},
  };

  const unsliced = await discover(snapshot, undefined, { sliceBudgetMs: Number.POSITIVE_INFINITY });
  let macrotaskRan = false;
  setTimeout(() => {
    macrotaskRan = true;
  }, 0);
  const realYieldResult = await discover(snapshot, undefined, { sliceBudgetMs: 0 });
  assert.equal(macrotaskRan, true);
  assert.deepEqual(realYieldResult.scan, unsliced.scan);
  assert.equal("unmanaged" in unsliced.scan, false);
});

test("discover collects unmanaged [工坊]/[WS] worldbook & character regex groups while excluding owned, damaged, normal, and global entries", async () => {
  const result = await discover({
    names: ["BookB", "BookA"],
    character: "hero.png",
    books: new Map([
      [
        "BookB",
        [
          { uid: 1, name: "[工坊]散落条目", enabled: true, content: "无标记散落正文" },
          { uid: 2, name: "[WS][DLC][角色][星海]角色B", enabled: false, content: "旧WS散落正文" },
          { uid: 3, name: "[工坊][DLC][角色][星海]角色A", enabled: true, content: "已停用测试" },
        ],
      ],
      [
        "BookA",
        [
          {
            uid: 10,
            name: "[工坊]创意工坊项目注册表",
            enabled: false,
            content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>",
          },
          {
            uid: 11,
            name: "[工坊][DLC][角色][已装组]已托管",
            enabled: true,
            content:
              "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: owned-proj\n  entry_key: k1\n  version_id: v1\n%>",
          },
          {
            uid: 12,
            name: "[工坊][损坏组]损坏标记",
            enabled: true,
            content: "正文\n<%#\nworkshop_entry:\n  version: 1\n%>",
          },
          { uid: 13, name: "矮人锻造工坊", enabled: true, content: "普通世界书条目" },
          { uid: 14, name: "[工坊][组甲]第一条", enabled: true, content: "甲1" },
          { uid: 15, name: "[WS][DLC][事件][组甲]第二条", enabled: false, content: "甲2" },
        ],
      ],
    ]),
    regex: [
      { id: "rx-plain", script_name: "普通正则", enabled: true, replace_string: "x" },
      { id: "rx-global", script_name: "[工坊][全局组]全局规则", enabled: true, replace_string: "x" },
      {
        id: "rx-owned",
        script_name: "[工坊][星海]已托管正则",
        enabled: true,
        replace_string: "poem-workshop-regex-meta:v1\n{}",
      },
      { id: "rx-unversioned", script_name: "[工坊][损坏]无版本", enabled: true, replace_string: "x" },
      { id: "rx-unmanaged-1", script_name: "[工坊][星海]状态栏", enabled: true, replace_string: "a" },
      { id: "rx-unmanaged-2", scriptName: "[WS][星海]隐藏标签", disabled: true, replaceString: "b" },
      { id: "rx-unmanaged-ungrouped", script_name: "[工坊]裸正则", enabled: true, replace_string: "c" },
    ].map((row) => (row.id === "rx-unversioned" ? { ...row, id: "creative_workshop:broken:1" } : row)),
    globalRegexIds: ["rx-global"],
    failures: [],
    bindings: {},
    records: {},
  });

  const unmanaged = result.scan.unmanaged;
  assert.ok(Array.isArray(unmanaged));
  assert.deepEqual(
    unmanaged.map((g) => ({
      id: g.id,
      kind: g.kind,
      location: g.location,
      groupName: g.groupName,
      entryCount: g.entryCount,
      enabledCount: g.enabledCount,
      entryNames: g.entryNames,
      hasTokens: Boolean(g.tokenEstimate),
    })),
    [
      {
        id: "worldbook:BookA\0组甲",
        kind: "worldbook",
        location: { worldbook: "BookA", character: null },
        groupName: "组甲",
        entryCount: 2,
        enabledCount: 1,
        entryNames: ["[工坊][组甲]第一条", "[WS][DLC][事件][组甲]第二条"],
        hasTokens: true,
      },
      {
        id: "worldbook:BookB\0星海",
        kind: "worldbook",
        location: { worldbook: "BookB", character: null },
        groupName: "星海",
        entryCount: 2,
        enabledCount: 1,
        entryNames: ["[WS][DLC][角色][星海]角色B", "[工坊][DLC][角色][星海]角色A"],
        hasTokens: true,
      },
      {
        id: "worldbook:BookB\0",
        kind: "worldbook",
        location: { worldbook: "BookB", character: null },
        groupName: null,
        entryCount: 1,
        enabledCount: 1,
        entryNames: ["[工坊]散落条目"],
        hasTokens: true,
      },
      {
        id: "regex:hero.png\0星海",
        kind: "regex",
        location: { worldbook: null, character: "hero.png" },
        groupName: "星海",
        entryCount: 2,
        enabledCount: 1,
        entryNames: ["[工坊][星海]状态栏", "[WS][星海]隐藏标签"],
        hasTokens: false,
      },
      {
        id: "regex:hero.png\0",
        kind: "regex",
        location: { worldbook: null, character: "hero.png" },
        groupName: null,
        entryCount: 1,
        enabledCount: 1,
        entryNames: ["[工坊]裸正则"],
        hasTokens: false,
      },
    ],
  );
});
