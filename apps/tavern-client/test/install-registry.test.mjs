import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/install-registry.ts"],
  bundle: true,
  format: "iife",
  globalName: "registry",
  define: { __CW_DEFAULT_ORIGIN__: '"https://workshop.example"' },
  write: false,
});

function loadRegistry(host) {
  return vm.runInNewContext(`${outputFiles[0].text}\nregistry`, { getScriptId: () => "workshop", ...host });
}

test("a rejected first save leaves the original script records readable", async () => {
  const live = { cw_install_instances: { original: { pending: true } } };
  const { readInstallRecords, saveInstallRecords } = loadRegistry({
    getVariables: () => live,
    updateVariablesWith(update) {
      update(live);
      throw new Error("write rejected");
    },
  });
  await assert.rejects(
    saveInstallRecords(() => ({})),
    /write rejected/,
  );
  assert.equal(readInstallRecords().original?.pending, true);
});

test("an interrupted final save never replaces the last successful pending record", async () => {
  const finalWrite = Promise.withResolvers();
  let live = {};
  const { readInstallRecords, saveInstallRecords } = loadRegistry({
    getVariables: () => live,
    updateVariablesWith(update) {
      const next = update(live);
      if (!next.cw_install_instances.item.pending) return finalWrite.promise;
      live = next;
      return next;
    },
  });
  await saveInstallRecords(() => ({ item: { pending: true } }));
  const saving = saveInstallRecords(() => ({ item: { pending: false } }));
  const duringSave = readInstallRecords();
  finalWrite.reject(new Error("save interrupted"));
  await assert.rejects(saving, /save interrupted/);
  assert.equal(readInstallRecords().item.pending, true);
  assert.equal(duringSave.item.pending, true);
});

test("a localStorage-only save survives a later failure of both stores", async () => {
  let backup;
  const host = {
    localStorage: {
      getItem: () => backup,
      setItem(_key, value) {
        if (backup) throw new Error("quota exceeded");
        backup = value;
      },
    },
    updateVariablesWith() {
      throw new Error("script unavailable");
    },
  };
  const { readInstallRecords, saveInstallRecords } = loadRegistry(host);
  await saveInstallRecords(() => ({ item: { pending: true } }));
  await assert.rejects(
    saveInstallRecords(() => ({})),
    /script unavailable/,
  );
  assert.equal(readInstallRecords().item?.pending, true);
  assert.equal(loadRegistry(host).readInstallRecords().item?.pending, true);
});

test("independent tabs preserve intervening installs and do not resurrect a deletion", async () => {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  };
  function tab() {
    // Tavern script variables may be a different in-memory snapshot in each tab.
    let live = { cw_install_instances: { legacy: { pending: false } } };
    return loadRegistry({
      localStorage,
      getVariables: () => live,
      updateVariablesWith(update) {
        live = update(live);
        return live;
      },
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
    let variables = {};
    return loadRegistry({
      localStorage,
      navigator: { locks: { request: (_key, callback) => callback() } },
      getVariables: () => variables,
      updateVariablesWith(update) {
        hostWrites++;
        variables = update(variables);
        return variables;
      },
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
  assert.equal(hostWrites, 1);
  assert.equal(b.readInstallRecords().a.pending, true);
  assert.equal(a.readInstallRecords().b, undefined);
  full = false;
  await save(b, "b", false);
  assert.equal(a.readInstallRecords().a.pending, true);
  assert.equal(a.readInstallRecords().b.pending, false);
});
