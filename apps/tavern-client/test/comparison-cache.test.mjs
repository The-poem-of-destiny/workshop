import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { worldbook as persistBook, regex as persistRegex, rawRegex } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

const { createInstallManager, createComparisonCache, stable } = await loadClient(
  "install",
  "comparison-cache",
  "install-model",
);

const clone = (value) => structuredClone(value);
const registryName = "[工坊]创意工坊项目注册表";
const entries = (book) => book.filter((row) => row.name !== registryName && row.name !== "[WS]创意工坊项目注册表");

function memoryStorage({ maxChars = Number.POSITIVE_INFINITY, throwOnWrite = null, throwOnRead = null } = {}) {
  const map = new Map();
  return {
    map,
    writes: 0,
    getItem(key) {
      if (throwOnRead) throw throwOnRead;
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      this.writes += 1;
      if (throwOnWrite) throw throwOnWrite;
      const text = String(value);
      if (text.length > maxChars) {
        throw new DOMException("quota exceeded", "QuotaExceededError");
      }
      map.set(key, text);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function makeHarness({ sharedState, storage, cacheOptions } = {}) {
  const state = sharedState ?? {
    books: { A: [], B: [] },
    regex: [],
    packs: { start: null },
    records: {},
    recordWrites: 0,
    character: "avatar.png",
    bindings: { primary: "A", additional: [] },
    writes: 0,
    realUuid: true,
  };
  const backingStorage = storage ?? memoryStorage();
  const comparisonCache = createComparisonCache({
    storage: backingStorage,
    scriptId: () => "script-cache-test",
    ...cacheOptions,
  });
  const manager = createInstallManager({
    character: () => state.character,
    names: () => Object.keys(state.books),
    bindings: () => clone(state.bindings),
    book: async (name) => clone(state.books[name].map(persistBook)),
    verifyBookSave: async () => true,
    regex: () => clone(state.regex.map(persistRegex)),
    globalRegexIds: () => [],
    regexRewriteWarning: () => null,
    packs: () => clone(state.packs),
    records: () => clone(state.records),
    comparisonCache,
    uuid: () => crypto.randomUUID(),
    async updateBook(name, update) {
      const next = update(clone(state.books[name].map(persistBook)));
      state.writes += 1;
      state.books[name] = clone(next.map(persistBook));
    },
    async updateRegex(update) {
      const next = update(clone(state.regex.map(persistRegex)));
      state.writes += 1;
      state.regex = clone(next.map(persistRegex));
    },
    async updatePack(kind, update) {
      const next = update(clone(state.packs[kind] ?? null));
      state.writes += 1;
      state.packs[kind] = clone(next);
    },
    async createBook(name) {
      state.writes += 1;
      state.books[name] = [];
    },
    async saveRecords(update) {
      state.recordWrites += 1;
      state.records = clone(update(clone(state.records)));
    },
  });
  return { state, storage: backingStorage, comparisonCache, manager };
}

function startPackJson(label = "v1", name = "开局包") {
  return JSON.stringify({
    format: "destiny-start-content",
    schemaVersion: 1,
    id: "pack-author-raw",
    name,
    officialContentVersion: "1.0.0",
    contents: [
      {
        id: "eq-1",
        category: "武装",
        content: {
          source: "inline",
          kind: "equipment",
          data: {
            name: "制式长剑",
            type: "单手剑",
            tag: ["金属"],
            rarity: "uncommon",
            effect: { 锋利: label },
            description: `长剑说明 ${label}`,
            position: "主手",
          },
        },
      },
    ],
    openings: [
      {
        id: "op-1",
        name: "雪夜哨站",
        text: { value: `哨站剧情 ${label}`, mode: "required" },
        character: { race: { value: "人类", mode: "recommended" } },
        selections: [],
      },
    ],
  });
}

async function deliver(manager, intent) {
  const preview = await manager.preview(intent);
  return manager.confirm(preview.previewId);
}

test("standalone worldbook survives closeOverlay and cold reload with RegExp keywords, edit detection, free move, and uninstall cleanup", async () => {
  const storage = memoryStorage();
  const h = makeHarness({ storage });
  const aiTokenEstimate = { schemaVersion: 1, constant: { min: 10, max: 15 } };

  const installed = await deliver(h.manager, {
    action: "install",
    project: { id: "wb-mod", version: "v1", aiTokenEstimate },
    targetWorldbook: "A",
    files: {
      worldbook: JSON.stringify({
        entries: [{ uid: 1, comment: "条目一", content: "原始正文", strategy: "selective", key: ["/hero-\\d+/i"] }],
      }),
    },
  });
  assert.equal(installed.scan.instances[0].state, "clean");
  assert.equal(h.state.recordWrites, 0, "install must never write the ownership journal");
  assert.deepEqual(h.state.records, {});
  assert.equal(storage.map.size, 0);

  // Close overlay (clears in-memory comparisons) and create a brand-new manager sharing localStorage.
  h.manager.cancelAll();
  const reloaded = makeHarness({ sharedState: h.state, storage });
  const coldScan = await reloaded.manager.scan(["A"]);
  assert.equal(coldScan.instances.length, 1);
  assert.equal(coldScan.instances[0].state, "clean");
  assert.deepEqual(coldScan.instances[0].aiTokenEstimate, aiTokenEstimate);
  assert.equal(coldScan.instances[0].authorTokenEstimate, undefined);

  // External free move from Book A to Book B (without Workshop migrate): metadata travels with the book.
  h.state.books.B = clone(h.state.books.A);
  h.state.books.A = [];
  const movedScan = await reloaded.manager.scan(["A", "B"]);
  assert.equal(movedScan.instances.length, 1);
  assert.equal(movedScan.instances[0].location.worldbook, "B");
  assert.equal(movedScan.instances[0].state, "clean");

  // Local edit in Book B is detected as localChanged across reload.
  entries(h.state.books.B)[0].content += "\n玩家手改";
  const editedScan = await makeHarness({ sharedState: h.state, storage }).manager.scan(["B"]);
  assert.equal(editedScan.instances[0].state, "localChanged");

  // Workshop migrate preserves the original digest (not the player's edit) across reload.
  await deliver(reloaded.manager, {
    action: "migrate",
    instanceId: editedScan.instances[0].instanceId,
    targetWorldbook: "A",
  });
  const afterMigrate = await makeHarness({ sharedState: h.state, storage }).manager.scan(["A"]);
  assert.equal(afterMigrate.instances[0].location.worldbook, "A");
  assert.equal(afterMigrate.instances[0].state, "localChanged");
  assert.equal(h.state.recordWrites, 0);

  // Uninstall removes the live copy, not a cache entry.
  await deliver(reloaded.manager, {
    action: "uninstall",
    instanceId: afterMigrate.instances[0].instanceId,
  });
  const rawAfterUninstall = storage.map.get("cw_install_baselines_v1:script-cache-test");
  assert.equal(rawAfterUninstall, undefined);
});

test("mixed worldbook + keyed regex + start pack survives reload and rejects cross-character false clean", async () => {
  const storage = memoryStorage();
  const h = makeHarness({ storage });
  const ruleKey = "a".repeat(32);
  await deliver(h.manager, {
    action: "install",
    project: { id: "mixed-mod", version: "v1", regexKeys: [ruleKey] },
    targetWorldbook: "A",
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, comment: "设定", content: "正文" }] }),
      regex: JSON.stringify([
        rawRegex(
          persistRegex({ id: "author-1", script_name: "规则", enabled: true, find_regex: "a", replace_string: "b" }),
        ),
      ]),
      start: startPackJson(),
    },
  });
  assert.equal(h.state.recordWrites, 0);

  // Cold reload on same character reports clean.
  const reloaded = makeHarness({ sharedState: h.state, storage });
  const cold = await reloaded.manager.scan(["A"]);
  assert.equal(cold.instances[0].state, "clean");

  // Local edit on character regex is detected as localChanged.
  h.state.regex[0].enabled = false;
  const edited = await makeHarness({ sharedState: h.state, storage }).manager.scan(["A"]);
  assert.equal(edited.instances[0].state, "localChanged");

  // Scanning from a different character must not falsely claim clean.
  h.state.regex[0].enabled = true;
  h.state.character = "other.png";
  const otherChar = await makeHarness({ sharedState: h.state, storage }).manager.scan(["A"]);
  assert.equal(otherChar.instances[0].state, "baselineUnknown");
});

test("pure keyed regex restores version and clean/localChanged from cache without granting ownership or leaking to copied cards", async () => {
  const storage = memoryStorage();
  const h = makeHarness({ storage });
  const ruleKey = "b".repeat(32);
  const installed = await deliver(h.manager, {
    action: "install",
    project: { id: "pure-regex", version: "v1", regexKeys: [ruleKey] },
    files: {
      regex: JSON.stringify([{ id: "r1", scriptName: "纯正则", findRegex: "foo", replaceString: "bar" }]),
    },
  });
  assert.equal(h.state.recordWrites, 0);
  assert.equal(installed.scan.instances[0].version, "v1");

  // Reload with cache: restores version and clean state.
  const cold = await makeHarness({ sharedState: h.state, storage }).manager.scan();
  assert.equal(cold.instances[0].version, "v1");
  assert.equal(cold.instances[0].state, "clean");

  // Local edit is detected as localChanged.
  h.state.regex[0].replace_string = "edited";
  const edited = await makeHarness({ sharedState: h.state, storage }).manager.scan();
  assert.equal(edited.instances[0].version, "v1");
  assert.equal(edited.instances[0].state, "localChanged");

  // Copied card has different avatar -> cache never matches -> version unknown & baselineUnknown.
  h.state.character = "copied.png";
  const copied = await makeHarness({ sharedState: h.state, storage }).manager.scan();
  assert.equal(copied.instances[0].version, "unknown");
  assert.equal(copied.instances[0].state, "baselineUnknown");

  // Ownership invariant: deleting all live regexes means scan reports 0 instances even though cache still exists.
  h.state.character = "avatar.png";
  h.state.regex = [];
  const emptyScan = await makeHarness({ sharedState: h.state, storage }).manager.scan();
  assert.equal(emptyScan.instances.length, 0);

  // Cleared cache degrades gracefully to version unknown & baselineUnknown.
  const h2 = makeHarness({ storage: memoryStorage() });
  await deliver(h2.manager, {
    action: "install",
    project: { id: "pure-regex-2", version: "v1", regexKeys: [ruleKey] },
    files: {
      regex: JSON.stringify([{ id: "r2", scriptName: "纯正则2", findRegex: "foo", replaceString: "bar" }]),
    },
  });
  h2.storage.map.clear();
  const cleared = await makeHarness({ sharedState: h2.state, storage: h2.storage }).manager.scan();
  assert.equal(cleared.instances[0].version, "unknown");
  assert.equal(cleared.instances[0].state, "baselineUnknown");
});

test("losing browser storage between preview and confirmation never invalidates an unchanged operation", async () => {
  const h = makeHarness();
  const release = (version) => ({
    project: { id: "quota-mod", version, regexKeys: ["b".repeat(32)] },
    files: {
      regex: JSON.stringify([{ id: "1", scriptName: "规则", findRegex: "x", replaceString: "sample-body-" + version }]),
    },
  });
  const { instanceId } = await deliver(h.manager, { action: "install", ...release("1") });
  assert.doesNotMatch(JSON.stringify([...h.storage.map]), /sample-body/);
  const storage = memoryStorage({ throwOnWrite: new DOMException("full", "QuotaExceededError") });
  for (const [k, v] of h.storage.map) storage.map.set(k, v);
  const { manager } = makeHarness({ sharedState: h.state, storage });
  const preview = await manager.preview({ action: "update", instanceId, ...release("2") });
  storage.map.clear();
  const updated = await manager.confirm(preview.previewId);
  assert.equal(updated.scan.instances[0].version, "2");
  const cold = await makeHarness({ sharedState: h.state, storage }).manager.scan();
  assert.equal(cold.instances[0].state, "baselineUnknown");
  assert.equal(h.state.regex[0].replace_string, "sample-body-2");
  assert.equal(h.state.recordWrites, 0);
});

test("an upgrade can read the previous version and author estimate without rewriting cached content", async () => {
  const h = makeHarness();
  const { instanceId } = await deliver(h.manager, {
    action: "install",
    project: { id: "legacy", version: "v1" },
    targetWorldbook: "A",
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "旧版", content: "正文" }] }) },
  });
  h.state.books.A = entries(h.state.books.A); // pre-fingerprint book
  const estimate = { schemaVersion: 1, constant: { min: 500, max: 800 }, peak: { min: 900, max: 1200 } };
  const item = {
    instanceId,
    projectId: "legacy",
    version: "v1",
    worldbook: "A",
    character: null,
    baseline: { book: h.state.books.A, regex: [], start: null },
    authorTokenEstimate: estimate,
  };
  const legacy = "cw_install_baselines_v1:script-cache-test";
  h.storage.map.set(legacy, JSON.stringify({ version: 1, entries: { [instanceId]: item } }));
  const { manager } = makeHarness({ sharedState: h.state, storage: h.storage });
  const [installed] = (await manager.scan()).instances;
  assert.equal(installed.state, "clean");
  assert.deepEqual(installed.authorTokenEstimate, estimate);
  h.state.books.B = clone(h.state.books.A);
  h.state.books.A = [];
  const moved = (await manager.scan(["B"])).instances[0];
  assert.equal(moved.location.worldbook, "B");
  assert.deepEqual(moved.authorTokenEstimate, estimate);
  h.state.books.B[0].content += "玩家修改";
  assert.equal((await manager.scan()).instances[0].authorTokenEstimate, undefined);
  h.state.books.A = item.baseline.book;
  h.state.books.B = [];
  item.version = "different";
  h.storage.map.set(legacy, JSON.stringify({ version: 1, entries: { [instanceId]: item } }));
  assert.equal((await manager.scan()).instances[0].authorTokenEstimate, undefined);
  assert.equal(h.storage.writes, 0);
});

test("a pre-upgrade book → rules plus opening remains one card installation until explicitly replaced", async () => {
  const h = makeHarness();
  const project = { id: "pair", version: "v1", regexKeys: ["a".repeat(32)] };
  const regex = JSON.stringify([{ id: "r1", scriptName: "规则", findRegex: "foo", replaceString: "bar" }]);
  const first = await deliver(h.manager, { action: "install", project, files: { regex, start: startPackJson() } });
  const instanceId = "unrecorded:pair:book:A";
  h.state.regex[0].id = h.state.regex[0].id.replace("cw2s_", "cw2_");
  h.state.records[instanceId] = {
    instance: { ...first.scan.instances[0], instanceId },
    baseline: { book: [], regex: clone(h.state.regex), start: clone(h.state.packs.start.external["cw:pair"]) },
  };
  const { manager } = makeHarness({ sharedState: h.state });
  const before = (await manager.scan()).instances;
  assert.deepEqual(
    before.map((i) => [i.version, i.regexCount, i.startCount]),
    [["v1", 1, 2]],
  );
  const next = await deliver(manager, {
    action: "update",
    instanceId,
    project: { ...project, version: "v2" },
    files: { regex },
  });
  assert.deepEqual(
    next.scan.instances.map((i) => [i.version, i.regexCount, i.startCount]),
    [["v2", 1, 0]],
  );
});

test("stable() serializes cross-realm RegExp identically to same-realm RegExp", () => {
  const foreign = vm.runInNewContext("/dragon/gi");
  assert.equal(foreign instanceof RegExp, false);
  assert.equal(stable({ keys: [foreign] }), stable({ keys: [/dragon/gi] }));
});
