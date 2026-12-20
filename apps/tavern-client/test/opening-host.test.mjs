import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-opening-host-"));
const outfile = path.join(dir, "host.mjs");
await build({
  entryPoints: [path.resolve("src/opening-host.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  outfile,
  logLevel: "silent",
});
const { nativeOpening, supportsOpeningSync } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));

function fixture() {
  const original = {
    scripts: [{ id: "player" }],
    variables: {
      keep: 4,
      dp_content: {
        user: { name: "private" },
        external: { foreign: { id: "test" }, "cw:mine": { text: "old", gone: true } },
      },
    },
  };
  const data = {
    system_prompt: "keep",
    post_history_instructions: "history",
    extensions: { other: "preserve", tavern_helper: original },
  };
  const card = { avatar: "a.png", data };
  const field = { value: JSON.stringify({ data, unrelated: "unsaved editor field" }) };
  const state = {
    saved: structuredClone(card),
    current: structuredClone(original),
    field,
    writes: [],
    syncs: 0,
    reads: 0,
  };
  const context = {
    characterId: 0,
    characters: [structuredClone(card)],
    getRequestHeaders: () => ({}),
    getOneCharacter: async (avatar) => {
      assert.equal(avatar, "a.png");
      context.characters[0] = structuredClone(state.saved);
    },
  };
  state.context = context;
  const io = {
    context: () => context,
    read: () => structuredClone(state.current),
    editor: () => field,
    replace: (vars) => {
      state.syncs++;
      state.current.variables = vars;
      assert.deepEqual(
        state.current,
        context.characters[0].data.extensions.tavern_helper,
        "helper would issue a full edit",
      );
    },
    request: async (path, init) => {
      const params = JSON.parse(init.body);
      assert.equal(init.cache, "no-store");
      if (path === "/api/characters/get") {
        assert.deepEqual(params, { avatar_url: "a.png" });
        state.reads++;
        state.onRead?.();
        return Response.json(state.saved);
      }
      assert.equal(path, "/api/characters/merge-attributes");
      assert.deepEqual(params.avatars, ["a.png"]);
      state.writes.push(params);
      if (state.fail) return Response.json({ failed: ["a.png"] });
      const merge = (target, update) => {
        for (const [k, v] of Object.entries(update)) {
          if (v === "__@@UNSET@@__") delete target[k];
          else if (v && typeof v === "object" && !Array.isArray(v)) {
            target[k] ??= {};
            merge(target[k], v);
          } else target[k] = v;
        }
      };
      merge(state.saved, params.data);
      state.afterWrite?.();
      if (state.lost) throw Error("offline");
      return Response.json({ updated: ["a.png"] });
    },
  };
  return { state, host: nativeOpening(io) };
}
function change(slot) {
  const result = structuredClone(slot);
  result.external["cw:mine"] = { text: "new" };
  return result;
}
test("only the changed opening reaches disk, preserves the editor draft, confirms a lost response and skips repeats", async () => {
  const { state, host } = fixture();
  const before = state.current.variables.dp_content;
  await host.preflightStart(before, change(before));
  assert.equal(state.writes.length, 0);
  state.lost = true;
  await host.updatePack("start", change);
  assert.deepEqual(state.writes[0].data, {
    data: {
      extensions: {
        tavern_helper: {
          variables: { dp_content: { external: { "cw:mine": { text: "new", gone: "__@@UNSET@@__" } } } },
        },
      },
    },
  });
  assert.equal(state.saved.data.system_prompt, "keep");
  assert.equal(state.saved.data.post_history_instructions, "history");
  assert.deepEqual(state.current.variables, { keep: 4, dp_content: change(before) });
  assert.equal(JSON.parse(state.field.value).unrelated, "unsaved editor field");
  assert.deepEqual(JSON.parse(state.field.value).data.extensions.tavern_helper, state.current);
  await host.updatePack("start", change);
  assert.equal(state.writes.length, 1);
  await host.updatePack("start", (slot) => {
    delete slot.external["cw:mine"];
    return slot;
  });
  assert.equal(state.writes.length, 2);
  assert.deepEqual(state.current.variables.dp_content.external, { foreign: { id: "test" } });
  assert.equal(state.syncs, 2);
});
test("disk, script and editor drift or card switch stop before writing", async () => {
  for (const mutate of [
    (s) => s.saved.data.extensions.tavern_helper.scripts.push({ id: "new" }),
    (s) => (s.current.variables.keep = 7),
    (s) => s.context.characters.push(structuredClone(s.context.characters[0])),
    (s) => (s.field.value = "invalid"),
    (s) => (s.onRead = () => (s.context.characterId = 1)),
    (s) => (s.onRead = () => (s.current.variables.keep = 9)),
  ]) {
    const { state, host } = fixture();
    mutate(state);
    await assert.rejects(host.updatePack("start", change));
    assert.equal(state.writes.length, 0);
    assert.equal(state.syncs, 0);
  }
});
test("unrepresentable native changes reject before mutation", async () => {
  for (const value of [{ text: "__@@UNSET@@__" }, { gone: { nested: 1 } }, JSON.parse('{"__proto__":5}')]) {
    const { state, host } = fixture();
    await assert.rejects(
      host.updatePack("start", (slot) => {
        slot.external["cw:mine"] = value;
        return slot;
      }),
    );
    assert.equal(state.writes.length, 0);
  }
});
test("failed disk writes or concurrent helper edits never trigger a second save", async () => {
  for (const mutate of [
    (s) => (s.fail = true),
    (s) => (s.afterWrite = () => (s.current.variables.keep = 9)),
    (s) => (s.afterWrite = () => (s.context.characterId = 1)),
  ]) {
    const { state, host } = fixture();
    mutate(state);
    await assert.rejects(host.updatePack("start", change));
    assert.equal(state.writes.length, 1);
    assert.equal(state.syncs, 0);
  }
});

test("a helper edit that clobbers disk during synchronization cannot be acknowledged or retried", async () => {
  const { state, host } = fixture();
  state.onRead = () => {
    if (state.syncs) state.saved.data.system_prompt = "";
  };
  await assert.rejects(host.updatePack("start", change));
  assert.equal(state.syncs, 1);
  assert.equal(state.writes.length, 1);
});

test("a first opening creates only the previously absent helper settings", async () => {
  const { state, host } = fixture();
  for (const card of [state.saved, state.context.characters[0]]) delete card.data.extensions.tavern_helper;
  state.current = { scripts: [], variables: {} };
  state.field.value = JSON.stringify(state.saved);
  const start = { user: null, external: { "cw:p": { text: "one" } } };
  await host.preflightStart(null, start);
  await host.updatePack("start", () => start);
  assert.deepEqual(state.saved.data.extensions, {
    other: "preserve",
    tavern_helper: { scripts: [], variables: { dp_content: start } },
  });
  assert.equal(state.syncs, 1);
});
test("a concurrent edit to the JSON mirror is never reverted to the preflight copy", async () => {
  const { state, host } = fixture();
  state.afterWrite = () => {
    const json = JSON.parse(state.field.value);
    json.data.extensions.tavern_helper.variables.other = "unsaved";
    state.field.value = JSON.stringify(json);
  };
  await assert.rejects(host.updatePack("start", change));
  assert.equal(JSON.parse(state.field.value).data.extensions.tavern_helper.variables.other, "unsaved");
  assert.equal(state.syncs, 0);
  assert.equal(state.writes.length, 1);
});

test("an ambiguous avatar is rejected before either native opening request", async () => {
  const { state, host } = fixture();
  state.context.characters[0].avatar = state.saved.avatar = "name.png1.png";
  const before = state.current.variables.dp_content;
  await assert.rejects(host.preflightStart(before, change(before)), /文件名/);
  await assert.rejects(host.updatePack("start", change), /文件名/);
  assert.equal(state.reads, 0);
  assert.equal(state.writes.length, 0);
});

test("only tested stable helper builds can synchronize opening changes without a second card edit", () => {
  for (const [minor, first, last] of [
    [8, 14, 19],
    [9, 0, 3],
    [9, 5, 5],
    [10, 0, 0],
    [11, 0, 3],
    [12, 0, 3],
    [13, 0, 1],
  ]) {
    for (let patch = first; patch <= last; patch++) assert.equal(supportsOpeningSync(`4.${minor}.${patch}`), true);
    assert.equal(supportsOpeningSync(`4.${minor}.${last + 1}`), false);
  }
  for (const version of [
    null,
    undefined,
    Promise.resolve("4.13.1"),
    "4.8.13",
    "4.9.4",
    "4.13.1-beta",
    "4.14.0",
    "5.0.0",
    "4.13.1.1",
    "4.10.00",
    "4.13.1\n",
  ])
    assert.equal(supportsOpeningSync(version), false);
});
