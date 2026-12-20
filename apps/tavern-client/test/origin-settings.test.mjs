import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/origin-settings.ts"],
  bundle: true,
  format: "iife",
  globalName: "originSettings",
  define: { __CW_DEFAULT_ORIGIN__: '"https://default.example"' },
  write: false,
});
const legacy = "https://legacy.example";
const next = "https://next.example";
function account() {
  const data = new Map();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
function fixture(storage, id = "script", url = null) {
  const state = { storage, id, legacy, writes: 0 };
  const module = vm.runInNewContext(outputFiles[0].text + "\noriginSettings", {
    URL,
    document: { currentScript: null },
    HTMLScriptElement: class {},
    getScriptId: () => state.id,
    getVariables: () => ({ cw_worker_origin: state.legacy }),
    replaceCharacter: () => state.writes++,
    updateVariablesWith: () => state.writes++,
    localStorage: { setItem: () => state.writes++ },
  });
  if (url) module.SCRIPT_RUNTIME.channel = url;
  return { state, ...module.createOriginSettings(() => state.storage) };
}
test("account settings override legacy data, persist across reload and reset to the build default", () => {
  const storage = account();
  const settings = fixture(storage);
  assert.equal(settings.current(), legacy);
  settings.open().save(legacy);
  assert.equal(storage.data.size, 0);
  settings.open().save(next + "/path?private=yes");
  assert.deepEqual([...storage.data.values()], [next]);
  const reload = fixture(storage);
  assert.equal(reload.current(), next);
  reload.open().save("");
  assert.equal(fixture(storage).current(), "https://default.example");
  assert.equal(settings.state.writes + reload.state.writes, 0);
});
test("another script, account or channel does not inherit a saved origin", () => {
  const storage = account();
  fixture(storage).open().save(next);
  assert.equal(fixture(storage, "other").current(), legacy);
  assert.equal(fixture(account()).current(), legacy);
  assert.equal(fixture(storage, "script", "staging").current(), legacy);
});
test("a stale settings dialog cannot overwrite another script, account or changed preference", () => {
  for (const mutate of [
    (s) => (s.state.id = "another"),
    (s) => (s.state.storage = account()),
    (s) => s.open().save("https://third.example"),
  ]) {
    const s = fixture(account());
    const form = s.open();
    mutate(s);
    assert.throws(() => form.save(next), /已变更/);
    assert.notEqual(s.current(), next);
    assert.equal(s.state.writes, 0);
  }
});
test("without account storage only the running script remembers the address", () => {
  const s = fixture(undefined);
  assert.equal(s.open().persistent, false);
  s.open().save(next);
  assert.equal(s.current(), next);
  assert.equal(fixture(undefined).current(), legacy);
  s.state.id = "another";
  assert.equal(s.current(), legacy);
  assert.equal(s.state.writes, 0);
});
test("an unconfirmed account write is reported without exposing host errors or falling back to the card", () => {
  for (const setItem of [
    () => {},
    () => {
      throw Error("private");
    },
  ]) {
    const s = fixture({ ...account(), setItem });
    assert.throws(
      () => s.open().save(next),
      (error) => !String(error).includes("private"),
    );
    assert.equal(s.current(), legacy);
    assert.equal(s.state.writes, 0);
  }
});
