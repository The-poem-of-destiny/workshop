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

test("journalFree standalone worldbook survives closeOverlay and cold reload with RegExp keywords, edit detection, free move, and uninstall cleanup", async () => {
  const storage = memoryStorage();
  const h = makeHarness({ storage });

  const installed = await deliver(h.manager, {
    action: "install",
    project: { id: "wb-mod", version: "v1" },
    targetWorldbook: "A",
    files: {
      worldbook: JSON.stringify({
        entries: [{ uid: 1, comment: "条目一", content: "原始正文", strategy: "selective", key: ["/hero-\\d+/i"] }],
      }),
    },
  });
  assert.equal(installed.scan.instances[0].state, "clean");
  assert.equal(h.state.recordWrites, 0, "journalFree install must never write the ownership journal");
  assert.deepEqual(h.state.records, {});
  assert.ok(storage.map.has("cw_install_baselines_v1:script-cache-test"));

  // Close overlay (clears in-memory comparisons) and create a brand-new manager sharing localStorage.
  h.manager.cancelAll();
  const reloaded = makeHarness({ sharedState: h.state, storage });
  const coldScan = await reloaded.manager.scan(["A"]);
  assert.equal(coldScan.instances.length, 1);
  assert.equal(coldScan.instances[0].state, "clean");

  // External free move from Book A to Book B (without Workshop migrate): fallback lookup by (projectId, version).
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

  // Workshop migrate preserves the author original baseline (not the player's edit) across reload.
  await deliver(reloaded.manager, {
    action: "migrate",
    instanceId: editedScan.instances[0].instanceId,
    targetWorldbook: "A",
  });
  const afterMigrate = await makeHarness({ sharedState: h.state, storage }).manager.scan(["A"]);
  assert.equal(afterMigrate.instances[0].location.worldbook, "A");
  assert.equal(afterMigrate.instances[0].state, "localChanged");
  assert.equal(h.state.recordWrites, 0);

  // Uninstall removes the cached baseline entry.
  await deliver(reloaded.manager, {
    action: "uninstall",
    instanceId: afterMigrate.instances[0].instanceId,
  });
  const rawAfterUninstall = storage.map.get("cw_install_baselines_v1:script-cache-test");
  assert.equal(rawAfterUninstall, undefined);
});

test("journalFree mixed worldbook + keyed regex + start pack survives reload and rejects cross-character false clean", async () => {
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

test("storage quota failure, throwing storage, corruption, and LRU byte budget degrade safely without blocking writes", async () => {
  // 1. QuotaExceededError never blocks journalFree install/update/scan; cold scan degrades to baselineUnknown.
  const failingStorage = memoryStorage({ throwOnWrite: new DOMException("full", "QuotaExceededError") });
  const h = makeHarness({ storage: failingStorage });
  const installed = await deliver(h.manager, {
    action: "install",
    project: { id: "quota-mod", version: "v1" },
    targetWorldbook: "A",
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, content: "ok" }] }) },
  });
  assert.equal(installed.scan.instances[0].state, "clean");
  const cold = await makeHarness({ sharedState: h.state, storage: failingStorage }).manager.scan(["A"]);
  assert.equal(cold.instances[0].state, "baselineUnknown");

  // 2. Corrupt JSON in storage degrades cleanly to baselineUnknown without throwing.
  const corruptStorage = memoryStorage();
  corruptStorage.map.set("cw_install_baselines_v1:script-cache-test", "{broken-json");
  const corruptScan = await makeHarness({ sharedState: h.state, storage: corruptStorage }).manager.scan(["A"]);
  assert.equal(corruptScan.instances[0].state, "baselineUnknown");

  // 3. LRU eviction enforces maxEntries/maxBytes and does not let one oversized entry wipe existing smaller entries.
  const lruStorage = memoryStorage();
  let clock = 1000;
  const cache = createComparisonCache({
    storage: lruStorage,
    scriptId: () => "lru",
    maxBytes: 2500,
    maxEntries: 2,
    now: () => ++clock,
  });
  const mkComp = (text) => ({ character: null, version: "v1", book: [{ content: text }], regex: [], start: null });
  cache.set("inst-1", "p1", "A", mkComp("one"));
  cache.set("inst-2", "p2", "A", mkComp("two"));
  cache.set("inst-3", "p3", "A", mkComp("three"));
  assert.equal(
    cache.get({ instanceId: "inst-1", projectId: "p1", version: "v1", character: null, hasBook: true }),
    undefined,
  );
  assert.ok(cache.get({ instanceId: "inst-2", projectId: "p2", version: "v1", character: null, hasBook: true }));
  assert.ok(cache.get({ instanceId: "inst-3", projectId: "p3", version: "v1", character: null, hasBook: true }));

  // Oversized single entry (> maxBytes) is dropped without wiping inst-2 / inst-3.
  cache.set("inst-huge", "p-huge", "A", mkComp("x".repeat(4000)));
  assert.equal(
    cache.get({ instanceId: "inst-huge", projectId: "p-huge", version: "v1", character: null, hasBook: true }),
    undefined,
  );
  assert.ok(cache.get({ instanceId: "inst-2", projectId: "p2", version: "v1", character: null, hasBook: true }));
  assert.ok(cache.get({ instanceId: "inst-3", projectId: "p3", version: "v1", character: null, hasBook: true }));

  // 4. QuotaExceededError on setItem evicts oldest entries so the newest entry still persists.
  const tightStorage = memoryStorage({ maxChars: 900 });
  let tightClock = 2000;
  const tightCache = createComparisonCache({
    storage: tightStorage,
    scriptId: () => "quota-retry",
    maxBytes: 100_000,
    maxEntries: 50,
    now: () => ++tightClock,
  });
  tightCache.set("q-1", "qp1", "A", mkComp("a".repeat(200)));
  tightCache.set("q-2", "qp2", "A", mkComp("b".repeat(200)));
  // Third entry pushes serialized envelope past 900 chars -> triggers QuotaExceededError retry eviction.
  tightCache.set("q-3", "qp3", "A", mkComp("c".repeat(250)));
  assert.equal(
    tightCache.get({ instanceId: "q-1", projectId: "qp1", version: "v1", character: null, hasBook: true }),
    undefined,
  );
  assert.ok(tightCache.get({ instanceId: "q-3", projectId: "qp3", version: "v1", character: null, hasBook: true }));

  // 5. Malformed authorTokenEstimate and __proto__ keys in storage are stripped safely without dropping valid baselines.
  const craftedStorage = memoryStorage();
  craftedStorage.map.set(
    "cw_install_baselines_v1:crafted",
    JSON.stringify({
      version: 1,
      entries: {
        __proto__: { polluted: true },
        "inst-valid": {
          instanceId: "inst-valid",
          projectId: "p-valid",
          version: "v1",
          character: null,
          worldbook: "A",
          baseline: { book: [{ content: "ok" }], regex: [], start: null },
          authorTokenEstimate: { schemaVersion: 1, constant: { min: 500, max: 100 }, peak: { min: -1, max: 200 } },
          updatedAt: 100,
        },
      },
    }),
  );
  const craftedCache = createComparisonCache({ storage: craftedStorage, scriptId: () => "crafted" });
  const loaded = craftedCache.get({
    instanceId: "inst-valid",
    projectId: "p-valid",
    version: "v1",
    character: null,
    hasBook: true,
  });
  assert.ok(loaded);
  assert.equal(loaded.authorTokenEstimate, undefined);
});

test("stable() serializes cross-realm RegExp identically to same-realm RegExp", () => {
  const foreign = vm.runInNewContext("/dragon/gi");
  assert.equal(foreign instanceof RegExp, false);
  assert.equal(stable({ keys: [foreign] }), stable({ keys: [/dragon/gi] }));
});
