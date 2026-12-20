import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { parse as parseYaml } from "yaml";
import { worldbook as persistBook, regex as persistRegex, rawRegex } from "./host-fixture.mjs";

const dir = await mkdtemp(path.join(os.tmpdir(), "cw-install-"));
const outfile = path.join(dir, "install.mjs");
await build({
  stdin: {
    contents:
      'export { createInstallManager } from "./src/install.ts"; export { characterRegexRewriteWarning } from "./src/regex-host.ts";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  outfile,
  logLevel: "silent",
});
const { createInstallManager, characterRegexRewriteWarning } = await import(pathToFileURL(outfile).href);
after(() => rm(dir, { recursive: true, force: true }));
const clone = (value) => structuredClone(value);
const registryName = "[工坊]创意工坊项目注册表";
const entries = (book) => book.filter((row) => row.name !== registryName && row.name !== "[WS]创意工坊项目注册表");
const contentBody = (row) =>
  row.content.replace(/\n?<%#([\s\S]*?)%>/g, (block, body) => {
    try {
      return parseYaml(body)?.workshop_entry ? "" : block;
    } catch {
      return block;
    }
  });
const yamlBlocks = (row) =>
  [...row.content.matchAll(/<%#([\s\S]*?)%>/g)]
    .map((match) => {
      try {
        return parseYaml(match[1]);
      } catch {
        return null;
      }
    })
    .filter((value) => value && typeof value === "object");
const namespace = (row, key) => yamlBlocks(row).find((value) => Object.hasOwn(value, key))?.[key];
function harness(options, shared, withInstallLock, manualBinding = false) {
  const state = shared ?? {
    books: { A: [], B: [] },
    regex: [],
    rawRegex: undefined,
    helperVersion: "4.13.1",
    failRegex: false,
    failPacks: false,
    beforeRegexUpdate: null,
    wrapRegexRejection: false,
    packs: { start: null },
    records: {},
    character: "avatar.png",
    bindings: { primary: "A", additional: [] },
    writes: 0,
    characterWrites: 0,
    fail: null,
    beforeUpdate: null,
    failFinalSave: false,
    failPendingSave: false,
    beforeRead: null,
    nextId: 0,
  };
  const manager = createInstallManager(
    {
      character: () => state.character,
      names: () => Object.keys(state.books),
      bindings: () => clone(state.bindings),
      async book(name) {
        await state.beforeRead?.(name);
        if (state.fail === name) throw new Error("read failed");
        return clone(state.books[name].map(persistBook));
      },
      regex: () => {
        state.beforeRegexRead?.();
        if (state.failRegex) throw new Error("regex read failed");
        return clone(state.regex.map(persistRegex));
      },
      regexRewriteWarning(character, rows) {
        const rawScripts = state.rawRegex === undefined ? rows.map(rawRegex) : state.rawRegex;
        return characterRegexRewriteWarning(
          {
            characterId: 0,
            characters: [{ avatar: state.character, data: { extensions: { regex_scripts: rawScripts } } }],
          },
          character,
          rows,
          state.helperVersion,
        );
      },
      packs: () => {
        if (state.failPacks) throw new Error("packs read failed");
        return clone(state.packs);
      },
      records: () => clone(state.records),
      globalRegexIds: () => state.globalIds ?? [],
      uuid: () => (state.realUuid ? crypto.randomUUID() : `id-${++state.nextId}`),
      withInstallLock,
      async updateBook(name, update) {
        state.beforeUpdate?.();
        const next = update(clone(state.books[name].map(persistBook)));
        state.writes++;
        state.books[name] = clone(next.map(persistBook));
        state.afterBookUpdate?.(name);
      },
      verifyBookSave: async (name) => state.verifyBookSave?.(name) ?? true,
      preflightStart: async (before, after) => state.preflightStart?.(before, after),
      preflightRegex: async (before, after) => state.preflightRegex?.(before, after),
      async updateRegex(update) {
        state.beforeRegexUpdate?.();
        state.characterWrites++;
        let next;
        try {
          next = update(clone(state.regex.map(persistRegex)));
        } catch (error) {
          if (state.wrapRegexRejection) throw new Error("宿主包装了正则错误", { cause: error });
          throw error;
        }
        state.writes++;
        state.regex = clone(next.map(persistRegex));
        if (state.rawRegex) state.rawRegex = state.regex.map(rawRegex);
      },
      async updatePack(kind, update) {
        state.characterWrites++;
        state.beforeUpdate?.();
        const next = update(clone(state.packs[kind] ?? null));
        state.writes++;
        state.packs[kind] = clone(next);
      },
      ...(state.noOpeningWriter ? { updatePack: undefined } : {}),
      async createBook(name) {
        if (state.createOverride) return state.createOverride(name);
        state.writes++;
        state.books[name] = [];
      },
      async bind(name) {
        if (state.bindOverride) return state.bindOverride(name);
        state.writes++;
        state.bindings.additional.push(name);
      },
      ...(manualBinding ? { bind: undefined } : {}),
      async saveRecords(update) {
        const records = update(clone(state.records));
        if (state.failPendingSave) throw new Error("quota exceeded");
        if (state.failFinalSave && Object.values(records).some((record) => !record.pending))
          throw new Error("save interrupted");
        state.writes++;
        state.records = clone(records);
        state.afterSave?.();
      },
    },
    options,
  );
  return { state, manager };
}
const files = (text) => ({
  worldbook: JSON.stringify({ entries: [{ uid: 1, name: "[工坊][DLC][其他][未命名项目]Entry", content: text }] }),
  regex: JSON.stringify([{ id: "r", scriptName: "R", findRegex: "a", replaceString: text }]),
});
async function install(h, target, version = "1") {
  const p = await h.manager.preview({
    action: "install",
    project: { id: "p", version },
    files: files(version),
    targetWorldbook: target,
  });
  await h.manager.confirm(p.previewId);
  return p.instanceId;
}
test("a single regex with extra container fields updates the installed rule", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const rule = { scriptName: "Updated", findRegex: "/new/g", replaceString: "", scripts: [], entries: [] };
  const preview = await h.manager.preview({
    action: "update",
    instanceId,
    project: { id: "p", version: "2" },
    files: { ...files("2"), regex: JSON.stringify(rule) },
  });
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(
    h.state.regex.map(({ script_name, find_regex, replace_string }) => [script_name, find_regex, replace_string]),
    [["Updated", "/new/g", ""]],
  );
});

test("an empty or partially invalid regex file blocks the entire update before confirmation", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const { writes, regex: previous } = clone(h.state);
  const rule = { scriptName: "R", replaceString: "new" };
  for (const regex of [
    undefined,
    "",
    "{",
    "null",
    "[]",
    '{"scripts":[]}',
    JSON.stringify({ scriptName: "R", replace_string: "unchecked" }),
    JSON.stringify([rule, null]),
    JSON.stringify({ scripts: [rule, {}] }),
  ]) {
    await assert.rejects(
      h.manager.preview({
        action: "update",
        instanceId,
        project: { id: "p", version: "2" },
        files: { ...files("2"), regex },
      }),
      /正则/,
      regex,
    );
  }
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.regex, previous);
});

test("a second tab confirms only after the first finishes and rejects its stale preview", async () => {
  let tail = Promise.resolve();
  const withInstallLock = (operation) => {
    const turn = tail.then(operation);
    tail = turn.catch(() => {});
    return turn;
  };
  const first = harness(undefined, undefined, withInstallLock);
  const second = harness(undefined, first.state, withInstallLock);
  const intent = (id) => ({
    action: "install",
    project: { id, version: "1" },
    files: files(id),
    targetWorldbook: "A",
  });
  const a = await first.manager.preview(intent("one"));
  const b = await second.manager.preview(intent("two"));
  const reading = Promise.withResolvers();
  const finishRead = Promise.withResolvers();
  let reads = 0;
  first.state.beforeRead = async () => {
    if (++reads === 1) {
      reading.resolve();
      await finishRead.promise;
    }
  };
  const firstConfirm = first.manager.confirm(a.previewId);
  await reading.promise;
  const secondConfirm = second.manager.confirm(b.previewId);
  const stale = assert.rejects(secondConfirm, /预览后内容或角色状态已改变/);
  try {
    await Promise.resolve();
    assert.equal(reads, 1, "second tab captured state while first tab held the mutation lock");
    assert.equal(first.state.writes, 0);
  } finally {
    finishRead.resolve();
  }
  await firstConfirm;
  await stale;
  assert.deepEqual(Object.keys(first.state.records), [a.instanceId]);
  const next = await second.manager.preview(intent("two"));
  await second.manager.confirm(next.previewId);
  assert.deepEqual(Object.keys(first.state.records).sort(), [a.instanceId, next.instanceId].sort());
});

test("a mixed install does not touch the host after its pending record fails", async () => {
  const h = harness();
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: files("entry"),
    targetWorldbook: "A",
  });
  h.state.failPendingSave = true;
  await assert.rejects(h.manager.confirm(preview.previewId), {
    writeOutcome: "content_not_written",
    message: /quota exceeded/,
  });
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.state.books.A, []);
  assert.deepEqual(h.state.records, {});
});

test("switching cards during pending save never creates a book or writes records on the next card", async () => {
  const h = harness();
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { worldbook: files("story").worldbook },
    targetWorldbook: "New",
    createWorldbook: true,
    bindWorldbook: true,
  });
  h.state.afterSave = () => {
    h.state.character = "next.png";
  };
  await assert.rejects(h.manager.confirm(preview.previewId), { writeOutcome: "content_not_written" });
  assert.equal(h.state.books.New, undefined);
  assert.equal(h.state.writes, 1);
  assert.deepEqual(h.state.bindings.additional, []);
});
test("new worldbook previews reject host filename changes and count the UTF-8 .json suffix", async () => {
  const h = harness();
  const preview = (targetWorldbook, createWorldbook = true) =>
    h.manager.preview({
      action: "install",
      project: { id: "p", version: "1" },
      files: { worldbook: files("story").worldbook },
      targetWorldbook,
      createWorldbook,
    });
  for (const ch of '/\\?:<>*|"\0\u001f\u0080\u009f') {
    await assert.rejects(preview("a" + ch + "b"), /新建世界书名称/);
  }
  for (const name of ["con", "PrN.txt", "AuX", "nul", "COM0", "lpt9.old"]) {
    await assert.rejects(preview(name), /保留/);
  }
  const limit = "书".repeat(82) + "📚";
  await assert.rejects(preview(limit + "a"), /255/);
  await preview(limit);
  await preview("COM10：故事？");
  h.state.books["旧:书"] = [];
  await preview("旧:书", false);
  assert.equal(h.state.writes, 0);
});

test("a declined creation cannot turn a new-book install into an edit of another empty book", async () => {
  const h = harness();
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { worldbook: files("story").worldbook },
    targetWorldbook: "New",
    createWorldbook: true,
  });
  h.state.createOverride = (name) => {
    h.state.books[name] = [];
    return false;
  };
  await assert.rejects(h.manager.confirm(preview.previewId));
  assert.deepEqual(h.state.books.New, []);
});
test("installation preserves legacy roles and keyword strategies alongside native TavernHelper entries", async () => {
  const h = harness();
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    targetWorldbook: "A",
    files: {
      worldbook: JSON.stringify({
        entries: [
          { content: "user", position: 4, role: 1, strategy: "selective", keys: ["foo"], key_secondary: ["bar"] },
          { content: "assistant", position: 4, role: "2", vectorized: true, key: ["/baz/i"] },
          {
            content: "native",
            position: { type: "at_depth", role: "user" },
            role: 0,
            strategy: { type: "constant", keys: ["native"] },
            keys: ["fallback"],
          },
        ],
      }),
    },
  });
  const result = await h.manager.confirm(preview.previewId);
  const [user, assistant, native] = entries(h.state.books.A);
  assert.equal(user.position.role, "user");
  assert.equal(user.strategy.type, "selective");
  assert.deepEqual(user.strategy.keys, ["foo"]);
  assert.deepEqual(user.strategy.keys_secondary.keys, ["bar"]);
  assert.equal(assistant.position.role, "assistant");
  assert.equal(assistant.strategy.type, "vectorized");
  assert.deepEqual(assistant.strategy.keys, [/baz/i]);
  assert.equal(native.position.role, "user");
  assert.equal(native.strategy.type, "constant");
  assert.deepEqual(native.strategy.keys, ["native"]);
  assert.equal(result.scan.instances[0].state, "clean");
});

const publishedRule = (key, name = key, text = key) => ({
  key: key.repeat(32),
  raw: { id: "author-" + key, scriptName: name, findRegex: "x", replaceString: text },
});
const keyedIntent = (rules, instanceId, version = "v1") => ({
  action: instanceId ? "update" : "install",
  instanceId,
  project: { id: "story", version, regexKeys: rules.map((rule) => rule.key) },
  files: { regex: JSON.stringify(rules.map((rule) => rule.raw)) },
});

test("published rules survive a new session, card copy, reorder and rename without a registry", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  h.state.realUuid = true;
  const first = await h.manager.preview(keyedIntent([publishedRule("a"), publishedRule("b")]));
  const installed = await h.manager.confirm(first.previewId);
  const [a, b] = h.state.regex;
  assert.match(a.id, /^cw2_story_[a-f0-9]{32}_a{32}$/);
  assert.equal(installed.scan.instances[0].instanceId, first.instanceId);
  assert.equal(installed.scan.instances[0].version, "v1");
  assert.deepEqual(h.state.records, {});
  h.state.regex[0].enabled = false;
  const other = persistRegex({ ...b, script_name: "private", id: "player" });
  h.state.regex.splice(1, 0, other);
  const reload = harness(undefined, h.state);
  const scan = await reload.manager.scan();
  assert.equal(scan.instances[0].version, "unknown");
  assert.equal(scan.instances[0].state, "baselineUnknown");
  const update = await reload.manager.preview(
    keyedIntent([publishedRule("b"), publishedRule("a", "renamed"), publishedRule("c")], first.instanceId, "v2"),
  );
  assert.ok(update.playerChanges.length);
  const result = await reload.manager.confirm(update.previewId);
  assert.equal(result.scan.instances[0].state, "clean");
  assert.deepEqual(
    h.state.regex.map((r) => r.script_name),
    ["renamed", "private", "b", "c"],
  );
  assert.deepEqual(
    h.state.regex.slice(0, 3).map((r) => r.id),
    [a.id, "player", b.id],
  );
  assert.equal(h.state.regex[0].enabled, false);
  const writes = h.state.writes;
  const retry = await reload.manager.preview(
    keyedIntent([publishedRule("b"), publishedRule("a", "renamed"), publishedRule("c")], first.instanceId, "v2"),
  );
  assert.deepEqual(retry.changes, []);
  await reload.manager.confirm(retry.previewId);
  assert.equal(h.state.writes, writes);
  h.state.character = "copied.png";
  const copied = (await reload.manager.scan()).instances[0];
  assert.notEqual(copied.instanceId, first.instanceId);
  assert.equal(copied.version, "unknown");
  await assert.rejects(reload.manager.preview({ action: "uninstall", instanceId: first.instanceId }));
  const remove = await reload.manager.preview({ action: "uninstall", instanceId: copied.instanceId });
  await reload.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.regex, [other]);
  assert.deepEqual(h.state.records, {});
});
test("rule identity is validated as a whole and a global collision cannot authorize a rewrite", async () => {
  const h = harness();
  h.state.realUuid = true;
  for (const keys of [[], ["A"], ["a".repeat(32), "a".repeat(32)], null]) {
    const intent = keyedIntent([publishedRule("a"), publishedRule("b")]);
    intent.project.regexKeys = keys;
    await assert.rejects(h.manager.preview(intent), /正则/);
  }
  assert.equal(h.state.writes, 0);
  const first = await h.manager.preview(keyedIntent([publishedRule("a")]));
  await h.manager.confirm(first.previewId);
  const original = clone(h.state.regex);
  const remove = await h.manager.preview({ action: "uninstall", instanceId: first.instanceId });
  h.state.globalIds = [original[0].id];
  await assert.rejects(h.manager.confirm(remove.previewId));
  await assert.rejects(h.manager.preview({ action: "uninstall", instanceId: first.instanceId }));
  h.state.globalIds = [];
  h.state.regex.push(clone(original[0]));
  await assert.rejects(h.manager.preview({ action: "uninstall", instanceId: first.instanceId }));
  h.state.regex = [{ ...original[0], id: "imported-by-player" }];
  assert.equal((await h.manager.scan()).instances.length, 0);
  assert.equal(h.state.writes, 1);
});

function mixedIntent(name, book, version = "v1", instanceId) {
  const intent = keyedIntent([publishedRule("a", name)], instanceId, version);
  intent.targetWorldbook = book;
  intent.files.worldbook = files(version).worldbook;
  return intent;
}

test("book and native rules rejoin by copy after storage loss and ignore an obsolete version record", async () => {
  const h = harness();
  h.state.realUuid = true;
  h.state.failPendingSave = true;
  const first = await h.manager.preview(mixedIntent("first", "A"));
  await h.manager.confirm(first.previewId);
  const oldRule = clone(h.state.regex[0]);
  const oldRecord = {
    instance: (await h.manager.scan()).instances[0],
    baseline: { book: clone(entries(h.state.books.A)), regex: [oldRule], start: null },
  };
  assert.deepEqual(h.state.records, {});
  const m = harness(undefined, h.state).manager;
  const fresh = await m.scan();
  assert.equal(fresh.instances.length, 1);
  assert.equal(fresh.instances[0].regexCount, 1);
  assert.equal(fresh.instances[0].state, "baselineUnknown");
  const second = await m.preview(mixedIntent("second", "A", "v2", first.instanceId));
  await m.confirm(second.previewId);
  assert.equal(h.state.regex[0].id, oldRule.id);
  assert.equal(h.state.regex[0].script_name, "second");
  h.state.records[first.instanceId] = oldRecord;
  const stale = await harness(undefined, h.state).manager.scan();
  assert.equal(stale.instances.length, 1);
  assert.equal(stale.instances[0].regexCount, 1);
  assert.equal(stale.instances[0].version, "v2");
  assert.ok(!stale.ambiguous.some((x) => x.repair?.kind === "remove-regex"));
  h.state.records = {};
  const remove = await m.preview({ action: "uninstall", instanceId: first.instanceId });
  await m.confirm(remove.previewId);
  assert.deepEqual(h.state.regex, []);
  assert.deepEqual(entries(h.state.books.A), []);
  assert.deepEqual(h.state.records, {});
});
test("upgrading two recorded copies to issued rule keys never claims the other book", async () => {
  const h = harness();
  h.state.realUuid = true;
  const ids = [await install(h, "A"), await install(h, "B")];
  for (const [i, instanceId] of ids.entries()) {
    const intent = mixedIntent("renamed", ["A", "B"][i], "v2", instanceId);
    intent.project.id = "p";
    await h.manager.confirm((await h.manager.preview(intent)).previewId);
  }
  assert.equal(new Set(h.state.regex.map((row) => row.id)).size, 2);
  assert.ok(h.state.regex.every((row) => row.id.startsWith("cw2_p_")));
  h.state.records = {};
  const m = harness(undefined, h.state).manager;
  const scan = await m.scan();
  assert.deepEqual(
    scan.instances.map((i) => i.regexCount),
    [1, 1],
  );
  const a = scan.instances.find((i) => i.location.worldbook === "A");
  await m.confirm((await m.preview({ action: "uninstall", instanceId: a.instanceId })).previewId);
  assert.equal(h.state.regex.length, 1);
  assert.equal((await m.scan()).instances[0].location.worldbook, "B");
});
test("a retained legacy UUID respects global conflicts, missing keys and player toggles", async () => {
  const h = harness();
  h.state.realUuid = true;
  const old = keyedIntent([publishedRule("a")]);
  delete old.project.regexKeys;
  const p = await h.manager.preview(old);
  await h.manager.confirm(p.previewId);
  const id = h.state.regex[0].id;
  const update = keyedIntent([publishedRule("a", "renamed")], p.instanceId, "v2");
  h.state.globalIds = [id];
  await assert.rejects(h.manager.preview(update), /全局/);
  h.state.globalIds = [];
  await h.manager.confirm((await h.manager.preview(update)).previewId);
  assert.equal(h.state.regex[0].id, id);
  h.state.regex[0].enabled = false;
  const changed = keyedIntent([publishedRule("a", "again")], p.instanceId, "v3");
  await h.manager.confirm((await h.manager.preview(changed)).previewId);
  assert.equal(h.state.regex[0].id, id);
  assert.equal(h.state.regex[0].enabled, false);
  delete changed.project.regexKeys;
  await assert.rejects(h.manager.preview(changed), /缺少/);
});
test("a replacement rule stays ahead of its downstream dependency", async () => {
  const h = harness();
  h.state.realUuid = true;
  const a = publishedRule("a", "first", "B"),
    b = publishedRule("b", "second", "C");
  b.raw.findRegex = "B";
  const p = await h.manager.preview(keyedIntent([a, b]));
  await h.manager.confirm(p.previewId);
  const c = publishedRule("c", "new", "B");
  c.raw.findRegex = "A";
  const u = await h.manager.preview(keyedIntent([c, b], p.instanceId, "v2"));
  await h.manager.confirm(u.previewId);
  assert.equal(
    h.state.regex.reduce((text, row) => text.replace(row.find_regex, row.replace_string), "A"),
    "C",
  );
});
test("install and update keep author-disabled character regexes inactive", async () => {
  const h = harness();
  const regex = (flags) =>
    JSON.stringify(flags.map((flag, i) => ({ scriptName: String(i), findRegex: "a", replaceString: "b", ...flag })));
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { regex: regex([{ disabled: true }, { disable: true }, { enabled: false }, {}]) },
  });
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(
    h.state.regex.map((r) => r.enabled),
    [false, false, false, true],
  );
  const update = await h.manager.preview({
    action: "update",
    instanceId: preview.instanceId,
    project: { id: "p", version: "2" },
    files: { regex: regex([{ disabled: false }, { disable: false }, {}, { disabled: true }]) },
  });
  const result = await h.manager.confirm(update.previewId);
  assert.deepEqual(
    h.state.regex.map((r) => r.enabled),
    [true, true, true, false],
  );
  assert.equal(result.scan.instances[0].state, "clean");
});

test("same project in two books has independent versions and character regex ownership", async () => {
  const h = harness();
  const a = await install(h, "A");
  const b = await install(h, "B", "2");
  const untouched = clone(h.state.books.B);
  const bIds = new Set(h.state.records[b].baseline.regex.map((r) => r.id));
  const untouchedRegex = clone(h.state.regex.filter((r) => bIds.has(r.id)));
  entries(h.state.books.A)[0].content += "player edit";
  const preview = await h.manager.preview({
    action: "update",
    instanceId: a,
    project: { id: "p", version: "3" },
    files: files("3"),
  });
  assert.ok(preview.playerChanges.some((d) => d.after.includes("player edit")));
  await h.manager.confirm(preview.previewId);
  assert.equal(contentBody(entries(h.state.books.A)[0]), "3");
  assert.deepEqual(h.state.books.B, untouched);
  assert.deepEqual(
    h.state.regex.filter((r) => bIds.has(r.id)),
    untouchedRegex,
  );
  assert.deepEqual((await h.manager.scan()).instances.map((i) => i.version).sort(), ["2", "3"]);
  h.state.books.A.push({ uid: 77, content: "user note" });
  entries(h.state.books.A)[0].content += "edited again";
  const remove = await h.manager.preview({ action: "uninstall", instanceId: a });
  assert.ok(remove.playerChanges.length);
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(entries(h.state.books.A), [persistBook({ uid: 77, content: "user note" })]);
  assert.equal((await h.manager.scan()).instances.length, 1);
});
test("preview/cancel is zero writes, stale content and switched character are rejected", async () => {
  const h = harness();
  const id = await install(h, "A");
  const writes = h.state.writes;
  const p = await h.manager.preview({ action: "uninstall", instanceId: id });
  assert.equal(h.state.writes, writes);
  h.manager.cancel(p.previewId);
  await assert.rejects(h.manager.confirm(p.previewId), /取消/);
  assert.equal(h.state.writes, writes);
  const stale = await h.manager.preview({ action: "uninstall", instanceId: id });
  entries(h.state.books.A)[0].content += "late edit";
  await assert.rejects(h.manager.confirm(stale.previewId), /重新查看 diff/);
  assert.equal(h.state.writes, writes);
  const switched = await h.manager.preview({ action: "uninstall", instanceId: id });
  h.state.character = "other.png";
  await assert.rejects(h.manager.confirm(switched.previewId), {
    writeOutcome: "content_not_written",
    message: /重新查看 diff/,
  });
  assert.equal(h.state.writes, writes);
});
test("updater rechecks latest content, preventing read/write gap overwrite", async () => {
  const h = harness();
  const id = await install(h, "A");
  const p = await h.manager.preview({ action: "uninstall", instanceId: id });
  const writes = h.state.writes;
  h.state.beforeUpdate = () => {
    entries(h.state.books.A)[0].content += "racing edit";
  };
  await assert.rejects(h.manager.confirm(p.previewId), {
    writeOutcome: "content_not_written",
    message: /世界书已改变/,
  });
  assert.equal(h.state.writes, writes + 2); // Store pending, then restore the unchanged record.
  assert.equal(h.state.records[p.instanceId].pending, undefined);
  assert.ok(entries(h.state.books.A)[0].content.includes("racing edit"));
  h.state.beforeUpdate = null;
  const retry = await h.manager.preview({ action: "uninstall", instanceId: id });
  await h.manager.confirm(retry.previewId);
  assert.equal(h.state.records[id], undefined);
});
test("a quota failure during a known-before-write restore leaves the shared pending record", async () => {
  const h = harness();
  const id = await install(h, "A");
  const preview = await h.manager.preview({ action: "uninstall", instanceId: id });
  h.state.beforeUpdate = () => {
    entries(h.state.books.A)[0].content += "racing edit";
    h.state.failPendingSave = true;
  };
  await assert.rejects(h.manager.confirm(preview.previewId), /无法恢复安装记录/);
  assert.equal(h.state.records[id].pending, true);
  assert.ok(entries(h.state.books.A)[0].content.includes("racing edit"));
});

test("scan explicitly reports all books, failed reads and malformed metadata while allowing title-only workshop prefixes", async () => {
  const h = harness();
  h.state.books.A = [
    { uid: 1, name: "[WS] guessed", content: "x" },
    {
      uid: 2,
      content: '<%# poem-workshop-meta:v1-start\n{"cw_project_id":"p"} %>',
      extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "k" },
    },
  ];
  h.state.fail = "B";
  const result = await h.manager.scan();
  assert.equal(result.instances.length, 0);
  assert.equal(result.ambiguous.length, 1);
  assert.deepEqual(result.scope.worldbooks, ["A", "B"]);
  assert.equal(result.scope.otherCharacters, "not-scanned");
  assert.equal(result.failures[0].location, "B");
  assert.equal(h.state.writes, 0);
});
test("worldbook binding requires a selected character through confirmation, unlike standalone installs", async () => {
  const h = harness();
  const intent = {
    action: "install",
    project: { id: "p", version: "1" },
    files: { worldbook: files("entry").worldbook },
    targetWorldbook: "B",
    bindWorldbook: true,
  };
  const preview = await h.manager.preview(intent);
  assert.equal(preview.target.character, null);
  assert.equal(preview.bindingCharacter, h.state.character);
  h.state.character = null;
  await assert.rejects(h.manager.confirm(preview.previewId), /角色/);
  await assert.rejects(h.manager.preview(intent), /角色/);
  assert.equal(h.state.writes, 0);
  const standalone = await h.manager.preview({ ...intent, bindWorldbook: false });
  await h.manager.confirm(standalone.previewId);
  assert.equal(entries(h.state.books.B).length, 1);
  assert.deepEqual(h.state.bindings.additional, []);
});

test("failed attachment leaves verified content installed and scannable on the original card", async () => {
  for (const scenario of ["network", "no-op", "changed character", "lost response", "mixed", "manual"]) {
    const h = harness(undefined, undefined, undefined, scenario === "manual");
    const intent = {
      action: "install",
      project: { id: "p", version: "1" },
      files: scenario === "mixed" ? files("entry") : { worldbook: files("entry").worldbook },
      targetWorldbook: "B",
      bindWorldbook: true,
    };
    const preview = await h.manager.preview(intent);
    h.state.bindOverride = async (name) => {
      if (scenario === "network") throw new TypeError("Failed to fetch");
      if (scenario === "mixed") throw new Error("503 Service Unavailable");
      if (scenario === "no-op") return;
      h.state.bindings.additional.push(name);
      if (scenario === "lost response") throw new Error("AbortError");
      h.state.character = "different.png";
    };
    await assert.rejects(h.manager.confirm(preview.previewId), {
      writeOutcome: "worldbook_written_binding_unconfirmed",
    });
    const scan = await h.manager.scan();
    assert.equal(h.state.bindings.additional.includes("B"), ["lost response", "changed character"].includes(scenario));
    assert.ok(!h.state.records[preview.instanceId].pending);
    assert.equal(scan.instances.length, 1);
    assert.equal(scan.instances[0].instanceId, preview.instanceId);
    assert.equal(scan.ambiguous.length, 0);
    assert.equal(h.state.regex.length, scenario === "mixed" ? 1 : 0);
    assert.equal(entries(h.state.books.B).length, 1);
  }
});

test("legacy EJS migration and new book binding preserve unrelated rows", async () => {
  const h = harness();
  const meta = {
    cw_project_id: "legacy",
    cw_project_version: "1",
    cw_entry_key: "k",
    cw_project_name_display: "Legacy",
    cw_name_format_version: 4,
  };
  h.state.books.A = [
    {
      uid: 4,
      content: `<%# poem-workshop-meta:v1-start\n${JSON.stringify(meta)}\npoem-workshop-meta:v1-end %>body`,
      extra: { cw_project_id: "legacy", cw_project_version: "1", cw_entry_key: "k" },
    },
    { uid: 5, content: "unrelated" },
  ];
  const initial = await h.manager.scan();
  assert.equal(initial.instances[0].projectId, "legacy");
  const p = await h.manager.preview({
    action: "migrate",
    instanceId: initial.instances[0].instanceId,
    targetWorldbook: "New",
    createWorldbook: true,
    bindWorldbook: true,
  });
  assert.equal(h.state.writes, 0);
  await h.manager.confirm(p.previewId);
  assert.equal(entries(h.state.books.New).length, 1);
  assert.deepEqual(entries(h.state.books.A), [persistBook({ uid: 5, content: "unrelated" })]);
  assert.deepEqual(h.state.bindings.additional, ["New"]);
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].location.worldbook, "New");
  assert.equal(scan.instances[0].instanceId, initial.instances[0].instanceId);
  assert.equal(scan.instances[0].state, "baselineUnknown");
});
test("conflicting legacy identity blocks only that project without modifying the book or blocking unrelated installs", async () => {
  const h = harness();
  const meta = {
    cw_project_id: "legacy",
    cw_project_version: "1",
    cw_entry_key: "k",
    cw_project_name_display: "Legacy",
    cw_name_format_version: 4,
  };
  h.state.books.A = [
    {
      uid: 4,
      content: `<%# poem-workshop-meta:v1-start\n${JSON.stringify(meta)}\npoem-workshop-meta:v1-end %>body`,
      extra: { cw_project_id: "other" },
    },
  ];
  const before = clone(h.state.books);
  const scan = await h.manager.scan();
  assert.ok(scan.ambiguous.some((item) => item.location.startsWith("A /")));
  await assert.rejects(
    h.manager.preview({ action: "migrate", instanceId: "legacy:legacy:book:A", targetWorldbook: "B" }),
    /来源世界书「A」（条目的身份载体相互冲突）.*同一张角色卡.*已安装模组.*勾选涉及的世界书.*待核对内容.*勾选确认一键修复或清理/,
  );
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.state.books, before);

  // Unrelated project can still install cleanly into book A.
  const unrelated = await h.manager.preview({
    action: "install",
    project: { id: "unrelated-mod", version: "1" },
    files: { worldbook: files("fresh").worldbook },
    targetWorldbook: "A",
  });
  await h.manager.confirm(unrelated.previewId);
  assert.equal(entries(h.state.books.A).length, 2);
});
test("newly installed book retains native source when persistent ownership is reused", async () => {
  const h = harness();
  const id = await install(h, "A");
  const instance = (await h.manager.scan()).instances.find((item) => item.instanceId === id);
  assert.equal(instance.source, "native");
});
test("duplicate legacy entry identities cannot be claimed or rewritten", async () => {
  const h = harness();
  const row = { content: "body", extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "same" } };
  h.state.books.A = [clone(row), clone(row)];
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.length);
  await assert.rejects(
    h.manager.preview({ action: "uninstall", instanceId: "legacy:p:book:A" }),
    /找不到对应的已装记录/,
  );
  assert.equal(h.state.writes, 0);
});

test("RegExp source and flags participate in diff and stale confirmation checks", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.books.A[0].strategy.keys = [/foo/i];
  const p = await h.manager.preview({ action: "uninstall", instanceId: id });
  assert.ok(p.playerChanges.some((d) => d.after.includes('"$regexp":"foo"')));
  const writes = h.state.writes;
  h.state.books.A[0].strategy.keys = [/bar/g];
  await assert.rejects(h.manager.confirm(p.previewId), /重新查看 diff/);
  assert.equal(h.state.writes, writes);
});

test("UUID regex ownership survives unsupported fields being dropped and interrupted final record save", async () => {
  const h = harness();
  const p = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { regex: files("1").regex },
  });
  h.state.failFinalSave = true;
  await assert.rejects(h.manager.confirm(p.previewId), /save interrupted/);
  assert.equal(h.state.regex[0].extensions, undefined);
  assert.equal(h.state.records[p.instanceId].pending, true);
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.some((a) => a.reason.includes("中断")));
  h.state.regex = []; // User follows the manual uninstall guidance.
  const writes = h.state.writes;
  const clean = await h.manager.scan();
  assert.deepEqual(clean.ambiguous, []);
  const intent = { action: "install", project: { id: "p", version: "2" }, files: { regex: files("2").regex } };
  const cancelled = await h.manager.preview(intent);
  h.manager.cancel(cancelled.previewId);
  assert.equal(h.state.writes, writes);
  assert.equal(h.state.records[p.instanceId].pending, true);
  const retry = await h.manager.preview(intent);
  h.state.failFinalSave = false;
  await h.manager.confirm(retry.previewId);
  assert.equal(h.state.records[p.instanceId], undefined);
  assert.equal((await h.manager.scan()).instances[0].version, "2");
});

test("unscoped old script registry cannot assign another character's version", async () => {
  const h = harness();
  h.state.regex = [
    persistRegex({ id: "cw-p-0", script_name: "[工坊] P", enabled: true, find_regex: "v1", replace_string: "x" }),
  ];
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.some((a) => a.location.includes("cw-p-0")));
  assert.equal(h.state.writes, 0);
});

test("failed regex write reports partial installation without rolling back worldbook or claiming success", async () => {
  const h = harness();
  const id = await install(h, "A");
  const foreign = { uid: 77, content: "unrelated player note" };
  h.state.books.A.push(foreign);
  const preview = await h.manager.preview({
    action: "update",
    instanceId: id,
    project: { id: "p", version: "2" },
    files: files("2"),
  });
  h.state.beforeUpdate = () => {
    h.state.regex[0].replace_string = "external edit before regex write";
  };
  await assert.rejects(h.manager.confirm(preview.previewId), /部分条目可能已修改.*重新扫描/);
  assert.equal(
    contentBody(entries(h.state.books.A).find((row) => row.name === "[工坊][DLC][其他][未命名项目]Entry")),
    "2",
  );
  assert.ok(h.state.books.A.some((row) => row.content === foreign.content));
  assert.equal(h.state.regex[0].replace_string, "external edit before regex write");
  assert.equal(h.state.records[id].pending, true);
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.some((item) => item.reason.includes("中断")));
});

test("an intent cannot replace another project's instance or turn uninstall into a binding operation", async () => {
  const h = harness();
  const id = await install(h, "A");
  const before = clone(h.state);
  await assert.rejects(
    h.manager.preview({
      action: "update",
      instanceId: id,
      project: { id: "foreign", version: "2" },
      files: files("wrong project"),
    }),
    /所选项目与已装记录不匹配/,
  );
  await assert.rejects(h.manager.preview({ action: "uninstall", instanceId: id, bindWorldbook: true }), /卸载不能/);
  assert.deepEqual(h.state, before);
});

test("copied YAML entries form an independent worldbook installation", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.books.B = clone(h.state.books.A);
  const untouched = clone(h.state.books.B);
  const scan = await h.manager.scan();
  assert.deepEqual(scan.instances.map((instance) => instance.location.worldbook).sort(), ["A", "B"]);
  const preview = await h.manager.preview({ action: "uninstall", instanceId: id });
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(h.state.books.B, untouched);
  assert.equal(contentBody(entries(h.state.books.B)[0]), "1");
});

test("copied legacy instance stamps in another book become an independent baselineUnknown instance without affecting the original book", async () => {
  const h = harness();
  const id = await install(h, "A");
  const row = {
    uid: 1,
    name: "legacy",
    content: "body",
    extra: {
      cw_instance_id: id,
      cw_project_id: "p",
      cw_project_version: "1",
      cw_entry_key: "legacy-key",
    },
  };
  h.state.books.A = [clone(row)];
  h.state.books.B = [clone(row)];
  const untouchedB = clone(h.state.books.B);
  const scan = await h.manager.scan();
  assert.equal(scan.ambiguous.length, 0);
  assert.deepEqual(scan.instances.map((instance) => instance.location.worldbook).sort(), ["A", "B"]);
  const instB = scan.instances.find((instance) => instance.location.worldbook === "B");
  assert.equal(instB.state, "baselineUnknown");
  assert.notEqual(instB.instanceId, id);

  // Uninstalling A does not touch B.
  const removeA = await h.manager.preview({ action: "uninstall", instanceId: id });
  await h.manager.confirm(removeA.previewId);
  assert.deepEqual(h.state.books.B, untouchedB);
  assert.equal(entries(h.state.books.A).length, 0);
});

test("official entries and manual [工坊]/[WS]-prefixed entries remain untouched and never block installation", async () => {
  const h = harness();
  h.state.books.A = [
    { name: "[DLC] official", content: "official" },
    { name: "自定义设定", content: "old" },
    { name: "[工坊] 手写原创条目", content: "manual-1" },
    { name: "[WS][DLC][角色][二创] 手动导入", content: "manual-2" },
  ];
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { worldbook: JSON.stringify({ entries: [{ name: "[工坊][DLC][其他][未命名项目]Entry", content: "new" }] }) },
    targetWorldbook: "A",
  });
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(
    entries(h.state.books.A).map((row) => row.name),
    [
      "[DLC] official",
      "自定义设定",
      "[工坊] 手写原创条目",
      "[WS][DLC][角色][二创] 手动导入",
      "[工坊][DLC][其他][未命名项目]Entry",
    ],
  );
  const remove = await h.manager.preview({ action: "uninstall", instanceId: preview.instanceId });
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(
    entries(h.state.books.A).map((row) => row.name),
    ["[DLC] official", "自定义设定", "[工坊] 手写原创条目", "[WS][DLC][角色][二创] 手动导入"],
  );
  assert.equal((await h.manager.scan()).ambiguous.length, 0);
});

test("ambiguous target warning identifies the book for same-project conflicts without exposing blocked entry contents", async () => {
  const h = harness();
  h.state.character = null;
  const target = "异常\u202e世界书";
  const conflictRow = {
    name: "blocked entry",
    content: "private-entry-text",
    extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "dup" },
  };
  h.state.books[target] = [clone(conflictRow), clone(conflictRow)];
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "p", version: "1" },
      files: { worldbook: files("1").worldbook },
      targetWorldbook: target,
    }),
    (error) => {
      assert.match(error.message, /目标世界书「异常 世界书」.*已安装模组.*待核对内容/);
      assert.doesNotMatch(error.message, /blocked entry|private-entry-text|\u202e|请先手动移除|同一张角色卡/);
      return true;
    },
  );
  assert.equal(h.state.writes, 0);
});

test("legacy-looking regex without a trusted version blocks only its own project without disclosing row data", async () => {
  const h = harness();
  const sampleId = "creative_workshop:project:00000000-0000-4000-8000-000000000001";
  h.state.regex = [
    { id: sampleId, script_name: "private name", find_regex: "private pattern", replace_string: "private replacement" },
  ];
  const original = clone(h.state.regex);
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.equal(scan.ambiguous[0]?.reason, "Error: 正则缺少有效的版本或安装记录");
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "project", version: "1" },
      files: { regex: files("1").regex },
    }),
    (error) => {
      assert.match(error.message, /当前角色卡（正则缺少有效的版本或安装记录）.*待核对内容/);
      assert.equal(error.message.includes(sampleId), false);
      assert.doesNotMatch(error.message, /Error:|private|avatar\.png/);
      return true;
    },
  );
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.state.regex, original);

  // Unrelated project installs cleanly.
  const other = await h.manager.preview({
    action: "install",
    project: { id: "other-proj", version: "1" },
    files: { regex: files("1").regex },
  });
  await h.manager.confirm(other.previewId);
  assert.equal(h.state.regex.length, 2);
});

const V0_REGEX_PROJECT = "00000000-0000-4000-8000-00000000000a";
const V0_REGEX_OTHER = "00000000-0000-4000-8000-000000000002";
const V0_REGEX_ROW = "00000000-0000-4000-8000-000000000003";
function unversionedRegexRow(secondProject = V0_REGEX_PROJECT) {
  return persistRegex({
    id: `creative_workshop:${V0_REGEX_PROJECT}:id:creative_workshop:${secondProject}:id:${V0_REGEX_ROW}`,
    script_name: "Unverified historical row",
    find_regex: "private pattern",
    replace_string: "private replacement",
    enabled: true,
    source: { user_input: true },
    destination: { display: true, prompt: true },
  });
}
function characterRegexIntent(id = V0_REGEX_OTHER) {
  return {
    action: "install",
    project: { id, version: "1" },
    files: { regex: files("1").regex },
  };
}

test("unrelated regex install preserves unversioned regex rows and never adopts their project", async () => {
  const h = harness();
  h.state.regex = [
    unversionedRegexRow(),
    persistRegex({ id: "third-party", script_name: "personal", find_regex: "x", replace_string: "y" }),
  ];
  h.state.rawRegex = h.state.regex.map(rawRegex);
  const original = clone(h.state.regex);
  const originalRaw = clone(h.state.rawRegex);
  const before = await h.manager.scan();
  assert.equal(before.instances.length, 0);
  assert.equal(before.ambiguous.length, 1);
  assert.match(before.ambiguous[0].reason, /正则缺少有效的版本或安装记录/);
  const preview = await h.manager.preview(characterRegexIntent());
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(h.state.regex.slice(0, original.length), original);
  assert.equal(h.state.regex.length, original.length + 1);
  assert.deepEqual(h.state.rawRegex.slice(0, originalRaw.length), originalRaw);
  assert.deepEqual(
    Object.values(h.state.records).map((record) => record.instance.projectId),
    [V0_REGEX_OTHER],
  );
  assert.deepEqual(
    h.state.records[preview.instanceId].baseline.regex.map((row) => row.id),
    [h.state.regex.at(-1).id],
  );
  const after = await h.manager.scan();
  assert.deepEqual(after.ambiguous, before.ambiguous);
  assert.deepEqual(
    after.instances.map((instance) => instance.projectId),
    [V0_REGEX_OTHER],
  );
});

test("versionless rows block the same project's regex install, update and removal", async () => {
  const h = harness();
  const intent = characterRegexIntent(V0_REGEX_PROJECT);
  const managed = await h.manager.preview(intent);
  await h.manager.confirm(managed.previewId);
  h.state.regex.push(unversionedRegexRow());
  const original = clone(h.state);
  for (const candidate of [
    intent,
    characterRegexIntent(V0_REGEX_PROJECT.toUpperCase()),
    { ...intent, action: "update", instanceId: managed.instanceId, project: { ...intent.project, version: "2" } },
    { action: "uninstall", instanceId: managed.instanceId },
  ]) {
    await assert.rejects(h.manager.preview(candidate), /当前角色卡（正则缺少有效的版本或安装记录）.*待核对内容/);
  }
  assert.deepEqual({ ...h.state, nextId: original.nextId }, original); // Preview may allocate ephemeral UUIDs.
});

test("unidentifiable versionless cw- regexes surface one-click cleanup without blocking unrelated projects", async () => {
  const h = harness();
  h.state.regex = [
    persistRegex({
      id: "cw-unidentifiable-legacy",
      script_name: "Unidentifiable legacy row",
      find_regex: "a",
      replace_string: "b",
      enabled: true,
    }),
  ];
  const scan = await h.manager.scan();
  assert.equal(scan.ambiguous.length, 1);
  assert.equal(scan.ambiguous[0].repair?.kind, "remove-regex");
  const preview = await h.manager.preview(characterRegexIntent());
  await h.manager.confirm(preview.previewId);
  assert.equal(h.state.regex.length, 2);
});

test("known unrelated historical regex rows do not block worldbook-only installation or binding", async () => {
  const h = harness();
  h.state.regex = [unversionedRegexRow()];
  const original = clone(h.state.regex);
  const preview = await h.manager.preview({
    ...characterRegexIntent(),
    files: { worldbook: files("1").worldbook },
    targetWorldbook: "B",
    bindWorldbook: true,
  });
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(h.state.regex, original);
  assert.equal(h.state.characterWrites, 0);
  assert.deepEqual(h.state.bindings.additional, ["B"]);
});

test("unrelated regex confirmation still rejects a change to an unversioned row after preview", async () => {
  const h = harness();
  h.state.regex = [unversionedRegexRow()];
  h.state.rawRegex = h.state.regex.map(rawRegex);
  const preview = await h.manager.preview(characterRegexIntent());
  h.state.regex[0].replace_string = "concurrent player edit";
  await assert.rejects(h.manager.confirm(preview.previewId), /预览后内容或角色状态已改变/);
  assert.equal(h.state.writes, 0);
  assert.equal(h.state.regex[0].replace_string, "concurrent player edit");
});

test("TavernHelper < 4.13.1 or non-default raw regex fields emit a non-blocking preview and repair warning instead of locking out writes", async () => {
  const h = harness();
  h.state.helperVersion = "4.12.9";
  h.state.regex = [
    unversionedRegexRow(),
    persistRegex({ id: "third-party", script_name: "personal", find_regex: "x", replace_string: "y" }),
  ];
  const scan = await h.manager.scan();
  assert.match(scan.ambiguous[0]?.repair?.warning ?? "", /低于 4\.13\.1/);

  const preview = await h.manager.preview(characterRegexIntent());
  assert.match(preview.warnings?.[0] ?? "", /低于 4\.13\.1/);
  await h.manager.confirm(preview.previewId);
  assert.equal(h.state.regex.length, 3);

  // Repairing the unversioned regex also succeeds even on older TavernHelper.
  const repairResult = await h.manager.repairAmbiguous([], [scan.ambiguous[0].repair.id]);
  assert.deepEqual(repairResult, { repaired: 1, skipped: 0 });
  assert.equal(h.state.regex.length, 2);

  // Version >= 4.13.1 with standard regex fields produces no warning.
  const h2 = harness();
  h2.state.helperVersion = "4.14.0";
  const cleanPreview = await h2.manager.preview(characterRegexIntent());
  assert.equal(cleanPreview.warnings, undefined);

  // Version >= 4.13.1 with substituteRegex !== 0 emits a non-blocking warning.
  const h3 = harness();
  h3.state.helperVersion = "4.14.0";
  h3.state.regex = [persistRegex({ id: "third-party", script_name: "personal", find_regex: "x", replace_string: "y" })];
  h3.state.rawRegex = [{ ...rawRegex(h3.state.regex[0]), substituteRegex: 2 }];
  const specialPreview = await h3.manager.preview(characterRegexIntent());
  assert.match(specialPreview.warnings?.[0] ?? "", /特殊正则设置/);
  await h3.manager.confirm(specialPreview.previewId);
  assert.equal(h3.state.regex.length, 2);
});

test("ambiguous neighboring book and character-like book names do not block another location", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.books["A-extra"] = [{ name: "[工坊] unknown" }];
  h.state.books["角色:avatar.png"] = [{ name: "[WS] unknown" }];
  const preview = await h.manager.preview({ action: "uninstall", instanceId: id });
  await h.manager.confirm(preview.previewId);
  assert.equal(h.state.books["A-extra"].length, 1);
  assert.equal(h.state.books["角色:avatar.png"].length, 1);
});

test("closing a session invalidates pending and in-flight previews and confirmations before writes", async () => {
  const h = harness();
  const id = await install(h, "A");
  const pending = await h.manager.preview({ action: "uninstall", instanceId: id });
  h.manager.cancelAll();
  await assert.rejects(h.manager.confirm(pending.previewId), /取消/);
  let release;
  let entered;
  const waiting = new Promise((resolve) => {
    entered = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  h.state.beforeRead = async () => {
    entered();
    await gate;
  };
  const preparing = h.manager.preview({ action: "uninstall", instanceId: id });
  await waiting;
  h.manager.cancelAll();
  release();
  await assert.rejects(preparing, /取消/);
  h.state.beforeRead = null;
  const ready = await h.manager.preview({ action: "uninstall", instanceId: id });
  let resume;
  let started;
  const begun = new Promise((resolve) => {
    started = resolve;
  });
  const blocked = new Promise((resolve) => {
    resume = resolve;
  });
  h.state.beforeRead = async () => {
    started();
    await blocked;
  };
  const writes = h.state.writes;
  const confirming = h.manager.confirm(ready.previewId);
  await begun;
  h.manager.cancelAll();
  resume();
  await assert.rejects(confirming, /取消/);
  assert.equal(h.state.writes, writes);
});

test("updating a regex-only instance can add a worldbook", async () => {
  const h = harness();
  const first = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { regex: files("1").regex },
  });
  await h.manager.confirm(first.previewId);
  const update = await h.manager.preview({
    action: "update",
    instanceId: first.instanceId,
    project: { id: "p", version: "2" },
    files: files("2"),
    targetWorldbook: "B",
  });
  await h.manager.confirm(update.previewId);
  assert.equal(entries(h.state.books.B)[0].name, "[工坊][DLC][其他][未命名项目]Entry");
  assert.equal((await h.manager.scan()).instances[0].location.worldbook, "B");
});

test("historical and formatted worldbook names normalize idempotently on install without breaking dynamic references or clean baselines", async () => {
  const h = harness();
  const source = {
    entries: [
      { uid: 1, comment: "Library", content: "text" },
      { uid: 2, comment: "[WS][DLC][扩展][分支]Caller", content: "<%- await getwi(/^Library$/) %>" },
      { uid: 3, comment: "[工坊][DLC][角色][薇薇拉]已规范", content: "ok" },
      { uid: 4, comment: "[WS][命定系统] 核心", content: "core" },
      { uid: 5, comment: "[WS][DLC][玩法][独立]系统", content: "rule" },
    ],
  };
  const p = await h.manager.preview({
    action: "install",
    project: { id: "old", version: "1", title: "旧[作品]", projectType: "世界与事件" },
    files: { worldbook: JSON.stringify(source) },
    targetWorldbook: "A",
  });
  await h.manager.confirm(p.previewId);
  assert.deepEqual(
    entries(h.state.books.A).map((row) => [row.name, contentBody(row)]),
    [
      ["[工坊][DLC][世界与事件][旧【作品】]Library", "text"],
      ["[工坊][DLC][世界与事件][分支]Caller", "<%- await getwi(/^Library$/) %>"],
      ["[工坊][DLC][角色][薇薇拉]已规范", "ok"],
      ["[工坊][命定系统] 核心", "core"],
      ["[工坊][DLC][玩法机制][独立]系统", "rule"],
    ],
  );
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].state, "clean");
});

test("install leaves a private note with the registry name untouched", async () => {
  const h = harness();
  const note = persistBook({
    uid: 41,
    name: registryName,
    content: "自己的备忘\n<%#\nnotes: { workshop_index: 收藏 }\n%>",
  });
  h.state.books.A.push(note);
  await install(h, "A");
  assert.deepEqual(
    h.state.books.A.find((row) => row.uid === note.uid),
    note,
  );
  assert.equal((await h.manager.scan(["A"])).ambiguous.length, 0);
});

test("rebuilding duplicate registries keeps each note and third-party namespace in its own row", async () => {
  const h = harness();
  await install(h, "A");
  const original = h.state.books.A.find((row) => row.name === registryName);
  original.group = "玩家的收藏";
  for (const uid of [42, 43]) {
    h.state.books.A.push({
      ...original,
      uid,
      name: "[WS]创意工坊项目注册表",
      content: `笔记 ${uid}\n<%#\n# 玩家备注\nworkshop_index: { version: 1, projects: [] }\nnotes: { page: ${uid} }\n%>\n尾注`,
      extra: { page: uid },
    });
  }
  const scan = await h.manager.scan(["A"]);
  const { repair } = scan.ambiguous.find((item) => item.repair?.kind === "rebuild-index");
  await h.manager.repairAmbiguous(["A"], [repair.id]);
  assert.equal(h.state.books.A.find((row) => row.uid === original.uid)?.group, "玩家的收藏");
  for (const uid of [42, 43]) {
    const row = h.state.books.A.find((item) => item.uid === uid);
    assert.equal(row?.extra.page, uid);
    assert.ok(row.content.startsWith(`笔记 ${uid}\n`) && row.content.endsWith("\n尾注"));
    assert.match(row.content, /玩家备注/);
    assert.deepEqual(namespace(row, "notes"), { page: uid });
  }
  const indices = h.state.books.A.map((row) => namespace(row, "workshop_index")).filter(Boolean);
  assert.deepEqual(
    indices.map((index) => index.projects.map((item) => item.project_id)),
    [["p"]],
  );
  assert.equal((await h.manager.scan(["A"])).ambiguous.length, 0);
});

test("new installations write one YAML registry per book and isolate updates and removal", async () => {
  const h = harness();
  const a = await install(h, "A", "1");
  await install(h, "B", "2");
  for (const [name, version] of [
    ["A", "1"],
    ["B", "2"],
  ]) {
    const registries = h.state.books[name].filter((row) => row.name === registryName);
    assert.equal(registries.length, 1);
    const index = namespace(registries[0], "workshop_index");
    assert.equal(index.version, 1);
    assert.deepEqual(
      index.projects.map((project) => [project.project_id, project.version_id]),
      [["p", version]],
    );
    const stamp = namespace(entries(h.state.books[name])[0], "workshop_entry");
    assert.equal(stamp.version, 1);
    assert.equal(stamp.project_id, "p");
    assert.equal(stamp.version_id, version);
    assert.ok(stamp.entry_key);
  }
  const untouched = clone(h.state.books.B);
  const update = await h.manager.preview({
    action: "update",
    instanceId: a,
    project: { id: "p", version: "3" },
    files: files("3"),
  });
  await h.manager.confirm(update.previewId);
  assert.deepEqual(h.state.books.B, untouched);
  assert.equal(
    namespace(
      h.state.books.A.find((row) => row.name === registryName),
      "workshop_index",
    ).projects[0].version_id,
    "3",
  );
  const remove = await h.manager.preview({ action: "uninstall", instanceId: a });
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(
    namespace(
      h.state.books.A.find((row) => row.name === registryName),
      "workshop_index",
    ).projects,
    [],
  );
  assert.deepEqual(h.state.books.B, untouched);
});

test("migration preserves character regex order and keeps local edits visible in the next preview", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const original = clone(h.state.records[instanceId].baseline);
  entries(h.state.books.A)[0].content += " player edit";
  h.state.regex[0].replace_string = "edited regex";
  h.state.regex.push(persistRegex({ id: "unrelated", script_name: "runs last", enabled: true }));
  const regexBefore = clone(h.state.regex);
  const writesBefore = h.state.characterWrites;
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  assert.deepEqual(
    move.playerChanges.map((d) => d.kind),
    ["worldbook", "regex"],
  );
  const result = await h.manager.confirm(move.previewId);
  assert.equal(h.state.characterWrites, writesBefore);
  assert.deepEqual(h.state.regex, regexBefore);
  assert.equal(result.scan.instances[0].location.worldbook, "B");
  assert.equal(result.scan.instances[0].state, "localChanged");
  assert.deepEqual(h.state.records[instanceId].baseline, original);
  const remove = await h.manager.preview({ action: "uninstall", instanceId });
  assert.deepEqual(remove.playerChanges, move.playerChanges);
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.regex, [regexBefore[1]]);
});

test("interrupted migration retains ownership of locally removed regexes", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const original = clone(h.state.records[instanceId].baseline);
  h.state.regex = [];
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  h.state.failFinalSave = true;
  await assert.rejects(h.manager.confirm(move.previewId), /save interrupted/);
  assert.equal(h.state.records[instanceId].pending, true);
  assert.deepEqual(h.state.records[instanceId].baseline, original);
  h.state.failFinalSave = false;
  const reopened = harness(undefined, h.state);
  const partial = await reopened.manager.scan(["B"]);
  assert.ok(partial.ambiguous.every((row) => !row.repair));
  const full = await reopened.manager.scan();
  assert.equal(full.instances.length, 0);
  const repair = full.ambiguous.find((row) => row.repair?.label === "恢复迁移记录").repair;
  const before = clone(h.state.books);
  const result = await reopened.manager.repairAmbiguous(["A", "B"], [repair.id]);
  assert.deepEqual(result, { repaired: 1, skipped: 0 });
  assert.deepEqual(h.state.books, before);
  assert.deepEqual(h.state.records[instanceId].baseline, original);
  assert.equal(h.state.records[instanceId].instance.location.worldbook, "B");
  assert.equal((await reopened.manager.scan()).instances[0].state, "localChanged");
});

test("registry previews match the writes for installation, update, migration and removal", async () => {
  const h = harness();
  const registry = (name) => {
    const row = h.state.books[name].find((item) => item.name === registryName);
    if (!row) return null;
    const { uid: _uid, ...payload } = persistBook(row);
    return payload;
  };
  const apply = async (intent, names) => {
    const before = Object.fromEntries(names.map((name) => [name, registry(name)]));
    const preview = await h.manager.preview(intent);
    const changes = preview.changes.filter((change) => change.key.includes(" / 注册表 / "));
    assert.equal(changes.length, names.length);
    await h.manager.confirm(preview.previewId);
    for (const name of names) {
      const change = changes.find((item) => item.key.startsWith(`${name} / 注册表 / `));
      assert.ok(change, `missing registry change for ${name}`);
      assert.deepEqual(change.before === null ? null : JSON.parse(change.before), before[name]);
      assert.deepEqual(change.after === null ? null : JSON.parse(change.after), registry(name));
    }
    return preview.instanceId;
  };
  const id = await apply(
    { action: "install", project: { id: "p", version: "1" }, files: files("1"), targetWorldbook: "A" },
    ["A"],
  );
  await apply({ action: "update", instanceId: id, project: { id: "p", version: "2" }, files: files("2") }, ["A"]);
  await apply({ action: "migrate", instanceId: id, targetWorldbook: "B" }, ["A", "B"]);
  await apply({ action: "uninstall", instanceId: id }, ["B"]);
});

test("legacy conversion preserves content and other YAML namespaces, and is idempotent", async () => {
  const h = harness();
  const legacy = { cw_project_id: "old", cw_project_version: "v1", cw_entry_key: "one" };
  h.state.books.A = [
    { uid: 1, name: "old", content: "<%#\nother_namespace:\n  keep: yes\n%>body", extra: legacy },
    { uid: 2, name: "other", content: "unrelated" },
  ];
  const beforeB = clone(h.state.books.B);
  const result = await h.manager.convertLegacy(["A", "B"]);
  assert.equal(result.converted, 1);
  assert.equal(result.skipped, 0);
  const row = h.state.books.A.find((item) => item.uid === 1);
  assert.equal(namespace(row, "other_namespace").keep, "yes");
  assert.ok(row.content.includes("body"));
  assert.deepEqual(namespace(row, "workshop_entry"), {
    version: 1,
    project_id: "old",
    entry_key: "one",
    version_id: "v1",
  });
  assert.deepEqual(
    namespace(
      h.state.books.A.find((item) => item.name === registryName),
      "workshop_index",
    ).projects.map((p) => [p.project_id, p.version_id]),
    [["old", "v1"]],
  );
  assert.equal(h.state.books.A.find((item) => item.uid === 2).content, "unrelated");
  assert.deepEqual(h.state.books.B, beforeB);
  const after = clone(h.state.books);
  assert.equal((await h.manager.convertLegacy(["A", "B"])).converted, 0);
  assert.deepEqual(h.state.books, after);
});

test("legacy conversion skips conflicting identities without changing either project", async () => {
  const h = harness();
  const extra = { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "same" };
  h.state.books.A = [
    { uid: 1, name: "first", content: "first", extra },
    { uid: 2, name: "second", content: "second", extra: clone(extra) },
  ];
  const before = clone(h.state.books);
  const result = await h.manager.convertLegacy(["A", "B"]);
  assert.equal(result.converted, 0);
  assert.ok(result.skipped > 0);
  assert.deepEqual(h.state.books, before);
  assert.equal(h.state.writes, 0);
});

test("legacy EJS metadata containing an EJS terminator is serialized safely as YAML", async () => {
  const h = harness();
  h.state.books.A = [
    {
      uid: 1,
      name: "old",
      content: "body",
      extra: {
        cw_project_id: "p%>unsafe",
        cw_project_version: "v1",
        cw_entry_key: "key%>unsafe",
      },
    },
  ];
  const result = await h.manager.convertLegacy(["A", "B"]);
  assert.equal(result.converted, 1);
  const row = h.state.books.A.find((item) => item.uid === 1);
  const stamp = namespace(row, "workshop_entry");
  assert.equal(stamp.project_id, "p%>unsafe");
  assert.equal(stamp.entry_key, "key%>unsafe");
  assert.equal(contentBody(row), "body");
});

test("legacy EJS metadata converts to YAML without leaving the old identity block", async () => {
  const h = harness();
  const meta = {
    cw_project_id: "p",
    cw_project_version: "v1",
    cw_entry_key: "k",
    cw_project_name_display: "P",
    cw_name_format_version: 4,
  };
  h.state.books.A = [
    {
      uid: 1,
      name: "old",
      content: `<%# poem-workshop-meta:v1-start\n${JSON.stringify(meta)}\npoem-workshop-meta:v1-end %>body`,
    },
  ];
  const result = await h.manager.convertLegacy(["A", "B"]);
  assert.equal(result.converted, 1);
  const row = h.state.books.A.find((item) => item.uid === 1);
  assert.equal(contentBody(row), "body");
  assert.ok(!row.content.includes("poem-workshop-meta:v1"));
  assert.deepEqual(namespace(row, "workshop_entry"), { version: 1, project_id: "p", entry_key: "k", version_id: "v1" });
});

test("legacy EJS metadata with CRLF line endings and marker whitespace scans and converts cleanly", async () => {
  const h = harness();
  const meta = {
    cw_project_id: "p-crlf",
    cw_project_version: "1.0.0",
    cw_entry_key: "k-crlf",
    cw_project_name_display: "P",
    cw_name_format_version: 4,
  };
  h.state.books.A = [
    {
      uid: 1,
      name: "[WS]old-crlf",
      content: `<%#  poem-workshop-meta:v1-start \r\n${JSON.stringify(meta)}\r\n poem-workshop-meta:v1-end  %>\r\nbody`,
      extra: { cw_project_id: "p-crlf", cw_project_version: "1.0.0", cw_entry_key: "k-crlf" },
    },
  ];
  const scan = await h.manager.scan(["A"]);
  assert.equal(scan.ambiguous.length, 0);
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].projectId, "p-crlf");
  assert.equal(scan.instances[0].version, "1.0.0");
  assert.equal(scan.instances[0].source, "legacy");

  const result = await h.manager.convertLegacy(["A"]);
  assert.equal(result.converted, 1);
  assert.equal(result.skipped, 0);
  const row = h.state.books.A.find((item) => item.uid === 1);
  assert.equal(contentBody(row), "\r\nbody");
  assert.ok(!row.content.includes("poem-workshop-meta:"));
  assert.deepEqual(namespace(row, "workshop_entry"), {
    version: 1,
    project_id: "p-crlf",
    entry_key: "k-crlf",
    version_id: "1.0.0",
  });
});

test("legacy conversion rejects changed or invalid confirmed scope without writes", async () => {
  const h = harness();
  h.state.books.A = [
    { uid: 1, name: "old", content: "body", extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "k" } },
  ];
  const before = clone(h.state.books);
  for (const scope of [["A", "B", "C"], ["A", "A", "B"], [], undefined]) {
    await assert.rejects(h.manager.convertLegacy(scope), /重新扫描并确认/);
    assert.deepEqual(h.state.books, before);
    assert.equal(h.state.writes, 0);
  }
  h.state.beforeRead = (name) => {
    if (name === "A") delete h.state.books.B;
  };
  await assert.rejects(h.manager.convertLegacy(["A", "B"]), /重新扫描并确认/);
  assert.deepEqual(h.state.books, { A: before.A });
  assert.equal(h.state.writes, 0);
});

test("scan supports explicit worldbook scope and convertLegacy works on a selected subset", async () => {
  const h = harness();
  h.state.books.A = [
    {
      uid: 1,
      name: "old-a",
      content: "body-a",
      extra: { cw_project_id: "p1", cw_project_version: "1", cw_entry_key: "k1" },
    },
  ];
  h.state.books.B = [
    {
      uid: 2,
      name: "old-b",
      content: "body-b",
      extra: { cw_project_id: "p2", cw_project_version: "1", cw_entry_key: "k2" },
    },
  ];

  const scoped = await h.manager.scan(["A"]);
  assert.deepEqual(scoped.scope.worldbooks, ["A"]);
  assert.deepEqual(
    scoped.instances.map((item) => item.projectId),
    ["p1"],
  );

  const emptyScope = await h.manager.scan([]);
  assert.deepEqual(emptyScope.scope.worldbooks, []);
  assert.equal(emptyScope.instances.length, 0);

  const converted = await h.manager.convertLegacy(["A"]);
  assert.deepEqual(converted, { converted: 1, skipped: 0 });
  assert.equal(
    namespace(
      h.state.books.A.find((item) => item.uid === 1),
      "workshop_entry",
    ).project_id,
    "p1",
  );
  assert.equal(h.state.books.B[0].content, "body-b");
});

test("unclosed EJS comments are rejected on preview and skipped per-group during legacy conversion", async () => {
  const h = harness();
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "p", version: "1" },
      files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "Bad", content: "text <%# unclosed" }] }) },
      targetWorldbook: "A",
    }),
    /未闭合的 EJS 注释/,
  );
  assert.equal(h.state.writes, 0);

  h.state.books.A = [
    {
      uid: 1,
      name: "broken-1",
      content: "safe",
      extra: { cw_project_id: "bad", cw_project_version: "1", cw_entry_key: "k1" },
    },
    {
      uid: 2,
      name: "broken-2",
      content: "has <%# unclosed",
      extra: { cw_project_id: "bad", cw_project_version: "1", cw_entry_key: "k2" },
    },
    {
      uid: 3,
      name: "healthy",
      content: "good body",
      extra: { cw_project_id: "good", cw_project_version: "2", cw_entry_key: "g1" },
    },
  ];
  const badBefore = clone(h.state.books.A.slice(0, 2).map(persistBook));
  const result = await h.manager.convertLegacy(["A", "B"]);
  assert.deepEqual(result, { converted: 1, skipped: 1 });
  assert.deepEqual(h.state.books.A.slice(0, 2), badBefore);
  assert.deepEqual(
    namespace(
      h.state.books.A.find((row) => row.uid === 3),
      "workshop_entry",
    ),
    {
      version: 1,
      project_id: "good",
      entry_key: "g1",
      version_id: "2",
    },
  );
  assert.deepEqual(
    namespace(
      h.state.books.A.find((row) => row.name === registryName),
      "workshop_index",
    ).projects.map((p) => p.project_id),
    ["good"],
  );
});

test("hybrid updates to regex-only and worldbook-only clean up removed locations and decouple ownership", async () => {
  const h = harness();
  const hybridToRegex = await install(h, "A", "1");
  const toRegexPreview = await h.manager.preview({
    action: "update",
    instanceId: hybridToRegex,
    project: { id: "p", version: "2" },
    files: { regex: files("2").regex },
  });
  assert.deepEqual(toRegexPreview.target, { worldbook: null, character: "avatar.png" });
  await h.manager.confirm(toRegexPreview.previewId);
  assert.deepEqual(entries(h.state.books.A), []);
  assert.deepEqual(
    namespace(
      h.state.books.A.find((row) => row.name === registryName),
      "workshop_index",
    ).projects,
    [],
  );
  delete h.state.books.A;
  const regexOnlyScan = await h.manager.scan();
  assert.equal(regexOnlyScan.instances.length, 1);
  assert.deepEqual(regexOnlyScan.instances[0].location, { worldbook: null, character: "avatar.png" });
  assert.equal(regexOnlyScan.instances[0].entryCount, 0);
  assert.equal(regexOnlyScan.instances[0].regexCount, 1);

  h.state.books.A = [];
  h.state.regex = [];
  h.state.records = {};
  const hybridToBook = await install(h, "A", "1");
  const toBookPreview = await h.manager.preview({
    action: "update",
    instanceId: hybridToBook,
    project: { id: "p", version: "2" },
    files: { worldbook: files("2").worldbook },
  });
  assert.deepEqual(toBookPreview.target, { worldbook: "A", character: null });
  await h.manager.confirm(toBookPreview.previewId);
  assert.deepEqual(h.state.regex, []);
  h.state.character = "other.png";
  const bookOnlyScan = await h.manager.scan();
  assert.equal(bookOnlyScan.instances.length, 1);
  assert.deepEqual(bookOnlyScan.instances[0].location, { worldbook: "A", character: null });
  assert.equal(bookOnlyScan.instances[0].entryCount, 1);
  assert.equal(bookOnlyScan.instances[0].regexCount, 0);
});

test("orphaned workshop_index records allow reinstall and migration without disturbing sibling projects", async () => {
  const h = harness();
  const keepPreview = await h.manager.preview({
    action: "install",
    project: { id: "sibling", version: "1" },
    files: { worldbook: files("sibling-v1").worldbook },
    targetWorldbook: "A",
  });
  await h.manager.confirm(keepPreview.previewId);

  // Interrupted install writes entries + workshop_index into shared book A before failing final record save.
  const interrupted = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: files("interrupted-v1"),
    targetWorldbook: "A",
  });
  h.state.failFinalSave = true;
  await assert.rejects(h.manager.confirm(interrupted.previewId), /save interrupted/);

  // User manually removes project "p" entries and regexes, leaving "p" in shared workshop_index.
  h.state.books.A = h.state.books.A.filter(
    (row) => row.name === registryName || namespace(row, "workshop_entry")?.project_id !== "p",
  );
  h.state.regex = [];
  h.state.failFinalSave = false;

  const scanAfterManualDelete = await h.manager.scan();
  assert.deepEqual(
    scanAfterManualDelete.instances.map((i) => i.projectId),
    ["sibling"],
  );
  assert.deepEqual(scanAfterManualDelete.ambiguous, []);

  const reinstall = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "2" },
    files: { worldbook: files("reinstalled-v2").worldbook },
    targetWorldbook: "A",
  });
  await h.manager.confirm(reinstall.previewId);
  assert.equal(h.state.records[interrupted.instanceId], undefined);
  assert.deepEqual(
    namespace(
      h.state.books.A.find((row) => row.name === registryName),
      "workshop_index",
    ).projects.map((p) => [p.project_id, p.version_id]),
    [
      ["sibling", "1"],
      ["p", "2"],
    ],
  );

  // Uninstall p from A, leave an orphaned v1 index entry in A, install v3 in B, and migrate B -> A.
  const removeP = await h.manager.preview({ action: "uninstall", instanceId: reinstall.instanceId });
  await h.manager.confirm(removeP.previewId);
  const interruptedV1 = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { worldbook: files("orphan-v1").worldbook },
    targetWorldbook: "A",
  });
  // Standalone books have no final record save. Lose the read-back after the book reached the host.
  h.state.beforeUpdate = () => {
    h.state.fail = "A";
  };
  await assert.rejects(h.manager.confirm(interruptedV1.previewId), {
    writeOutcome: "partial_write",
    message: /read failed/,
  });
  h.state.beforeUpdate = null;
  h.state.fail = null;
  h.state.books.A = h.state.books.A.filter(
    (row) => row.name === registryName || namespace(row, "workshop_entry")?.project_id !== "p",
  );
  h.state.failFinalSave = false;

  const inB = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "3" },
    files: { worldbook: files("from-B-v3").worldbook },
    targetWorldbook: "B",
  });
  await h.manager.confirm(inB.previewId);
  const migrateToA = await h.manager.preview({
    action: "migrate",
    instanceId: inB.instanceId,
    targetWorldbook: "A",
  });
  await h.manager.confirm(migrateToA.previewId);
  assert.deepEqual(
    namespace(
      h.state.books.A.find((row) => row.name === registryName),
      "workshop_index",
    ).projects.map((p) => [p.project_id, p.version_id]),
    [
      ["sibling", "1"],
      ["p", "3"],
    ],
  );
});

test("YAML worldbook entry diffs pair as replacement across UID shifts, and [WS] unowned regexes or broken neighbor books are isolated", async () => {
  const h = harness();
  const id = await install(h, "A", "1");
  // Registry in A has uid 2, so updating entry (currently uid 1) assigns uid 3 while keeping source key "uid:1".
  const update = await h.manager.preview({
    action: "update",
    instanceId: id,
    project: { id: "p", version: "2" },
    files: { worldbook: files("2").worldbook, regex: files("2").regex },
  });
  const entryChanges = update.changes.filter((d) => d.kind === "worldbook" && !d.key.includes(" / 注册表 / "));
  assert.equal(entryChanges.length, 1);
  assert.equal(entryChanges[0].key, "uid:1");
  assert.notEqual(entryChanges[0].before, null);
  assert.notEqual(entryChanges[0].after, null);

  // Pending cleanup on current character is not blocked by an unrelated broken/ambiguous worldbook.
  const h2 = harness();
  h2.state.books.Broken = [{ uid: 1, name: "[WS] unowned", content: "x" }];
  const regPreview = await h2.manager.preview({
    action: "install",
    project: { id: "reg-only", version: "1" },
    files: { regex: files("1").regex },
  });
  h2.state.failFinalSave = true;
  await assert.rejects(h2.manager.confirm(regPreview.previewId), /save interrupted/);
  assert.equal(h2.state.records[regPreview.instanceId].pending, true);
  h2.state.regex = [];
  h2.state.failFinalSave = false;
  const retryReg = await h2.manager.preview({
    action: "install",
    project: { id: "reg-only", version: "2" },
    files: { regex: files("2").regex },
  });
  await h2.manager.confirm(retryReg.previewId);
  assert.equal(h2.state.records[regPreview.instanceId], undefined);

  // [WS]-prefixed manual regex without workshop ID is treated as an ordinary user regex.
  h2.state.regex.push(
    persistRegex({
      id: "plain-uuid",
      script_name: " [WS] Unowned",
      enabled: true,
      find_regex: "a",
      replace_string: "b",
    }),
  );
  const wsScan = await h2.manager.scan();
  assert.equal(
    wsScan.ambiguous.some((item) => item.location.includes("plain-uuid")),
    false,
  );
});

function startPackJson(label = "v1", packName = "边境骑士团") {
  return JSON.stringify({
    format: "destiny-start-content",
    schemaVersion: 1,
    id: "pack-author-raw",
    name: packName,
    officialContentVersion: "1.0.0",
    contents: [
      {
        id: "eq-1",
        category: "武装",
        content: {
          source: "inline",
          kind: "equipment",
          data: {
            name: "制式长剑",
            type: "单手剑",
            tag: ["金属"],
            rarity: "uncommon",
            effect: { 锋利: label },
            description: `长剑说明 ${label}`,
            position: "主手",
          },
        },
      },
    ],
    openings: [
      {
        id: "op-1",
        name: "雪夜哨站",
        text: { value: `哨站剧情 ${label}`, mode: "required" },
        character: {
          race: { value: "人类", mode: "recommended" },
        },
        selections: [],
      },
    ],
  });
}

test("opening choices survive a release removing the library copy and reject a broken selection before writing", async () => {
  const h = harness();
  const pack = JSON.parse(startPackJson());
  const choices = [
    { content: { source: "official", kind: "item", name: "干粮" }, mode: "recommended" },
    { content: clone(pack.contents[0].content), mode: "required", placement: "inventory" },
  ];
  pack.openings[0].selections = choices;
  const release = (version, instanceId) => ({
    action: instanceId ? "update" : "install",
    instanceId,
    project: { id: "opening", version, entries: { worldbook: 0, regex: 0, start: 1 + pack.contents.length } },
    files: { start: JSON.stringify(pack) },
  });
  const first = await h.manager.preview(release("1"));
  await h.manager.confirm(first.previewId);
  pack.contents = [];
  const next = await h.manager.preview(release("2", first.instanceId));
  await h.manager.confirm(next.previewId);
  const saved = h.state.packs.start.external["cw:opening"];
  assert.deepEqual(saved.contents, []);
  assert.deepEqual(saved.openings[0].selections, choices);
  assert.equal(saved.officialContentVersion, pack.officialContentVersion);
  const before = clone(h.state.packs);
  const writes = h.state.characterWrites;
  pack.openings[0].selections[1].content = { source: "inline", kind: "equipment", id: "eq-1" };
  await assert.rejects(h.manager.preview(release("3", first.instanceId)), /开局设定包格式/);
  assert.deepEqual(h.state.packs, before);
  assert.equal(h.state.characterWrites, writes);
});

test("start-only uninstall restores its record after a proven slot race and allows a fresh retry", async () => {
  const h = harness();
  const install = await h.manager.preview({
    action: "install",
    project: { id: "start-mod", version: "1" },
    files: { start: startPackJson("v1") },
  });
  await h.manager.confirm(install.previewId);
  // Emulate a previously registered slot. Interrupted writes must still restore its old record.
  h.state.records[install.instanceId] = {
    instance: clone((await h.manager.scan()).instances[0]),
    baseline: { book: [], regex: [], start: clone(h.state.packs.start.external["cw:start-mod"]) },
  };
  const intent = { action: "uninstall", instanceId: install.instanceId };
  const preview = await h.manager.preview(intent);
  h.state.beforeUpdate = () => {
    h.state.packs.start.user = { presets: [{ id: "racing-user-edit" }] };
  };
  await assert.rejects(h.manager.confirm(preview.previewId), /角色开局设定已改变/);
  assert.equal(h.state.records[install.instanceId].pending, undefined);
  assert.ok(h.state.packs.start.external["cw:start-mod"]);
  h.state.beforeUpdate = null;
  const retry = await h.manager.preview(intent);
  await h.manager.confirm(retry.previewId);
  assert.equal(h.state.records[install.instanceId], undefined);
  assert.equal(h.state.packs.start.external?.["cw:start-mod"], undefined);
  assert.deepEqual(h.state.packs.start.user.presets, [{ id: "racing-user-edit" }]);
});

test("start-pack slot normalizes cw:<projectId> + [工坊] name, isolates user/third-party packs, adopts manual imports, and guards character integrity", async () => {
  const h = harness();
  const userPersonal = { presets: [{ id: "u1", name: "我的自定义预设" }] };
  const thirdPartyPack = {
    format: "destiny-start-content",
    schemaVersion: 1,
    id: "third-party-1",
    name: "好友分享包",
    officialContentVersion: "1.0.0",
    contents: [],
    openings: [],
  };
  h.state.packs.start = {
    user: clone(userPersonal),
    external: { "third-party-1": clone(thirdPartyPack) },
  };

  // 1. Start-only install normalizes outer id/name, leaves inner gameplay names intact, and preserves user + third-party packs.
  const p1 = await h.manager.preview({
    action: "install",
    project: { id: "start-mod", version: "1" },
    files: { start: startPackJson("v1") },
  });
  assert.deepEqual(p1.target, { worldbook: null, character: "avatar.png" });
  assert.ok(p1.changes.some((d) => d.kind === "start" && d.after?.includes("[工坊] 边境骑士团")));
  await h.manager.confirm(p1.previewId);

  const installedPack = h.state.packs.start.external["cw:start-mod"];
  assert.equal(installedPack.id, "cw:start-mod");
  assert.equal(installedPack.name, "[工坊] 边境骑士团");
  assert.equal(installedPack.openings[0].name, "雪夜哨站");
  assert.equal(installedPack.contents[0].content.data.name, "制式长剑");
  assert.deepEqual(h.state.packs.start.user, userPersonal);
  assert.deepEqual(h.state.packs.start.external["third-party-1"], thirdPartyPack);

  const scan1 = await h.manager.scan();
  assert.equal(scan1.instances.length, 1);
  assert.equal(scan1.instances[0].startCount, 2);
  assert.equal(scan1.instances[0].state, "clean");

  // Duplicate install of the same project's start pack on the same character is rejected.
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "start-mod", version: "2" },
      files: { start: startPackJson("v2") },
    }),
    /已安装此作品的开局设定/,
  );

  // 2. Local edit inside dp_content.external["cw:start-mod"] is detected as localChanged and surfaced in playerChanges on update.
  h.state.packs.start.external["cw:start-mod"].openings[0].text.value = "玩家手改剧情";
  const scanEdited = await h.manager.scan();
  assert.equal(scanEdited.instances[0].state, "localChanged");

  const pUpdate = await h.manager.preview({
    action: "update",
    instanceId: p1.instanceId,
    project: { id: "start-mod", version: "2" },
    files: { worldbook: files("wb-v2").worldbook, start: startPackJson("v2", "[工坊] 边境骑士团") },
    targetWorldbook: "A",
  });
  assert.ok(pUpdate.playerChanges.some((d) => d.kind === "start" && d.after?.includes("玩家手改剧情")));
  await h.manager.confirm(pUpdate.previewId);
  assert.equal(h.state.packs.start.external["cw:start-mod"].name, "[工坊] 边境骑士团");
  assert.equal(h.state.packs.start.external["cw:start-mod"].openings[0].text.value, "哨站剧情 v2");

  // Migrating hybrid instance's worldbook A -> B keeps start pack intact on current character.
  h.state.packs.start.external["cw:start-mod"].openings[0].text.value = "迁移前的修改";
  const writesBeforeMove = h.state.characterWrites;
  const pMigrate = await h.manager.preview({
    action: "migrate",
    instanceId: p1.instanceId,
    targetWorldbook: "B",
  });
  await h.manager.confirm(pMigrate.previewId);
  assert.equal(h.state.characterWrites, writesBeforeMove);
  assert.equal(entries(h.state.books.A).length, 0);
  assert.equal(entries(h.state.books.B).length, 1);
  assert.equal(h.state.packs.start.external["cw:start-mod"].openings[0].text.value, "迁移前的修改");

  // Uninstalling removes worldbook + cw:start-mod while keeping user & third-party packs untouched.
  const pUninstall = await h.manager.preview({ action: "uninstall", instanceId: p1.instanceId });
  assert.ok(pUninstall.playerChanges.some((d) => d.kind === "start" && d.after?.includes("迁移前的修改")));
  await h.manager.confirm(pUninstall.previewId);
  assert.equal(h.state.packs.start.external["cw:start-mod"], undefined);
  assert.deepEqual(h.state.packs.start.user, userPersonal);
  assert.deepEqual(h.state.packs.start.external["third-party-1"], thirdPartyPack);

  // 3. Manually imported cw:<projectId> pack (no script record) is discovered as baselineUnknown and can be adopted via update.
  const manualPack = JSON.parse(startPackJson("manual"));
  manualPack.id = "cw:manual-proj";
  manualPack.name = "[工坊] 手动导入包";
  h.state.packs.start.external["cw:manual-proj"] = manualPack;

  const scanManual = await h.manager.scan();
  const manualInst = scanManual.instances.find((i) => i.projectId === "manual-proj");
  assert.ok(manualInst);
  assert.equal(manualInst.state, "baselineUnknown");
  assert.equal(manualInst.startCount, 2);

  const adoptPreview = await h.manager.preview({
    action: "update",
    instanceId: manualInst.instanceId,
    project: { id: "manual-proj", version: "5" },
    files: { start: startPackJson("adopted-v5", "手动导入包") },
  });
  await h.manager.confirm(adoptPreview.previewId);
  const scanAdopted = await h.manager.scan();
  const adoptedInst = scanAdopted.instances.find((i) => i.projectId === "manual-proj");
  assert.equal(adoptedInst.version, "5");
  assert.equal(adoptedInst.state, "clean");

  // 4. Hybrid worldbook + start instance scanned from a different character reports baselineUnknown (not false localChanged).
  const hybridPreview = await h.manager.preview({
    action: "install",
    project: { id: "hybrid-start", version: "1" },
    files: { worldbook: files("hybrid-start").worldbook, start: startPackJson("h1", "混合包") },
    targetWorldbook: "A",
  });
  await h.manager.confirm(hybridPreview.previewId);
  assert.equal((await h.manager.scan()).instances.find((i) => i.projectId === "hybrid-start").state, "clean");
  const savedChar = h.state.character;
  const savedPacks = h.state.packs;
  h.state.character = "OtherHero";
  h.state.packs = { start: null };
  const otherCharScan = await h.manager.scan();
  assert.equal(otherCharScan.instances.find((i) => i.projectId === "hybrid-start").state, "baselineUnknown");
  h.state.character = savedChar;
  h.state.packs = savedPacks;
  const hybridInst = (await h.manager.scan()).instances.find((i) => i.projectId === "hybrid-start");
  const rmHybrid = await h.manager.preview({ action: "uninstall", instanceId: hybridInst.instanceId });
  await h.manager.confirm(rmHybrid.previewId);
  assert.equal("cw:hybrid-start" in h.state.packs.start.external, false);

  // 5. Malformed cw:broken only blocks project "broken" (not unrelated start packs or regexes/binding) and offers one-click cleanup.
  h.state.packs.start.external["cw:broken"] = { id: "wrong-id", format: "destiny-start-content" };
  const brokenScan = await h.manager.scan();
  const brokenItem = brokenScan.ambiguous.find((a) => a.location.includes("cw:broken"));
  assert.ok(brokenItem?.repair?.kind === "remove-start-pack");
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "broken", version: "1" },
      files: { start: startPackJson("v1") },
    }),
    (error) => {
      assert.match(error.message, /当前角色卡（工坊开局设定缺少有效项目标识）.*已安装模组.*待核对内容/);
      assert.doesNotMatch(error.message, /cw:broken|avatar\.png|请先手动移除/);
      assert.doesNotMatch(error.message, /目标世界书|来源世界书/);
      return true;
    },
  );
  // Unrelated start pack installs cleanly even while cw:broken is present.
  const unrelatedStart = await h.manager.preview({
    action: "install",
    project: { id: "another-start", version: "1" },
    files: { start: startPackJson("v1") },
  });
  await h.manager.confirm(unrelatedStart.previewId);
  assert.ok(h.state.packs.start.external["cw:another-start"]);
  // One-click cleanup removes cw:broken while preserving user, third-party, and healthy packs.
  const cleanedStart = await h.manager.repairAmbiguous([], [brokenItem.repair.id]);
  assert.deepEqual(cleanedStart, { repaired: 1, skipped: 0 });
  assert.equal(h.state.packs.start.external["cw:broken"], undefined);
  assert.deepEqual(h.state.packs.start.user, userPersonal);
  assert.ok(h.state.packs.start.external["cw:another-start"]);

  // Pure worldbook-only install to book A remains unaffected.
  const wbOnly = await h.manager.preview({
    action: "install",
    project: { id: "wb-only", version: "1" },
    files: { worldbook: files("wb-only").worldbook },
    targetWorldbook: "A",
  });
  await h.manager.confirm(wbOnly.previewId);
  assert.equal(entries(h.state.books.A).length, 1);
});

test("installing a compound project into an existing legacy SillyTavern worldbook succeeds when TH backfills implicit keys", async () => {
  const h = harness();
  // Mirror SillyTavern's default Eldoria.json entry after initial getWorldbook():
  // missing newer implicit keys (triggers, characterFilter, match*, ignoreBudget, outletName)
  // and undefined keys_secondary.logic before TavernHelper's first replaceWorldbook().
  h.state.books.Eldoria = [
    {
      uid: 0,
      name: "eldoria",
      enabled: true,
      strategy: {
        type: "selective",
        keys: ["eldoria"],
        keys_secondary: { logic: undefined, keys: [] },
        scan_depth: "same_as_global",
      },
      position: { type: "before_character_definition", role: "system", depth: 4, order: 100 },
      content: "Original lore entry",
      probability: 100,
      recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null },
      effect: { sticky: null, cooldown: null, delay: null },
      addMemo: true,
      group: "",
      groupOverride: false,
      groupWeight: 100,
      caseSensitive: null,
      matchWholeWords: null,
      useGroupScoring: null,
      automationId: "",
    },
  ];
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "combo-legacy-wb", version: "1", title: "三合一", projectType: "世界与事件" },
    files: {
      worldbook: files("combo").worldbook,
      regex: files("combo").regex,
      start: startPackJson("combo-v1", "复合开局"),
    },
    targetWorldbook: "Eldoria",
  });
  const result = await h.manager.confirm(preview.previewId);
  assert.equal(result.action, "install");
  assert.equal(h.state.books.Eldoria.find((row) => row.uid === 0)?.content, "Original lore entry");
  assert.equal(h.state.regex.length, 1);
  assert.ok(h.state.packs.start.external["cw:combo-legacy-wb"]);
  const installed = result.scan.instances.find((i) => i.projectId === "combo-legacy-wb");
  assert.equal(installed?.state, "clean");
});

test("preview and confirm only scan involved worldbooks instead of all unrelated books", async () => {
  const h = harness();
  h.state.books.Unrelated1 = [{ uid: 1, name: "u1", content: "x" }];
  h.state.books.Unrelated2 = [{ uid: 1, name: "u2", content: "y" }];
  const readBooks = [];
  h.state.beforeRead = (name) => {
    readBooks.push(name);
  };
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "scoped-proj", version: "1", title: "局部扫描" },
    files: files("scoped"),
    targetWorldbook: "A",
  });
  const result = await h.manager.confirm(preview.previewId);
  assert.ok(readBooks.length > 0);
  assert.ok(
    readBooks.every((name) => name === "A"),
    `expected only target worldbook A to be read, got: ${readBooks.join(", ")}`,
  );
  assert.deepEqual(result.scan.scope.worldbooks, ["A"]);
  const installed = result.scan.instances.find((i) => i.projectId === "scoped-proj");
  assert.equal(installed?.source, "native");
  assert.equal(installed?.state, "clean");
});

test("compatibility mode formats worldbook entries for v4.3 cards and blocks start packs", async () => {
  const h = harness({ compatibilityMode: true });
  const worldbook = JSON.stringify({
    entries: [
      { uid: 1, comment: "[DLC][角色][艾莉]基础", content: "c1" },
      { uid: 2, comment: "[DLC][事件][血月]触发", content: "c2" },
      { uid: 3, comment: "[DLC][世界与事件][北方王国]地理", content: "c3" },
      { uid: 4, comment: "[DLC][玩法机制][钓鱼]规则", content: "c4" },
      { uid: 5, comment: "[命定系统]奥瑞利亚核心", content: "c5" },
    ],
  });
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "compat-proj", version: "1", title: "兼容合集", projectType: "世界与事件" },
    files: { worldbook },
    targetWorldbook: "A",
  });
  const result = await h.manager.confirm(preview.previewId);
  const names = entries(h.state.books.A).map((row) => row.name);
  assert.deepEqual(names, [
    "[WS][DLC][角色][艾莉]基础",
    "[WS][DLC][事件][血月]触发",
    "[WS][DLC][扩展][北方王国]地理",
    "[WS][DLC][扩展][钓鱼]规则",
    "[WS][命定系统]奥瑞利亚核心",
  ]);
  const installed = result.scan.instances.find((i) => i.projectId === "compat-proj");
  assert.equal(installed?.state, "clean");

  await assert.rejects(
    () =>
      h.manager.preview({
        action: "install",
        project: { id: "compat-start", version: "1", title: "开局包", projectType: "开局设定" },
        files: { start: startPackJson("compat-start-v1", "开局") },
      }),
    /不支持开局设定包/,
  );
});

test("scan computes per-instance and scope token estimates reusing domain rules", async () => {
  const h = harness();
  h.state.books.A.push(
    {
      uid: 100,
      name: "基础世界观",
      enabled: true,
      strategy: { type: "constant", keys: [] },
      content: "这是一段基础世界书的常驻设定文本。",
    },
    {
      uid: 101,
      name: "基础已关闭条目",
      enabled: false,
      strategy: { type: "selective", keys: ["秘境"] },
      content: "关闭的基础条目内容。",
    },
  );
  const worldbook = JSON.stringify({
    entries: [
      {
        uid: 1,
        comment: "常驻角色卡",
        enabled: true,
        constant: true,
        content: "<% if (true) { %>常驻角色描述内容<% } %>",
      },
      {
        uid: 2,
        comment: "按需触发事件",
        enabled: true,
        constant: false,
        key: ["酒馆"],
        content: "按需触发的事件剧情描述。",
      },
      {
        uid: 3,
        comment: "默认关闭设定",
        enabled: false,
        constant: true,
        content: "未开启的备用设定。",
      },
    ],
  });
  const regex = JSON.stringify([
    { id: "r-enabled", scriptName: "启用正则", disabled: false, findRegex: "a", replaceString: "b" },
    { id: "r-disabled", scriptName: "禁用正则", disabled: true, findRegex: "c", replaceString: "d" },
  ]);
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "tok-proj", version: "1", title: "估算测试" },
    files: { worldbook, regex },
    targetWorldbook: "A",
  });
  const result = await h.manager.confirm(preview.previewId);
  const inst = result.scan.instances.find((i) => i.projectId === "tok-proj");
  assert.ok(inst?.tokenEstimate);
  assert.equal(inst.tokenEstimate.constantCount, 1);
  assert.equal(inst.tokenEstimate.conditionalCount, 1);
  assert.equal(inst.tokenEstimate.disabledCount, 1);
  assert.equal(inst.tokenEstimate.hasEjs, true);
  assert.equal(inst.tokenEstimate.ejsEntryCount, 1);
  assert.ok(inst.tokenEstimate.constantTokens > 0);
  assert.ok(inst.tokenEstimate.conditionalTokens > 0);
  assert.ok(inst.tokenEstimate.disabledTokens > 0);
  assert.equal(inst.regexCount, 2);
  assert.equal(inst.enabledRegexCount, 1);

  const summary = result.scan.tokenSummary;
  assert.ok(summary);
  // Internal workshop_index row must not be counted in total or other.
  assert.equal(summary.other.constantCount, 1);
  assert.equal(summary.other.disabledCount, 1);
  assert.equal(summary.installed.constantCount, 1);
  assert.equal(summary.installed.conditionalCount, 1);
  assert.equal(summary.installed.disabledCount, 1);
  assert.equal(summary.total.constantTokens, summary.installed.constantTokens + summary.other.constantTokens);
  assert.equal(summary.total.conditionalTokens, summary.installed.conditionalTokens + summary.other.conditionalTokens);
  assert.equal(summary.total.disabledTokens, summary.installed.disabledTokens + summary.other.disabledTokens);
});

test("persists version-scoped authorTokenEstimate across scan, migrate, and update", async () => {
  const h = harness();
  const worldbook = JSON.stringify({
    entries: [{ uid: 1, comment: "测试条目", enabled: true, constant: true, content: "正文内容" }],
  });
  const v1Estimate = {
    schemaVersion: 1,
    constant: { min: 500, max: 800 },
    peak: { min: 1000, max: 1500 },
  };
  const v2Estimate = {
    schemaVersion: 1,
    constant: { min: 1200, max: 1600 },
    peak: { min: 2000, max: 2400 },
  };

  // Install v1 with authorTokenEstimate (including per-entry entries that must be stripped from local records).
  const installPreview = await h.manager.preview({
    action: "install",
    project: {
      id: "author-tok",
      version: "v1",
      title: "作者估算测试",
      authorTokenEstimate: { ...v1Estimate, entries: { "entry-1": { constant: { min: 500, max: 800 } } } },
    },
    files: { worldbook },
    targetWorldbook: "A",
  });
  const installed = await h.manager.confirm(installPreview.previewId);
  const inst1 = installed.scan.instances.find((i) => i.projectId === "author-tok");
  assert.deepEqual(inst1?.authorTokenEstimate, v1Estimate);

  // Subsequent scan preserves v1's authorTokenEstimate.
  const rescanned = await h.manager.scan(["A", "B"]);
  assert.deepEqual(rescanned.instances.find((i) => i.projectId === "author-tok")?.authorTokenEstimate, v1Estimate);

  // Migrating worldbook preserves v1's authorTokenEstimate.
  const migratePreview = await h.manager.preview({
    action: "migrate",
    instanceId: inst1.instanceId,
    targetWorldbook: "B",
  });
  const migrated = await h.manager.confirm(migratePreview.previewId);
  assert.deepEqual(migrated.scan.instances.find((i) => i.projectId === "author-tok")?.authorTokenEstimate, v1Estimate);

  // Updating to v2 replaces with v2's authorTokenEstimate.
  const updatePreview = await h.manager.preview({
    action: "update",
    instanceId: migrated.scan.instances.find((i) => i.projectId === "author-tok").instanceId,
    project: { id: "author-tok", version: "v2", title: "作者估算测试", authorTokenEstimate: v2Estimate },
    files: { worldbook },
  });
  const updated = await h.manager.confirm(updatePreview.previewId);
  assert.deepEqual(updated.scan.instances.find((i) => i.projectId === "author-tok")?.authorTokenEstimate, v2Estimate);

  // Updating to v3 without authorTokenEstimate clears stale estimate.
  const clearPreview = await h.manager.preview({
    action: "update",
    instanceId: migrated.scan.instances.find((i) => i.projectId === "author-tok").instanceId,
    project: { id: "author-tok", version: "v3", title: "作者估算测试", authorTokenEstimate: null },
    files: { worldbook },
  });
  const cleared = await h.manager.confirm(clearPreview.previewId);
  assert.equal(cleared.scan.instances.find((i) => i.projectId === "author-tok")?.authorTokenEstimate, undefined);
});

test("reports human-readable targetName and repairs damaged index, broken entries, unversioned regex, and pending records while ignoring manual [工坊] user rows", async () => {
  const h = harness();
  const goodId = await install(h, "A");
  // Corrupt the index entry in book A.
  const indexRow = h.state.books.A.find((row) => row.name === registryName);
  indexRow.content = "<%#\nworkshop_index: [broken\n%>";
  // Add a corrupted workshop entry (repairable) and a marker-only user entry (ignored as normal user content).
  h.state.books.A.push(
    {
      uid: 901,
      name: "[工坊]损坏条目测试",
      enabled: true,
      content: "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: broken\n%>",
    },
    {
      uid: 902,
      name: "[工坊]玩家自建条目",
      enabled: true,
      content: "玩家自己写的设定",
    },
  );
  // Add an unversioned workshop regex (explicit cw- prefix) and a healthy user regex.
  h.state.regex.push(
    {
      id: "cw-legacy-bad-regex",
      script_name: "[工坊]旧版异常正则",
      enabled: true,
      find_regex: "a",
      replace_string: "b",
      trim_strings: [],
      source: { user_input: false, ai_output: true, slash_command: false, world_info: false, reasoning: false },
      destination: { display: true, prompt: false },
      run_on_edit: false,
      min_depth: null,
      max_depth: null,
    },
    {
      id: "user-regex",
      script_name: "玩家自建正则",
      enabled: true,
      find_regex: "x",
      replace_string: "y",
      trim_strings: [],
      source: { user_input: false, ai_output: true, slash_command: false, world_info: false, reasoning: false },
      destination: { display: true, prompt: false },
      run_on_edit: false,
      min_depth: null,
      max_depth: null,
    },
  );
  h.state.rawRegex = h.state.regex.map(rawRegex);
  // Add a stuck pending record with a residual worldbook entry.
  h.state.books.A.push({
    uid: 903,
    name: "[工坊]中断残留条目",
    enabled: true,
    content:
      '残留\n<%#\nworkshop_entry:\n  version: 1\n  project_id: stuck-proj\n  entry_key: stuck-k\n  version_id: "1"\n%>',
  });
  h.state.records["pending-1"] = {
    pending: true,
    instance: {
      instanceId: "pending-1",
      projectId: "stuck-proj",
      version: "1",
      location: { worldbook: "A", character: null },
      source: "native",
      state: "baselineUnknown",
      entryCount: 1,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [], regex: [], start: null },
  };

  const scan = await h.manager.scan(["A"]);
  const indexItem = scan.ambiguous.find((a) => a.repair?.kind === "rebuild-index");
  const brokenEntryItem = scan.ambiguous.find((a) => a.repair?.kind === "remove-book-entry");
  const markerOnlyItem = scan.ambiguous.find((a) => a.targetName?.includes("玩家自建条目"));
  const badRegexItem = scan.ambiguous.find((a) => a.repair?.kind === "remove-regex");
  const pendingItem = scan.ambiguous.find((a) => a.repair?.kind === "clear-pending");

  assert.ok(indexItem?.targetName?.includes("工坊项目注册表"));
  assert.ok(brokenEntryItem?.targetName?.includes("损坏条目测试"));
  assert.equal(markerOnlyItem, undefined);
  assert.ok(badRegexItem?.targetName?.includes("旧版异常正则"));
  assert.ok(pendingItem?.repair?.instanceId === "pending-1");

  const repairIds = [indexItem.repair.id, brokenEntryItem.repair.id, badRegexItem.repair.id, pendingItem.repair.id];
  const outcome = await h.manager.repairAmbiguous(["A"], repairIds);
  assert.deepEqual(outcome, { repaired: 4, skipped: 0 });

  // After repair: healthy mod & marker-only user row & user regex remain; index is rebuilt; pending record is gone.
  const after = await h.manager.scan(["A"]);
  assert.ok(after.instances.some((i) => i.instanceId === goodId));
  assert.equal(h.state.records["pending-1"], undefined);
  assert.equal(
    h.state.books.A.some((row) => row.name === "[工坊]损坏条目测试"),
    false,
  );
  assert.equal(
    h.state.books.A.some((row) => row.name === "[工坊]玩家自建条目"),
    true,
  );
  assert.equal(
    h.state.regex.some((row) => row.id === "cw-legacy-bad-regex"),
    false,
  );
  assert.equal(
    h.state.regex.some((row) => row.id === "user-regex"),
    true,
  );
  assert.equal(h.state.regex.length, 2);
  assert.equal(after.ambiguous.length, 0);
});

test("uninstalling a healthy mod is not blocked by an unrelated damaged index or broken entry in the same worldbook", async () => {
  const h = harness();
  const goodId = await install(h, "A");
  const indexRow = h.state.books.A.find((row) => row.name === registryName);
  indexRow.content = "<%#\nworkshop_index: [broken\n%>";
  h.state.books.A.push({
    uid: 999,
    name: "[工坊]无关损坏条目",
    enabled: true,
    content: "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: broken\n%>",
  });

  const preview = await h.manager.preview({ action: "uninstall", instanceId: goodId });
  await h.manager.confirm(preview.previewId);

  assert.equal(h.state.records[goodId], undefined);
  // Unrelated broken entry is untouched by uninstalling the healthy mod.
  assert.equal(
    h.state.books.A.some((row) => row.name === "[工坊]无关损坏条目"),
    true,
  );
});

test("repairAmbiguous handles cross-character and deleted-book pending cleanup while skipping out-of-scope existing books", async () => {
  const h = harness();
  h.state.helperVersion = "4.12.0";
  h.state.regex.push({
    id: "cw-legacy-bad-regex",
    script_name: "[工坊]旧版异常正则",
    enabled: true,
    find_regex: "a",
    replace_string: "b",
    trim_strings: [],
    source: { user_input: false, ai_output: true, slash_command: false, world_info: false, reasoning: false },
    destination: { display: true, prompt: false },
    run_on_edit: false,
    min_depth: null,
    max_depth: null,
  });
  h.state.books.A.push({
    uid: 901,
    name: "[工坊]损坏条目",
    enabled: true,
    content: "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: broken\n%>",
  });

  // Even on TavernHelper < 4.13.1, regex cleanup is not blocked (surfaces warning instead) and supports empty worldbooks [].
  const scan = await h.manager.scan(["A"]);
  const badRegexItem = scan.ambiguous.find((a) => a.repair?.kind === "remove-regex");
  const brokenEntryItem = scan.ambiguous.find((a) => a.repair?.kind === "remove-book-entry");
  assert.ok(badRegexItem?.repair && brokenEntryItem?.repair);
  assert.match(badRegexItem.repair.warning ?? "", /低于 4\.13\.1/);
  const regexOnly = await h.manager.repairAmbiguous([], [badRegexItem.repair.id]);
  assert.deepEqual(regexOnly, { repaired: 1, skipped: 0 });
  assert.equal(h.state.regex.length, 0);

  // Cross-character pending record on in-scope book A and deleted-book pending record are both repairable,
  // while out-of-scope existing book B pending record is skipped.
  h.state.records["pending-cross-char"] = {
    pending: true,
    instance: {
      instanceId: "pending-cross-char",
      projectId: "cross-proj",
      version: "1",
      location: { worldbook: "A", character: "other-card.png" },
      source: "native",
      state: "baselineUnknown",
      entryCount: 0,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [], regex: [], start: null },
  };
  h.state.records["pending-deleted-book"] = {
    pending: true,
    instance: {
      instanceId: "pending-deleted-book",
      projectId: "deleted-book-proj",
      version: "1",
      location: { worldbook: "DeletedBook", character: "avatar.png" },
      source: "native",
      state: "baselineUnknown",
      entryCount: 0,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [], regex: [], start: null },
  };
  h.state.records["pending-out-of-scope"] = {
    pending: true,
    instance: {
      instanceId: "pending-out-of-scope",
      projectId: "other-book-proj",
      version: "1",
      location: { worldbook: "B", character: "avatar.png" },
      source: "native",
      state: "baselineUnknown",
      entryCount: 0,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [], regex: [], start: null },
  };
  const scopeScan = await h.manager.scan(["A"]);
  const crossItem = scopeScan.ambiguous.find((a) => a.repair?.instanceId === "pending-cross-char");
  const deletedItem = scopeScan.ambiguous.find((a) => a.repair?.instanceId === "pending-deleted-book");
  assert.ok(crossItem?.repair?.warning?.includes("另一张角色卡"));
  assert.ok(deletedItem?.repair?.warning?.includes("不存在或已改名"));
  assert.equal(
    scopeScan.ambiguous.some((a) => a.repair?.instanceId === "pending-out-of-scope"),
    false,
  );
  const outcome = await h.manager.repairAmbiguous(
    ["A"],
    [crossItem.repair.id, deletedItem.repair.id, "clear-pending:pending-out-of-scope"],
  );
  assert.deepEqual(outcome, { repaired: 2, skipped: 1 });
  assert.equal(h.state.records["pending-cross-char"], undefined);
  assert.equal(h.state.records["pending-deleted-book"], undefined);
  assert.ok(h.state.records["pending-out-of-scope"]);
});

test("auto-heals damaged or duplicate index on install/convert, deduplicates copies & local records safely, and isolates character slots", async () => {
  const h = harness();
  const idA = await install(h, "A", "1");

  // 1. Corrupt and duplicate the index in A: installing an unrelated mod auto-heals the index while harvesting metadata.
  const origIndex = h.state.books.A.find((row) => row.name === registryName);
  h.state.books.A.push(clone(origIndex), {
    uid: 800,
    name: registryName,
    enabled: false,
    content: "<%#\nworkshop_index: [broken\n%>",
  });
  const modB = await h.manager.preview({
    action: "install",
    project: { id: "mod-b", version: "1", title: "新模组B" },
    files: { worldbook: files("mod-b").worldbook },
    targetWorldbook: "A",
  });
  await h.manager.confirm(modB.previewId);
  const registriesAfter = h.state.books.A.filter((row) => row.name === registryName);
  assert.equal(registriesAfter.length, 1);
  const healedIndex = namespace(registriesAfter[0], "workshop_index");
  assert.deepEqual(healedIndex.projects.map((p) => p.project_id).sort(), ["mod-b", "p"]);

  // 2. Duplicate copies of same project in A: repair removes only the redundant copy and restores the healthy primary copy.
  h.state.books.A.push({
    uid: 801,
    name: "[WS]旧副本",
    enabled: true,
    content: "old copy body",
    extra: { cw_project_id: "p", cw_project_version: "0", cw_entry_key: "old-k" },
  });
  const dupScan = await h.manager.scan(["A"]);
  const dupRepair = dupScan.ambiguous.find((a) => a.repair?.kind === "remove-book-group");
  assert.ok(dupRepair?.repair);
  await h.manager.repairAmbiguous(["A"], [dupRepair.repair.id]);
  const afterDup = await h.manager.scan(["A"]);
  assert.ok(afterDup.instances.some((i) => i.instanceId === idA));
  assert.equal(
    h.state.books.A.some((row) => row.name === "[WS]旧副本"),
    false,
  );

  // 3. Duplicate local records (prune-records) preserve live native character regex ownership on redundant records.
  const liveRegexId = h.state.regex[0].id;
  h.state.records["dup-rec-with-regex"] = {
    instance: {
      instanceId: "dup-rec-with-regex",
      projectId: "mod-b",
      version: "1",
      location: { worldbook: "A", character: "avatar.png" },
      source: "native",
      state: "clean",
      entryCount: 1,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [], regex: [clone(h.state.regex[0])], start: null },
  };
  h.state.records["dup-rec-empty"] = {
    instance: {
      instanceId: "dup-rec-empty",
      projectId: "mod-b",
      version: "1",
      location: { worldbook: "A", character: null },
      source: "native",
      state: "clean",
      entryCount: 1,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [], regex: [], start: null },
  };
  const pruneScan = await h.manager.scan(["A"]);
  const pruneItem = pruneScan.ambiguous.find((a) => a.repair?.kind === "prune-records");
  assert.ok(pruneItem?.repair);
  await h.manager.repairAmbiguous(["A"], [pruneItem.repair.id]);
  assert.ok(
    Object.values(h.state.records).some((r) => r.baseline.regex.some((row) => row.id === liveRegexId)),
    "live regex ownership must survive prune-records",
  );

  // 4. Non-object dp_content.user is preserved verbatim; corrupted dp_content.external blocks start only (never regex/bind) and resets while preserving user.
  h.state.packs.start = { user: "custom-card-string", external: "broken-external" };
  const containerScan = await h.manager.scan(["A"]);
  const resetItem = containerScan.ambiguous.find((a) => a.repair?.kind === "reset-start-container");
  assert.ok(resetItem?.repair);
  // Pure worldbook + bindWorldbook AND regex-only install still succeed while dp_content.external is broken.
  const bindWhileStartBroken = await h.manager.preview({
    action: "install",
    project: { id: "wb-bind-ok", version: "1" },
    files: { worldbook: files("ok").worldbook },
    targetWorldbook: "B",
    bindWorldbook: true,
  });
  await h.manager.confirm(bindWhileStartBroken.previewId);
  assert.ok(h.state.bindings.additional.includes("B"));

  await h.manager.repairAmbiguous([], [resetItem.repair.id]);
  assert.deepEqual(h.state.packs.start, { user: "custom-card-string", external: {} });

  // 5. Character regex/start read failures do not block pure worldbook operations; cross-character migrate succeeds.
  h.state.failRegex = true;
  h.state.failPacks = true;
  const wbDuringCharFail = await h.manager.preview({
    action: "install",
    project: { id: "wb-fail-iso", version: "1" },
    files: { worldbook: files("iso").worldbook },
    targetWorldbook: "B",
  });
  await h.manager.confirm(wbDuringCharFail.previewId);
  h.state.character = "another-card.png";
  const crossMigrate = await h.manager.preview({
    action: "migrate",
    instanceId: idA,
    targetWorldbook: "B",
  });
  await h.manager.confirm(crossMigrate.previewId);
  assert.equal(h.state.records[idA].instance.location.worldbook, "B");
  assert.equal(h.state.records[idA].instance.location.character, "avatar.png");

  // 6. Manually deleting all entries of a worldbook-only mod (0-content ghost) allows fresh reinstall without error.
  h.state.books.B = h.state.books.B.filter((row) => !row.content?.includes("wb-fail-iso"));
  const reinstallGhost = await h.manager.preview({
    action: "install",
    project: { id: "wb-fail-iso", version: "2" },
    files: { worldbook: files("reinstalled").worldbook },
    targetWorldbook: "B",
  });
  await h.manager.confirm(reinstallGhost.previewId);
  assert.equal(h.state.records[wbDuringCharFail.instanceId], undefined);
});

test("review regressions: legacy copy before native row removes only legacy, prune-records preserves regex when regex read fails, and duplicate unversioned regex still blocks its project", async () => {
  // 1. Legacy duplicate placed BEFORE the healthy native entry in the book array must still remove ONLY the legacy copy.
  const h = harness();
  const nativeId = await install(h, "A", "2");
  h.state.books.A.unshift({
    uid: 700,
    name: "[WS]前置旧副本",
    enabled: true,
    content: "stale legacy before native",
    extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "old-k" },
  });
  const scanOrder = await h.manager.scan(["A"]);
  const groupRepair = scanOrder.ambiguous.find((a) => a.repair?.kind === "remove-book-group");
  assert.ok(groupRepair?.repair);
  assert.ok(groupRepair.targetName?.includes("前置旧副本"));
  await h.manager.repairAmbiguous(["A"], [groupRepair.repair.id]);
  const afterOrder = await h.manager.scan(["A"]);
  assert.equal(
    h.state.books.A.some((row) => row.name === "[WS]前置旧副本"),
    false,
  );
  assert.ok(afterOrder.instances.some((inst) => inst.instanceId === nativeId));

  // 2. prune-records while character regex read fails must conservatively preserve regex ownership on redundant records.
  const h2 = harness();
  const regMod = await install(h2, "A", "1");
  const liveRegex = clone(h2.state.regex[0]);
  h2.state.records["dup-with-regex"] = {
    instance: {
      instanceId: "dup-with-regex",
      projectId: "p",
      version: "1",
      location: { worldbook: "A", character: "avatar.png" },
      source: "native",
      state: "clean",
      entryCount: 1,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [], regex: [liveRegex], start: null },
  };
  h2.state.failRegex = true;
  const failScan = await h2.manager.scan(["A"]);
  const pruneRepair = failScan.ambiguous.find((a) => a.repair?.kind === "prune-records");
  assert.ok(pruneRepair?.repair);
  await h2.manager.repairAmbiguous(["A"], [pruneRepair.repair.id]);
  const prunedId = h2.state.records[regMod]?.instance.location.worldbook === null ? regMod : "dup-with-regex";
  assert.ok(
    h2.state.records[prunedId],
    "redundant record with baseline.regex must not be deleted when regex is unreadable",
  );
  assert.equal(h2.state.records[prunedId].instance.location.worldbook, null);
  assert.equal(h2.state.records[prunedId].baseline.regex.length, 1);

  // 3. Duplicate unversioned creative_workshop:<projectId>:... regex rows must still block that project (and not unrelated projects).
  const h3 = harness();
  h3.state.regex = [unversionedRegexRow(), unversionedRegexRow()];
  await assert.rejects(
    h3.manager.preview(characterRegexIntent(V0_REGEX_PROJECT)),
    /当前角色卡（正则缺少有效的版本或安装记录）.*待核对内容/,
  );
  const unrelatedOk = await h3.manager.preview(characterRegexIntent(V0_REGEX_OTHER));
  await h3.manager.confirm(unrelatedOk.previewId);
  assert.equal(h3.state.regex.length, 3);

  // 4. Pending record with baseline.start must not be cleared when character packs cannot be read.
  const h4 = harness();
  h4.state.records["pending-start-unreadable"] = {
    pending: true,
    instance: {
      instanceId: "pending-start-unreadable",
      projectId: "start-proj",
      version: "1",
      location: { worldbook: null, character: "avatar.png" },
      source: "native",
      state: "baselineUnknown",
      entryCount: 0,
      regexCount: 0,
      startCount: 1,
    },
    baseline: { book: [], regex: [], start: JSON.parse(startPackJson("v1")) },
  };
  h4.state.failPacks = true;
  const unreadStartScan = await h4.manager.scan([]);
  assert.equal(
    unreadStartScan.ambiguous.some((a) => a.repair?.instanceId === "pending-start-unreadable"),
    false,
  );
  const unreadStartRepair = await h4.manager.repairAmbiguous([], ["clear-pending:pending-start-unreadable"]);
  assert.deepEqual(unreadStartRepair, { repaired: 0, skipped: 1 });
  assert.ok(h4.state.records["pending-start-unreadable"]);
});

test("a cross-card pending cleanup cannot remove the original card's regex after switching back", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.records[id].pending = true;
  h.state.character = "other.png";
  const { ambiguous } = await h.manager.scan(["A"]);
  const repair = ambiguous.find((item) => item.repair?.kind === "clear-pending").repair;
  assert.match(repair.warning, /另一张角色卡/);

  h.state.character = "avatar.png";
  const before = clone(h.state);
  const outcome = await h.manager.repairAmbiguous(["A"], [repair.id]);
  assert.deepEqual(outcome, { repaired: 0, skipped: 1 });
  assert.deepEqual(h.state, before);
});

test("a pending cleanup cannot expand to new residual content on the same card", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.records[id].pending = true;
  const regex = h.state.regex.pop();
  const { ambiguous } = await h.manager.scan(["A"]);
  const repair = ambiguous.find((item) => item.repair?.kind === "clear-pending").repair;

  h.state.regex.push(regex);
  const before = clone(h.state);
  const outcome = await h.manager.repairAmbiguous(["A"], [repair.id]);
  assert.deepEqual(outcome, { repaired: 0, skipped: 1 });
  assert.deepEqual(h.state, before);
});

test("replacing a broken pack under the same key requires fresh confirmation even after another scan", async () => {
  const h = harness();
  h.state.packs.start = { user: "mine", external: { "cw:broken": { id: "wrong", text: "old" } } };
  const original = await h.manager.scan([]);
  h.state.packs.start.external["cw:broken"].text = "edited";
  const stale = await h.manager.repairAmbiguous([], [original.ambiguous[0].repair.id]);
  assert.deepEqual(stale, { repaired: 0, skipped: 1 });
  assert.equal(h.state.writes, 0);

  const first = await h.manager.scan([]);
  h.state.packs.start.external["cw:broken"].text = "replacement";
  const fresh = await h.manager.scan([]);
  await assert.rejects(h.manager.repairAmbiguous([], [first.ambiguous[0].repair.id]), /重新扫描/);
  assert.equal(h.state.writes, 0);
  assert.equal(h.state.packs.start.external["cw:broken"].text, "replacement");

  const confirmed = await h.manager.repairAmbiguous([], [fresh.ambiguous[0].repair.id]);
  assert.deepEqual(confirmed, { repaired: 1, skipped: 0 });
  assert.deepEqual(h.state.packs.start, { user: "mine", external: {} });
});

test("removing a duplicate rule leaves its identical installed neighbor intact", async () => {
  const h = harness();
  const id = await install(h, "A");
  const original = clone(h.state.regex);
  h.state.regex.push(clone(original[0]));
  const scan = await h.manager.scan(["A"]);
  const duplicate = scan.ambiguous.find((item) => item.repair?.kind === "remove-regex");
  const outcome = await h.manager.repairAmbiguous(["A"], [duplicate.repair.id]);
  assert.deepEqual(outcome, { repaired: 1, skipped: 0 });
  assert.deepEqual(h.state.regex, original);
  const after = await h.manager.scan(["A"]);
  assert.equal(after.instances.find((instance) => instance.instanceId === id).regexCount, 1);
});

test("a partial release cannot turn missing files or skipped rows into update deletions", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const oldBook = structuredClone(h.state.books.A);
  const oldRegex = structuredClone(h.state.regex);
  const before = h.state.writes;
  const project = { id: "p", version: "2", entries: { worldbook: 1, regex: 1, start: 0 } };
  for (const incomplete of [
    { worldbook: files("new").worldbook },
    { regex: files("new").regex },
    { ...files("new"), worldbook: JSON.stringify({ entries: [{ content: "ok" }, null] }) },
    { ...files("new"), start: "" },
    { ...files("new"), worldbook: "" },
  ]) {
    await assert.rejects(h.manager.preview({ action: "update", instanceId, project, files: incomplete }));
  }
  await assert.rejects(
    h.manager.preview({
      action: "update",
      instanceId,
      project: { ...project, entries: { ...project.entries, regex: 2 } },
      files: files("new"),
    }),
    /数量/,
  );
  assert.equal(h.state.writes, before);
  assert.deepEqual(h.state.books.A, oldBook);
  assert.deepEqual(h.state.regex, oldRegex);
  const preview = await h.manager.preview({
    action: "update",
    instanceId,
    project: { ...project, entries: { ...project.entries, regex: 0 } },
    files: { worldbook: files("new").worldbook },
  });
  assert.ok(preview.changes.some((d) => d.kind === "regex" && d.after === null));
});

test("install replaces only bounded legacy markers on the incoming copy and re-scans with the new identity", async () => {
  const h = harness();
  const rows = [
    { content: '<%# poem-workshop-meta:v1-start\n{"cw_project_id":"other"} %>Story' },
    { content: '<%# poem-workshop-meta:v1-start\n{"cw_project_id":"old"} %>KEEP<%# poem-workshop-meta:v1-end %>' },
    {
      content:
        '<%# poem-workshop-meta:v1-start\r\n{"cw_project_id":"old","cw_note":"keep"}\r\npoem-workshop-meta:v1-end %>After',
    },
    { content: "Example poem-workshop-meta: in ordinary text" },
    { content: "<%# poem-workshop-meta:v1-start\n{broken\npoem-workshop-meta:v1-end %>More" },
  ];
  const original = JSON.stringify({ entries: rows });
  const intent = {
    action: "install",
    targetWorldbook: "A",
    project: { id: "p", version: "2" },
    files: { worldbook: original },
  };
  const p = await h.manager.preview(intent);
  assert.equal(h.state.writes, 0);
  await h.manager.confirm(p.previewId);
  assert.equal(intent.files.worldbook, original);
  const actual = entries(h.state.books.A);
  assert.deepEqual(actual.map(contentBody), [
    "Story",
    "KEEP",
    '<%# \r\n{"cw_project_id":"old","cw_note":"keep"}\r\n %>After',
    rows[3].content,
    "<%# \n{broken\n %>More",
  ]);
  for (const row of actual) assert.equal(namespace(row, "workshop_entry").project_id, "p");
  const scan = await h.manager.scan(["A"]);
  assert.deepEqual(scan.ambiguous, []);
  assert.equal(scan.instances[0].entryCount, rows.length);
  assert.equal(scan.instances[0].state, "clean");
});

test("delivery uses source object keys across reordering and ignores the host UID", async () => {
  const h = harness();
  const file = (entries) => ({ worldbook: JSON.stringify({ entries }) });
  const a = { uid: 7, content: "first", extensions: null, id: 42 };
  const b = { uid: 7, content: "second" };
  const view = await h.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "p", version: "1" },
    files: file({ a, b }),
  });
  await h.manager.confirm(view.previewId);
  assert.deepEqual(
    entries(h.state.books.A).map((row) => namespace(row, "workshop_entry").entry_key),
    ["object:a", "object:b"],
  );
  const next = await h.manager.preview({
    action: "update",
    instanceId: view.instanceId,
    project: { id: "p", version: "2" },
    files: file({ b, a: { ...a, content: "changed" } }),
  });
  const changed = next.changes.find((d) => d.key === "object:a");
  assert.ok(changed.before.includes("first") && changed.after.includes("changed"));
  await h.manager.confirm(next.previewId);
  assert.equal((await h.manager.scan(["A"])).instances[0].state, "clean");
});

test("an extreme unrelated UID cannot prevent adding both a story and its index", async () => {
  const h = harness();
  h.state.books.A = [
    { uid: Number.MAX_SAFE_INTEGER, name: "Private", content: "keep" },
    { uid: 1, name: "Another", content: "keep" },
  ];
  await install(h, "A");
  assert.equal(h.state.books.A.length, 4);
  assert.equal(new Set(h.state.books.A.map((row) => row.uid)).size, 4);
  assert.equal(h.state.books.A[0].uid, Number.MAX_SAFE_INTEGER);
  assert.ok(h.state.books.A.every((row) => Number.isSafeInteger(row.uid)));
});
test("incoming internal controls or invalid fields cannot be installed as project content", async () => {
  const h = harness();
  for (const bad of [
    {
      worldbook: JSON.stringify({
        entries: [{ name: registryName, content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>" }],
      }),
    },
    { worldbook: JSON.stringify({ entries: [{ content: "poem-workshop-character-regex-meta:v1\n{}" }] }) },
    { worldbook: JSON.stringify({ entries: [{ content: null }] }) },
    { regex: JSON.stringify([{ scriptName: "R", replaceString: "poem-workshop-regex-meta:v1\n{}" }]) },
  ])
    await assert.rejects(
      h.manager.preview({
        action: "install",
        project: { id: "p", version: "1" },
        targetWorldbook: "A",
        files: { ...files("1"), ...bad },
      }),
    );
  assert.equal(h.state.writes, 0);
});

test("a fresh standalone book installs, updates and uninstalls with no storage or card writes", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const next = (version) => ({ project: { id: "story", version }, files: { worldbook: files(version).worldbook } });
  const preview = await h.manager.preview({ action: "install", targetWorldbook: "A", ...next("1") });
  const done = await h.manager.confirm(preview.previewId);
  assert.equal(done.instanceId, done.scan.instances[0].instanceId);
  assert.equal(done.scan.instances[0].state, "clean");
  assert.equal(h.state.writes, 1);
  assert.deepEqual(h.state.records, {});
  await assert.rejects(h.manager.preview({ action: "install", targetWorldbook: "A", ...next("1") }), /已安装/);
  const reload = harness(undefined, h.state);
  const found = await reload.manager.scan(["A"]);
  assert.equal(found.instances[0].instanceId, done.instanceId);
  assert.equal(found.instances[0].state, "baselineUnknown");
  const update = await reload.manager.preview({ action: "update", instanceId: done.instanceId, ...next("2") });
  assert.ok(update.playerChanges.length);
  await reload.manager.confirm(update.previewId);
  entries(h.state.books.A)[0].content += " player edit";
  const removal = await reload.manager.preview({ action: "uninstall", instanceId: done.instanceId });
  assert.ok(removal.playerChanges.length);
  const removed = await reload.manager.confirm(removal.previewId);
  assert.equal(removed.scan.instances.length, 0);
  assert.equal(h.state.writes, 3);
  assert.deepEqual(h.state.records, {});
  assert.equal(h.state.characterWrites, 0);
});

test("migration rechecks both lost receipts without repeating a write or removing the source too early", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  const writes = [];
  const events = [];
  h.state.afterBookUpdate = (name) => {
    writes.push(name);
    events.push("write " + name);
    throw Error("receipt lost after saving");
  };
  h.state.verifyBookSave = (name) => {
    if (writes.includes(name)) events.push("verify " + name);
    return true;
  };
  const result = await h.manager.confirm(move.previewId);
  assert.equal(result.scan.instances.find((item) => item.instanceId === instanceId).location.worldbook, "B");
  assert.deepEqual(writes, ["B", "A"]);
  assert.deepEqual(events, ["write B", "verify B", "verify B", "write A", "verify A"]);
  assert.equal(entries(h.state.books.A).length, 0);
  assert.equal(contentBody(entries(h.state.books.B)[0]), "1");
  assert.equal(h.state.records[instanceId].pending, undefined);
});

test("migration leaves the source intact when the destination only appears in the host cache", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const before = clone(h.state.books.A);
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  h.state.verifyBookSave = (name) => {
    if (name === "B" && entries(h.state.books.B).length) throw Error("disk still empty");
    return true;
  };
  await assert.rejects(h.manager.confirm(move.previewId), { writeOutcome: "partial_write" });
  assert.deepEqual(h.state.books.A, before);
  assert.equal(h.state.records[instanceId].pending, true);
});

test("migration refuses an unverifiable host or an alias of the original filename before writes", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const before = clone(h.state.books);
  const writes = h.state.writes;
  await assert.rejects(
    h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "A?", createWorldbook: true }),
    /新建世界书名称/,
  );
  for (const targetWorldbook of ["a", "B"]) {
    const move = await h.manager.preview({
      action: "migrate",
      instanceId,
      targetWorldbook,
      createWorldbook: targetWorldbook !== "B",
    });
    h.state.verifyBookSave = () => targetWorldbook !== "B";
    await assert.rejects(h.manager.confirm(move.previewId), { writeOutcome: "content_not_written" });
  }
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.books, before);
});

test("reapplying an unchanged standalone worldbook preserves UIDs and avoids an extra write", async () => {
  const h = harness();
  const story = {
    targetWorldbook: "A",
    project: { id: "story", version: "1" },
    files: { worldbook: files("1").worldbook },
  };
  const first = await h.manager.preview({ action: "install", ...story });
  await h.manager.confirm(first.previewId);
  const before = clone(h.state.books.A);
  const writes = h.state.writes;
  const repeat = await h.manager.preview({ action: "update", instanceId: first.instanceId, ...story });
  await h.manager.confirm(repeat.previewId);
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.books.A, before);
});

test("reapplying and removing a cw2 copy preserve another copy's legacy regex manifest", async () => {
  const h = harness();
  h.state.realUuid = true;
  const rules = [publishedRule("a")];
  const first = await h.manager.preview(keyedIntent(rules));
  await h.manager.confirm(first.previewId);

  const legacy = persistRegex({ ...h.state.regex[0], id: "older-rule", script_name: "Older rule" });
  h.state.regex.push(legacy);
  const manifest = {
    schemaVersion: 1,
    characterAvatar: h.state.character,
    pending: [],
    projects: [
      {
        schemaVersion: 1,
        projectId: "story",
        installedVersion: "v1",
        entries: [{ regexId: legacy.id, entryKey: "older" }],
      },
    ],
  };
  h.state.books.A.push({
    uid: 51,
    enabled: false,
    content: "poem-workshop-character-regex-meta:v1\n" + JSON.stringify(manifest),
  });
  const before = clone(h.state.books.A);
  const writes = h.state.writes;
  const repeat = await h.manager.preview(keyedIntent(rules, first.instanceId));
  assert.deepEqual(repeat.changes, []);
  await h.manager.confirm(repeat.previewId);
  assert.equal(h.state.writes, writes);

  const remove = await h.manager.preview({ action: "uninstall", instanceId: first.instanceId });
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.books.A, before);
  assert.deepEqual(h.state.regex, [legacy]);
  const scan = await h.manager.scan(["A"]);
  assert.deepEqual(
    scan.instances.map((item) => [item.projectId, item.source, item.regexCount]),
    [["story", "legacy", 1]],
  );
});

test("an unreadable final scan cannot report an empty successful rule installation", async () => {
  const h = harness();
  h.state.realUuid = true;
  const p = await h.manager.preview(keyedIntent([publishedRule("a")]));
  let reads = 0;
  h.state.beforeRegexRead = () => {
    if (++reads === 3) throw new Error("lost scan");
  };
  await assert.rejects(h.manager.confirm(p.previewId), { writeOutcome: "partial_write", message: /最终扫描/ });
  assert.equal(h.state.writes, 1);
  h.state.beforeRegexRead = null;
  assert.equal((await h.manager.scan()).instances[0].instanceId, p.instanceId);
});
test("repeating a completed UUID update needs no character or registry writes", async () => {
  const h = harness();
  const old = keyedIntent([publishedRule("a")]);
  delete old.project.regexKeys;
  const p = await h.manager.preview(old);
  await h.manager.confirm(p.previewId);
  const update = keyedIntent([publishedRule("a", "renamed")], p.instanceId, "v2");
  await h.manager.confirm((await h.manager.preview(update)).previewId);
  const writes = h.state.writes;
  await h.manager.confirm((await h.manager.preview(update)).previewId);
  assert.equal(h.state.writes, writes);
});
test("player reorder changes execution and requires review even if the rule texts match", async () => {
  const h = harness();
  h.state.realUuid = true;
  const rules = [publishedRule("a"), publishedRule("b")];
  const p = await h.manager.preview(keyedIntent(rules));
  await h.manager.confirm(p.previewId);
  h.state.regex.reverse();
  const review = await h.manager.preview(keyedIntent(rules, p.instanceId, "v2"));
  assert.equal(review.instance.state, "localChanged");
  assert.ok(review.playerChanges.some((change) => change.key === "正则执行顺序"));
  assert.equal(review.changes.length, 0);
});

test("a standalone start slot survives storage loss without extra writes and unknown versions require review", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const first = await h.manager.preview({
    action: "install",
    project: { id: "solo", version: "1" },
    files: { start: startPackJson() },
  });
  await h.manager.confirm(first.previewId);
  assert.equal(h.state.writes, 1);
  assert.deepEqual(h.state.records, {});
  assert.equal((await h.manager.scan()).instances[0].state, "clean");
  const fresh = harness(undefined, h.state).manager;
  const [found] = (await fresh.scan()).instances;
  assert.equal(found.instanceId, first.instanceId);
  assert.equal(found.version, "unknown");
  assert.equal(found.state, "baselineUnknown");
  const update = await fresh.preview({
    action: "update",
    instanceId: first.instanceId,
    project: { id: "solo", version: "1" },
    files: { start: startPackJson() },
  });
  assert.ok(update.playerChanges.length > 0);
  await fresh.confirm(update.previewId);
  assert.equal(h.state.writes, 1);
  const remove = await fresh.preview({ action: "uninstall", instanceId: first.instanceId });
  await fresh.confirm(remove.previewId);
  assert.equal(h.state.writes, 2);
  assert.deepEqual(h.state.records, {});
  assert.deepEqual((await fresh.scan()).instances, []);
});

test("a read-only opening adapter rejects the whole mixed change but leaves scans, identical packs and books available", async () => {
  const h = harness();
  h.state.noOpeningWriter = true;
  const readOnly = harness(undefined, h.state).manager;
  await assert.rejects(readOnly.preview(withOpening("A", "1")), /开局设定.*酒馆助手/);
  assert.equal(h.state.writes, 0);
  const book = await readOnly.preview({
    action: "install",
    project: { id: "book", version: "1" },
    files: { worldbook: files("1").worldbook },
    targetWorldbook: "B",
  });
  await readOnly.confirm(book.previewId);
  const installed = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(installed.previewId);
  const id = installed.instanceId;
  assert.ok((await readOnly.scan()).instances.some((i) => i.instanceId === id));
  await readOnly.preview(withOpening("A", "1", id));
  await assert.rejects(readOnly.preview(withOpening("A", "2", id)), /开局设定/);
  await assert.rejects(readOnly.preview({ action: "uninstall", instanceId: id }), /开局设定/);
});

test("opening repairs preflight the entire selection and merge two deletions into one write", async () => {
  const h = harness();
  h.state.packs.start = {
    user: { keep: 1 },
    external: { "cw:bad1": { id: "bad" }, "cw:bad2": { id: "bad" }, other: { keep: 1 } },
  };
  const repairs = async (manager) =>
    (await manager.scan(["A"])).ambiguous.filter((a) => a.repair?.kind === "remove-start-pack").map((a) => a.repair.id);
  h.state.noOpeningWriter = true;
  const readOnly = harness(undefined, h.state).manager;
  const ids = await repairs(readOnly);
  assert.equal(ids.length, 2);
  await assert.rejects(readOnly.repairAmbiguous(["A"], ids), /开局设定.*酒馆助手/);
  const liveIds = await repairs(h.manager);
  h.state.preflightStart = (_before, after) => {
    assert.deepEqual(after, { user: { keep: 1 }, external: { other: { keep: 1 } } });
    throw Error("cannot persist");
  };
  await assert.rejects(h.manager.repairAmbiguous(["A"], liveIds), /cannot persist/);
  assert.equal(h.state.writes, 0);
  h.state.preflightStart = undefined;
  await h.manager.repairAmbiguous(["A"], await repairs(h.manager));
  assert.equal(h.state.characterWrites, 1);
  assert.deepEqual(h.state.packs.start, { user: { keep: 1 }, external: { other: { keep: 1 } } });
});

function withOpening(book, version, instanceId, opening = version) {
  return {
    action: instanceId ? "update" : "install",
    instanceId,
    project: { id: "tale", version },
    files: { worldbook: files(version).worldbook, start: startPackJson(opening) },
    targetWorldbook: book,
  };
}
test("a missing index cannot duplicate an existing rule copy on update", async () => {
  const h = harness();
  h.state.realUuid = true;
  const intent = withOpening("A", "1");
  delete intent.files.start;
  intent.files.regex = files("x").regex;
  intent.project.regexKeys = ["a".repeat(32)];
  const p = await h.manager.preview(intent);
  await h.manager.confirm(p.previewId);
  const original = clone(h.state.books.A);
  h.state.books.A = entries(original);
  const m = harness(undefined, h.state).manager;
  const update = {
    ...intent,
    action: "update",
    instanceId: p.instanceId,
    project: { ...intent.project, version: "2" },
    files: { ...intent.files, worldbook: files("2").worldbook },
  };
  const before = clone(h.state.regex);
  await assert.rejects(m.preview(update), /正则.*索引/);
  h.state.books.A = original;
  const retry = await m.preview(update);
  await m.confirm(retry.previewId);
  assert.deepEqual(h.state.regex, before);
});

test("updating a migrated book keeps the shared opening linked to both books after restart", async () => {
  const h = harness();
  const a = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(a.previewId);
  const b = await h.manager.preview(withOpening("B", "1"));
  await h.manager.confirm(b.previewId);
  const move = await h.manager.preview({
    action: "migrate",
    instanceId: b.instanceId,
    targetWorldbook: "C",
    createWorldbook: true,
  });
  await h.manager.confirm(move.previewId);
  const c = await h.manager.preview(withOpening("C", "2", move.instanceId));
  await h.manager.confirm(c.previewId);
  const m = harness(undefined, h.state).manager;
  const scan = await m.scan();
  assert.deepEqual(scan.instances.map((i) => [i.location.worldbook, i.startCount]).sort(), [
    ["A", 2],
    ["C", 2],
  ]);
  const update = await m.preview(withOpening("A", "2", a.instanceId));
  await m.confirm(update.previewId);
  assert.equal(h.state.characterWrites, 2);
});

for (const condition of ["unreadable", "no index"]) {
  test("independent card components require checking the original book: " + condition, async () => {
    const h = harness();
    h.state.realUuid = true;
    const intent = withOpening("A", "1");
    intent.files.regex = files("x").regex;
    intent.project.regexKeys = ["f".repeat(32)];
    const p = await h.manager.preview(intent);
    await h.manager.confirm(p.previewId);
    if (condition === "unreadable") h.state.fail = "A";
    else h.state.books.A = entries(h.state.books.A);
    const m = harness(undefined, h.state).manager;
    const items = (await m.scan()).instances.filter((i) => !i.location.worldbook);
    assert.equal(items.length, 2);
    const writes = h.state.writes;
    for (const item of items) {
      await assert.rejects(m.preview({ action: "uninstall", instanceId: item.instanceId }), /A.*核对/);
    }
    assert.equal(h.state.writes, writes);
    h.state.fail = null;
    if (condition === "unreadable") h.state.books.A = entries(h.state.books.A);
    const book = await m.preview({ action: "uninstall", instanceId: p.instanceId });
    await m.confirm(book.previewId);
    for (const item of items) {
      const remove = await m.preview({ action: "uninstall", instanceId: item.instanceId });
      await m.confirm(remove.previewId);
    }
    assert.equal(h.state.regex.length, 0);
    assert.equal(h.state.packs.start.external["cw:tale"], undefined);
  });
}

test("shared opening survives scoped removal and explicitly identifies every other dependent book", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const installA = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(installA.previewId);
  assert.deepEqual(h.state.records, {});
  const installB = await h.manager.preview(withOpening("B", "2", undefined, "1"));
  assert.ok(!installB.changes.some((c) => c.kind === "start"));
  assert.match(installB.warnings.join(" "), /共用/);
  await h.manager.confirm(installB.previewId);
  assert.equal(h.state.characterWrites, 1);
  const m = harness(undefined, h.state).manager;
  const scoped = await m.scan(["A"]);
  assert.equal(scoped.instances[0].startCount, 2);
  assert.equal(scoped.instances[0].state, "baselineUnknown");
  const change = await m.preview(withOpening("A", "3", installA.instanceId));
  assert.match(change.warnings.join(" "), /整张角色卡.*B/);
  m.cancel(change.previewId);
  const remove = await m.preview({ action: "uninstall", instanceId: installA.instanceId });
  assert.equal(
    remove.changes.some((d) => d.kind === "start"),
    false,
  );
  assert.match(remove.warnings.join(" "), /保留.*B/);
  const result = await m.confirm(remove.previewId);
  assert.equal(result.scan.instances.length, 1);
  assert.equal(result.scan.instances[0].startCount, 2);
  assert.equal(h.state.characterWrites, 1);
  assert.ok(h.state.packs.start.external["cw:tale"]);
  const last = await m.preview({ action: "uninstall", instanceId: installB.instanceId });
  assert.ok(last.changes.some((d) => d.kind === "start"));
  await m.confirm(last.previewId);
  assert.equal(h.state.packs.start.external["cw:tale"], undefined);
  assert.equal(h.state.characterWrites, 2);
});

test("an interrupted book, rule and opening install can resume as a reviewed update after restart", async () => {
  const h = harness();
  h.state.realUuid = true;
  h.state.failPendingSave = true;
  const intent = withOpening("A", "1");
  intent.files.regex = files("x").regex;
  intent.project.regexKeys = ["a".repeat(32)];
  const install = await h.manager.preview(intent);
  h.state.beforeRegexUpdate = () => {
    throw Error("host disconnected");
  };
  await assert.rejects(h.manager.confirm(install.previewId), { writeOutcome: "partial_write" });
  assert.equal(h.state.writes, 1);
  const original = clone(h.state.books);
  h.state.beforeRegexUpdate = null;
  const next = harness(undefined, h.state).manager;
  const found = await next.scan(["A"]);
  assert.equal(found.instances.length, 1);
  assert.equal(found.instances[0].state, "baselineUnknown");
  const retry = await next.preview({ ...intent, instanceId: found.instances[0].instanceId, action: "update" });
  assert.deepEqual([...new Set(retry.changes.map((d) => d.kind))].sort(), ["regex", "start"]);
  await next.confirm(retry.previewId);
  assert.equal(h.state.writes, 3);
  assert.deepEqual(h.state.books, original);
  assert.deepEqual(h.state.records, {});
  const final = (await harness(undefined, h.state).manager.scan()).instances;
  assert.equal(final.length, 1);
  assert.deepEqual([final[0].entryCount, final[0].regexCount, final[0].startCount], [1, 1, 2]);
});

test("an unreadable second book cannot cause blind deletion of a character's shared opening", async () => {
  const h = harness();
  const p = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(p.previewId);
  h.state.fail = "B";
  const remove = await h.manager.preview({ action: "uninstall", instanceId: p.instanceId });
  assert.ok(remove.warnings.some((w) => w.includes("保留") && w.includes("未能读取")));
  await h.manager.confirm(remove.previewId);
  assert.ok(h.state.packs.start.external["cw:tale"]);
  assert.deepEqual(entries(h.state.books.A), []);
});

test("a second book cannot silently replace an existing opening and shared manual edits stay visible", async () => {
  const h = harness();
  const a = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(a.previewId);
  await assert.rejects(h.manager.preview(withOpening("B", "2")), /已安装此作品的开局设定/);
  assert.equal(h.state.writes, 2);
  const b = await h.manager.preview(withOpening("B", "2", undefined, "1"));
  await h.manager.confirm(b.previewId);
  const update = await h.manager.preview(withOpening("A", "3", a.instanceId));
  await h.manager.confirm(update.previewId);
  const scan = await h.manager.scan();
  assert.equal(scan.instances.find((i) => i.instanceId === b.instanceId).state, "localChanged");
  const other = await h.manager.preview(withOpening("B", "4", b.instanceId));
  assert.ok(other.playerChanges.some((c) => c.kind === "start"));
  h.manager.cancel(other.previewId);
  h.state.character = "copy.png";
  assert.ok((await h.manager.scan()).instances.every((i) => i.state === "baselineUnknown"));
});

test("an interrupted opening write resumes without another book or regex save, then reapplying writes nothing", async () => {
  const h = harness();
  h.state.realUuid = true;
  h.state.failPendingSave = true;
  const intent = withOpening("A", "1");
  intent.files.regex = files("x").regex;
  intent.project.regexKeys = ["c".repeat(32)];
  const p = await h.manager.preview(intent);
  h.state.beforeUpdate = () => {
    if (h.state.regex.length) throw Error("lost connection");
  };
  await assert.rejects(h.manager.confirm(p.previewId), { writeOutcome: "partial_write" });
  assert.equal(h.state.writes, 2);
  h.state.beforeUpdate = null;
  const m = harness(undefined, h.state).manager;
  const retry = { ...intent, action: "update", instanceId: p.instanceId };
  const resumed = await m.preview(retry);
  assert.deepEqual([...new Set(resumed.changes.map((d) => d.kind))], ["start"]);
  await m.confirm(resumed.previewId);
  assert.equal(h.state.writes, 3);
  await m.confirm((await m.preview(retry)).previewId);
  assert.equal(h.state.writes, 3);
});

test("a book with lost index cannot authorize deleting a slot or hide its own dependency", async () => {
  const h = harness();
  const a = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(a.previewId);
  h.state.books.B = clone(entries(h.state.books.A));
  const scan = await h.manager.scan();
  assert.equal(scan.instances.find((i) => i.location.worldbook === "B").startCount, 0);
  const preview = await h.manager.preview({ action: "uninstall", instanceId: a.instanceId });
  assert.ok(preview.warnings.some((w) => w.includes("保留") && w.includes("B")));
  await h.manager.confirm(preview.previewId);
  assert.ok(h.state.packs.start.external["cw:tale"]);
});

test("a scoped preview cannot remove the rules of a second copy of a linked book", async () => {
  const h = harness();
  h.state.realUuid = true;
  const intent = withOpening("A", "1");
  delete intent.files.start;
  intent.files.regex = files("x").regex;
  intent.project.regexKeys = ["d".repeat(32)];
  const p = await h.manager.preview(intent);
  await h.manager.confirm(p.previewId);
  h.state.books.B = clone(h.state.books.A);
  const remove = await h.manager.preview({ action: "uninstall", instanceId: p.instanceId });
  assert.ok(remove.warnings.some((w) => w.includes("保留角色卡正则")));
  assert.ok(!remove.changes.some((d) => d.kind === "regex"));
  await h.manager.confirm(remove.previewId);
  assert.equal(h.state.regex.length, 1);
  assert.equal(h.state.writes, 3);
  assert.equal((await h.manager.scan()).instances[0].regexCount, 1);
});

test("rule durability failure is caught before a mixed install creates a book or records", async () => {
  const h = harness();
  h.state.preflightRegex = (before, after) => {
    assert.deepEqual(before, []);
    assert.equal(after.length, 1);
    throw Error("out of sync");
  };
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "trio", version: "1" },
    targetWorldbook: "New",
    createWorldbook: true,
    files: files("trio"),
  });
  await assert.rejects(h.manager.confirm(preview.previewId), {
    writeOutcome: "content_not_written",
    message: /out of sync/,
  });
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.state.records, {});
  assert.ok(!h.state.books.New);
});

test("stale book on disk rejects before first write while unrelated books are not checked", async () => {
  const h = harness();
  const checks = [];
  h.state.verifyBookSave = (name) => {
    checks.push(name);
    throw Error("disk differs");
  };
  const preview = await h.manager.preview(withOpening("A", "1"));
  await assert.rejects(h.manager.confirm(preview.previewId), {
    writeOutcome: "content_not_written",
    message: /disk differs/,
  });
  assert.deepEqual(checks, ["A"]);
  assert.equal(h.state.writes, 0);
});

for (const condition of ["unreadable", "no index", "index alone"]) {
  test("shared card components survive removing one book when a second is " + condition, async () => {
    const h = harness();
    h.state.realUuid = true;
    const intent = withOpening("A", "1");
    intent.files.regex = files("x").regex;
    intent.project.regexKeys = ["f".repeat(32)];
    const p = await h.manager.preview(intent);
    await h.manager.confirm(p.previewId);
    h.state.books.B = clone(h.state.books.A);
    if (condition === "unreadable") h.state.fail = "B";
    if (condition === "no index") h.state.books.B = entries(h.state.books.B);
    if (condition === "index alone") h.state.books.B = h.state.books.B.filter((r) => r.name === registryName);
    const before = clone([h.state.books.B, h.state.regex, h.state.packs]);
    const remove = await h.manager.preview({ action: "uninstall", instanceId: p.instanceId });
    assert.ok(remove.warnings?.some((w) => w.includes("保留角色卡正则") && w.includes("B")));
    assert.ok(remove.changes.every((d) => d.kind === "worldbook"));
    await h.manager.confirm(remove.previewId);
    assert.deepEqual([h.state.books.B, h.state.regex, h.state.packs], before);
    assert.equal(h.state.characterWrites, 2);
    assert.deepEqual(entries(h.state.books.A), []);
  });
}

test("shared dependency checks use actual links instead of matching prose or a project prefix", async () => {
  const h = harness();
  const a = await h.manager.preview(withOpening("A", "1"));
  await h.manager.confirm(a.previewId);
  const b = withOpening("B", "2");
  b.project.id = "tale-two";
  await h.manager.confirm((await h.manager.preview(b)).previewId);
  h.state.books.B.push({ uid: 100, name: "note", content: "start_slot cw:tale" });
  const remove = await h.manager.preview({ action: "uninstall", instanceId: a.instanceId });
  assert.ok(remove.changes.some((d) => d.kind === "start"));
  await h.manager.confirm(remove.previewId);
  assert.equal(h.state.packs.start.external["cw:tale"], undefined);
  assert.ok(h.state.packs.start.external["cw:tale-two"]);
});

test("a known opening storage mismatch rejects the complete release before any other component", async () => {
  const h = harness();
  const intent = withOpening("A", "1");
  intent.files.regex = files("x").regex;
  h.state.preflightStart = (before, after) => {
    assert.equal(before, null);
    assert.equal(after.external["cw:tale"].id, "cw:tale");
    throw Error("helper mismatch");
  };
  const preview = await h.manager.preview(intent);
  await assert.rejects(h.manager.confirm(preview.previewId), {
    writeOutcome: "content_not_written",
    message: /helper mismatch/,
  });
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.state.books, { A: [], B: [] });
  assert.deepEqual(h.state.regex, []);
  assert.deepEqual(h.state.records, {});
});

for (const failed of ["verifyBookSave", "preflightRegex", "preflightStart"]) {
  test("the same release must not confirm an unpersisted " + failed + " cache on retry", async () => {
    const h = harness();
    h.state.realUuid = true;
    const intent = withOpening("A", "1");
    intent.files.regex = files("x").regex;
    intent.project.regexKeys = ["1".repeat(32)];
    const first = await h.manager.preview(intent);
    await h.manager.confirm(first.previewId);
    const writes = h.state.writes;
    const retry = await h.manager.preview({ ...intent, action: "update", instanceId: first.instanceId });
    assert.deepEqual(retry.changes, []);
    h.state[failed] = () => {
      throw Error("memory only");
    };
    await assert.rejects(h.manager.confirm(retry.previewId), {
      writeOutcome: "content_not_written",
      message: /memory only/,
    });
    assert.equal(h.state.writes, writes);
  });
}

test("a legacy comparison cannot short circuit verification after a lost disk write", async () => {
  const h = harness();
  const id = await install(h, "A");
  const preview = await h.manager.preview({
    action: "update",
    instanceId: id,
    project: { id: "p", version: "1" },
    targetWorldbook: "A",
    files: files("1"),
  });
  const writes = h.state.writes;
  h.state.preflightRegex = () => {
    throw Error("stale disk");
  };
  await assert.rejects(h.manager.confirm(preview.previewId), {
    writeOutcome: "content_not_written",
    message: /stale disk/,
  });
  assert.equal(h.state.writes, writes);
});

test("an ambiguous avatar cannot start mixed delivery but leaves unrelated book-only installs available", async () => {
  const h = harness();
  h.state.character = "name.png1.png";
  await assert.rejects(h.manager.preview(withOpening("A", "1")), /文件名/);
  assert.equal(h.state.writes, 0);
  const book = withOpening("A", "1");
  delete book.files.start;
  await h.manager.confirm((await h.manager.preview(book)).previewId);
  assert.equal(h.state.writes, 1);
  h.state.character = "name.png.png";
  const b = withOpening("B", "1");
  b.project.id = "different";
  await h.manager.confirm((await h.manager.preview(b)).previewId);
  assert.equal(h.state.characterWrites, 1);
});

test("no book is cleaned if another selected repair cannot save the character", async () => {
  for (const failed of ["preflightRegex", "preflightStart"]) {
    const h = harness();
    h.state.books.A.push({
      uid: 901,
      name: "[工坊]损坏条目",
      enabled: true,
      content: "正文\n<%#\nworkshop_entry:\n  version: 1\n  project_id: broken\n%>",
    });
    h.state.regex.push(persistRegex({ id: "cw-legacy-damaged", script_name: "[工坊]旧版正则", find_regex: "x" }));
    h.state.packs.start = { user: { keep: 1 }, external: { "cw:broken": { id: "invalid" } } };
    const { ambiguous } = await h.manager.scan(["A"]);
    const ids = ["remove-book-entry", "remove-regex", "remove-start-pack"].map((kind) => {
      const item = ambiguous.find((a) => a.repair?.kind === kind);
      assert.ok(item, kind);
      return item.repair.id;
    });
    h.state[failed] = () => {
      throw Error(failed);
    };
    await assert.rejects(h.manager.repairAmbiguous(["A"], ids), new RegExp(failed));
    assert.equal(h.state.writes, 0);
    assert.equal(h.state.characterWrites, 0);
    assert.equal(h.state.books.A.length, 1);
    assert.equal(h.state.regex.length, 1);
    assert.ok(h.state.packs.start.external["cw:broken"]);
  }
});

test("migration preserves the source if the verified destination disappears while rechecking the source", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const source = clone(h.state.books.A);
  const preview = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  h.state.verifyBookSave = (name) => {
    if (name === "A" && entries(h.state.books.B).length) h.state.books.B = [];
    return true;
  };
  await assert.rejects(h.manager.confirm(preview.previewId), { writeOutcome: "partial_write" });
  assert.deepEqual(h.state.books.A, source);
});

test("reopening after a migration interrupted between books preserves the character rules", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const originalRules = clone(h.state.regex);
  const preview = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  h.state.verifyBookSave = (name) => {
    if (name === "A" && entries(h.state.books.B).length) throw Error("interrupted");
    return true;
  };
  await assert.rejects(h.manager.confirm(preview.previewId), { writeOutcome: "partial_write" });
  h.state.verifyBookSave = undefined;
  const reopened = harness(undefined, h.state);
  const scan = await reopened.manager.scan();
  const repair = scan.ambiguous.find((row) => row.repair?.label === "恢复迁移记录").repair;
  assert.match(repair.warning, /两本书/);
  const before = clone(h.state.books);
  await reopened.manager.repairAmbiguous(["A", "B"], [repair.id]);
  assert.deepEqual(h.state.books, before);
  assert.equal(h.state.records[instanceId].instance.location.worldbook, "A");
  assert.equal(h.state.records[instanceId].pending, undefined);
  assert.equal((await reopened.manager.scan()).ambiguous.length, 0);
  assert.deepEqual(h.state.regex, originalRules);
  assert.equal(entries(h.state.books.A).length, 1);
  assert.equal(entries(h.state.books.B).length, 1);
});

test("migration recovery does not trust stale previews, a cache-only copy or changed cards", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const preview = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  h.state.verifyBookSave = (name) => name !== "B" || !entries(h.state.books.B).length;
  await assert.rejects(h.manager.confirm(preview.previewId), { writeOutcome: "partial_write" });
  const record = clone(h.state.records[instanceId]);
  const reopened = harness(undefined, h.state);
  const getRepair = async () =>
    (await reopened.manager.scan()).ambiguous.find((row) => row.repair?.label === "恢复迁移记录")?.repair;
  h.state.character = "other.png";
  assert.equal(await getRepair(), undefined);
  h.state.character = "avatar.png";
  const repair = await getRepair();
  await assert.rejects(reopened.manager.repairAmbiguous(["A", "B"], [repair.id]), /重新扫描/);
  const stale = await getRepair();
  h.state.books.B = [];
  const result = await reopened.manager.repairAmbiguous(["A", "B"], [stale.id]);
  assert.deepEqual(result, { repaired: 0, skipped: 1 });
  assert.deepEqual(h.state.records[instanceId], record);
  const current = await getRepair();
  await reopened.manager.repairAmbiguous(["A", "B"], [current.id]);
  assert.equal(h.state.records[instanceId].instance.location.worldbook, "A");
  assert.equal((await reopened.manager.scan()).instances.length, 1);
});

test("two same-card records cannot assign one legacy UUID by insertion order", async () => {
  const h = harness();
  const first = await install(h, "A");
  const second = await install(h, "B");
  h.state.records[second].baseline.regex = clone(h.state.records[first].baseline.regex);
  const before = clone(h.state.regex);
  const writes = h.state.writes;
  for (const order of [
    [first, second],
    [second, first],
  ]) {
    h.state.records = Object.fromEntries(order.map((id) => [id, h.state.records[id]]));
    const m = harness(undefined, h.state).manager;
    const scan = await m.scan();
    assert.ok(scan.ambiguous.some((item) => item.reason.includes("正则归属")));
    for (const instanceId of order) await assert.rejects(m.preview({ action: "uninstall", instanceId }));
  }
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.regex, before);
});

test("a second book cannot silently appropriate a legacy rule from another project", async () => {
  const h = harness();
  const manifest = (projectId) => ({
    uid: 1,
    enabled: false,
    content:
      "poem-workshop-character-regex-meta:v1\n" +
      JSON.stringify({
        schemaVersion: 1,
        characterAvatar: h.state.character,
        pending: [],
        projects: [
          { schemaVersion: 1, projectId, installedVersion: "1", entries: [{ regexId: "shared", entryKey: "one" }] },
        ],
      }),
  });
  h.state.books.A = [manifest("first")];
  h.state.books.B = [manifest("second")];
  h.state.regex = [persistRegex({ id: "shared", script_name: "player", find_regex: "a", replace_string: "b" })];
  const partial = await h.manager.scan(["A"]);
  assert.equal(partial.instances.length, 1);
  await assert.rejects(h.manager.preview({ action: "uninstall", instanceId: partial.instances[0].instanceId }));
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.every((item) => !item.repair));
  assert.equal(h.state.writes, 0);
});

test("a pending repair cannot erase a legacy UUID claimed by an unselected worldbook", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.records[id].pending = true;
  const row = h.state.regex[0];
  h.state.books.B = [
    {
      uid: 1,
      enabled: false,
      content:
        "poem-workshop-character-regex-meta:v1\n" +
        JSON.stringify({
          schemaVersion: 1,
          characterAvatar: h.state.character,
          pending: [],
          projects: [
            {
              schemaVersion: 1,
              projectId: "other",
              installedVersion: "1",
              entries: [{ regexId: row.id, entryKey: "one" }],
            },
          ],
        }),
    },
  ];
  const matched = await h.manager.scan(["A"]);
  const recover = matched.ambiguous.find((item) => item.repair?.kind === "recover-record").repair;
  const before = h.state.writes;
  await assert.rejects(h.manager.repairAmbiguous(["A"], [recover.id]), /正则归属/);
  assert.equal(h.state.writes, before);
  entries(h.state.books.A)[0].content += " player edit";
  const partial = await h.manager.scan(["A"]);
  const repair = partial.ambiguous.find((item) => item.repair?.kind === "clear-pending").repair;
  const writes = h.state.writes;
  await assert.rejects(h.manager.repairAmbiguous(["A"], [repair.id]), /正则归属/);
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.regex, [row]);
  assert.ok((await h.manager.scan()).ambiguous.every((item) => !item.repair));
});

test("a retained UUID without its original card record never follows the name to another installation", async () => {
  const h = harness();
  h.state.realUuid = true;
  const old = keyedIntent([publishedRule("a")]);
  delete old.project.regexKeys;
  const first = await h.manager.preview(old);
  await h.manager.confirm(first.previewId);
  const original = clone(h.state.regex);
  const records = clone(h.state.records);
  for (const mode of ["copy", "cleared", "import"]) {
    h.state.records = mode === "cleared" ? {} : clone(records);
    h.state.character = mode === "copy" ? "new.png" : "avatar.png";
    h.state.regex = clone(original);
    if (mode === "import") h.state.regex[0].id = crypto.randomUUID();
    const reopened = harness(undefined, h.state).manager;
    const scan = await reopened.scan();
    assert.ok(scan.instances.every((item) => !item.regexCount));
    assert.ok(scan.ambiguous.every((item) => !item.repair));
    const before = clone(h.state.regex);
    for (const instance of scan.instances) {
      const preview = await reopened.preview({ action: "uninstall", instanceId: instance.instanceId });
      await reopened.confirm(preview.previewId);
    }
    assert.deepEqual(h.state.regex, before);
  }
});

function cardPair(instanceId, version = "v1") {
  const intent = keyedIntent([publishedRule("a", "rule-" + version)], instanceId, version);
  intent.files.start = startPackJson(version);
  return intent;
}

test("card-only pairs survive disabled storage, reload, player edits and a copied card", async () => {
  const h = harness();
  h.state.realUuid = true;
  h.state.failPendingSave = true;
  h.state.failFinalSave = true;
  const first = await h.manager.preview(cardPair());
  await h.manager.confirm(first.previewId);
  const originalId = h.state.regex[0].id;
  assert.match(originalId, /^cw2s_story_/);
  assert.equal(h.state.writes, 2);
  assert.deepEqual(h.state.records, {});
  assert.deepEqual(h.state.books, { A: [], B: [] });
  const again = await h.manager.preview(cardPair(first.instanceId));
  assert.deepEqual(again.changes, []);
  assert.deepEqual(again.playerChanges, []);
  await h.manager.confirm(again.previewId);
  assert.equal(h.state.writes, 2);
  const m = harness(undefined, h.state).manager;
  const found = await m.scan([]);
  assert.equal(found.instances.length, 1);
  const [pair] = found.instances;
  assert.equal(pair.version, "unknown");
  assert.equal(pair.state, "baselineUnknown");
  assert.equal(pair.instanceId, first.instanceId);
  assert.equal(pair.regexCount, 1);
  assert.equal(pair.startCount, 2);
  h.state.regex[0].enabled = false;
  const update = await m.preview(cardPair(pair.instanceId, "v2"));
  assert.deepEqual([...new Set(update.playerChanges.map((row) => row.kind))].sort(), ["regex", "start"]);
  await m.confirm(update.previewId);
  assert.equal(h.state.regex[0].id, originalId);
  assert.equal(h.state.regex[0].enabled, false);
  h.state.packs.start.external["cw:story"].openings[0].name = "personal edit";
  assert.equal((await m.scan()).instances[0].state, "localChanged");
  h.state.character = "copy.png";
  const [copy] = (await m.scan()).instances;
  assert.notEqual(copy.instanceId, first.instanceId);
  await assert.rejects(m.preview({ action: "uninstall", instanceId: first.instanceId }));
  await m.confirm((await m.preview({ action: "uninstall", instanceId: copy.instanceId })).previewId);
  assert.equal((await m.scan()).instances.length, 0);
  assert.deepEqual(h.state.records, {});
});

test("an interrupted card-only pair resumes just the missing opening after a cold scan", async () => {
  const h = harness();
  h.state.realUuid = true;
  h.state.failPendingSave = true;
  const p = await h.manager.preview(cardPair());
  h.state.beforeUpdate = () => {
    throw Error("opening offline");
  };
  await assert.rejects(h.manager.confirm(p.previewId), { writeOutcome: "partial_write" });
  assert.equal(h.state.writes, 1);
  h.state.beforeUpdate = null;
  const m = harness(undefined, h.state).manager;
  const [partial] = (await m.scan()).instances;
  const retry = await m.preview(cardPair(partial.instanceId));
  assert.deepEqual([...new Set(retry.changes.map((row) => row.kind))], ["start"]);
  await m.confirm(retry.previewId);
  assert.equal(h.state.writes, 2);
  assert.equal((await m.scan()).instances.length, 1);
});

test("a separate rule and an opening with the same project must stay independent", async () => {
  const h = harness();
  h.state.realUuid = true;
  const rule = await h.manager.preview(keyedIntent([publishedRule("a")]));
  await h.manager.confirm(rule.previewId);
  const opening = await h.manager.preview({
    action: "install",
    project: { id: "story", version: "v1" },
    files: { start: startPackJson() },
  });
  await h.manager.confirm(opening.previewId);
  const m = harness(undefined, h.state).manager;
  assert.equal((await m.scan()).instances.length, 2);
  await m.confirm((await m.preview({ action: "uninstall", instanceId: rule.instanceId })).previewId);
  assert.ok(h.state.packs.start.external["cw:story"]);
});

test("a missing linked slot does not let a new start-only install claim a partial pair", async () => {
  const h = harness();
  h.state.realUuid = true;
  const p = await h.manager.preview(cardPair());
  await h.manager.confirm(p.previewId);
  delete h.state.packs.start.external["cw:story"];
  const before = h.state.writes;
  const [partial] = (await h.manager.scan()).instances;
  assert.equal(partial.state, "localChanged");
  assert.equal(partial.version, "unknown");
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "story", version: "v2" },
      files: { start: startPackJson("v2") },
    }),
    /补齐开局/,
  );
  assert.equal(h.state.writes, before);
  const update = await h.manager.preview(cardPair(p.instanceId));
  assert.ok(update.changes.every((row) => row.kind === "start"));
  await h.manager.confirm(update.previewId);
  assert.equal(h.state.writes, before + 1);
});

test("an unverified shared slot and a manually reimported UUID survive pair removal", async () => {
  const h = harness();
  h.state.realUuid = true;
  const p = await h.manager.preview(cardPair());
  await h.manager.confirm(p.previewId);
  const imported = { ...clone(h.state.regex[0]), id: crypto.randomUUID() };
  h.state.regex.push(imported);
  h.state.fail = "B";
  const remove = await h.manager.preview({ action: "uninstall", instanceId: p.instanceId });
  assert.match(remove.warnings.join(" "), /保留角色卡开局/);
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.regex, [imported]);
  assert.ok(h.state.packs.start.external["cw:story"]);
});

test("a lost final registry save recovers only the matching record without rewriting content", async () => {
  for (const component of ["book", "regex", "mixed", "opening"]) {
    const h = harness();
    const release = files("kept");
    if (component === "book") delete release.regex;
    if (component === "regex") delete release.worldbook;
    if (component === "opening") release.start = startPackJson();
    const preview = await h.manager.preview({
      action: "install",
      project: { id: "p", version: "1" },
      files: release,
      ...(release.worldbook ? { targetWorldbook: "A" } : {}),
      ...(component === "book" ? { bindWorldbook: true } : {}),
    });
    h.state.failFinalSave = true;
    await assert.rejects(h.manager.confirm(preview.previewId), /save interrupted/);
    h.state.failFinalSave = false;
    const { manager } = harness(undefined, h.state);
    const content = () =>
      clone([h.state.books, h.state.regex, h.state.packs, h.state.bindings, h.state.characterWrites]);
    const original = content();
    const scan = await manager.scan();
    const repair = scan.ambiguous.find((item) => item.repair?.kind === "recover-record")?.repair;
    assert.ok(repair, component);
    const writes = h.state.writes;
    assert.deepEqual(await manager.repairAmbiguous(scan.scope.worldbooks, [repair.id]), { repaired: 1, skipped: 0 });
    assert.deepEqual(content(), original);
    assert.equal(h.state.writes, writes + 1);
    const after = await manager.scan();
    assert.equal(after.ambiguous.length, 0);
    assert.equal(after.instances[0].state, "clean");
    assert.equal(after.instances[0].instanceId, preview.instanceId);
    await assert.rejects(manager.repairAmbiguous(scan.scope.worldbooks, [repair.id]), /过期/);
    assert.equal(h.state.writes, writes + 1);
  }
});

test("a record-only preview cannot turn into cleanup after an edit, disk failure or card switch", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.records[id].pending = true;
  const get = async () =>
    (await h.manager.scan()).ambiguous.find((item) => item.repair?.kind === "recover-record")?.repair;
  const writes = h.state.writes;
  for (const mutate of [
    () => {
      h.state.regex[0].replace_string = "player";
    },
    () => {
      entries(h.state.books.A)[0].content += " edited";
    },
    () => {
      h.state.character = "other.png";
    },
    () => {
      h.state.records[id].scriptSnapshot = true;
    },
  ]) {
    const before = clone(h.state);
    const repair = await get();
    assert.ok(repair);
    mutate();
    const edited = clone(h.state);
    assert.deepEqual(await h.manager.repairAmbiguous(["A", "B"], [repair.id]), { repaired: 0, skipped: 1 });
    assert.deepEqual(h.state, edited);
    assert.equal(await get(), undefined);
    Object.assign(h.state, before);
  }
  const recovery = await get();
  h.state.verifyBookSave = () => false;
  await assert.rejects(h.manager.repairAmbiguous(["A", "B"], [recovery.id]), /重新扫描/);
  assert.equal(h.state.writes, writes);
  assert.equal(h.state.records[id].pending, true);
});

test("a prior book-only record cannot require storage or resurrect an uninstalled book", async () => {
  for (const migrated of [false, true]) {
    const h = harness();
    const spec = (version) => ({ project: { id: "story", version }, files: { worldbook: files(version).worldbook } });
    const first = await h.manager.preview({ action: "install", targetWorldbook: "A", ...spec("1") });
    const done = await h.manager.confirm(first.previewId);
    const instanceId = migrated ? done.instanceId : "old-uuid";
    if (migrated) {
      // A previous build persisted the source identifier after moving to B.
      h.state.books.B = h.state.books.A;
      h.state.books.A = [];
      h.state.records[instanceId] = {
        instance: {
          ...done.scan.instances[0],
          location: { worldbook: "B", character: null },
          state: "baselineUnknown",
        },
        baseline: { book: [], regex: [], start: null },
      };
    } else {
      h.state.records[instanceId] = {
        instance: { ...done.scan.instances[0], instanceId },
        baseline: { book: clone(entries(h.state.books.A)), regex: [], start: null },
      };
    }
    const original = clone(h.state.records);
    h.state.failPendingSave = true;
    const reopened = harness(undefined, h.state);
    const update = { action: "update", instanceId, ...spec("2") };
    const preview = await reopened.manager.preview(update);
    const updated = await reopened.manager.confirm(preview.previewId);
    assert.equal(updated.scan.instances.length, 1);
    assert.equal(updated.scan.instances[0].version, "2");
    assert.equal(updated.scan.instances[0].state, "clean");
    const writes = h.state.writes;
    const retry = await reopened.manager.preview(update);
    assert.deepEqual(retry.playerChanges, []);
    await reopened.manager.confirm(retry.previewId);
    assert.equal(h.state.writes, writes);
    const reload = harness(undefined, h.state);
    const found = await reload.manager.scan();
    assert.equal(found.instances[0].state, "baselineUnknown");
    assert.equal(found.instances[0].version, "2");
    const remove = await reload.manager.preview({ action: "uninstall", instanceId });
    assert.ok(remove.playerChanges.length);
    await reload.manager.confirm(remove.previewId);
    assert.deepEqual((await harness(undefined, h.state).manager.scan()).instances, []);
    const again = await reload.manager.preview({
      action: "install",
      targetWorldbook: migrated ? "B" : "A",
      ...spec("3"),
    });
    await reload.manager.confirm(again.previewId);
    assert.deepEqual(h.state.records, original);
    assert.equal(h.state.characterWrites, 0);
  }
});

test("a second copy at a migrated book's former location never joins or removes the moved copy", async () => {
  const h = harness();
  const spec = {
    action: "install",
    project: { id: "story", version: "1" },
    files: { worldbook: files("1").worldbook },
    targetWorldbook: "A",
  };
  const run = async (intent) => h.manager.confirm((await h.manager.preview(intent)).previewId);
  const installed = await run(spec);
  const { instanceId } = installed;
  // Simulate a completed journal from a client predating stateless moves.
  h.state.books.B = h.state.books.A;
  h.state.books.A = [];
  h.state.records[instanceId] = {
    instance: { ...installed.scan.instances[0], location: { worldbook: "B", character: null } },
    baseline: { book: clone(entries(h.state.books.B)), regex: [], start: null },
  };
  const moved = clone(h.state.books.B);
  h.state.failPendingSave = true;
  const second = await run(spec);
  assert.notEqual(second.instanceId, instanceId);
  assert.equal(second.scan.instances.length, 2);
  const reload = harness(undefined, h.state);
  const remove = await reload.manager.preview({ action: "uninstall", instanceId: second.instanceId });
  await reload.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.books.B, moved);
  assert.equal(entries(h.state.books.A).length, 0);
});

test("recovery replaces only a vacant target's old comparison after a move receipt is lost", async () => {
  const h = harness();
  const spec = {
    action: "install",
    project: { id: "story", version: "2" },
    files: files("2"),
    targetWorldbook: "B",
  };
  const installed = await h.manager.confirm((await h.manager.preview(spec)).previewId);
  const instanceId = installed.instanceId;
  h.state.records.old = {
    instance: {
      ...installed.scan.instances[0],
      instanceId: "old",
      regexCount: 0,
      version: "1",
      location: { worldbook: "A", character: null },
    },
    baseline: { book: [], regex: [], start: null },
  };
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "A" });
  h.state.afterSave = () => {
    h.state.failPendingSave = true;
  };
  await assert.rejects(h.manager.confirm(move.previewId), /quota exceeded/);
  h.state.afterSave = null;
  h.state.failPendingSave = false;
  const reload = harness(undefined, h.state);
  const found = await reload.manager.scan();
  const repair = found.ambiguous.find((row) => row.repair?.label === "恢复迁移记录")?.repair;
  assert.ok(repair);
  const books = clone(h.state.books);
  await reload.manager.repairAmbiguous(["A", "B"], [repair.id]);
  assert.deepEqual(h.state.books, books);
  assert.equal(h.state.records.old, undefined);
  const scan = await reload.manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].version, "2");
  assert.equal(scan.instances[0].location.worldbook, "A");
});

test("moving an updated historical book cannot promote its old version to a clean baseline", async () => {
  const h = harness();
  const run = async (intent) => h.manager.confirm((await h.manager.preview(intent)).previewId);
  const spec = (version) => ({ project: { id: "story", version }, files: { worldbook: files(version).worldbook } });
  const done = await run({ action: "install", targetWorldbook: "A", ...spec("1") });
  const instanceId = "original";
  h.state.records[instanceId] = {
    instance: { ...done.scan.instances[0], instanceId },
    baseline: { book: clone(entries(h.state.books.A)), regex: [], start: null },
  };
  await run({ action: "update", instanceId, ...spec("2") });
  await run({ action: "migrate", instanceId, targetWorldbook: "B" });
  const scan = await harness(undefined, h.state).manager.scan();
  assert.equal(scan.instances[0].version, "2");
  assert.equal(scan.instances[0].state, "baselineUnknown");
  assert.equal(h.state.records[instanceId].instance.version, "1");
  assert.equal(h.state.records[instanceId].instance.location.worldbook, "A");
});

test("native book moves need no quota and never adopt player edits as their reference", async () => {
  for (const history of [false, true]) {
    const h = harness();
    const installed = await h.manager.confirm(
      (
        await h.manager.preview({
          action: "install",
          project: { id: "portable", version: "1" },
          files: { worldbook: files("story").worldbook },
          targetWorldbook: "A",
        })
      ).previewId,
    );
    const instanceId = history ? "old" : installed.instanceId;
    if (history)
      h.state.records.old = {
        instance: { ...installed.scan.instances[0], instanceId },
        baseline: { book: clone(entries(h.state.books.A)), regex: [], start: null },
      };
    entries(h.state.books.A)[0].content += " player edit";
    const original = clone(h.state.records);
    h.state.failPendingSave = true;
    const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
    const result = await h.manager.confirm(move.previewId);
    assert.equal(result.instanceId, instanceId);
    const [dest] = result.scan.instances;
    assert.equal(dest.location.worldbook, "B");
    assert.notEqual(dest.instanceId, instanceId);
    assert.equal(dest.state, "localChanged");
    assert.equal(entries(h.state.books.A).length, 0);
    assert.match(entries(h.state.books.B)[0].content, /player edit/);
    const reload = harness(undefined, h.state);
    const scan = await reload.manager.scan();
    assert.equal(scan.instances.length, 1);
    assert.equal(scan.instances[0].instanceId, dest.instanceId);
    assert.equal(scan.instances[0].state, "baselineUnknown");
    assert.deepEqual(h.state.records, original);
    assert.equal(h.state.characterWrites, 0);
  }
});

test("interrupted book-only moves preserve both copies for independent review, without storage", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const run = async (intent) => h.manager.confirm((await h.manager.preview(intent)).previewId);
  const { instanceId } = await run({
    action: "install",
    project: { id: "portable", version: "1" },
    files: { worldbook: files("story").worldbook },
    targetWorldbook: "A",
  });
  const intent = { action: "migrate", instanceId, targetWorldbook: "B" };
  const original = clone(h.state.books.A);
  h.state.verifyBookSave = (name) => !(name === "A" && entries(h.state.books.B).length);
  await assert.rejects(run(intent), { writeOutcome: "partial_write" });
  h.state.verifyBookSave = undefined;
  assert.deepEqual(h.state.books.A, original);
  const reload = harness(undefined, h.state);
  const scan = await reload.manager.scan();
  assert.equal(scan.instances.length, 2);
  const before = clone(h.state.books);
  await assert.rejects(reload.manager.preview(intent), /已安装/);
  assert.deepEqual(h.state.books, before);
  const remove = await reload.manager.preview({ action: "uninstall", instanceId });
  await reload.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.books.B, before.B);
  assert.deepEqual(h.state.records, {});
});

test("failed target preflight leaves the original book intact and a fresh review can retry without a journal", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const run = async (intent) => h.manager.confirm((await h.manager.preview(intent)).previewId);
  const { instanceId } = await run({
    action: "install",
    project: { id: "portable", version: "1" },
    files: { worldbook: files("story").worldbook },
    targetWorldbook: "A",
  });
  const intent = { action: "migrate", instanceId, targetWorldbook: "B" };
  const books = clone(h.state.books);
  await assert.rejects(h.manager.preview({ ...intent, project: { id: "portable", version: "other" } }), /迁移不能/);
  h.state.verifyBookSave = (name) => name !== "B";
  await assert.rejects(run(intent), { writeOutcome: "content_not_written" });
  assert.deepEqual(h.state.books, books);
  h.state.verifyBookSave = undefined;
  const moved = await run(intent);
  assert.equal(moved.scan.instances.length, 1);
  assert.equal(moved.scan.instances[0].location.worldbook, "B");
  assert.deepEqual(h.state.records, {});
});
