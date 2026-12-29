import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { worldbook as persistBook, regex as persistRegex, rawRegex } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

async function loadDestinedMeta() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cw-meta-"));
  after(() => rm(dir, { recursive: true, force: true }));
  const outfile = path.join(dir, "destined-meta.mjs");
  await build({
    stdin: { contents: 'export * from "@workshop/domain/destined-meta";', resolveDir: process.cwd() },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

const { conflictRegexMatchKeys, normalizeConflictEntryName } = await loadDestinedMeta();
const { createInstallManager, characterRegexHost, MANIFEST, isIndex, isProtectedWorkshopRow } = await loadClient(
  "install",
  "conflict-disable",
  "regex-host",
  "install-model",
  "workshop-yaml",
  "host-entry-primitives",
);

const clone = (value) => structuredClone(value);

function makeOriginalEntry(uid, name, { enabled = true, content = `原卡正文:${name}` } = {}) {
  return {
    uid,
    name,
    enabled,
    content,
    strategy: { type: "constant", keys: ["原卡词"] },
    position: { type: "at_depth", role: "system", depth: 3, order: 50 },
    probability: 80,
  };
}

function makeOriginalRegex(
  id,
  scriptName,
  { enabled = true, findRegex = "/<status>/g", replaceString = "<ui/>" } = {},
) {
  return {
    id,
    script_name: scriptName,
    enabled,
    find_regex: findRegex,
    replace_string: replaceString,
    trim_strings: [],
    source: { user_input: false, ai_output: true, slash_command: false, world_info: false, reasoning: false },
    destination: { display: true, prompt: false },
    run_on_edit: false,
    min_depth: null,
    max_depth: null,
  };
}

function makeWorldbookJson(entries) {
  return JSON.stringify({
    entries: Object.fromEntries(
      entries.map((entry, idx) => [
        String(idx),
        {
          uid: idx,
          comment: entry.name,
          content: entry.content ?? `MOD内容:${entry.name}`,
          constant: true,
          disable: false,
        },
      ]),
    ),
  });
}

function makeRegexJson(entries) {
  return JSON.stringify(
    entries.map((entry) => ({
      scriptName: entry.name,
      findRegex: entry.findRegex ?? `/<${entry.name}>/g`,
      replaceString: entry.replaceString ?? `<rendered-${entry.name}/>`,
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      runOnEdit: false,
      minDepth: null,
      maxDepth: null,
    })),
  );
}

function selectAutoMatches(preview) {
  return {
    disableConflictTargets: (preview.conflictPlan ?? [])
      .filter((item) => item.status === "will_disable" && item.matches?.[0])
      .map((item) => {
        const match = item.matches[0];
        return match.entryKind === "regex"
          ? { entryKind: "regex", location: match.location, regexId: match.regexId, ruleIndex: item.ruleIndex }
          : { entryKind: "worldbook", location: match.location, uid: match.uid, ruleIndex: item.ruleIndex };
      }),
  };
}

function makeHarness({
  books,
  regex = [],
  primary = "主世界书",
  additional = [],
  character = "主角.png",
  hooks = {},
} = {}) {
  const state = {
    books: clone(books ?? { 主世界书: [], 扩展书: [] }),
    regex: clone(regex),
    packs: { start: null },
    records: {},
    character,
    bindings: { primary, additional: clone(additional) },
    writes: [],
    regexWrites: 0,
  };
  const manager = createInstallManager({
    character: () => state.character,
    names: () => Object.keys(state.books),
    bindings: () => clone(state.bindings),
    book: async (name) => {
      if (hooks.onBookRead) await hooks.onBookRead(name, state);
      return clone(state.books[name].map(persistBook));
    },
    verifyBookSave: async (name) => {
      if (hooks.onVerifyBookSave) return hooks.onVerifyBookSave(name, state);
      return true;
    },
    regex: () => clone(state.regex.map(persistRegex)),
    preflightRegex: async (before, after) => {
      if (hooks.onPreflightRegex) await hooks.onPreflightRegex(before, after, state);
    },
    globalRegexIds: () => hooks.globalRegexIds?.() ?? [],
    regexRewriteWarning: () => null,
    packs: () => clone(state.packs),
    records: () => clone(state.records),
    uuid: () => crypto.randomUUID(),
    async updateBook(name, update) {
      if (hooks.onUpdateBook) await hooks.onUpdateBook(name, state);
      const next = update(clone(state.books[name].map(persistBook)));
      state.writes.push(name);
      state.books[name] = clone(next.map(persistBook));
    },
    async updateRegex(update) {
      if (hooks.onUpdateRegex) await hooks.onUpdateRegex(state);
      const next = update(clone(state.regex.map(persistRegex)));
      state.regexWrites += 1;
      state.regex = clone(next.map(persistRegex));
    },
    async createBook(name) {
      state.books[name] = [];
    },
    async saveRecords(update) {
      state.records = clone(update(clone(state.records)));
    },
  });
  return { state, manager };
}

test("normalizeConflictEntryName and conflictRegexMatchKeys strip only safe wrappers and [本体] prefix", () => {
  assert.equal(normalizeConflictEntryName("「[本体]核心数值」"), "[本体]核心数值");
  assert.equal(normalizeConflictEntryName("《  角色设定  》"), "角色设定");
  assert.equal(normalizeConflictEntryName("「A」「B」"), "「a」「b」");
  assert.deepEqual(conflictRegexMatchKeys("「[本体] 状态栏」"), ["[本体] 状态栏", "状态栏"]);
  assert.deepEqual(conflictRegexMatchKeys("战斗&生产制作美化"), ["战斗&生产制作美化"]);
});

test("cross-book install disables selected worldbook and original regex conflicts (even when MOD installs its own regex)", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(10, "[本体][额外设定]核心数值表", { enabled: true }),
        makeOriginalEntry(11, "战斗协议", { enabled: true }),
        makeOriginalEntry(12, "原本关闭条目", { enabled: false }),
      ],
      扩展书: [],
      全局书: [makeOriginalEntry(13, "战斗协议")],
      聊天书: [makeOriginalEntry(14, "战斗协议")],
    },
    regex: [
      makeOriginalRegex("orig-rx-1", "[本体]状态栏", { enabled: true, replaceString: "<orig-status/>" }),
      makeOriginalRegex("orig-rx-2", "原本关闭正则", { enabled: false }),
      makeOriginalRegex("orig-rx-keep", "保留原卡正则", { enabled: true }),
    ],
  });

  // Richer host binding facts must not widen automatic conflict mutations.
  state.bindings.global = ["全局书", "扩展书"];
  state.bindings.chat = "聊天书";

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-a",
      title: "增强包A",
      version: "v1",
      entries: { worldbook: 1, regex: 1, start: 0 },
      conflicts: [
        {
          mode: "override",
          target: { kind: "original-entry", entryKind: "worldbook", key: "「[本体][额外设定]核心数值表」" },
        },
        { mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "  战斗协议  " } },
        { mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "原本关闭条目" } },
        { mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } },
        { mode: "conflict", target: { kind: "original-entry", entryKind: "regex", key: "原本关闭正则" } },
        { mode: "conflict", target: { kind: "external", text: "请关闭旧版美化主题" } },
      ],
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "新战斗系统" }]),
      regex: makeRegexJson([{ name: "新版状态栏" }]),
    },
  });

  assert.equal(preview.conflictPlan?.length, 6);
  assert.equal(preview.conflictPlan?.[0]?.status, "will_disable");
  assert.equal(preview.conflictPlan?.[1]?.status, "will_disable");
  assert.equal(preview.conflictPlan?.[2]?.status, "already_disabled");
  assert.equal(preview.conflictPlan?.[3]?.status, "will_disable");
  assert.equal(preview.conflictPlan?.[3]?.matches?.[0]?.entryKind, "regex");
  assert.equal(preview.conflictPlan?.[4]?.status, "already_disabled");
  assert.equal(preview.conflictPlan?.[5]?.status, "unsupported");
  assert.equal(preview.conflictCandidates, undefined);

  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(completion.conflictReport?.length, 6);
  assert.equal(completion.conflictReport?.[0]?.status, "disabled");
  assert.equal(completion.conflictReport?.[1]?.status, "disabled");
  assert.equal(completion.conflictReport?.[2]?.status, "already_disabled");
  assert.equal(completion.conflictReport?.[3]?.status, "disabled");
  assert.equal(completion.conflictReport?.[3]?.entryKind, "regex");
  assert.equal(completion.conflictReport?.[3]?.entryName, "[本体]状态栏");
  assert.equal(completion.conflictReport?.[4]?.status, "already_disabled");
  assert.equal(completion.conflictReport?.[5]?.status, "not_disabled");

  const entry10 = state.books.主世界书.find((row) => row.uid === 10);
  const entry11 = state.books.主世界书.find((row) => row.uid === 11);
  assert.equal(entry10?.enabled, false);
  assert.equal(entry10?.content, "原卡正文:[本体][额外设定]核心数值表");
  assert.equal(entry10?.probability, 80);
  assert.equal(entry11?.enabled, false);
  assert.equal(state.books.全局书[0].enabled, true);
  assert.equal(state.books.聊天书[0].enabled, true);

  const origRx1 = state.regex.find((row) => row.id === "orig-rx-1");
  const origRxKeep = state.regex.find((row) => row.id === "orig-rx-keep");
  assert.equal(origRx1?.enabled, false);
  assert.equal(origRx1?.replace_string, "<orig-status/>");
  assert.equal(origRxKeep?.enabled, true);
  // MOD's own installed regex remains present and enabled alongside original disabled regex.
  assert.equal(state.regex.length, 4);
  assert.equal(completion.scan.instances.length, 1);
  assert.equal(completion.scan.instances[0]?.projectId, "mod-a");
  assert.equal(completion.scan.instances[0]?.entryCount, 1);
  assert.equal(completion.scan.instances[0]?.regexCount, 1);
});

test("original regex sharing a global ID is excluded at preview and checked again in the updater", async () => {
  let globalIds = ["shared"];
  const { state, manager } = makeHarness({
    regex: [
      makeOriginalRegex("shared", "状态栏", { enabled: true }),
      makeOriginalRegex("later", "战斗", { enabled: true }),
      makeOriginalRegex("local", "面板", { enabled: true }),
    ],
    hooks: {
      globalRegexIds: () => globalIds,
      onUpdateRegex: () => {
        globalIds = ["shared", "later"];
      },
    },
  });
  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-collisions",
      version: "v1",
      conflicts: ["状态栏", "战斗", "面板"].map((key) => ({
        mode: "override",
        target: { kind: "original-entry", entryKind: "regex", key },
      })),
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容" }]) },
  });
  const selection = selectAutoMatches(preview);
  assert.deepEqual(
    selection.disableConflictTargets.map((target) => target.regexId),
    ["later", "local"],
  );
  await manager.confirm(preview.previewId, selection);
  assert.deepEqual(
    state.regex.map((row) => row.enabled),
    [true, true, false],
  );
});

test("preflightRegex rejection fails closed for original regex without failing MOD install or calling updateRegex", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [makeOriginalEntry(10, "核心规则", { enabled: true })],
      扩展书: [],
    },
    regex: [makeOriginalRegex("orig-rx-safe", "状态栏", { enabled: true })],
    hooks: {
      onPreflightRegex: async () => {
        throw new Error("当前酒馆只能整卡保存正则，可能清空系统提示词和历史后指令。请更新酒馆后重新打开。");
      },
    },
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-legacy-host",
      title: "旧宿主安全测试",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        { mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "核心规则" } },
        { mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } },
      ],
    },
    files: { worldbook: makeWorldbookJson([{ name: "新规则" }]) },
  });

  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(state.regexWrites, 0);
  assert.equal(state.books.主世界书.find((row) => row.uid === 10)?.enabled, false);
  assert.equal(state.regex.find((row) => row.id === "orig-rx-safe")?.enabled, true);
  assert.equal(completion.conflictReport?.[0]?.status, "disabled");
  assert.equal(completion.conflictReport?.[1]?.status, "not_disabled");
  assert.equal(completion.conflictReport?.[1]?.entryKind, "regex");
  assert.match(completion.conflictReport?.[1]?.reason ?? "", /只能整卡保存正则/);
  assert.equal(
    completion.scan.instances.some((item) => item.projectId === "mod-legacy-host"),
    true,
  );
});

test("omitting conflictOptions fails closed and never silently disables original entries or regex", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [makeOriginalEntry(15, "核心规则", { enabled: true })],
      扩展书: [],
    },
    regex: [makeOriginalRegex("orig-rx-15", "状态栏", { enabled: true })],
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-legacy-site",
      title: "旧站兼容测试",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        { mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "核心规则" } },
        { mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } },
      ],
    },
    files: { worldbook: makeWorldbookJson([{ name: "新规则" }]) },
  });

  const completion = await manager.confirm(preview.previewId);
  assert.equal(state.books.主世界书.find((row) => row.uid === 15)?.enabled, true);
  assert.equal(state.regex.find((row) => row.id === "orig-rx-15")?.enabled, true);
  assert.equal(completion.conflictReport?.[0]?.status, "not_disabled");
  assert.equal(completion.conflictReport?.[1]?.status, "not_disabled");
  assert.match(completion.conflictReport?.[1]?.reason ?? "", /未勾选/);
});

test("same-book install into primary worldbook succeeds without false whole-book snapshot conflict", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(20, "角色设定", { enabled: true }),
        makeOriginalEntry(21, "保留设定", { enabled: true }),
      ],
    },
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "主世界书",
    project: {
      id: "mod-same-book",
      title: "同书模组",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "角色设定" } }],
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "新版角色设定" }]),
    },
  });

  assert.ok(preview.warnings?.some((message) => message.includes("冲突")));
  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(completion.conflictReport?.[0]?.status, "disabled");
  assert.equal(completion.conflictReport?.[0]?.location, "主世界书");
  assert.equal(state.books.主世界书.find((row) => row.uid === 20)?.enabled, false);
  assert.equal(state.books.主世界书.find((row) => row.uid === 21)?.enabled, true);
  assert.equal(completion.scan.instances.length, 1);
  assert.equal(completion.scan.instances[0]?.entryCount, 1);
});

test("unmatched, duplicate names, ruleIndex bounds, and unknown targets are handled cleanly for both worldbook and regex", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(30, "[本体]旧版状态栏V2", { enabled: true }),
        makeOriginalEntry(31, "重名条目", { enabled: true }),
        makeOriginalEntry(32, "重名条目", { enabled: true }),
      ],
      扩展书: [],
    },
    regex: [
      makeOriginalRegex("rx-sus", "战斗&生产制作美化V2", { enabled: true }),
      makeOriginalRegex("rx-dup-1", "重名正则", { enabled: true }),
      makeOriginalRegex("rx-dup-2", "[本体]重名正则", { enabled: true }),
    ],
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-suspect",
      title: "新状态栏",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        { mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "状态栏" } },
        { mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "重名条目" } },
        { mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "不存在条目" } },
        { mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "战斗美化" } },
        { mode: "conflict", target: { kind: "original-entry", entryKind: "regex", key: "重名正则" } },
      ],
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "豪华状态栏" }]),
    },
  });

  assert.equal(preview.conflictPlan?.[0]?.status, "unmatched");
  assert.equal(preview.conflictPlan?.[1]?.status, "unmatched");
  assert.equal(preview.conflictPlan?.[1]?.matches?.length, 2);
  assert.equal(preview.conflictPlan?.[3]?.status, "unmatched");
  assert.equal(preview.conflictPlan?.[4]?.status, "unmatched");
  assert.equal(preview.conflictPlan?.[4]?.matches?.length, 2);
  assert.equal(preview.conflictCandidates?.filter((c) => c.entryKind !== "regex").length, 3);
  assert.equal(preview.conflictCandidates?.filter((c) => c.entryKind === "regex").length, 3);

  const completion = await manager.confirm(preview.previewId, {
    disableConflictTargets: [
      { entryKind: "worldbook", location: "主世界书", uid: 30, ruleIndex: 0 },
      { entryKind: "worldbook", location: "主世界书", uid: 31, ruleIndex: 999 },
      { entryKind: "worldbook", location: "主世界书", uid: 999, ruleIndex: 2 },
      // Cross-type ruleIndex mismatch: regex target carrying worldbook ruleIndex=0 must not attach to rule 0
      { entryKind: "regex", location: "主角.png", regexId: "rx-sus", ruleIndex: 0 },
      { entryKind: "regex", location: "主角.png", regexId: "rx-dup-1", ruleIndex: 4 },
    ],
  });

  assert.equal(completion.conflictReport?.[0]?.status, "disabled");
  assert.equal(completion.conflictReport?.[0]?.label, "状态栏");
  assert.equal(completion.conflictReport?.[0]?.entryName, "[本体]旧版状态栏V2");
  assert.equal(completion.conflictReport?.[2]?.status, "not_disabled");
  assert.match(completion.conflictReport?.[2]?.reason ?? "", /不在本次预览允许范围内/);
  assert.equal(
    completion.conflictReport?.some(
      (item) =>
        item.status === "disabled" &&
        item.entryKind === "worldbook" &&
        item.label === "重名条目" &&
        item.entryName === "重名条目",
    ),
    true,
  );
  // Rule 3 (regex "战斗美化") was not matched by ruleIndex=0 (wrong type), so rx-sus reports as an extra disabled regex target
  assert.equal(
    completion.conflictReport?.some(
      (item) =>
        item.status === "disabled" &&
        item.entryKind === "regex" &&
        item.label === "战斗&生产制作美化V2" &&
        item.entryName === "战斗&生产制作美化V2",
    ),
    true,
  );
  assert.equal(
    completion.conflictReport?.some(
      (item) =>
        item.status === "disabled" &&
        item.entryKind === "regex" &&
        item.label === "重名正则" &&
        item.entryName === "重名正则",
    ),
    true,
  );
  assert.equal(state.books.主世界书.find((row) => row.uid === 30)?.enabled, false);
  assert.equal(state.books.主世界书.find((row) => row.uid === 31)?.enabled, false);
  assert.equal(state.books.主世界书.find((row) => row.uid === 32)?.enabled, true);
  assert.equal(state.regex.find((row) => row.id === "rx-sus")?.enabled, false);
  assert.equal(state.regex.find((row) => row.id === "rx-dup-1")?.enabled, false);
  assert.equal(state.regex.find((row) => row.id === "rx-dup-2")?.enabled, true);
});

test("cross-book failures, verifyBookSave errors, read-back errors, and unrelated edits behave honestly", async () => {
  let failPrimaryWrite = false;
  let verifyMode = "ok";
  let failPostDisableRead = false;
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(40, "冲突条目一", { enabled: true }),
        makeOriginalEntry(41, "无关条目", { enabled: true }),
      ],
      扩展书: [],
    },
    hooks: {
      onUpdateBook: async (name) => {
        if (name === "主世界书" && failPrimaryWrite) throw new Error("disk busy");
      },
      onVerifyBookSave: async (name) => {
        if (name !== "主世界书") return true;
        if (verifyMode === "unsupported") return false;
        if (verifyMode === "throw") throw new Error("disk mismatch");
        return true;
      },
      onBookRead: async (name) => {
        if (name === "主世界书" && failPostDisableRead && state.writes.includes("主世界书")) {
          throw new Error("read timeout");
        }
      },
    },
  });

  // 1. Unrelated edits that are already persisted do not block a toggle.
  const preview1 = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-unrelated",
      title: "模组1",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "冲突条目一" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容1" }]) },
  });
  state.books.主世界书[1].content = "第三方插件改了无关条目";
  const completion1 = await manager.confirm(preview1.previewId, selectAutoMatches(preview1));
  assert.equal(completion1.conflictReport?.[0]?.status, "disabled");
  assert.equal(state.books.主世界书[1].content, "第三方插件改了无关条目");

  // 2. verifyBookSave throws -> report not_disabled honestly without failing MOD install
  state.books.主世界书[0].enabled = true;
  state.writes.length = 0;
  verifyMode = "throw";
  const update = {
    action: "update",
    instanceId: completion1.instanceId,
    targetWorldbook: "扩展书",
    project: {
      id: "mod-unrelated",
      title: "模组1",
      version: "v2",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "冲突条目一" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容1-v2" }]) },
  };
  const preview2 = await manager.preview(update);
  const completion2 = await manager.confirm(preview2.previewId, selectAutoMatches(preview2));
  assert.equal(completion2.conflictReport?.[0]?.status, "not_disabled");
  assert.match(completion2.conflictReport?.[0]?.reason ?? "", /无法核实世界书是否已保存/);
  verifyMode = "unsupported";
  const retry = await manager.preview(update);
  const receipt = await manager.confirm(retry.previewId, selectAutoMatches(retry));
  assert.equal(receipt.conflictReport[0].status, "not_disabled");
  assert.equal(state.writes.includes("主世界书"), false);
  assert.equal(state.books.主世界书[0].enabled, true);

  // 3. Post-write read-back throws -> honest not_disabled without crashing or dropping receipt
  state.books.主世界书[0].enabled = true;
  verifyMode = "ok";
  failPostDisableRead = true;
  state.writes.length = 0;
  const preview3 = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-readback-fail",
      title: "模组3",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "冲突条目一" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容3" }]) },
  });
  const completion3 = await manager.confirm(preview3.previewId, selectAutoMatches(preview3));
  assert.equal(completion3.conflictReport?.[0]?.status, "not_disabled");
  assert.match(completion3.conflictReport?.[0]?.reason ?? "", /重读世界书失败/);

  // 4. Primary book updateBook throws -> MOD still completes cleanly with not_disabled report
  failPostDisableRead = false;
  state.books.主世界书[0].enabled = true;
  failPrimaryWrite = true;
  const preview4 = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-fail-isolated",
      title: "模组4",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "冲突条目一" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容4" }]) },
  });
  const completion4 = await manager.confirm(preview4.previewId, selectAutoMatches(preview4));
  assert.equal(
    completion4.scan.instances.some((item) => item.projectId === "mod-fail-isolated"),
    true,
  );
  assert.equal(completion4.conflictReport?.[0]?.status, "not_disabled");
  assert.match(completion4.conflictReport?.[0]?.reason ?? "", /写入世界书/);
});

test("excludes workshop-owned entries, workshop regexes, and registry from matching and suspected candidates", async () => {
  const { manager } = makeHarness({
    books: {
      主世界书: [makeOriginalEntry(50, "原卡普通条目", { enabled: true })],
      扩展书: [],
    },
    regex: [makeOriginalRegex("orig-rx-50", "原卡普通正则", { enabled: true })],
  });

  const firstPreview = await manager.preview({
    action: "install",
    targetWorldbook: "主世界书",
    project: {
      id: "other-mod",
      title: "别的模组",
      version: "v1",
      entries: { worldbook: 1, regex: 1, start: 0 },
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "状态栏" }]),
      regex: makeRegexJson([{ name: "工坊正则" }]),
    },
  });
  await manager.confirm(firstPreview.previewId);

  const secondPreview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-protect",
      title: "保护测试",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        {
          mode: "conflict",
          target: { kind: "original-entry", entryKind: "worldbook", key: "[工坊]创意工坊项目注册表" },
        },
        {
          mode: "conflict",
          target: { kind: "original-entry", entryKind: "worldbook", key: "[工坊][DLC][其他][别的模组]状态栏" },
        },
        {
          mode: "conflict",
          target: { kind: "original-entry", entryKind: "regex", key: "[工坊][别的模组]工坊正则" },
        },
      ],
    },
    files: { worldbook: makeWorldbookJson([{ name: "新条目" }]) },
  });

  assert.equal(secondPreview.conflictPlan?.[0]?.status, "unmatched");
  assert.equal(secondPreview.conflictPlan?.[1]?.status, "unmatched");
  assert.equal(secondPreview.conflictPlan?.[2]?.status, "unmatched");
  assert.deepEqual(
    secondPreview.conflictCandidates?.filter((item) => item.entryKind !== "regex").map((item) => item.uid),
    [50],
  );
  assert.deepEqual(
    secondPreview.conflictCandidates?.filter((item) => item.entryKind === "regex").map((item) => item.regexId),
    ["orig-rx-50"],
  );
});

test("regex updateRegex error isolation and pre-write concurrent edit skip with zero regex writes", async () => {
  let failRegexWrite = false;
  let tamperInsideUpdater = false;
  const { state, manager } = makeHarness({
    books: { 主世界书: [], 扩展书: [] },
    regex: [makeOriginalRegex("orig-rx-iso", "状态栏", { enabled: true })],
    hooks: {
      onUpdateRegex: async () => {
        if (failRegexWrite) throw new Error("regex storage unavailable");
        if (tamperInsideUpdater) {
          state.regex[0].replace_string = "<mutated-right-before-write/>";
        }
      },
    },
  });

  // 1. Concurrent mutation right before updater runs -> skips without writing regex
  tamperInsideUpdater = true;
  const preview1 = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-rx-concurrent",
      title: "正则并发测试",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容A" }]) },
  });
  const completion1 = await manager.confirm(preview1.previewId, selectAutoMatches(preview1));
  assert.equal(state.regexWrites, 0);
  assert.equal(state.regex[0].enabled, true);
  assert.equal(completion1.conflictReport?.[0]?.status, "not_disabled");
  assert.match(completion1.conflictReport?.[0]?.reason ?? "", /写入前已变化/);

  // 2. updateRegex throws -> MOD install still succeeds cleanly and reports not_disabled honestly
  tamperInsideUpdater = false;
  failRegexWrite = true;
  const preview2 = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-rx-fail",
      title: "正则写错隔离",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "内容B" }]) },
  });
  const completion2 = await manager.confirm(preview2.previewId, selectAutoMatches(preview2));
  assert.equal(
    completion2.scan.instances.some((item) => item.projectId === "mod-rx-fail"),
    true,
  );
  assert.equal(completion2.conflictReport?.[0]?.status, "not_disabled");
  assert.match(completion2.conflictReport?.[0]?.reason ?? "", /写入角色正则失败/);
});

test("regex conflicts protect legacy UUIDs even in unbound books and competing manifests", async () => {
  const legacyManifest = {
    schemaVersion: 1,
    characterAvatar: "主角.png",
    pending: [],
    projects: [
      {
        schemaVersion: 1,
        projectId: "legacy-rx-mod",
        installedVersion: "v1",
        entries: [{ regexId: "legacy-uuid-rx-1", entryKey: "status-bar", installedVersion: "v1" }],
      },
    ],
  };
  const { manager, state } = makeHarness({
    books: {
      主世界书: [],
      未绑定书: [
        {
          uid: 900,
          name: "旧版工坊正则清单",
          enabled: false,
          content: `${MANIFEST}${JSON.stringify(legacyManifest)}`,
          strategy: { type: "selective", keys: [] },
          position: { type: "at_depth", role: "system", depth: 4, order: 100 },
          probability: 100,
        },
      ],
      扩展书: [],
    },
    regex: [
      makeOriginalRegex("legacy-uuid-rx-1", "状态栏", { enabled: true }),
      makeOriginalRegex("real-orig-rx", "原卡保留正则", { enabled: true }),
    ],
  });

  const intent = {
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "wb-only-mod",
      title: "纯世界书模组",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [{ mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } }],
    },
    files: { worldbook: makeWorldbookJson([{ name: "新规则" }]) },
  };
  const preview = await manager.preview(intent);

  assert.equal(preview.conflictPlan?.[0]?.status, "unmatched");
  assert.deepEqual(
    preview.conflictCandidates?.filter((item) => item.entryKind === "regex").map((item) => item.regexId),
    ["real-orig-rx"],
  );
  legacyManifest.projects[0].projectId = "other-owner";
  state.books.主世界书.push({ ...state.books.未绑定书[0], content: MANIFEST + JSON.stringify(legacyManifest) });
  const ambiguous = await manager.preview(intent);
  assert.equal(ambiguous.conflictPlan[0].status, "unmatched");
  assert.equal(
    ambiguous.conflictCandidates.some((item) => item.regexId === "legacy-uuid-rx-1"),
    false,
  );
  await manager.confirm(ambiguous.previewId, selectAutoMatches(ambiguous));
  assert.equal(state.regex[0].enabled, true);
});

test("real characterRegexHost native persistence preserves raw substituteRegex while disabling original regex after MOD regex install", async () => {
  const origVisible = makeOriginalRegex("orig-rx-native", "[本体]状态栏", {
    enabled: true,
    replaceString: "<orig-panel/>",
  });
  const origRaw = { ...rawRegex(origVisible), substituteRegex: 2 };
  const disk = { regex_scripts: [clone(origRaw)] };
  const card = {
    avatar: "主角.png",
    shallow: false,
    data: { system_prompt: "", post_history_instructions: "", extensions: { regex_scripts: [clone(origRaw)] } },
  };
  const rawToVisible = (raw) =>
    persistRegex({
      id: raw.id,
      script_name: raw.scriptName,
      enabled: !raw.disabled,
      find_regex: raw.findRegex,
      replace_string: raw.replaceString,
      trim_strings: raw.trimStrings ?? [],
      source: {
        user_input: (raw.placement ?? []).includes(1),
        ai_output: (raw.placement ?? []).includes(2),
        slash_command: (raw.placement ?? []).includes(3),
        world_info: (raw.placement ?? []).includes(5),
        reasoning: (raw.placement ?? []).includes(6),
      },
      destination: { display: Boolean(raw.markdownOnly), prompt: Boolean(raw.promptOnly) },
      run_on_edit: Boolean(raw.runOnEdit),
      min_depth: raw.minDepth ?? null,
      max_depth: raw.maxDepth ?? null,
    });
  const stContext = {
    characterId: 0,
    characters: [card],
    getRequestHeaders: () => ({ "content-type": "application/json" }),
    writeExtensionFieldBulk: async (avatars, field, next) => {
      assert.deepEqual(avatars, ["主角.png"]);
      assert.equal(field, "regex_scripts");
      disk.regex_scripts = clone(next);
      card.data.extensions.regex_scripts = clone(next);
    },
  };
  const regexHost = characterRegexHost(
    ({ type }) => (type === "global" ? [] : card.data.extensions.regex_scripts.map(rawToVisible)),
    async () => {
      throw new Error("fallback update should not run on native host");
    },
    {
      context: () => stContext,
      request: async () => ({
        ok: true,
        json: async () => ({
          avatar: "主角.png",
          shallow: false,
          data: { extensions: { regex_scripts: clone(disk.regex_scripts) } },
        }),
      }),
    },
  );

  const books = { 主世界书: [], 扩展书: [] };
  let records = {};
  const manager = createInstallManager({
    character: () => "主角.png",
    names: () => Object.keys(books),
    bindings: () => ({ primary: "主世界书", additional: [] }),
    book: async (name) => clone(books[name].map(persistBook)),
    verifyBookSave: async () => true,
    ...regexHost,
    regexRewriteWarning: () => null,
    packs: () => ({ start: null }),
    records: () => clone(records),
    uuid: () => crypto.randomUUID(),
    updateBook: async (name, update) => {
      books[name] = clone(update(clone(books[name].map(persistBook))).map(persistBook));
    },
    createBook: async (name) => {
      books[name] = [];
    },
    saveRecords: async (update) => {
      records = clone(update(clone(records)));
    },
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-native-rx",
      title: "原生正则整合",
      version: "v1",
      entries: { worldbook: 1, regex: 1, start: 0 },
      conflicts: [{ mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "状态栏" } }],
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "规则" }]),
      regex: makeRegexJson([{ name: "新状态栏" }]),
    },
  });

  assert.equal(preview.conflictPlan?.[0]?.status, "will_disable");
  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(completion.conflictReport?.[0]?.status, "disabled");
  assert.equal(disk.regex_scripts.length, 2);
  const savedOrig = disk.regex_scripts.find((item) => item.id === "orig-rx-native");
  assert.equal(savedOrig?.disabled, true);
  assert.equal(savedOrig?.substituteRegex, 2);
});

test("destined_meta worldbook and regex conflicts (exact, prefix, tag, id, [本体]) flow through preparePlan -> confirm -> conflictReport and protect Workshop items", async () => {
  const legacyManifest = {
    schemaVersion: 1,
    characterAvatar: "主角.png",
    pending: [],
    projects: [
      {
        schemaVersion: 1,
        projectId: "legacy-rx-mod",
        installedVersion: "v1",
        entries: [{ regexId: "legacy-protected-rx", entryKey: "status", installedVersion: "v1" }],
      },
    ],
  };
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(100, "[DLC][玩法机制][命运抽卡]卡池核心", { enabled: true }),
        makeOriginalEntry(101, "[DLC][玩法机制][命运抽卡]保底规则", { enabled: true }),
        makeOriginalEntry(102, "旧版数值系统", { enabled: true }),
        makeOriginalEntry(103, "[旧版界面]UI配置", { enabled: true }),
        {
          uid: 104,
          name: "[工坊][DLC][玩法机制][命运抽卡]已装工坊条目",
          enabled: true,
          content: [
            "<%#",
            "workshop_entry:",
            "  version: 1",
            "  project_id: another-mod",
            "  entry_key: k1",
            "  version_id: v1",
            "%>",
            "工坊内容",
          ].join("\n"),
          strategy: { type: "constant", keys: [] },
          position: { type: "at_depth", role: "system", depth: 4, order: 100 },
          probability: 100,
        },
        {
          uid: 105,
          name: "旧版工坊正则清单",
          enabled: false,
          content: `${MANIFEST}${JSON.stringify(legacyManifest)}`,
          strategy: { type: "selective", keys: [] },
          position: { type: "at_depth", role: "system", depth: 4, order: 100 },
          probability: 100,
        },
      ],
      扩展书: [],
    },
    regex: [
      makeOriginalRegex("orig-rx-exact", "[本体]旧状态栏", { enabled: true }),
      makeOriginalRegex("orig-rx-prefix-1", "[旧UI]顶部面板", { enabled: true }),
      makeOriginalRegex("orig-rx-prefix-2", "[旧UI]侧边栏", { enabled: true }),
      makeOriginalRegex("orig-rx-tag", "战斗[旧标签]动画", { enabled: true }),
      makeOriginalRegex("orig-rx-id", "保留名字但按ID禁用", { enabled: true }),
      makeOriginalRegex("legacy-protected-rx", "[旧UI]受保护正则", { enabled: true }),
    ],
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-destined-meta-conflicts",
      title: "新命运系统",
      version: "v1",
      entries: { worldbook: 2, regex: 0, start: 0 },
    },
    files: {
      worldbook: JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "启用中的新条目",
            constant: true,
            disable: false,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: override",
              "        kind: worldbook",
              '        target: "[DLC][玩法机制][命运抽卡]"',
              "        match: prefix",
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "「旧版数值系统」"',
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "[旧版界面]"',
              "      - mode: override",
              "        kind: regex",
              '        target: "旧状态栏"',
              "      - mode: conflict",
              "        kind: regex",
              '        target: "[旧UI]"',
              "        match: prefix",
              "      - mode: conflict",
              "        kind: regex",
              '        target: "[旧标签]"',
              "        match: tag",
              "      - mode: override",
              "        kind: regex",
              '        target: "orig-rx-id"',
              "        match: id",
              "%>",
              "新系统正文",
            ].join("\n"),
          },
          1: {
            uid: 1,
            comment: "默认关闭的可选条目",
            constant: true,
            disable: true,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: conflict",
              "        kind: regex",
              '        target: "不应触发的正则"',
              "%>",
              "禁用条目",
            ].join("\n"),
          },
        },
      }),
    },
  });

  // Protected entry 104 and legacy-protected-rx must NEVER appear in conflictPlan.
  const willDisableItems = (preview.conflictPlan ?? []).filter((item) => item.status === "will_disable");
  assert.equal(willDisableItems.length, 9);
  assert.equal(preview.conflictPlan?.length, 9);
  assert.equal(
    willDisableItems.some(
      (item) =>
        (item.matches?.[0]?.entryKind === "regex" && item.matches[0].regexId === "legacy-protected-rx") ||
        (item.matches?.[0]?.entryKind !== "regex" && item.matches?.[0]?.uid === 104),
    ),
    false,
  );

  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(completion.conflictReport?.length, 9);
  assert.equal(
    completion.conflictReport?.every((item) => item.status === "disabled"),
    true,
  );
  for (const uid of [100, 101, 102, 103]) {
    assert.equal(state.books.主世界书.find((row) => row.uid === uid)?.enabled, false);
  }
  assert.equal(state.books.主世界书.find((row) => row.uid === 104)?.enabled, true);
  for (const rxId of ["orig-rx-exact", "orig-rx-prefix-1", "orig-rx-prefix-2", "orig-rx-tag", "orig-rx-id"]) {
    assert.equal(state.regex.find((row) => row.id === rxId)?.enabled, false);
  }
  assert.equal(state.regex.find((row) => row.id === "legacy-protected-rx")?.enabled, true);
});

test("deduplicates conflicts declared in both requirements.conflicts and destined_meta, and supports legacy [!] / [>] title declarations", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(200, "重复声明条目", { enabled: true }),
        makeOriginalEntry(201, "[DLC][旧战斗]动作描述", { enabled: true }),
        makeOriginalEntry(202, "[DLC][旧面板]状态显示", { enabled: true }),
      ],
      扩展书: [],
    },
    regex: [makeOriginalRegex("rx-dedup", "[本体]重复声明正则", { enabled: true })],
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-dedup-legacy",
      title: "去重与旧标题标记",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        { mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "重复声明条目" } },
        { mode: "override", target: { kind: "original-entry", entryKind: "regex", key: "重复声明正则" } },
      ],
    },
    files: {
      worldbook: JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "[!旧战斗][>旧面板]新版战斗与面板",
            constant: true,
            disable: false,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "「重复声明条目」"',
              "      - mode: conflict",
              "        kind: regex",
              '        target: "[本体]重复声明正则"',
              "%>",
              "正文",
            ].join("\n"),
          },
        },
      }),
    },
  });

  // 2 from requirements + 2 from legacy title markers ([!旧战斗] and [>旧面板]) = 4 total (no duplicates).
  assert.equal(preview.conflictPlan?.length, 4);
  assert.equal(
    preview.conflictPlan?.every((item) => item.status === "will_disable"),
    true,
  );
  assert.equal(preview.conflictPlan?.[2]?.mode, "conflict");
  assert.equal(preview.conflictPlan?.[2]?.label, "[旧战斗]");
  assert.equal(preview.conflictPlan?.[3]?.mode, "override");
  assert.equal(preview.conflictPlan?.[3]?.label, "[旧面板]");

  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(completion.conflictReport?.length, 4);
  assert.equal(
    completion.conflictReport?.every((item) => item.status === "disabled"),
    true,
  );
  for (const uid of [200, 201, 202]) {
    assert.equal(state.books.主世界书.find((row) => row.uid === uid)?.enabled, false);
  }
  assert.equal(state.regex.find((row) => row.id === "rx-dedup")?.enabled, false);
});

test("physical-target dedup merges overlapping requirements.conflicts and destined_meta prefix/tag into one will_disable item and upgrades mode to override", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(300, "[DLC][旧体系]核心规则", { enabled: true }),
        makeOriginalEntry(301, "[DLC][旧体系]扩展规则", { enabled: true }),
      ],
      扩展书: [],
    },
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-physical-dedup",
      title: "物理目标去重",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        {
          mode: "conflict",
          target: { kind: "original-entry", entryKind: "worldbook", key: "[DLC][旧体系]核心规则" },
        },
      ],
    },
    files: {
      worldbook: JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "新版体系",
            constant: true,
            disable: false,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: override",
              "        kind: worldbook",
              '        target: "[DLC][旧体系]"',
              "        match: prefix",
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "[旧体系]"',
              "        match: tag",
              "%>",
              "正文",
            ].join("\n"),
          },
        },
      }),
    },
  });

  // uid 300 matched by requirements (conflict) + prefix (override) + tag (conflict) -> 1 item, mode upgraded to override.
  // uid 301 matched by prefix (override) + tag (conflict) -> 1 item, mode override.
  assert.equal(preview.conflictPlan?.length, 2);
  assert.deepEqual(
    preview.conflictPlan?.map((item) => item.ruleIndex),
    [0, 1],
  );
  assert.equal(preview.conflictPlan?.[0]?.status, "will_disable");
  assert.equal(preview.conflictPlan?.[0]?.mode, "override");
  assert.equal(preview.conflictPlan?.[0]?.matches?.[0]?.uid, 300);
  assert.equal(preview.conflictPlan?.[1]?.status, "will_disable");
  assert.equal(preview.conflictPlan?.[1]?.mode, "override");
  assert.equal(preview.conflictPlan?.[1]?.matches?.[0]?.uid, 301);

  const completion = await manager.confirm(preview.previewId, selectAutoMatches(preview));
  assert.equal(completion.conflictReport?.length, 2);
  assert.equal(
    completion.conflictReport?.every((item) => item.status === "disabled"),
    true,
  );
  assert.equal(state.books.主世界书.find((row) => row.uid === 300)?.enabled, false);
  assert.equal(state.books.主世界书.find((row) => row.uid === 301)?.enabled, false);
});

test("will_disable rule without direct ruleIndex selection reports actual execution failure instead of unchecked message when another rule selected the same target", async () => {
  const { manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(320, "「同名冲突条目」", { enabled: true }),
        makeOriginalEntry(321, "同名冲突条目", { enabled: true }),
      ],
      扩展书: [],
    },
    hooks: {
      onUpdateBook: async (name) => {
        if (name === "主世界书") throw new Error("disk write failed");
      },
    },
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-shared-outcome-fail-2",
      title: "共享失败状态",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
      conflicts: [
        { mode: "conflict", target: { kind: "original-entry", entryKind: "worldbook", key: "同名冲突条目" } },
      ],
    },
    files: {
      worldbook: JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "启用条目",
            constant: true,
            disable: false,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "「同名"',
              "        match: prefix",
              "%>",
              "正文",
            ].join("\n"),
          },
        },
      }),
    },
  });

  assert.equal(preview.conflictPlan?.length, 2);
  assert.equal(preview.conflictPlan?.[0]?.status, "unmatched");
  assert.equal(preview.conflictPlan?.[1]?.status, "will_disable");
  assert.equal(preview.conflictPlan?.[1]?.matches?.[0]?.uid, 320);

  // User checks uid 320 only under ruleIndex 0 (leaving ruleIndex 1 without chosenKeys).
  const completion = await manager.confirm(preview.previewId, {
    disableConflictTargets: [{ entryKind: "worldbook", location: "主世界书", uid: 320, ruleIndex: 0 }],
  });
  assert.equal(completion.conflictReport?.length, 2);
  assert.equal(completion.conflictReport?.[0]?.status, "not_disabled");
  assert.match(completion.conflictReport?.[0]?.reason ?? "", /写入世界书/);
  assert.equal(completion.conflictReport?.[1]?.status, "not_disabled");
  assert.match(completion.conflictReport?.[1]?.reason ?? "", /写入世界书/);
  assert.doesNotMatch(completion.conflictReport?.[1]?.reason ?? "", /未勾选/);
});

test("stripWorkshopEntryWrapper prevents phantom legacy relations from project titles starting with > / ! / < while keeping real entry markers", async () => {
  const { state, manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(400, "[2.0重制版]其他设定", { enabled: true }),
        makeOriginalEntry(401, "[DLC][旧战斗]动作", { enabled: true }),
      ],
      扩展书: [],
    },
  });

  const previewClean = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-title-gt",
      title: ">2.0重制版",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "普通条目" }]),
    },
  });
  assert.equal(previewClean.conflictPlan, undefined);
  assert.equal(state.books.主世界书.find((row) => row.uid === 400)?.enabled, true);

  const previewWithRealMarker = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-title-gt-real",
      title: ">2.0重制版",
      version: "v1",
      entries: { worldbook: 1, regex: 0, start: 0 },
    },
    files: {
      worldbook: makeWorldbookJson([{ name: "[>旧战斗]新战斗" }]),
    },
  });
  assert.equal(previewWithRealMarker.conflictPlan?.length, 1);
  assert.equal(previewWithRealMarker.conflictPlan?.[0]?.mode, "override");
  assert.equal(previewWithRealMarker.conflictPlan?.[0]?.label, "[旧战斗]");
  assert.equal(previewWithRealMarker.conflictPlan?.[0]?.status, "will_disable");
  assert.equal(previewWithRealMarker.conflictPlan?.[0]?.matches?.[0]?.uid, 401);
});

test("resolveEntryConflictDedupKey preserves case-sensitivity for prefix/tag and deduplicates [本体] regex with bare regex name", async () => {
  const { manager } = makeHarness({
    books: {
      主世界书: [
        makeOriginalEntry(500, "[DLC][Abc]条目一", { enabled: true }),
        makeOriginalEntry(501, "[DLC][abc]条目二", { enabled: true }),
      ],
      扩展书: [],
    },
    regex: [makeOriginalRegex("rx-case-1", "[本体]状态栏", { enabled: true })],
  });

  const preview = await manager.preview({
    action: "install",
    targetWorldbook: "扩展书",
    project: {
      id: "mod-dedup-parity",
      title: "去重精度测试",
      version: "v1",
      entries: { worldbook: 2, regex: 0, start: 0 },
    },
    files: {
      worldbook: JSON.stringify({
        entries: {
          0: {
            uid: 0,
            comment: "条目A",
            constant: true,
            disable: false,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "[DLC][Abc]"',
              "        match: prefix",
              "      - mode: conflict",
              "        kind: regex",
              '        target: "[本体]状态栏"',
              "%>",
              "正文A",
            ].join("\n"),
          },
          1: {
            uid: 1,
            comment: "条目B",
            constant: true,
            disable: false,
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: conflict",
              "        kind: worldbook",
              '        target: "[DLC][abc]"',
              "        match: prefix",
              "      - mode: override",
              "        kind: regex",
              '        target: "状态栏"',
              "%>",
              "正文B",
            ].join("\n"),
          },
        },
      }),
    },
  });

  // Case-sensitive prefix rules [DLC][Abc] and [DLC][abc] both stay; "[本体]状态栏" and "状态栏" deduplicate to 1 (upgraded to override).
  assert.equal(preview.conflictPlan?.length, 3);
  assert.deepEqual(
    preview.conflictPlan?.map((item) => item.label),
    ["[DLC][Abc]", "状态栏", "[DLC][abc]"],
  );
  assert.equal(preview.conflictPlan?.[0]?.matches?.[0]?.uid, 500);
  assert.equal(preview.conflictPlan?.[1]?.mode, "override");
  assert.equal(preview.conflictPlan?.[1]?.matches?.[0]?.regexId, "rx-case-1");
  assert.equal(preview.conflictPlan?.[2]?.matches?.[0]?.uid, 501);
});

test("isIndex and isProtectedWorkshopRow recognize registry entries with empty name and non-empty comment", () => {
  const registryRow = {
    uid: 999,
    name: "",
    comment: "[工坊]创意工坊项目注册表",
    disable: true,
    content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>",
  };
  assert.equal(isIndex(registryRow), true);
  assert.equal(isProtectedWorkshopRow(registryRow), true);
});

const {
  executePostInstallConflictDisables,
  scopedWorldbookWrites,
  buildRowFingerprints,
  conflictWorldbookTargetKey,
  projectWorldbook,
} = await loadClient(
  "conflict-disable-exec",
  "conflict-disable",
  "worldbook-host",
  "host-entry-primitives",
  "host-projection",
);

function nativeConflictFixture({
  confirm = true,
  editCurrent,
  editSaved,
  previewOnly = false,
  staleHelper = false,
} = {}) {
  const location = "主世界书";
  const original = {
    uid: 1,
    comment: "选中的原卡条目",
    content: "原卡",
    disable: false,
    useProbability: false,
    probability: 37,
    plugin_field: { untouched: true },
  };
  const other = { uid: 2, comment: "无关条目", content: "已保存", disable: false, plugin_field: [1, 2] };
  // TavernHelper presents the disabled probability switch as 100 percent.
  const helperRow = (row) =>
    projectWorldbook({ ...row, probability: row.useProbability === false ? 100 : row.probability });
  const reviewed = {
    entryKind: "worldbook",
    location,
    uid: 1,
    entryName: original.comment,
    ...buildRowFingerprints(helperRow(original)),
  };
  let current = { book_data: { keep: true }, entries: { 1: clone(original), 2: clone(other) } };
  let saved = clone(current);
  editCurrent?.(current);
  editSaved?.(saved);
  const prompts = [],
    writes = [],
    reads = [];
  const adapter = scopedWorldbookWrites({
    context: () => ({
      loadWorldInfo: async () => {
        reads.push("current");
        return current;
      },
      saveWorldInfo: async (_name, next) => {
        writes.push(clone(next));
        current = clone(next);
        saved = clone(next);
      },
      getRequestHeaders: () => ({}),
      reloadWorldInfoEditor: () => {},
    }),
    request: async () => {
      reads.push("saved");
      return Response.json(saved);
    },
    confirm: async (_name, changes) => {
      prompts.push(changes);
      return confirm;
    },
  });
  const state = {
    character: "主角.png",
    plan: [
      {
        ruleIndex: 0,
        label: original.comment,
        mode: "conflict",
        status: previewOnly ? "already_disabled" : "will_disable",
        entryKind: "worldbook",
        matches: [{ entryKind: "worldbook", location, uid: 1, entryName: original.comment }],
      },
    ],
    allowedTargets: new Map(previewOnly ? [] : [[conflictWorldbookTargetKey(location, 1), reviewed]]),
    protectedRegexIds: new Set(),
  };
  const host = {
    character: () => state.character,
    book: async () =>
      Object.values(current.entries).map((row) =>
        helperRow(staleHelper && row.uid === 1 ? { ...row, content: original.content } : row),
      ),
    ...adapter,
    verifyBookSave: () => assert.fail("scoped conflict disable must not preflight all rows"),
    updateBook: () => assert.fail("do not fall back after scoped operation"),
  };
  return {
    complete: () =>
      executePostInstallConflictDisables(host, state, {
        disableConflictTargets: previewOnly ? [] : [{ entryKind: "worldbook", location, uid: 1, ruleIndex: 0 }],
      }),
    prompts,
    writes,
    reads,
    current: () => current,
    saved: () => saved,
  };
}

test("optional selected conflict disable reviews actual unrelated drafts and writes only the selected native bit", async () => {
  const editCurrent = (book) => {
    book.entries[2].content = "当前草稿";
  };
  const accepted = nativeConflictFixture({ editCurrent });
  const savedBefore = clone(accepted.saved());
  const complete = await accepted.complete();
  assert.equal(complete.report[0].status, "disabled");
  assert.deepEqual(complete.modifiedBooks, ["主世界书"]);
  assert.equal(accepted.writes.length, 1);
  assert.deepEqual(accepted.saved(), {
    ...savedBefore,
    entries: { ...savedBefore.entries, 1: { ...savedBefore.entries[1], disable: true } },
  });
  assert.deepEqual(
    accepted.prompts[0].map(({ current, saved, result }) => ({ current, saved, result })),
    [{ current: "当前草稿", saved: "已保存", result: "已保存" }],
  );
  const refused = nativeConflictFixture({ editCurrent, confirm: false });
  const before = clone(refused.current());
  const canceled = await refused.complete();
  assert.equal(canceled.report[0].status, "not_disabled");
  assert.equal(refused.writes.length, 0);
  assert.deepEqual(refused.current(), before);
});

test("selected original conflict must preserve reviewed material; changed targets are skipped and never overwritten", async () => {
  for (const edits of [
    {
      staleHelper: true,
      editCurrent: (book) => {
        book.entries[1].content = "实际原生正文已改变";
      },
      editSaved: (book) => {
        book.entries[1].content = "实际原生正文已改变";
      },
    },
    {
      editCurrent: (book) => {
        book.entries[1].content = "玩家已编辑";
      },
    },
    {
      editSaved: (book) => {
        book.entries[3] = clone(book.entries[1]);
      },
    },
  ]) {
    const fixture = nativeConflictFixture(edits);
    const result = await fixture.complete();
    assert.equal(result.report[0].status, "not_disabled");
    assert.equal(fixture.writes.length, 0);
  }
});

test("unrelated native plugin field differences do not make the selected conflict unrecognizable", async () => {
  const fixture = nativeConflictFixture({
    editSaved: (book) => {
      book.entries[1].plugin_field = { untouched: false };
    },
  });
  assert.equal((await fixture.complete()).report[0].status, "disabled");
  assert.equal(fixture.saved().entries[1].disable, true);
  assert.deepEqual(fixture.saved().entries[1].plugin_field, { untouched: false });
  assert.equal(fixture.prompts.length, 1); // User decides whether to use the saved field.
});

test("selected already-disabled requires durable bit evidence; unselected preview observation does not read or write host", async () => {
  const close = (book) => {
    book.entries[1].disable = true;
  };
  const liveOnly = nativeConflictFixture({ editCurrent: close });
  assert.equal((await liveOnly.complete()).report[0].status, "disabled");
  assert.equal(liveOnly.saved().entries[1].disable, true);
  assert.equal(liveOnly.writes.length, 1);
  const both = nativeConflictFixture({ editCurrent: close, editSaved: close });
  assert.equal((await both.complete()).report[0].status, "already_disabled");
  assert.equal(both.writes.length, 0);
  assert.ok(both.reads.includes("saved"));
  const info = nativeConflictFixture({ previewOnly: true });
  const result = await info.complete();
  assert.equal(result.report[0].status, "already_disabled");
  assert.match(result.report[0].reason, /预览时显示/);
  assert.equal(info.reads.length, 0);
  assert.equal(info.writes.length, 0);
});
