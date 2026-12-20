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

test("large book installs into new and existing books with Web Locks and a full origin", async () => {
  const books = new Map([["Existing", []]]);
  let attempts = 0;
  let locks = 0;
  const registry = loadRegistry({
    navigator: {
      locks: {
        request(_name, work) {
          locks++;
          return work();
        },
      },
    },
    getVariables: () => ({}),
    localStorage: {
      getItem: () => null,
      setItem() {
        attempts++;
        throw new DOMException("private WebView diagnostic", "QuotaExceededError");
      },
    },
  });
  const manager = registry.createInstallManager({
    character: () => "a.png",
    names: () => [...books.keys()],
    bindings: () => ({ primary: null, additional: [] }),
    book: async (name) => structuredClone(books.get(name)),
    createBook: async (name) => books.set(name, []),
    updateBook: async (name, update) => books.set(name, update(structuredClone(books.get(name))).map(worldbook)),
    regex: () => [],
    records: registry.readInstallRecords,
    saveRecords: registry.saveInstallRecords,
    withInstallLock: registry.withInstallLock,
    uuid: () => crypto.randomUUID(),
  });
  const content = "正文".repeat(32000);
  for (const name of ["New", "Existing"]) {
    const preview = await manager.preview({
      action: "install",
      project: { id: name, version: "1" },
      files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "[工坊][DLC][其他][测试]条目", content }] }) },
      targetWorldbook: name,
      createWorldbook: name === "New",
    });
    await manager.confirm(preview.previewId);
    assert.equal(books.get(name).filter((row) => row.content.includes(content)).length, 1);
  }
  assert.ok(locks >= 2);
  assert.equal(attempts, 0);
});

test("legacy UUID updates keep ownership across tabs without saving the character or script variables", async () => {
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
  let rules = [rule];
  let scriptWrites = 0;
  let regexWrites = 0;
  let full = true;
  let raw;
  function tab() {
    const registry = loadRegistry({
      Date: { now: () => 100 },
      localStorage: {
        getItem: () => raw,
        setItem(_key, value) {
          if (full) throw new DOMException("private WebView diagnostic", "QuotaExceededError");
          raw = value;
        },
      },
      getVariables: () => variables,
      getCharacter: () => ({
        avatar: "a.png",
        extensions: { tavern_helper: { scripts: [{ id: "workshop", data: variables }] } },
      }),
      replaceCharacter: () => scriptWrites++,
      updateVariablesWith: () => scriptWrites++,
    });
    return registry.createInstallManager({
      character: () => "a.png",
      names: () => [],
      bindings: () => ({ primary: null, additional: [] }),
      regex: () => rules,
      updateRegex(update) {
        regexWrites++;
        rules = update(rules).map(regex);
      },
      records: registry.readInstallRecords,
      saveRecords: registry.saveInstallRecords,
      withInstallLock: registry.withInstallLock,
      uuid: () => "ffa534ca-2d74-4d12-86d0-231eb60da29a",
    });
  }
  const a = tab();
  const b = tab();
  const intent = {
    action: "update",
    instanceId: instance.instanceId,
    project: { id: "p", version: "2", regexKeys: ["a".repeat(32)] },
    files: { regex: JSON.stringify([{ ...rawRegex(rule), scriptName: "新版规则" }]) },
  };
  const preview = await a.preview(intent);
  await assert.rejects(a.confirm(preview.previewId), {
    writeOutcome: "content_not_written",
    receipt: /^作品内容尚未写入。无法保存共享安装记录，站点存储空间不足。请腾出空间后重试，勿清除工坊安装记录。$/,
  });
  assert.equal(regexWrites, 0);
  assert.equal(scriptWrites, 0);

  full = false;
  await a.confirm((await a.preview(intent)).previewId);
  assert.equal(regexWrites, 1);
  assert.equal(rules[0].id, rule.id);
  assert.equal(rules[0].script_name, "新版规则");
  assert.equal((await b.scan()).instances[0].version, "2");
  const durable = raw;
  raw = undefined;
  const stale = (await tab().scan()).instances[0];
  assert.equal(stale.version, "unknown");
  assert.equal(stale.state, "localChanged");
  assert.equal(raw, undefined);
  raw = durable;
  await b.confirm((await b.preview({ action: "uninstall", instanceId: instance.instanceId })).previewId);
  assert.equal((await a.scan()).instances.length, 0);
  raw = undefined;
  assert.equal((await tab().scan()).instances.length, 0);
  assert.equal(scriptWrites, 0);
  assert.deepEqual(variables, original);
});

test("unavailable, damaged or non-persistent storage keeps legacy script records read-only", async () => {
  const live = { cw_install_instances: { original: { pending: true } } };
  let writes = 0;
  for (const localStorage of [
    undefined,
    { getItem: () => "{broken", setItem: () => writes++ },
    { getItem: () => null, setItem() {} },
  ]) {
    const { readInstallRecords, saveInstallRecords } = loadRegistry({
      localStorage,
      getVariables: () => live,
      updateVariablesWith: () => writes++,
    });
    await assert.rejects(
      saveInstallRecords(() => ({})),
      /无法保存共享安装记录/,
    );
    assert.equal(readInstallRecords().original?.pending, true);
  }
  assert.equal(writes, 0);
});

test("independent tabs preserve intervening installs and do not resurrect a deletion", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  };
  function tab() {
    // Tavern script variables may be a different in-memory snapshot in each tab.
    const live = { cw_install_instances: { legacy: { pending: false } } };
    return loadRegistry({
      localStorage,
      getVariables: () => live,
      Date: { now: () => 100 },
    });
  }
  const a = tab();
  const b = tab();
  await a.saveInstallRecords((latest) => ({ ...latest, a: { pending: false } }));
  await b.saveInstallRecords((latest) => ({ ...latest, b: { pending: false } }));
  await a.saveInstallRecords((latest) => ({ ...latest, c: { pending: false } }));
  assert.deepEqual(Object.keys(tab().readInstallRecords()).sort(), ["a", "b", "c", "legacy"]);

  await b.saveInstallRecords(({ a: _removed, ...rest }) => rest);
  await a.saveInstallRecords((latest) => ({ ...latest, c: { pending: true } }));
  assert.deepEqual(Object.keys(tab().readInstallRecords()).sort(), ["b", "c", "legacy"]);
  assert.equal(tab().readInstallRecords().c.pending, true);
});

test("coordinated tabs never acknowledge an invisible save when readable storage is full", async () => {
  let raw;
  let full = false;
  const localStorage = {
    getItem: () => raw,
    setItem(_key, value) {
      if (full) throw new Error("quota exceeded");
      raw = value;
    },
  };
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
  full = true;
  await assert.rejects(save(a, "a", false), /无法保存共享安装记录/);
  await assert.rejects(save(b, "b", true), /无法保存共享安装记录/);
  assert.equal(hostWrites, 0);
  assert.equal(b.readInstallRecords().a.pending, true);
  assert.equal(a.readInstallRecords().b, undefined);
  full = false;
  await save(b, "b", false);
  assert.equal(a.readInstallRecords().a.pending, true);
  assert.equal(a.readInstallRecords().b.pending, false);
});

test("book-only registry updates do not rewrite the active card, even with unrelated hybrid records", async () => {
  let raw;
  let scriptWrites = 0;
  const old = { pending: false, instance: { location: { worldbook: "B", character: "a.png" } } };
  const host = {
    getVariables: () => ({ cw_install_instances: { hybrid: old } }),
    updateVariablesWith() {
      scriptWrites++;
    },
    localStorage: {
      getItem: () => raw,
      setItem: (_key, value) => {
        raw = value;
      },
    },
  };
  const registry = loadRegistry(host);
  const book = { instance: { location: { worldbook: "A", character: null } } };
  await registry.saveInstallRecords((records) => ({ ...records, a: { ...book, pending: true } }));
  await registry.saveInstallRecords((records) => ({ ...records, a: book }));
  assert.equal(loadRegistry(host).readInstallRecords().a.instance.location.worldbook, "A");
  await registry.saveInstallRecords(({ a: _removed, ...rest }) => rest);
  assert.deepEqual(Object.keys(loadRegistry(host).readInstallRecords()), ["hybrid"]);
  assert.equal(scriptWrites, 0);
  await registry.saveInstallRecords((records) => ({ ...records, hybrid: { ...old, pending: true } }));
  assert.equal(scriptWrites, 0);
});
