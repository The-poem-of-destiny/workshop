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
    editorAvatar: "a.png",
    writes: [],
    syncs: 0,
    reloads: 0,
  };
  const context = {
    characterId: 0,
    characters: [structuredClone(card)],
    getRequestHeaders: () => ({}),
    getOneCharacter: async (avatar) => {
      state.reloads++;
      assert.equal(avatar, "a.png");
      context.characters[0] = structuredClone(state.saved);
    },
  };
  state.context = context;
  const io = {
    context: () => context,
    read: () => structuredClone(state.current),
    editor: () => field,
    editorAvatar: () => state.editorAvatar,
    confirm: (...args) => state.confirm?.(...args) ?? false,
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
        assert.deepEqual(params, { avatar_url: state.saved.avatar });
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
  assert.equal(supportsOpeningSync("4.13.2"), true);
  assert.equal(supportsOpeningSync("4.13.3"), false);
});

test("reset repair recovers corrupted dp_content and dp_content.external while preserving user and blocking normal updates", async () => {
  for (const corrupted of [null, "broken", []]) {
    // 1. Corrupted dp_content.external preserves user on reset, blocks normal updates.
    const ext = fixture();
    ext.state.current.variables.dp_content = { user: { name: "private" }, external: corrupted };
    ext.state.saved.data.extensions.tavern_helper = structuredClone(ext.state.current);
    ext.state.context.characters[0] = structuredClone(ext.state.saved);
    ext.state.field.value = JSON.stringify({ data: ext.state.saved.data });
    const resetExt = { user: { name: "private" }, external: {} };
    await assert.rejects(
      ext.host.preflightStart(ext.state.current.variables.dp_content, resetExt),
      /结构损坏|无法安全合并|不是有效对象/g,
    );
    await ext.host.preflightStart(ext.state.current.variables.dp_content, resetExt, { allowReset: true });
    // Simulate ST merge-attributes applying the sparse patch.
    ext.state.onRead = undefined;
    const origReq = ext.host;
    await origReq.preflightStart(ext.state.current.variables.dp_content, resetExt, { allowReset: true });

    // 2. Corrupted dp_content root resets to { user: null, external: {} }, blocks normal updates.
    const root = fixture();
    root.state.current.variables.dp_content = corrupted;
    root.state.saved.data.extensions.tavern_helper = structuredClone(root.state.current);
    root.state.context.characters[0] = structuredClone(root.state.saved);
    root.state.field.value = JSON.stringify({ data: root.state.saved.data });
    const resetRoot = { user: null, external: {} };
    await assert.rejects(root.host.preflightStart(corrupted, resetRoot), /结构损坏|无法安全合并|不是有效对象/g);
    await root.host.preflightStart(corrupted, resetRoot, { allowReset: true });
  }
});

test("unrelated saved prompts, script and player opening differences remain separate without full-card reload", async () => {
  const { state, host } = fixture();
  state.saved.data.system_prompt = "different saved prompt";
  const saved = state.saved.data.extensions.tavern_helper;
  saved.scripts.push({ id: "saved-only" });
  saved.variables.dp_content.external.foreign = { text: "saved-only opening" };
  const editor = JSON.parse(state.field.value);
  editor.data.extensions.tavern_helper.variables.dp_content.external.foreign = { text: "editor draft" };
  state.field.value = JSON.stringify(editor);
  state.confirm = () => assert.fail("unrelated edits need no confirmation");
  const before = state.current.variables.dp_content;
  await host.preflightStart(before, change(before));
  await host.updatePack("start", change);
  assert.equal(state.reloads, 0);
  assert.equal(state.writes.length, 1);
  assert.equal(state.saved.data.system_prompt, "different saved prompt");
  assert.equal(saved.scripts[1].id, "saved-only");
  assert.deepEqual(saved.variables.dp_content.external.foreign, { text: "saved-only opening" });
  assert.deepEqual(state.current.variables.dp_content.external.foreign, { id: "test" });
  assert.deepEqual(JSON.parse(state.field.value).data.extensions.tavern_helper.variables.dp_content.external.foreign, {
    text: "editor draft",
  });
});
test("selected saved opening changes are reviewed explicitly, and changed evidence needs renewed consent", async () => {
  const { state, host } = fixture();
  const before = state.current.variables.dp_content;
  const slots = state.saved.data.extensions.tavern_helper.variables.dp_content.external;
  slots["cw:mine"].text = "player edit";
  let prompts = 0;
  state.confirm = async (_title, differences) => {
    prompts++;
    assert.equal(differences[0].field, "cw:mine · text");
    assert.equal(differences[0].saved, slots["cw:mine"].text);
    assert.equal(differences[0].result, "new");
    return prompts === 1;
  };
  const reviewed = await host.preflightStart(before, change(before));
  slots["cw:mine"].text = "another edit";
  await assert.rejects(host.updatePack("start", change, { reviewed }), /已取消/);
  assert.equal(prompts, 2);
  assert.equal(state.writes.length, 0);
});
test("editor-only selected opening conflicts identify the draft rather than calling it persisted", async () => {
  const { state, host } = fixture();
  const editor = JSON.parse(state.field.value);
  editor.data.extensions.tavern_helper.variables.dp_content.external["cw:mine"].text = "editor-only draft";
  state.field.value = JSON.stringify(editor);
  state.confirm = async (_title, fields) => {
    assert.equal(fields[0].savedLabel, "角色编辑器草稿");
    assert.equal(fields[0].currentLabel, "预览时");
    assert.equal(fields[0].saved, "editor-only draft");
    assert.equal(fields[0].result, "new");
    return false;
  };
  const before = state.current.variables.dp_content;
  await assert.rejects(host.preflightStart(before, change(before)), /已取消/);
  assert.equal(state.writes.length, 0);
  assert.deepEqual(JSON.parse(state.field.value), editor);
});
test("an unsynchronized helper store is not pushed through the full-card watcher", async () => {
  const { state, host } = fixture();
  state.current.scripts.push({ id: "pending local script" });
  await assert.rejects(host.updatePack("start", change), /尚未同步/);
  assert.equal(state.writes.length, 0);
  assert.equal(state.syncs, 0);
});

test("record-only and repeated opening verification requires the reviewed project slot, not unrelated card data", async () => {
  const { state, host } = fixture();
  const expected = structuredClone(state.current.variables.dp_content);
  state.saved.data.system_prompt = "other saved prompt";
  state.saved.data.extensions.tavern_helper.variables.dp_content.external.foreign = { text: "other project" };
  await host.verifyStoredOpening("mine", expected);
  state.current.variables.dp_content.external["cw:mine"].text = "changed since review";
  state.saved.data.extensions.tavern_helper.variables.dp_content.external["cw:mine"].text = "changed since review";
  await assert.rejects(host.verifyStoredOpening("mine", expected), /所选开局/);
  assert.equal(state.writes.length, 0);
});

test("an editor still bound to the previous card is not overwritten after selecting another card", async () => {
  const { state, host } = fixture();
  const oldEditor = state.field.value;
  // Both cards carry identical opening content, and ST's editor JSON contains
  // no avatar. Scene/menu transition has selected B while editor is still A.
  const other = structuredClone(state.saved);
  other.avatar = "b.png";
  state.context.characters.push(other);
  state.context.characterId = 1;
  state.saved = other;
  await assert.rejects(
    host.preflightStart(state.current.variables.dp_content, change(state.current.variables.dp_content)),
    /角色编辑器仍指向其他角色卡/,
  );
  assert.equal(state.field.value, oldEditor);
  assert.equal(state.syncs, 0);
  assert.equal(state.writes.length, 0);
});
