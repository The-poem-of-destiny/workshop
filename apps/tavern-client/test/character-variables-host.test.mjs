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

function createSimulatedTavernHost({
  scriptId = "cw-script",
  nestedInFolder = false,
  arrayTupleFormat = false,
  legacyPre412 = false,
  characterName = "Alice",
  characterAvatar = "Alice (2).png",
} = {}) {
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
    if (legacyPre412) {
      assert.equal(nameOrId, characterName);
    } else {
      assert.equal(nameOrId, characterAvatar);
    }
    return {
      avatar: legacyPre412 ? `${characterName}.png` : characterAvatar,
      extensions: { tavern_helper: structuredClone(diskTavernHelper) },
    };
  };

  const replaceCharacter = async (nameOrId, patch, options) => {
    if (legacyPre412) {
      assert.notEqual(nameOrId, "current", "JS-Slash-Runner <= 4.8.9 must never receive 'current' in replaceCharacter");
      assert.equal(nameOrId, characterName);
    } else {
      assert.equal(nameOrId, characterAvatar);
    }
    replaceCalls.push({ target: nameOrId, patch: structuredClone(patch), options });
    // Simulate async /api/characters/edit latency.
    await new Promise((resolve) => setTimeout(resolve, 5));
    diskTavernHelper = structuredClone(patch.extensions.tavern_helper);
    // Simulate getOneCharacter + store.forceReload() under ignoreUpdates.
    store = toObj(diskTavernHelper);
  };

  const persistence = legacyPre412
    ? { getCharacter, replaceCharacter, getCurrentCharacterName: () => characterName }
    : {
        getCharacter,
        replaceCharacter,
        getCurrentCharacterId: () => characterAvatar,
        getCurrentCharacterName: () => characterName,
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
    host: createCharacterVariableHost({ getVariables, updateVariablesWith }, () => persistence),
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

test("resolves character name target on JS-Slash-Runner <= 4.8.9 (pre-bf19f07) and supports void in-place updaters", async () => {
  const sim = createSimulatedTavernHost({ legacyPre412: true, characterName: "命定之诗" });

  // In-place mutating updaters returning undefined must not throw SyntaxError.
  await sim.host.updateCharacterVariables((vars) => {
    vars.dp_content = { user: null, external: { "cw:p1": { v: 1 } } };
  });
  await sim.host.updateScriptVariables("cw-script", (vars) => {
    vars.cw_install_instances = { i1: { state: "clean" } };
  });

  assert.equal(sim.unawaitedWatcherCalls, 0);
  assert.deepEqual(
    sim.replaceCalls.map((c) => c.target),
    ["命定之诗", "命定之诗"],
  );
  assert.deepEqual(sim.disk.variables.dp_content, { user: null, external: { "cw:p1": { v: 1 } } });
  assert.deepEqual(sim.disk.scripts[0].data, { cw_install_instances: { i1: { state: "clean" } } });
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

test("does not call replaceCharacter or wipe scripts when getCharacter returns null/undefined; falls back cleanly and propagates replaceCharacter errors", async () => {
  const fallbackStore = { character: { a: 1 }, script: { s: 1 } };
  let updaterRuns = 0;

  // getCharacter returning null/undefined must NOT call replaceCharacter (would wipe scripts) and runs updater once via fallback.
  for (const missing of [null, undefined]) {
    let charUpdaterRuns = 0;
    const missingCharHost = createCharacterVariableHost(
      {
        getVariables: () => structuredClone(fallbackStore.character),
        updateVariablesWith: (updater) => {
          fallbackStore.character = updater(structuredClone(fallbackStore.character));
          return fallbackStore.character;
        },
      },
      () => ({
        getCharacter: async () => missing,
        replaceCharacter: async () => {
          throw new Error("replaceCharacter must not be called when getCharacter returns null/undefined");
        },
        getCurrentCharacterId: () => "Alice.png",
      }),
    );
    await missingCharHost.updateCharacterVariables((vars) => {
      charUpdaterRuns++;
      vars.preserved = true;
    });
    assert.equal(charUpdaterRuns, 1);
    assert.equal(fallbackStore.character.preserved, true);
  }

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
      getCharacter: async () => ({
        avatar: "Alice.png",
        extensions: { tavern_helper: { scripts: [], variables: {} } },
      }),
      replaceCharacter: async () => {
        throw new Error("should not be called for global script");
      },
      getCurrentCharacterId: () => "Alice.png",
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
        avatar: "Alice.png",
        extensions: { tavern_helper: { scripts: [{ type: "script", id: "cw-script", data: {} }], variables: {} } },
      }),
      replaceCharacter: async () => {
        throw new Error("edit 500");
      },
      getCurrentCharacterId: () => "Alice.png",
    }),
  );
  await assert.rejects(() => failingHost.updateScriptVariables("cw-script", (vars) => ({ ...vars, x: 1 })), /edit 500/);
  await assert.rejects(() => failingHost.updateCharacterVariables((vars) => ({ ...vars, y: 1 })), /edit 500/);

  // resolveCharacterPersistenceApi finds globals on root or root.TavernHelper and preserves version-detection getters.
  const fn = async () => ({});
  const idFn = () => "Alice.png";
  const nameFn = () => "Alice";
  const resolved = resolveCharacterPersistenceApi({
    TavernHelper: {
      getCharacter: fn,
      replaceCharacter: fn,
      getCurrentCharacterId: idFn,
      getCurrentCharacterName: nameFn,
    },
  });
  assert.equal(resolved?.getCurrentCharacterId, idFn);
  assert.equal(resolved?.getCurrentCharacterName, nameFn);
  assert.equal(resolveCharacterPersistenceApi({}), undefined);
});

test("binds replaceCharacter target to the character read before await and never overwrites a switched character", async () => {
  const chars = new Map([
    [
      "Alice.png",
      {
        avatar: "Alice.png",
        extensions: {
          tavern_helper: {
            scripts: [{ type: "script", id: "cw-script", name: "AliceScript", data: { owner: "A" } }],
            variables: { from: "A" },
          },
        },
      },
    ],
    [
      "Bob.png",
      {
        avatar: "Bob.png",
        extensions: {
          tavern_helper: {
            scripts: [{ type: "script", id: "bob-script", name: "BobScript", data: { owner: "B" } }],
            variables: { from: "B" },
          },
        },
      },
    ],
  ]);

  let currentId = "Alice.png";
  const replacedTargets = [];

  const host = createCharacterVariableHost(
    {
      getVariables: (opt) => {
        const th = chars.get(currentId).extensions.tavern_helper;
        return structuredClone(opt.type === "character" ? th.variables : (th.scripts[0]?.data ?? {}));
      },
      updateVariablesWith: () => {
        throw new Error("should not fall back");
      },
    },
    () => ({
      getCurrentCharacterId: () => currentId,
      getCharacter: async (target) => {
        const snapshot = structuredClone(chars.get(target === "current" ? currentId : target));
        // Simulate user switching from Alice -> Bob while getCharacter is awaiting!
        currentId = "Bob.png";
        await new Promise((resolve) => setTimeout(resolve, 5));
        return snapshot;
      },
      replaceCharacter: async (target, patch) => {
        replacedTargets.push(target);
        chars.get(target).extensions.tavern_helper = structuredClone(patch.extensions.tavern_helper);
      },
    }),
  );

  await host.updateCharacterVariables((vars) => {
    vars.dp_content = { user: null, external: { "cw:p1": { ok: true } } };
  });

  // Must have targeted Alice.png (never Bob.png), leaving Bob's scripts and variables completely untouched.
  assert.deepEqual(replacedTargets, ["Alice.png"]);
  assert.deepEqual(chars.get("Alice.png").extensions.tavern_helper.variables, {
    from: "A",
    dp_content: { user: null, external: { "cw:p1": { ok: true } } },
  });
  assert.deepEqual(chars.get("Bob.png").extensions.tavern_helper, {
    scripts: [{ type: "script", id: "bob-script", name: "BobScript", data: { owner: "B" } }],
    variables: { from: "B" },
  });

  // If getCharacter ever returns a mismatched snapshot avatar (e.g. Bob when Alice was captured), abort without writing.
  currentId = "Alice.png";
  const mismatchHost = createCharacterVariableHost(
    {
      getVariables: () => ({ from: "A" }),
      updateVariablesWith: () => {
        throw new Error("must not fall back on character mismatch");
      },
    },
    () => ({
      getCurrentCharacterId: () => currentId,
      getCharacter: async () => structuredClone(chars.get("Bob.png")),
      replaceCharacter: async () => {
        throw new Error("must not write on character mismatch");
      },
    }),
  );
  await assert.rejects(() => mismatchHost.updateCharacterVariables((vars) => vars), /角色卡已切换/);
});
