import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-char-vars-host-"));
const outfile = path.join(dir, "character-variables-host.mjs");
await build({
  entryPoints: [path.resolve("src/character-variables-host.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "silent",
});
const { createCharacterVariableHost, resolveCharacterPersistenceApi } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));

function createSimulatedTavernHost({ scriptId = "cw-script", nestedInFolder = false, arrayTupleFormat = false } = {}) {
  const scriptNode = { type: "script", id: scriptId, name: "Workshop", data: {} };
  const otherScript = { type: "script", id: "other-script", name: "Other", data: { keep: true } };
  const initialScripts = nestedInFolder
    ? [{ type: "folder", id: "folder-1", name: "Folder", scripts: [scriptNode] }, otherScript]
    : [scriptNode, otherScript];

  let diskTavernHelper = arrayTupleFormat
    ? [
        ["scripts", structuredClone(initialScripts)],
        ["variables", { unrelated: "keep-me" }],
      ]
    : {
        scripts: structuredClone(initialScripts),
        variables: { unrelated: "keep-me" },
      };

  const toObj = (raw) => (Array.isArray(raw) ? Object.fromEntries(structuredClone(raw)) : structuredClone(raw));

  // Pinia/Vue in-memory store loaded from disk.
  let store = toObj(diskTavernHelper);
  let unawaitedWatcherCalls = 0;
  const replaceCalls = [];

  const findScript = (nodes, id) => {
    for (const node of nodes) {
      if (node.type === "folder" && Array.isArray(node.scripts)) {
        const hit = findScript(node.scripts, id);
        if (hit) return hit;
      } else if (node.id === id) {
        return node;
      }
    }
    return null;
  };

  const getVariables = (options) => {
    if (options.type === "character") return structuredClone(store.variables);
    return structuredClone(findScript(store.scripts, options.script_id)?.data ?? {});
  };

  // TavernHelper's updateVariablesWith mutates Vue store synchronously and leaves disk save un-awaited.
  const updateVariablesWith = (updater, options) => {
    unawaitedWatcherCalls++;
    const next = updater(getVariables(options));
    if (options.type === "character") {
      store.variables = structuredClone(next);
    } else {
      const target = findScript(store.scripts, options.script_id);
      if (target) target.data = structuredClone(next);
    }
    return next;
  };

  const getCharacter = async (nameOrId) => {
    assert.equal(nameOrId, "current");
    return { extensions: { tavern_helper: structuredClone(diskTavernHelper) } };
  };

  const replaceCharacter = async (nameOrId, patch, options) => {
    assert.equal(nameOrId, "current");
    replaceCalls.push({ patch: structuredClone(patch), options });
    // Simulate async /api/characters/edit latency.
    await new Promise((resolve) => setTimeout(resolve, 5));
    diskTavernHelper = structuredClone(patch.extensions.tavern_helper);
    // Simulate getOneCharacter + store.forceReload() under ignoreUpdates.
    store = toObj(diskTavernHelper);
  };

  return {
    get disk() {
      return toObj(diskTavernHelper);
    },
    get store() {
      return store;
    },
    get unawaitedWatcherCalls() {
      return unawaitedWatcherCalls;
    },
    replaceCalls,
    mutateLiveCharacterVar(key, value) {
      store.variables[key] = value;
    },
    host: createCharacterVariableHost({ getVariables, updateVariablesWith }, () => ({
      getCharacter,
      replaceCharacter,
    })),
  };
}

test("persists start-pack install/uninstall and cw_install_instances durably with zero torn writes or un-awaited watcher races", async () => {
  const sim = createSimulatedTavernHost({ nestedInFolder: true, arrayTupleFormat: true });

  // Simulate another script mutating a live character variable before our write.
  sim.mutateLiveCharacterVar("mvu_flag", 42);

  // Install sequence: persistPending -> updatePack -> persistComplete
  await sim.host.updateScriptVariables("cw-script", (vars) => {
    vars.cw_install_instances = { "inst-1": { pending: true, state: "baselineUnknown" } };
    return vars;
  });
  await sim.host.updateCharacterVariables((vars) => {
    vars.dp_content = { user: null, external: { "cw:proj-1": { title: "Pack A" } } };
    return vars;
  });
  await sim.host.updateScriptVariables("cw-script", (vars) => {
    vars.cw_install_instances = { "inst-1": { state: "clean" } };
    return vars;
  });

  // 0ms reload check: disk must have final clean state, live mvu_flag preserved, no watcher calls.
  assert.equal(sim.unawaitedWatcherCalls, 0);
  assert.ok(sim.replaceCalls.every((call) => call.options?.render === "none"));
  assert.deepEqual(sim.disk.variables, {
    unrelated: "keep-me",
    mvu_flag: 42,
    dp_content: { user: null, external: { "cw:proj-1": { title: "Pack A" } } },
  });
  assert.deepEqual(sim.disk.scripts[0].scripts[0].data, {
    cw_install_instances: { "inst-1": { state: "clean" } },
  });
  assert.deepEqual(sim.disk.scripts[1].data, { keep: true });

  // Uninstall sequence: updatePack (delete key) -> persistComplete (delete instance)
  await sim.host.updateCharacterVariables((vars) => {
    vars.dp_content = { user: null, external: {} };
    return vars;
  });
  await sim.host.updateScriptVariables("cw-script", (vars) => {
    vars.cw_install_instances = {};
    return vars;
  });

  assert.deepEqual(sim.disk.variables.dp_content, { user: null, external: {} });
  assert.deepEqual(sim.disk.scripts[0].scripts[0].data, { cw_install_instances: {} });
});

test("serializes concurrent character and script variable writes so neither overwrites the other", async () => {
  const sim = createSimulatedTavernHost();

  await Promise.all([
    sim.host.updateScriptVariables("cw-script", (vars) => {
      vars.cw_worker_origin = "https://workshop.example";
      return vars;
    }),
    sim.host.updateCharacterVariables((vars) => {
      vars.dp_content = { user: null, external: { "cw:p2": { ok: true } } };
      return vars;
    }),
  ]);

  assert.equal(sim.unawaitedWatcherCalls, 0);
  assert.deepEqual(sim.disk.variables.dp_content, { user: null, external: { "cw:p2": { ok: true } } });
  assert.deepEqual(sim.disk.scripts[0].data, { cw_worker_origin: "https://workshop.example" });
});

test("falls back to updateVariablesWith when persistence API is absent, script is non-character, or getCharacter fails; propagates replaceCharacter errors", async () => {
  const fallbackStore = { character: { a: 1 }, script: { s: 1 } };
  let updaterRuns = 0;

  const fallbackHost = createCharacterVariableHost(
    {
      getVariables: (opt) => structuredClone(opt.type === "character" ? fallbackStore.character : fallbackStore.script),
      updateVariablesWith: (updater, opt) => {
        const next = updater(
          structuredClone(opt.type === "character" ? fallbackStore.character : fallbackStore.script),
        );
        if (opt.type === "character") fallbackStore.character = next;
        else fallbackStore.script = next;
        return next;
      },
    },
    () => undefined,
  );
  await fallbackHost.updateCharacterVariables((vars) => ({ ...vars, b: 2 }));
  await fallbackHost.updateScriptVariables("global-script", (vars) => ({ ...vars, t: 2 }));
  assert.deepEqual(fallbackStore, { character: { a: 1, b: 2 }, script: { s: 1, t: 2 } });

  // Non-character (global) script: scriptId not found in character scripts -> updater runs exactly once via fallback.
  const globalScriptHost = createCharacterVariableHost(
    {
      getVariables: () => structuredClone(fallbackStore.script),
      updateVariablesWith: (updater) => {
        fallbackStore.script = updater(structuredClone(fallbackStore.script));
        return fallbackStore.script;
      },
    },
    () => ({
      getCharacter: async () => ({ extensions: { tavern_helper: { scripts: [], variables: {} } } }),
      replaceCharacter: async () => {
        throw new Error("should not be called for global script");
      },
    }),
  );
  await globalScriptHost.updateScriptVariables("global-script", (vars) => {
    updaterRuns++;
    return { ...vars, global: true };
  });
  assert.equal(updaterRuns, 1);
  assert.equal(fallbackStore.script.global, true);

  // replaceCharacter failure must propagate (never silently claim disk persistence succeeded).
  const failingHost = createCharacterVariableHost(
    {
      getVariables: () => ({}),
      updateVariablesWith: () => ({}),
    },
    () => ({
      getCharacter: async () => ({
        extensions: { tavern_helper: { scripts: [{ type: "script", id: "cw-script", data: {} }], variables: {} } },
      }),
      replaceCharacter: async () => {
        throw new Error("edit 500");
      },
    }),
  );
  await assert.rejects(() => failingHost.updateScriptVariables("cw-script", (vars) => ({ ...vars, x: 1 })), /edit 500/);
  await assert.rejects(() => failingHost.updateCharacterVariables((vars) => ({ ...vars, y: 1 })), /edit 500/);

  // resolveCharacterPersistenceApi finds globals on root or root.TavernHelper.
  const fn = async () => ({});
  assert.ok(resolveCharacterPersistenceApi({ getCharacter: fn, replaceCharacter: fn }));
  assert.ok(resolveCharacterPersistenceApi({ TavernHelper: { getCharacter: fn, replaceCharacter: fn } }));
  assert.equal(resolveCharacterPersistenceApi({}), undefined);
});
