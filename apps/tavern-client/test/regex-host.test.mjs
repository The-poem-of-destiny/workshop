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

function nativeHost() {
  const existing = regex({
    id: "player",
    script_name: "custom",
    enabled: true,
    find_regex: "/a/",
    replace_string: "b",
  });
  const special = { ...rawRegex(existing), substituteRegex: 2, external: { custom: 42 } };
  const data = {
    extensions: { regex_scripts: [special] },
    system_prompt: "keep",
    post_history_instructions: "keep-too",
  };
  const state = {
    visible: [existing],
    raw: structuredClone(data),
    disk: structuredClone(data),
    writes: [],
    fallback: 0,
  };
  const context = () => ({
    characterId: 0,
    characters: [{ avatar: "A.png", data: state.raw }],
    getRequestHeaders: () => ({ "X-CSRF-Token": "test" }),
    async writeExtensionFieldBulk(avatars, field, rows) {
      state.writes.push({ avatars, field, rows });
      state.raw.extensions.regex_scripts = rows;
      if (!state.drop) state.disk.extensions.regex_scripts = structuredClone(rows);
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
    { context, request },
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
