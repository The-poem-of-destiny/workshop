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
  stdin: {
    contents: [
      'export * from "./src/install-discovery.ts";',
      'export { stripEntryIdentity } from "./src/workshop-yaml.ts";',
      'export { estimateWorldbookEntryTokens, estimateWorldbookRowsTokens } from "@workshop/domain";',
    ].join("\n"),
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
const { discover, estimateWorldbookEntryTokens, estimateWorldbookRowsTokens, selectedCharacter, stripEntryIdentity } =
  await import(pathToFileURL(outfile).href);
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

test("discover estimates each worldbook entry token count once and matches estimateWorldbookRowsTokens exactly", async () => {
  const indexRow = {
    uid: 0,
    name: "[工坊]创意工坊项目注册表",
    enabled: false,
    content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>",
  };
  const p1Constant = {
    uid: 1,
    name: "[工坊]常驻设定",
    enabled: true,
    strategy: { type: "constant" },
    content:
      "常驻世界观设定 <%= getvar('rank') %>\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-1\n  entry_key: k1\n  version_id: v1\n%>",
  };
  const p1Selective = {
    uid: 2,
    name: "[工坊]条件设定",
    enabled: true,
    strategy: { type: "selective" },
    content:
      "触发后注入的剧情细节 hello world\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-1\n  entry_key: k2\n  version_id: v1\n%>",
  };
  const p1Disabled = {
    uid: 3,
    name: "[工坊]禁用条目",
    enabled: false,
    strategy: { type: "constant" },
    content:
      "未启用条目 <% if (true) { %>动态<% } %>\n<%#\nworkshop_entry:\n  version: 1\n  project_id: proj-1\n  entry_key: k3\n  version_id: v1\n%>",
  };
  const userConstant = {
    uid: 4,
    name: "玩家自建设定",
    enabled: true,
    constant: true,
    content: "玩家自己写的世界观正文内容",
  };
  const userDisabled = {
    uid: 5,
    name: "玩家草稿",
    disable: true,
    content: "草稿文本",
  };
  const p2Legacy = {
    uid: 6,
    name: "[WS]旧版条目",
    enabled: true,
    content: `${ejs({ cw_project_id: "proj-2", cw_project_version: "v2", cw_entry_key: "k1" })}旧版正文内容`,
  };
  const userEjs = {
    uid: 7,
    name: "玩家动态条目",
    enabled: true,
    content: "动态内容 <%= user %>",
  };

  const snapshot = {
    names: ["BookA", "BookB"],
    character: null,
    books: new Map([
      ["BookA", [indexRow, p1Constant, p1Selective, p1Disabled, userConstant, userDisabled]],
      ["BookB", [p2Legacy, userEjs]],
    ]),
    regex: [],
    failures: [],
    bindings: {},
    records: {},
  };

  let estimatorCalls = 0;
  const result = await discover(snapshot, undefined, {
    estimateEntryTokens(content) {
      estimatorCalls += 1;
      return estimateWorldbookEntryTokens(content);
    },
  });

  // 7 content rows total (indexRow is skipped); each must be estimated exactly once (not 2x or 3x).
  assert.equal(estimatorCalls, 7);

  const stripRows = (rows) =>
    rows.map((row) => (typeof row.content === "string" ? { ...row, content: stripEntryIdentity(row.content) } : row));
  const p1Instance = result.scan.instances.find((inst) => inst.projectId === "proj-1");
  const p2Instance = result.scan.instances.find((inst) => inst.projectId === "proj-2");
  assert.ok(p1Instance);
  assert.ok(p2Instance);

  assert.deepEqual(
    p1Instance.tokenEstimate,
    estimateWorldbookRowsTokens(stripRows([p1Constant, p1Selective, p1Disabled])),
  );
  assert.deepEqual(p2Instance.tokenEstimate, estimateWorldbookRowsTokens(stripRows([p2Legacy])));
  assert.deepEqual(
    result.scan.tokenSummary.installed,
    estimateWorldbookRowsTokens(stripRows([p1Constant, p1Selective, p1Disabled, p2Legacy])),
  );
  assert.deepEqual(
    result.scan.tokenSummary.other,
    estimateWorldbookRowsTokens(stripRows([userConstant, userDisabled, userEjs])),
  );
  assert.deepEqual(
    result.scan.tokenSummary.total,
    estimateWorldbookRowsTokens(
      stripRows([p1Constant, p1Selective, p1Disabled, userConstant, userDisabled, p2Legacy, userEjs]),
    ),
  );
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

  // 1. Deterministic clock + yield hook: verify yielding happens across worldbooks/batches and matches non-yielding output
  let fakeNow = 0;
  let yields = 0;
  const sliced = await discover(snapshot, undefined, {
    sliceBudgetMs: 12,
    now: () => {
      fakeNow += 15;
      return fakeNow;
    },
    yieldToMain: async () => {
      yields += 1;
    },
  });
  const unsliced = await discover(snapshot, undefined, {
    sliceBudgetMs: Number.POSITIVE_INFINITY,
  });

  assert.ok(yields >= 8, `expected multiple cooperative yields across 4 worldbooks x 40 rows, got ${yields}`);
  assert.deepEqual(sliced.scan, unsliced.scan);

  // 2. Real setTimeout(0) macrotask yield: an already-queued timer can run before discover finishes
  let macrotaskRan = false;
  setTimeout(() => {
    macrotaskRan = true;
  }, 0);
  const realYieldResult = await discover(snapshot, undefined, { sliceBudgetMs: 0 });
  assert.equal(macrotaskRan, true);
  assert.deepEqual(realYieldResult.scan, unsliced.scan);
});
