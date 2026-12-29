import assert from "node:assert/strict";
import test from "node:test";
import { rawRegex, regex } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

const { canRoundTripCharacterRegex, characterRegexHost, characterRegexRewriteWarning, isTavernHelperVersionAtLeast } =
  await loadClient("regex-host");

test("actual TH legacy scope branch is never selected by the production adapter", async () => {
  let stored = [];
  const get = (options) => {
    const rows = stored.map(regex);
    // Real TH decorates old scope results; modern type results have no scope field.
    return options.scope ? rows.map((row) => ({ ...row, scope: options.scope })) : rows;
  };
  const host = characterRegexHost(
    (options) => {
      assert.deepEqual(options, { type: "character", enable_state: "all" });
      return get(options);
    },
    async (update, options) => {
      assert.deepEqual(options, { type: "character" });
      stored = update(get(options)).map(regex);
    },
  );
  const desired = regex({ id: "uuid", enabled: true, script_name: "R", find_regex: "x", replace_string: "y" });
  await host.updateRegex(() => [desired]);
  assert.deepEqual(host.regex(), [desired]);
  assert.equal(host.regex()[0].scope, undefined);
  assert.equal(get({ scope: "character" })[0].scope, "character");
});

test("raw regex proof accepts TavernHelper >= 4.13.1 and warns without blocking on older versions or non-default fields", () => {
  const visible = regex({
    id: "uuid",
    enabled: true,
    script_name: "R",
    find_regex: "x",
    replace_string: "y",
    source: { user_input: true, reasoning: true },
  });
  const raw = rawRegex(visible);
  const data = { extensions: { regex_scripts: [raw] } };
  const card = { avatar: "card.png", shallow: false, data, json_data: JSON.stringify({ data }) };
  const proof = (cards, version = "4.13.1") =>
    canRoundTripCharacterRegex({ characterId: "0", characters: cards }, "card.png", [visible], version);

  assert.equal(isTavernHelperVersionAtLeast("4.13.1"), true);
  assert.equal(isTavernHelperVersionAtLeast("4.13.2"), true);
  assert.equal(isTavernHelperVersionAtLeast("v4.14.0"), true);
  assert.equal(isTavernHelperVersionAtLeast("5.0.0-beta.1"), true);
  assert.equal(isTavernHelperVersionAtLeast("4.13.1-beta.1"), false);
  assert.equal(isTavernHelperVersionAtLeast("4.13.0"), false);
  assert.equal(isTavernHelperVersionAtLeast("4.9.9"), false);
  assert.equal(isTavernHelperVersionAtLeast(""), false);

  assert.equal(proof([card], "4.13.1"), true);
  assert.equal(proof([card], "4.13.2"), true);
  assert.equal(proof([card], "4.14.0"), true);
  assert.equal(proof([card], "4.13.0"), false);
  assert.equal(proof([card], ""), false);
  assert.equal(proof([{ ...card, shallow: true }]), false);
  assert.equal(proof([card, card]), false);
  assert.equal(proof([{ ...card, avatar: "other.png" }]), false);
  assert.equal(proof([{ ...card, json_data: "invalid json" }]), false);
  const overwritten = { extensions: { regex_scripts: [{ ...raw, substituteRegex: 1 }] } };
  assert.equal(proof([{ ...card, json_data: JSON.stringify({ data: overwritten }) }]), false);

  const warn = (cards, version) =>
    characterRegexRewriteWarning({ characterId: "0", characters: cards }, "card.png", [visible], version);
  assert.equal(warn([card], "4.13.1"), null);
  assert.equal(warn([card], "4.14.0"), null);
  assert.match(warn([card], "4.12.9") ?? "", /低于 4\.13\.1/);
  assert.match(warn([card], undefined) ?? "", /无法确认当前酒馆助手版本/);
  assert.match(warn([card], "dev") ?? "", /无法确认当前酒馆助手版本/);
  assert.match(warn([{ ...card, json_data: JSON.stringify({ data: overwritten }) }], "4.14.0") ?? "", /特殊正则设置/);

  const emptyCard = {
    avatar: "card.png",
    shallow: false,
    data: { extensions: {} },
    json_data: JSON.stringify({ data: { extensions: {} } }),
  };
  assert.equal(
    canRoundTripCharacterRegex({ characterId: "0", characters: [emptyCard] }, "card.png", [], "4.14.0"),
    true,
  );
  assert.equal(
    characterRegexRewriteWarning({ characterId: "0", characters: [emptyCard] }, "card.png", [], "4.14.0"),
    null,
  );
});

function nativeHost(initialVisible, initialRaw) {
  const existing = regex({
    id: "player",
    script_name: "custom",
    enabled: true,
    find_regex: "/a/",
    replace_string: "b",
  });
  const special = { ...rawRegex(existing), substituteRegex: 2, external: { custom: 42 } };
  const data = {
    extensions: { regex_scripts: initialRaw ?? [special] },
    system_prompt: "keep",
    post_history_instructions: "keep-too",
  };
  const state = {
    visible: initialVisible ?? [existing],
    raw: structuredClone(data),
    disk: structuredClone(data),
    writes: [],
    fallback: 0,
    reviews: [],
  };
  const context = () => ({
    characterId: 0,
    characters: [{ avatar: state.avatar ?? "A.png", data: state.raw }],
    getOneCharacter: () => {
      state.refreshes = (state.refreshes ?? 0) + 1;
      throw Error("unnecessary full card reload");
    },
    getRequestHeaders: () => ({ "X-CSRF-Token": "test" }),
    async writeExtensionFieldBulk(avatars, field, rows) {
      state.writes.push({ avatars, field, rows });
      state.raw.extensions.regex_scripts = rows;
      if (!state.drop) state.disk.extensions.regex_scripts = structuredClone(rows);
      await state.afterNativeSave?.();
      if (state.lost) throw Error("receipt lost");
      return { updated: avatars, failed: [], skipped: [] };
    },
  });
  const request = async (path, init) => {
    assert.equal(path, "/api/characters/get");
    assert.equal(init.mode, "same-origin");
    assert.deepEqual(JSON.parse(init.body), { avatar_url: "A.png" });
    return Response.json({ avatar: "A.png", data: state.disk });
  };
  const host = characterRegexHost(
    () => state.visible,
    async () => {
      state.fallback++;
      throw Error("unexpected whole card save");
    },
    {
      context,
      request,
      confirm: async (_subject, diffs) => {
        state.reviews.push(structuredClone(diffs));
        return state.approve ?? true;
      },
    },
  );
  return { host, state, special };
}

test("native preflight verifies the complete planned change without saving or authorizing a later stale write", async () => {
  const { host, state, special } = nativeHost();
  const before = structuredClone(state.visible);
  const after = [{ ...before[0], script_name: "renamed" }];
  await host.preflightRegex(before, after);
  assert.deepEqual(state.disk.extensions.regex_scripts, [special]);
  assert.deepEqual(state.raw.extensions.regex_scripts, [special]);
  state.disk.extensions.regex_scripts[0].external.custom = 15;
  await assert.rejects(host.updateRegex(() => after));
  assert.equal(state.writes.length, 0);
  assert.equal(state.fallback, 0);
});

test("native regex save uses exactly one selected avatar, carries untouched raw options and reconciles a lost receipt", async () => {
  const { host, state, special } = nativeHost();
  const added = regex({
    id: "new",
    script_name: "new",
    find_regex: "/x/g",
    replace_string: "y",
    enabled: true,
    source: { user_input: true },
  });
  state.lost = true;
  await host.updateRegex((current) => [...current, added]);
  assert.deepEqual(state.writes, [{ avatars: ["A.png"], field: "regex_scripts", rows: [special, rawRegex(added)] }]);
  assert.equal(state.fallback, 0);
  assert.equal(state.disk.system_prompt, "keep");
  assert.equal(state.disk.post_history_instructions, "keep-too");
});

test("a dropped disk write cannot be acknowledged or retried as a whole-card save", async () => {
  const { host, state, special } = nativeHost();
  state.drop = true;
  await assert.rejects(host.updateRegex(() => []));
  assert.equal(state.writes.length, 1);
  assert.deepEqual(state.disk.extensions.regex_scripts, [special]);
  assert.equal(state.fallback, 0);
});

test("Workshop does not acknowledge the old target or reload the card after a character switch", async () => {
  const { host, state } = nativeHost();
  state.afterNativeSave = async () => {
    state.avatar = "B.png";
  };
  await assert.rejects(
    host.updateRegex(() => []),
    /角色卡/,
  );
  assert.equal(state.writes.length, 1);
  assert.equal(state.refreshes ?? 0, 0);
});

test("legacy whole-card regex changes stop before overwriting a player prompt", async () => {
  const card = { avatar: "A.png", data: { system_prompt: "keep", post_history_instructions: "" } };
  const writes = [];
  const host = characterRegexHost(
    () => [],
    async (apply) => writes.push(apply([])),
    { context: () => ({ characterId: 0, characters: [card] }), request: () => assert.fail() },
  );
  const desired = [regex({ id: "new", script_name: "R", find_regex: "x" })];
  await assert.rejects(host.preflightRegex([], desired));
  await assert.rejects(async () => host.updateRegex(() => desired));
  assert.deepEqual(writes, []);
});

test("installation preserves raw fields and rejects ambiguous partial removal", async () => {
  const dupRow = regex({
    id: "cw2_proj_dup",
    script_name: "dup",
    enabled: true,
    find_regex: "/d/",
    replace_string: "x",
  });
  const keepRow = regex({
    id: "player-keep",
    script_name: "keep",
    enabled: true,
    find_regex: "/k/",
    replace_string: "y",
  });
  const missingIdRow = regex({
    id: "",
    script_name: "no-id",
    enabled: true,
    find_regex: "/m/",
    replace_string: "z",
  });
  const rawDup = rawRegex(dupRow);
  const rawKeep = { ...rawRegex(keepRow), substituteRegex: 2, customField: "preserve" };
  const rawMissing = rawRegex(missingIdRow);
  const { host, state } = nativeHost(
    [dupRow, structuredClone(dupRow), keepRow, missingIdRow],
    [rawDup, structuredClone(rawDup), rawKeep, rawMissing],
  );

  // Partial removal of duplicate ID is still rejected as ambiguous.
  await assert.rejects(host.preflightRegex(state.visible, [dupRow, keepRow, missingIdRow]), /正则编号缺失[、或]重复/);
  // Removing a missing-ID row is still rejected as ambiguous.
  await assert.rejects(
    host.preflightRegex(state.visible, [dupRow, structuredClone(dupRow), keepRow]),
    /正则编号缺失[、或]重复/,
  );

  // Removing ALL copies of a duplicated target ID and adding a new rule with substituteRegex=1 succeeds.
  const added = {
    ...regex({
      id: "cw2_proj_fresh",
      script_name: "[工坊][测试]新规则",
      enabled: true,
      find_regex: "/{{user}}/",
      replace_string: "ok",
    }),
    substitute_regex: 1,
  };
  await host.updateRegex(() => [keepRow, missingIdRow, added]);
  assert.equal(state.refreshes ?? 0, 0, "Workshop must not reload the entire card after native save");
  assert.equal(state.fallback, 0);
  assert.deepEqual(
    state.writes.map(({ avatars, field }) => ({ avatars, field })),
    [{ avatars: ["A.png"], field: "regex_scripts" }],
  );
  assert.equal(state.disk.extensions.regex_scripts.length, 3);
  assert.deepEqual(state.disk.extensions.regex_scripts[0], rawKeep);
  assert.deepEqual(state.disk.extensions.regex_scripts[1], rawMissing);
  assert.equal(state.disk.extensions.regex_scripts[2].id, "cw2_proj_fresh");
  assert.equal(state.disk.extensions.regex_scripts[2].substituteRegex, 1);
});

test("scoped native write preserves current non-selected enabled bit only after explicit final-value review", async () => {
  const { host, state } = nativeHost();
  const before = structuredClone(state.visible),
    after = [{ ...before[0], replace_string: "new" }];
  const token = await host.preflightScopedRegex(before, after);
  state.raw.extensions.regex_scripts[0].disabled = true;
  state.visible[0].enabled = false;
  await host.applyScopedRegex(before, after, token);
  assert.equal(state.reviews.length, 1);
  assert.ok(
    state.reviews[0].some(
      (d) =>
        d.field === "规则状态" &&
        d.display?.current === "已停用" &&
        d.display?.saved === "已启用" &&
        d.display?.result === "已停用" &&
        d.current === true &&
        d.saved === false &&
        d.result === true,
    ),
  );
  assert.equal(state.disk.extensions.regex_scripts[0].disabled, true);
  assert.equal(state.disk.extensions.regex_scripts[0].replaceString, "new");
  assert.equal(state.writes.length, 1);
});

test("scope writer cannot reuse older consent after actual review evidence changes, or retry lost acknowledgements", async () => {
  const { host, state } = nativeHost();
  const b = structuredClone(state.visible),
    a = [{ ...b[0], replace_string: "new" }];
  state.raw.extensions.regex_scripts[0].replaceString = "first unsaved edit";
  const token = await host.preflightScopedRegex(b, a);
  state.raw.extensions.regex_scripts[0].replaceString = "second unsaved edit";
  state.approve = false;
  await assert.rejects(host.applyScopedRegex(b, a, token), /取消正则/);
  assert.equal(state.writes.length, 0);
  assert.equal(state.reviews.length, 2);
  state.approve = true;
  state.lost = true;
  await host.applyScopedRegex(b, a, token);
  assert.equal(state.writes.length, 1);
  assert.equal(state.disk.extensions.regex_scripts[0].replaceString, "new");
});

test("scoped native dropped write never returns a successful receipt or replays the array replacement", async () => {
  const { host, state } = nativeHost();
  const b = structuredClone(state.visible),
    a = [{ ...b[0], replace_string: "new" }];
  const token = await host.preflightScopedRegex(b, a);
  state.drop = true;
  await assert.rejects(host.applyScopedRegex(b, a, token), /保存结果/);
  assert.equal(state.writes.length, 1);
  assert.equal(state.fallback, 0);
  assert.equal(state.disk.extensions.regex_scripts[0].replaceString, "b");
});

test("new duplicate selected rule or a disk-only colliding new ID blocks before native array write", async () => {
  for (const duplicate of [true, false]) {
    const { host, state, special } = nativeHost();
    const b = structuredClone(state.visible);
    const a = duplicate ? [{ ...b[0], replace_string: "new" }] : [...b, { ...b[0], id: "new" }];
    const token = await host.preflightScopedRegex(b, a);
    state.disk.extensions.regex_scripts.push({ ...special, id: duplicate ? "player" : "new" });
    await assert.rejects(host.applyScopedRegex(b, a, token), /编号缺失、重复或所选规则归属/);
    assert.equal(state.writes.length, 0);
  }
});

test("a selected id reassigned to a differently named rule after review is not silently modified", async () => {
  const { host, state } = nativeHost();
  const before = structuredClone(state.visible),
    after = [{ ...before[0], enabled: false }];
  const token = await host.preflightScopedRegex(before, after);
  state.raw.extensions.regex_scripts[0].scriptName = "foreign rule";
  state.disk.extensions.regex_scripts[0].scriptName = "foreign rule";
  await assert.rejects(host.applyScopedRegex(before, after, token), /所选规则归属已改变/);
  assert.equal(state.writes.length, 0);
});

test("strict existing native caller retains exact list ordering and complete preflight disk proof after sharing row planner", async () => {
  const { host, state, special } = nativeHost();
  const second = regex({ id: "other", script_name: "其他", enabled: true, find_regex: "q", replace_string: "old" });
  state.visible.push(second);
  state.raw.extensions.regex_scripts.push(rawRegex(second));
  state.disk.extensions.regex_scripts.push(rawRegex(second));
  const before = structuredClone(state.visible);
  const after = [{ ...second, replace_string: "new" }, before[0]];
  await host.preflightRegex(before, after);
  assert.equal(state.writes.length, 0);
  state.disk.extensions.regex_scripts[0].external.custom = 99;
  await assert.rejects(host.preflightRegex(before, after), /已保存的正则已改变/);
  state.disk.extensions.regex_scripts[0].external.custom = 42;
  await host.updateRegex(() => after);
  assert.deepEqual(
    state.disk.extensions.regex_scripts.map((r) => r.id),
    ["other", "player"],
  );
  assert.equal(state.disk.extensions.regex_scripts[0].replaceString, "new");
  assert.deepEqual(state.disk.extensions.regex_scripts[1], special);
});

test("legacy absent disabled means enabled and absent raw macro means default; verified no-op does not touch unrelated dirty rules", async () => {
  const { host, state } = nativeHost();
  delete state.raw.extensions.regex_scripts[0].disabled;
  delete state.disk.extensions.regex_scripts[0].disabled;
  delete state.raw.extensions.regex_scripts[0].substituteRegex;
  delete state.disk.extensions.regex_scripts[0].substituteRegex;
  const other = regex({ id: "other", script_name: "无关", enabled: true, find_regex: "q", replace_string: "saved" });
  state.visible.push(other);
  state.raw.extensions.regex_scripts.push({ ...rawRegex(other), replaceString: "dirty" });
  state.disk.extensions.regex_scripts.push(rawRegex(other));
  state.visible[1].replace_string = "dirty";
  const before = structuredClone(state.visible),
    after = [{ ...before[0], substitute_regex: 0 }, before[1]];
  const force = { enabledIds: ["player"], substituteIds: ["player"] };
  const token = await host.preflightScopedRegex(before, after, force);
  await host.applyScopedRegex(before, after, token, undefined, force);
  assert.equal(state.writes.length, 0);
  assert.equal(state.reviews.length, 0);
  assert.equal(Object.hasOwn(state.disk.extensions.regex_scripts[0], "disabled"), false);
  assert.equal(Object.hasOwn(state.disk.extensions.regex_scripts[0], "substituteRegex"), false);
  assert.equal(state.raw.extensions.regex_scripts[1].replaceString, "dirty");
});
