import assert from "node:assert/strict";
import test from "node:test";
import { loadClient } from "./load-client.mjs";

const { nativeOpening, supportsOpeningSync } = await loadClient("opening-host");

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
        state.onRead?.();
        return Response.json(state.saved);
      }
      state.writes.push({ path, ...params });
      state.saved.data.extensions.tavern_helper.variables.dp_content.external["cw:mine"] = { text: "new" };
      throw Error("receipt lost");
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
  await host.updatePack("start", change);
  assert.equal(state.writes[0].path, "/api/characters/merge-attributes");
  assert.deepEqual(state.writes[0].avatars, ["a.png"]);
  assert.deepEqual(state.writes[0].data, {
    data: {
      extensions: {
        tavern_helper: {
          variables: { dp_content: { external: { "cw:mine": { text: "new", gone: "__@@UNSET@@__" } } } },
        },
      },
    },
  });
  assert.deepEqual(state.current.variables, { keep: 4, dp_content: change(before) });
  assert.equal(JSON.parse(state.field.value).unrelated, "unsaved editor field");
  assert.deepEqual(JSON.parse(state.field.value).data.extensions.tavern_helper, state.current);
  await host.updatePack("start", change);
  assert.equal(state.writes.length, 1);
  assert.equal(state.syncs, 1);
});

test("switching characters during disk verification stops the opening write", async () => {
  const { state, host } = fixture();
  state.context.characters.push({ ...structuredClone(state.saved), avatar: "b.png" });
  state.onRead = () => (state.context.characterId = 1);
  await assert.rejects(host.updatePack("start", change));
  assert.equal(state.writes.length, 0);
  assert.equal(state.syncs, 0);
});

test("opening sync accepts audited boundaries and rejects the broken release and unknown patches", () => {
  assert.equal(supportsOpeningSync("4.8.13"), false);
  assert.equal(supportsOpeningSync("4.8.14"), true);
  assert.equal(supportsOpeningSync("4.9.4"), false);
  assert.equal(supportsOpeningSync("4.13.1"), true);
  assert.equal(supportsOpeningSync("4.13.2"), false);
});
