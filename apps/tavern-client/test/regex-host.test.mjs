import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { rawRegex, regex } from "./host-fixture.mjs";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-regex-host-"));
const outfile = path.join(dir, "host.mjs");
await build({
  entryPoints: [path.resolve("src/regex-host.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  outfile,
  logLevel: "silent",
});
const { canRoundTripCharacterRegex, characterRegexHost, characterRegexRewriteWarning, isTavernHelperVersionAtLeast } =
  await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));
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
  await host.preflightRegex([], [desired]);
  assert.deepEqual(stored, []);
  await assert.rejects(host.preflightRegex([desired], []));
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
    avatar: "A.png",
    visible: [existing],
    raw: structuredClone(data),
    disk: structuredClone(data),
    requests: [],
    writes: [],
    fallback: 0,
  };
  const context = () => ({
    characterId: 0,
    characters: [{ avatar: state.avatar, data: state.raw }],
    getRequestHeaders: () => ({ "X-CSRF-Token": "test" }),
    async writeExtensionFieldBulk(avatars, field, rows) {
      state.writes.push({ avatars, field, rows });
      state.raw.extensions.regex_scripts = rows;
      if (!state.drop) state.disk.extensions.regex_scripts = rows;
      if (state.lost) throw Error("receipt lost");
      return { updated: avatars, failed: [], skipped: [] };
    },
  });
  const request = async (path, init) => {
    assert.equal(path, "/api/characters/get");
    assert.equal(init.mode, "same-origin");
    assert.deepEqual(JSON.parse(init.body), { avatar_url: "A.png" });
    state.requests.push(path);
    state.onRead?.();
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
  assert.equal(state.requests.length, 1);
  assert.deepEqual(state.disk.extensions.regex_scripts, [special]);
  assert.deepEqual(state.raw.extensions.regex_scripts, [special]);
  state.disk.extensions.regex_scripts[0].external.custom = 15;
  await assert.rejects(host.updateRegex(() => after));
  assert.equal(state.writes.length, 0);
  assert.equal(state.fallback, 0);
});

test("native preflight rejects changed rules, card switches, stale disk and ambiguous IDs with zero writes", async () => {
  for (const fault of ["visible", "switch", "stale", "duplicate", "empty"]) {
    const { host, state } = nativeHost();
    const before = structuredClone(state.visible);
    const after = [{ ...before[0], script_name: "renamed" }];
    if (fault === "visible")
      state.onRead = () => {
        state.visible[0].enabled = false;
      };
    if (fault === "switch")
      state.onRead = () => {
        state.avatar = "B.png";
      };
    if (fault === "stale") state.disk.extensions.regex_scripts[0].external.custom = 15;
    if (fault === "duplicate") after.push(before[0]);
    if (fault === "empty") state.avatar = "";
    await assert.rejects(host.preflightRegex(before, after), fault);
    assert.equal(state.writes.length, 0, fault);
    assert.equal(state.fallback, 0, fault);
  }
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
  assert.equal(state.requests.length, 2);
  assert.equal(state.fallback, 0);
  assert.equal(state.disk.system_prompt, "keep");
  assert.equal(state.disk.post_history_instructions, "keep-too");
});
test("renaming an existing rule preserves hidden settings and the original representation of unchanged fields", async () => {
  const { host, state } = nativeHost();
  for (const data of [state.raw, state.disk]) {
    const [row] = data.extensions.regex_scripts;
    row.placement = [6, 1, 99];
    delete row.minDepth;
  }
  state.visible[0].source = { ...state.visible[0].source, user_input: true, reasoning: true };
  const expected = { ...structuredClone(state.disk.extensions.regex_scripts[0]), scriptName: "renamed" };
  await host.updateRegex(([row]) => [{ ...row, script_name: "renamed" }]);
  assert.deepEqual(state.disk.extensions.regex_scripts, [expected]);
  assert.deepEqual(state.raw.extensions.regex_scripts, [expected]);
});

test("unrelated duplicate IDs stay untouched and an ambiguous rename cannot transfer private fields", async () => {
  const { host, state, special } = nativeHost();
  const duplicate = { ...special, external: { custom: 21 } };
  state.visible.push(structuredClone(state.visible[0]));
  for (const data of [state.raw, state.disk]) data.extensions.regex_scripts.push(structuredClone(duplicate));
  await assert.rejects(host.updateRegex(([a, b]) => [a, { ...b, script_name: "renamed" }]));
  await assert.rejects(host.updateRegex(([a]) => [a]));
  assert.equal(state.writes.length, 0);
  const added = { ...state.visible[0], id: "new" };
  await host.updateRegex((rows) => [added, ...rows]);
  assert.deepEqual(state.disk.extensions.regex_scripts, [rawRegex(added), special, duplicate]);
});

test("native read-back verifies the original intent even when the host mutates the submitted rows", async () => {
  const { host, state } = nativeHost();
  state.onRead = () => {
    if (state.writes.length) delete state.raw.extensions.regex_scripts[0].external;
  };
  await assert.rejects(host.updateRegex(([row]) => [{ ...row, script_name: "renamed" }]));
  assert.equal(state.writes.length, 1);
  assert.equal(state.fallback, 0);
});

test("a false successful native regex response, stale disk or switched card cannot trigger a whole-card retry", async () => {
  for (const fault of ["drop", "stale", "switch", "empty"]) {
    const { host, state } = nativeHost();
    if (fault === "drop") state.drop = true;
    if (fault === "stale") state.disk.extensions.regex_scripts[0].external.custom = 15;
    if (fault === "switch")
      state.onRead = () => {
        state.avatar = "B.png";
      };
    if (fault === "empty") state.avatar = "";
    await assert.rejects(host.updateRegex(() => []));
    assert.equal(state.writes.length, fault === "drop" ? 1 : 0);
    assert.equal(state.fallback, 0);
  }
});

test("non-round-tripping character filenames never reach native regex or whole-card writes", async () => {
  for (const avatar of ["name.png1.png", "name.PNG", "folder/name.png"]) {
    const { state, host } = nativeHost();
    state.avatar = avatar;
    await assert.rejects(host.preflightRegex(state.visible, []), /文件名/);
    await assert.rejects(
      host.updateRegex(() => []),
      /文件名/,
    );
    assert.deepEqual(state.requests, []);
    assert.deepEqual(state.writes, []);
    assert.equal(state.fallback, 0);
  }
});

test("a legacy whole-card regex save never discards prompts or falls back after native capability loss", async () => {
  let writes = 0;
  const blank = { system_prompt: "", post_history_instructions: "" };
  const card = { avatar: "A.png", data: { ...blank } };
  const context = { characterId: 0, characters: [card] };
  const host = characterRegexHost(
    () => [],
    async () => {
      writes++;
    },
    { context: () => context, request: () => assert.fail() },
  );
  const desired = [regex({ id: "new", script_name: "R", find_regex: "x" })];
  await host.preflightRegex([], desired);
  for (const data of [
    { ...blank, system_prompt: "keep" },
    { ...blank, post_history_instructions: "keep" },
    {},
    undefined,
  ]) {
    card.data = data;
    await host.preflightRegex([], []);
    await assert.rejects(host.preflightRegex([], desired), /提示词/);
    await assert.rejects(async () => host.updateRegex(() => desired), /提示词/);
  }
  card.data = { ...blank };
  card.shallow = true;
  await assert.rejects(host.preflightRegex([], desired), /提示词/);
  assert.equal(writes, 0);
  card.shallow = false;
  await host.updateRegex(() => desired);
  assert.equal(writes, 1);
});

test("native source edits preserve placement flags the helper cannot represent", async () => {
  const { host, state, special } = nativeHost();
  for (const data of [state.raw, state.disk]) data.extensions.regex_scripts[0].placement = [99, 1, 77];
  state.visible[0].source.user_input = true;
  await host.updateRegex(([row]) => [{ ...row, source: { ...row.source, user_input: false, ai_output: true } }]);
  const [saved] = state.disk.extensions.regex_scripts;
  assert.deepEqual(saved.placement, [99, 77, 2]);
  assert.equal(saved.substituteRegex, special.substituteRegex);
  assert.deepEqual(saved.external, special.external);
});

test("legacy writes protect retained raw options without blocking an explicit removal or harmless defaults", async () => {
  const row = regex({
    id: "existing",
    enabled: true,
    script_name: "player",
    find_regex: "foo",
    replace_string: "x",
    source: { user_input: true, reasoning: true },
  });
  const fresh = { ...row, id: "added" };
  const raw = rawRegex(row);
  const data = { system_prompt: "", post_history_instructions: "", extensions: { regex_scripts: [raw] } };
  const context = { characterId: 0, characters: [{ avatar: "A.png", data }] };
  let writes = 0;
  const host = characterRegexHost(
    () => [row],
    async (apply) => {
      apply([row]);
      writes++;
    },
    { context: () => context, request: () => assert.fail() },
  );
  for (const extra of [{ substituteRegex: 2 }, { custom: { keep: true } }, { placement: [1, 6, 89] }]) {
    data.extensions.regex_scripts = [{ ...raw, ...extra }];
    await host.preflightRegex([row], [row]);
    await assert.rejects(host.preflightRegex([row], [row, fresh]), /高级/);
    await assert.rejects(async () => host.updateRegex((rows) => [...rows, fresh]), /高级/);
    await host.preflightRegex([row], []);
  }
  assert.equal(writes, 0);
  const simple = { ...raw, placement: [6, 1] };
  delete simple.minDepth;
  data.extensions.regex_scripts = [simple];
  await host.preflightRegex([row], [row, fresh]);
  data.extensions.regex_scripts[0].substituteRegex = 1;
  await assert.rejects(async () => host.updateRegex((rows) => [...rows, fresh]), /高级/);
  assert.equal(writes, 0);
  await host.updateRegex(() => []);
  assert.equal(writes, 1);
});
