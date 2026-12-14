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
  await assert.rejects(saveInstallRecords({}), /write rejected/);
  assert.equal(readInstallRecords().original?.pending, true);
});

test("an interrupted final save never replaces the last successful pending record", async () => {
  const finalWrite = Promise.withResolvers();
  const { readInstallRecords, saveInstallRecords } = loadRegistry({
    getVariables: () => ({}),
    updateVariablesWith(update) {
      const next = update({});
      return next.cw_install_instances.item.pending ? next : finalWrite.promise;
    },
  });
  await saveInstallRecords({ item: { pending: true } });
  const saving = saveInstallRecords({ item: { pending: false } });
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
  await saveInstallRecords({ item: { pending: true } });
  await assert.rejects(saveInstallRecords({}), /script unavailable/);
  assert.equal(readInstallRecords().item?.pending, true);
  assert.equal(loadRegistry(host).readInstallRecords().item?.pending, true);
});
