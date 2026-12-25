import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { rawRegex, regex, worldbook } from "./host-fixture.mjs";

const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./src/install-registry.ts"; export { createInstallManager } from "./src/install.ts";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "iife",
  globalName: "registry",
  define: { __CW_DEFAULT_ORIGIN__: '"https://workshop.example"' },
  write: false,
});

function loadRegistry(host) {
  return vm.runInNewContext(`${outputFiles[0].text}\nregistry`, {
    structuredClone,
    TextEncoder,
    getScriptId: () => "workshop",
    ...host,
  });
}

function sharedStorage(error = null) {
  const storage = {
    error,
    attempts: 0,
    getItem: () => storage.raw,
    setItem(_key, value) {
      storage.attempts++;
      if (storage.error) throw storage.error;
      storage.raw = value;
    },
  };
  return storage;
}

function managerFor(registry, host) {
  return registry.createInstallManager({
    character: () => "a.png",
    bindings: () => ({ primary: null, additional: [] }),
    records: registry.readInstallRecords,
    saveRecords: registry.saveInstallRecords,
    withInstallLock: registry.withInstallLock,
    uuid: () => crypto.randomUUID(),
    ...host,
  });
}

test("a full origin still permits a large standalone book install under Web Locks", async () => {
  const books = new Map();
  const localStorage = sharedStorage(new DOMException("private WebView diagnostic", "QuotaExceededError"));
  const registry = loadRegistry({
    navigator: { locks: { request: (_key, work) => work() } },
    localStorage,
  });
  const manager = managerFor(registry, {
    names: () => [...books.keys()],
    book: async (name) => structuredClone(books.get(name)),
    createBook: async (name) => books.set(name, []),
    updateBook: async (name, update) => books.set(name, update(structuredClone(books.get(name))).map(worldbook)),
    regex: () => [],
  });
  const content = "正文".repeat(32000);
  const name = "New";
  const preview = await manager.preview({
    action: "install",
    project: { id: name, version: "1" },
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "[工坊][DLC][其他][测试]条目", content }] }) },
    targetWorldbook: name,
    createWorldbook: true,
  });
  await manager.confirm(preview.previewId);
  assert.equal(books.get(name).filter((row) => row.content.includes(content)).length, 1);
  assert.equal(localStorage.attempts, 0);
});

test("a quota failure stops a legacy UUID update before writing the rule or character", async () => {
  const rule = regex({
    id: "4c748ef9-cdc8-4cfb-b47e-dc7bd4cdd49e",
    script_name: "旧规则",
    enabled: true,
    find_regex: "x",
    replace_string: "y",
  });
  const instance = {
    instanceId: "legacy",
    projectId: "p",
    version: "1",
    source: "native",
    state: "clean",
    location: { character: "a.png", worldbook: null },
    entryCount: 0,
    regexCount: 1,
    startCount: 0,
  };
  const variables = {
    cw_install_instances: { legacy: { instance, baseline: { book: [], regex: [rule], start: null } } },
    cw_install_instances_updated_at: 100,
  };
  const original = structuredClone(variables);
  let writes = 0;
  const registry = loadRegistry({
    localStorage: sharedStorage(new DOMException("private WebView diagnostic", "QuotaExceededError")),
    getVariables: () => variables,
    replaceCharacter: () => writes++,
    updateVariablesWith: () => writes++,
  });
  const manager = managerFor(registry, {
    names: () => [],
    regex: () => [rule],
    updateRegex: () => writes++,
  });
  const intent = {
    action: "update",
    instanceId: instance.instanceId,
    project: { id: "p", version: "2", regexKeys: ["a".repeat(32)] },
    files: { regex: JSON.stringify([{ ...rawRegex(rule), scriptName: "新版规则" }]) },
  };
  const preview = await manager.preview(intent);
  await assert.rejects(manager.confirm(preview.previewId), (error) => {
    assert.equal(error.writeOutcome, "content_not_written");
    assert.match(error.receipt, /空间不足/);
    assert.doesNotMatch(error.receipt, /private WebView diagnostic/);
    return true;
  });
  assert.equal(writes, 0);
  assert.deepEqual(variables, original);
});

test("a silently dropped save leaves the original script records readable", async () => {
  const live = { cw_install_instances: { original: { pending: true } } };
  const { readInstallRecords, saveInstallRecords } = loadRegistry({
    localStorage: { getItem: () => null, setItem() {} },
    getVariables: () => live,
  });
  await assert.rejects(saveInstallRecords(() => ({})));
  assert.equal(readInstallRecords().original?.pending, true);
});

test("independent tabs preserve unrelated records and book deletions without rewriting the active card", async () => {
  const hybrid = { pending: false, instance: { location: { worldbook: "B", character: "a.png" } } };
  const book = { instance: { location: { worldbook: "A", character: null } } };
  let scriptWrites = 0;
  const localStorage = sharedStorage();
  function tab() {
    // Tavern script variables may be a different in-memory snapshot in each tab.
    const live = { cw_install_instances: { hybrid: structuredClone(hybrid) } };
    return loadRegistry({
      localStorage,
      getVariables: () => live,
      updateVariablesWith: () => scriptWrites++,
      Date: { now: () => 100 },
    });
  }
  const a = tab();
  const b = tab();
  await a.saveInstallRecords((latest) => ({ ...latest, a: { ...book, pending: true } }));
  await a.saveInstallRecords((latest) => ({ ...latest, a: book }));
  assert.equal(tab().readInstallRecords().a.instance.location.worldbook, "A");
  await b.saveInstallRecords((latest) => ({ ...latest, b: { pending: false } }));
  await a.saveInstallRecords((latest) => ({ ...latest, c: { pending: false } }));
  assert.deepEqual(Object.keys(tab().readInstallRecords()).sort(), ["a", "b", "c", "hybrid"]);

  await b.saveInstallRecords(({ a: _removed, ...rest }) => rest);
  await a.saveInstallRecords((latest) => ({ ...latest, c: { pending: true } }));
  assert.deepEqual(Object.keys(tab().readInstallRecords()).sort(), ["b", "c", "hybrid"]);
  assert.equal(tab().readInstallRecords().c.pending, true);
  assert.equal(scriptWrites, 0);
  await b.saveInstallRecords((latest) => ({ ...latest, hybrid: { ...hybrid, pending: true } }));
  assert.equal(tab().readInstallRecords().hybrid.pending, true);
  assert.equal(scriptWrites, 0);
});

test("coordinated tabs never acknowledge an invisible save when readable storage is full", async () => {
  const localStorage = sharedStorage();
  let hostWrites = 0;
  function tab() {
    return loadRegistry({
      localStorage,
      navigator: { locks: { request: (_key, callback) => callback() } },
      updateVariablesWith: () => hostWrites++,
    });
  }
  const a = tab();
  const b = tab();
  const save = (t, id, pending) =>
    t.withInstallLock(() => t.saveInstallRecords((latest) => ({ ...latest, [id]: { pending } })));
  await save(a, "a", true);
  localStorage.error = new Error("quota exceeded");
  await assert.rejects(save(a, "a", false), /无法保存共享安装记录/);
  await assert.rejects(save(b, "b", true), /无法保存共享安装记录/);
  assert.equal(hostWrites, 0);
  assert.equal(b.readInstallRecords().a.pending, true);
  assert.equal(a.readInstallRecords().b, undefined);
  localStorage.error = null;
  await save(b, "b", false);
  assert.equal(a.readInstallRecords().a.pending, true);
  assert.equal(a.readInstallRecords().b.pending, false);
});

test("saveInstallRecords persists nested RegExp values, advances updatedAt monotonically, and returns isolated reads", async () => {
  const localStorage = sharedStorage();
  const registry = loadRegistry({ localStorage, Date: { now: () => 500 } });

  await registry.saveInstallRecords((latest) => ({
    ...latest,
    mod1: {
      pattern: /hero-\d+/gi,
      nested: [/alpha/m],
      instance: { projectId: "p1", version: "1", location: { worldbook: "Main", character: null } },
    },
  }));
  const firstEnvelope = JSON.parse(localStorage.raw);
  assert.equal(firstEnvelope.updatedAt, 500);
  assert.deepEqual(firstEnvelope.records.mod1.pattern, { $regexp: "hero-\\d+", flags: "gi" });
  assert.deepEqual(firstEnvelope.records.mod1.nested, [{ $regexp: "alpha", flags: "m" }]);

  const firstRead = registry.readInstallRecords();
  firstRead.mod1.instance.location.worldbook = "MUTATED";
  assert.equal(registry.readInstallRecords().mod1.instance.location.worldbook, "Main");

  await registry.saveInstallRecords((latest) => ({ ...latest, mod2: { pattern: /next/i } }));
  const updatedEnvelope = JSON.parse(localStorage.raw);
  assert.equal(updatedEnvelope.updatedAt, 501);
  assert.deepEqual(updatedEnvelope.records.mod2.pattern, { $regexp: "next", flags: "i" });
  assert.equal(updatedEnvelope.records.mod1.instance.location.worldbook, "Main");
});

test("scriptVariables fallback isolates host objects from caller mutation, marks scriptSnapshot, and blocks writes on corrupt storage", async () => {
  const localStorage = sharedStorage();
  const live = {
    cw_install_instances: {
      legacy: {
        instance: { projectId: "p1", version: "1", location: { worldbook: "BookA", character: "a.png" } },
        baseline: { book: [{ uid: 1, content: "orig" }], regex: [], start: null },
      },
    },
    cw_install_instances_updated_at: 200,
  };
  const originalLive = structuredClone(live);
  const registry = loadRegistry({
    localStorage,
    getVariables: () => live,
    Date: { now: () => 200 },
  });

  // Read clones script snapshot so caller mutations cannot touch host scriptVariables.
  const read = registry.readInstallRecords();
  assert.equal(read.legacy.scriptSnapshot, true);
  read.legacy.instance.location.worldbook = "HACKED";
  read.legacy.baseline.book.push({ uid: 2, content: "injected" });
  assert.deepEqual(live, originalLive);

  // Corrupt localStorage: read falls back to scriptVariables, write rejects without overwriting.
  localStorage.raw = "{corrupt-json";
  const fallbackRead = registry.readInstallRecords();
  assert.equal(fallbackRead.legacy.scriptSnapshot, true);
  assert.equal(fallbackRead.legacy.instance.location.worldbook, "BookA");
  await assert.rejects(registry.saveInstallRecords((latest) => latest));
  assert.equal(localStorage.raw, "{corrupt-json");

  // Clear corrupt storage and verify save carries scriptSnapshot provenance without mutating live scriptVariables.
  localStorage.raw = undefined;
  await registry.saveInstallRecords((latest) => {
    latest.legacy.instance.version = "2";
    return latest;
  });
  assert.deepEqual(live, originalLive);
  const persisted = JSON.parse(localStorage.raw);
  assert.equal(persisted.updatedAt, 201);
  assert.equal(persisted.records.legacy.scriptSnapshot, true);
  assert.equal(persisted.records.legacy.instance.version, "2");
});

test("withInstallLock strictly serializes concurrent operations in-process even without navigator.locks (non-HTTPS LAN)", async () => {
  const registry = loadRegistry({ navigator: {} });
  const events = [];
  let active = 0;
  let maxConcurrent = 0;

  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const op1 = registry.withInstallLock(async () => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    events.push("op1:start");
    await firstGate;
    events.push("op1:end");
    active -= 1;
    return "one";
  });

  const op2 = registry.withInstallLock(async () => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    events.push("op2:start");
    await Promise.resolve();
    events.push("op2:fail");
    active -= 1;
    throw new Error("boom");
  });

  const op3 = registry.withInstallLock(async () => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    events.push("op3:start");
    await Promise.resolve();
    events.push("op3:end");
    active -= 1;
    return "three";
  });

  // Yield microtasks while op1 is still holding the lock: op2 and op3 must not start yet.
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, ["op1:start"]);

  releaseFirst();

  const [r1, r2, r3] = await Promise.allSettled([op1, op2, op3]);
  assert.equal(r1.status, "fulfilled");
  assert.equal(r1.value, "one");
  assert.equal(r2.status, "rejected");
  assert.match(r2.reason.message, /boom/);
  assert.equal(r3.status, "fulfilled");
  assert.equal(r3.value, "three");
  assert.equal(maxConcurrent, 1);
  assert.deepEqual(events, ["op1:start", "op1:end", "op2:start", "op2:fail", "op3:start", "op3:end"]);
});
