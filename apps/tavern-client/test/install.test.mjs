import assert from "node:assert/strict";
import test from "node:test";
import { parse as parseYaml } from "yaml";
import { worldbook as persistBook, regex as persistRegex, rawRegex } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

const {
  createInstallManager,
  characterRegexRewriteWarning,
  scopedWorldbookWrites,
  projectWorldbook,
  HostAppendCancelled,
  verifyWorldbookProjectSave,
} = await loadClient("install", "regex-host", "worldbook-host", "host-projection");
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
function harness(options, shared, withInstallLock, hostOverrides = {}) {
  const state = shared ?? {
    books: { A: [], B: [] },
    regex: [],
    rawRegex: undefined,
    helperVersion: "4.13.1",
    failRegex: false,
    failGlobalRegex: false,
    globalRegexIds: [],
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
        if (state.failRegex) throw new Error("regex read failed");
        return clone(state.regex.map(persistRegex));
      },
      globalRegexIds: () => {
        if (state.failGlobalRegex) throw new Error("global regex read failed");
        return clone(state.globalRegexIds ?? []);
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
      preflightStart: async () => state.preflightStart?.(),
      preflightRegex: async () => state.preflightRegex?.(),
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
      async createBook(name) {
        state.writes++;
        state.books[name] = [];
      },
      async saveRecords(update) {
        const records = update(clone(state.records));
        if (state.failPendingSave) throw new Error("quota exceeded");
        if (state.failFinalSave && Object.values(records).some((record) => !record.pending))
          throw new Error("save interrupted");
        state.writes++;
        state.records = clone(records);
      },
      ...hostOverrides,
    },
    options,
  );
  return { state, manager };
}
const files = (text) => ({
  worldbook: JSON.stringify({ entries: [{ uid: 1, name: "[工坊][DLC][其他][未命名项目]Entry", content: text }] }),
  regex: JSON.stringify([{ id: "r", scriptName: "R", findRegex: "a", replaceString: text }]),
});
async function deliver(manager, intent) {
  const preview = await manager.preview(intent);
  return manager.confirm(preview.previewId);
}

const bookInstall = () => ({
  action: "install",
  targetWorldbook: "A",
  project: { id: "story", version: "1" },
  files: { worldbook: files("1").worldbook },
});
const mixedInstall = (targetWorldbook, version = "1") => ({
  action: "install",
  project: { id: "p", version },
  files: files(version),
  targetWorldbook,
});
async function install(h, target, version) {
  const { instanceId } = await deliver(h.manager, mixedInstall(target, version));
  return instanceId;
}
function seedRecordedInstall(h, target, version = "1", projectId = "p") {
  const instanceId = `rec-${projectId}-${target}-${++h.state.nextId}`;
  const regexId = `legacy-uuid-${++h.state.nextId}`;
  const bookRow = persistBook({
    uid: ++h.state.nextId,
    name: "[工坊][DLC][其他][未命名项目]Entry",
    content: `${version}\n<%#\nworkshop_entry:\n  version: 1\n  project_id: ${projectId}\n  entry_key: uid:1\n  version_id: "${version}"\n%>`,
  });
  const indexRow = persistBook({
    uid: ++h.state.nextId,
    name: registryName,
    enabled: false,
    content: `<%#\nworkshop_index:\n  version: 1\n  projects:\n    - project_id: ${projectId}\n      version_id: "${version}"\n      title: null\n      description: null\n      author: null\n      version_label: null\n%>`,
  });
  const regexRow = persistRegex({
    id: regexId,
    script_name: "[工坊][未命名项目]R",
    enabled: true,
    find_regex: "a",
    replace_string: version,
  });
  h.state.books[target] = [...(h.state.books[target] ?? []).filter((r) => r.name !== registryName), bookRow, indexRow];
  h.state.regex.push(regexRow);
  h.state.records[instanceId] = {
    instance: {
      instanceId,
      projectId,
      version,
      location: { worldbook: target, character: h.state.character },
      source: "native",
      state: "clean",
      entryCount: 1,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [clone(bookRow)], regex: [clone(regexRow)], start: null },
  };
  return instanceId;
}

test("a malformed row blocks updates while a single rule takes priority over nested scripts", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const { writes, regex: previous } = clone(h.state);
  const update = (regex) => ({
    action: "update",
    instanceId,
    project: { id: "p", version: "2" },
    files: { ...files("2"), regex },
  });
  const rule = {
    scriptName: "Updated",
    findRegex: "/new/g",
    replaceString: "",
    scripts: [{ scriptName: "Nested", replaceString: "ignored" }],
  };
  await assert.rejects(h.manager.preview(update(JSON.stringify([rule, null]))));
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.regex, previous);

  await deliver(h.manager, update(JSON.stringify(rule)));
  assert.deepEqual(
    h.state.regex.map(({ script_name, find_regex, replace_string }) => [script_name, find_regex, replace_string]),
    [["[工坊][未命名项目]Updated", "/new/g", ""]],
  );
});

test("independent installs in two tabs serialize without invalidating each other", async () => {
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
    project: { id, title: id, version: "1" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "Entry " + id, content: id }] }),
      regex: JSON.stringify([{ id: "r", scriptName: "Rule " + id, findRegex: "a", replaceString: id }]),
    },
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

  try {
    await Promise.resolve();
    assert.equal(reads, 1, "second tab captured state while first tab held the mutation lock");
    assert.equal(first.state.writes, 0);
  } finally {
    finishRead.resolve();
  }
  await firstConfirm;
  await secondConfirm;
  assert.deepEqual((await second.manager.scan()).instances.map((i) => i.projectId).sort(), ["one", "two"]);
  assert.deepEqual(entries(first.state.books.A).map(contentBody).sort(), ["one", "two"]);
});

test("a full browser store cannot block a mixed install", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  h.state.failFinalSave = true;
  const result = await deliver(h.manager, mixedInstall("A"));
  assert.equal(result.scan.instances[0].state, "clean");
  assert.deepEqual(h.state.records, {});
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

function keyedHarness() {
  const h = harness();
  h.state.realUuid = true;
  return h;
}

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
  const h = keyedHarness();
  h.state.failPendingSave = true;
  const first = await h.manager.preview(keyedIntent([publishedRule("a"), publishedRule("b")]));
  const installed = await h.manager.confirm(first.previewId);
  const [a, b] = h.state.regex;
  assert.match(a.id, /^cw2_story_[a-f0-9]{32}_a{32}$/);
  assert.equal(installed.scan.instances[0].instanceId, first.instanceId);
  assert.equal(installed.scan.instances[0].version, "v1");
  assert.deepEqual(h.state.records, {});
  assert.equal(a.enabled, true);
  h.state.regex[0].enabled = false;
  const other = persistRegex({ ...b, script_name: "private", id: "player" });
  h.state.regex.splice(1, 0, other);
  const reload = harness(undefined, h.state);
  const scan = await reload.manager.scan();
  assert.equal(scan.instances[0].version, "unknown");
  assert.equal(scan.instances[0].state, "baselineUnknown");
  const nextRules = [publishedRule("b", "renamed"), publishedRule("a", "a", "edited body"), publishedRule("c")];
  const update = await reload.manager.preview(keyedIntent(nextRules, first.instanceId, "v2"));
  assert.deepEqual(update.playerChanges, []);
  assert.ok(update.changes.some((d) => d.kind === "regex" && d.before?.includes("false")));
  const result = await reload.manager.confirm(update.previewId);
  assert.equal(result.scan.instances[0].state, "clean");
  assert.deepEqual(
    h.state.regex.map((r) => r.script_name),
    ["[工坊][未命名项目]a", "private", "[工坊][未命名项目]renamed", "[工坊][未命名项目]c"],
  );
  assert.deepEqual(
    h.state.regex.slice(0, 3).map((r) => r.id),
    [a.id, "player", b.id],
  );
  assert.equal(h.state.regex[0].enabled, false);
  assert.equal(h.state.regex[0].replace_string, "edited body");
  const fresh = keyedHarness();
  await deliver(fresh.manager, keyedIntent(nextRules, undefined, "v2"));
  assert.equal(fresh.state.regex.find((row) => row.id.endsWith("a".repeat(32))).enabled, true);
  h.state.character = "copied.png";
  const copied = (await reload.manager.scan()).instances[0];
  assert.notEqual(copied.instanceId, first.instanceId);
  assert.equal(copied.version, "unknown");
  await assert.rejects(reload.manager.preview({ action: "uninstall", instanceId: first.instanceId }));
  await deliver(reload.manager, { action: "uninstall", instanceId: copied.instanceId });
  assert.deepEqual(h.state.regex, [other]);
  assert.deepEqual(h.state.records, {});
});

test("a replacement rule stays ahead of its downstream dependency", async () => {
  const h = keyedHarness();
  const a = publishedRule("a", "first", "B"),
    b = publishedRule("b", "second", "C");
  b.raw.findRegex = "B";
  const p = await deliver(h.manager, keyedIntent([a, b]));
  const c = publishedRule("c", "new", "B");
  c.raw.findRegex = "A";
  await deliver(h.manager, keyedIntent([c, b], p.instanceId, "v2"));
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

test("an empty migrated character filter is clean, but filter and content edits remain visible", async () => {
  const h = harness();
  const { instanceId } = await deliver(h.manager, bookInstall());
  const row = entries(h.state.books.A)[0];
  const update = { ...bookInstall(), action: "update", instanceId, project: { id: "story", version: "2" } };
  row.characterFilter = [];
  assert.equal((await h.manager.scan()).instances[0].state, "clean");
  const preview = await h.manager.preview(update);
  assert.deepEqual(preview.playerChanges, []);
  assert.ok(!preview.changes.some((change) => change.key === "uid:1"));
  await h.manager.cancel(preview.previewId);

  row.characterFilter = [{ type: "character", name: "Alice", state: "required" }];
  assert.equal((await h.manager.scan()).instances[0].state, "localChanged");
  const filtered = await h.manager.preview(update);
  assert.deepEqual(
    JSON.parse(filtered.changes.find((d) => d.key === "uid:1").before).characterFilter,
    row.characterFilter,
  );
  await h.manager.cancel(filtered.previewId);

  row.characterFilter = [];
  row.content = `player edit\n${row.content}`;
  const edited = await h.manager.preview(update);
  assert.ok(edited.changes.some((d) => d.before?.includes("player edit")));
  assert.deepEqual(row.characterFilter, []);
});

test("same project in two books has independent versions and character regex ownership", async () => {
  const h = harness();
  const a = seedRecordedInstall(h, "A", "1");
  const b = seedRecordedInstall(h, "B", "2");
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
  assert.ok(preview.changes.some((d) => d.before?.includes("player edit")));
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
  const current = (await h.manager.scan()).instances.find((i) => i.location.worldbook === "A");
  const remove = await h.manager.preview({ action: "uninstall", instanceId: current.instanceId });
  assert.ok(remove.changes.some((d) => d.before?.includes("edited again")));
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
  await assert.rejects(h.manager.confirm(stale.previewId), { writeOutcome: "content_not_written" });
  assert.equal(h.state.writes, writes);
  const switched = await h.manager.preview({ action: "uninstall", instanceId: id });
  h.state.character = "other.png";
  await assert.rejects(h.manager.confirm(switched.previewId), {
    writeOutcome: "content_not_written",
  });
  assert.equal(h.state.writes, writes);
});
test("ordinary worldbook install preserves unrelated book and regex changes made after the preview", async () => {
  const h = harness();
  h.state.books.A = [{ uid: 1, name: "旅行日记", content: "旧稿" }];
  const preview = await h.manager.preview(bookInstall());
  h.state.books.A[0].content = "新稿";
  h.state.books.A.push({ uid: 2, name: "后加入的玩家条目", content: "自己的设定" });
  h.state.books.C = [];
  h.state.regex.push(persistRegex({ id: "personal", script_name: "私人规则", replace_string: "保留" }));
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(
    entries(h.state.books.A)
      .filter((row) => !row.name.startsWith("[工坊]"))
      .map((row) => [row.name, row.content]),
    [
      ["旅行日记", "新稿"],
      ["后加入的玩家条目", "自己的设定"],
    ],
  );
  assert.equal(entries(h.state.books.A).filter((row) => row.name.startsWith("[工坊]")).length, 1);
  assert.equal(new Set(h.state.books.A.map((row) => row.uid)).size, h.state.books.A.length);
  assert.equal(h.state.regex[0].replace_string, "保留");
});

test("a newly appearing same-title candidate is not silently replaced using an older preview", async () => {
  const h = harness();
  const preview = await h.manager.preview(bookInstall());
  h.state.books.A = [{ uid: 9, name: "[工坊][DLC][其他][未命名项目]Entry", content: "玩家手工导入" }];
  const before = clone(h.state.books.A);
  await assert.rejects(h.manager.confirm(preview.previewId), { writeOutcome: "content_not_written" });
  assert.deepEqual(h.state.books.A, before);
  assert.equal(h.state.writes, 0);
});

test("native project install, update and uninstall preserve unrelated durable rows and opaque host details", async () => {
  let h;
  let approved = true;
  let loseSave = false;
  let stripInsteadOfDelete = false;
  let residualRow = null;
  let writes = 0;
  const conflicts = [];
  let cache = { entries: { 1: { uid: 1, comment: "私人设定", content: "保留", disable: false, constant: true } } };
  let saved = {
    entries: {
      ...clone(cache.entries),
      2: { uid: 2, comment: "仅存在于已保存书", content: "不可覆盖", disable: false, constant: true },
    },
  };
  const updateHelper = () => {
    h.state.books.A = Object.values(cache.entries).map(projectWorldbook);
  };
  const adapter = scopedWorldbookWrites({
    context: () => ({
      loadWorldInfo: async () => clone(cache),
      saveWorldInfo: async (_name, data) => {
        writes++;
        cache = clone(data);
        if (!loseSave) saved = clone(data);
        if (stripInsteadOfDelete && residualRow) {
          // Host misreports deletion by leaving the selected UID in place but stripping Workshop identity.
          saved.entries[residualRow.uid] = { ...clone(residualRow), content: "仍留在世界书" };
          cache = clone(saved);
        }
      },
      getRequestHeaders: () => ({ "content-type": "application/json" }),
      reloadWorldInfoEditor: () => updateHelper(),
    }),
    request: async () => Response.json(saved),
    read: async () => Object.values(cache.entries).map(projectWorldbook),
    confirm: async (_name, fields) => {
      conflicts.push(fields);
      return approved;
    },
  });
  h = harness(undefined, undefined, undefined, {
    ...adapter,
    verifyBookSave: async () => {
      throw new Error("旧整书比较不得拦截已选原生写入");
    },
    updateBook: async () => {
      throw new Error("不允许退回整书写入");
    },
  });
  updateHelper();
  await deliver(h.manager, bookInstall());
  const installed = (await h.manager.scan()).instances.find((item) => item.projectId === "story");
  assert.equal(installed.version, "1");
  assert.equal(installed.entryCount, 1);
  assert.equal(installed.state, "clean");
  assert.equal(saved.entries[2].content, "不可覆盖");
  assert.equal(saved.entries[1].content, "保留");
  const installedRows = Object.values(saved.entries).filter(
    (row) => namespace(row, "workshop_entry")?.project_id === "story",
  );
  assert.equal(installedRows.length, 1);
  assert.notEqual(installedRows[0].uid, 2);

  const uid = installedRows[0].uid;
  cache.entries[uid].pluginData = saved.entries[uid].pluginData = { settings: [1, 2] };
  cache.entries[uid].extra = saved.entries[uid].extra = {
    plugin: { author: "old", hostOnly: "opaque", array: [1, 2] },
  };
  cache.bookPlugin = saved.bookPlugin = { binding: "preserve" };
  saved.entries[1].content = "新的已保存私人设定";
  cache.entries[1].content = "未保存私人草稿";
  updateHelper();
  const update = {
    action: "update",
    instanceId: installed.id ?? installed.instanceId,
    project: { id: "story", version: "2" },
    files: {
      worldbook: JSON.stringify({
        entries: [
          {
            uid: 1,
            name: "[工坊][DLC][其他][未命名项目]Entry",
            content: "2",
            enabled: false,
            extra: { plugin: { author: "new", array: [3] } },
          },
        ],
      }),
    },
  };
  approved = false;
  const beforeCancel = clone({ cache, saved });
  const priorWrites = writes;
  await assert.rejects(deliver(h.manager, update), { writeOutcome: "content_not_written" });
  assert.deepEqual({ cache, saved }, beforeCancel);
  assert.equal(writes, priorWrites);
  assert.ok(
    conflicts.at(-1).some((field) => field.current === "未保存私人草稿" && field.saved === "新的已保存私人设定"),
  );
  approved = true;
  const duplicateUid = 902;
  saved.entries[duplicateUid] = { ...clone(saved.entries[uid]), uid: duplicateUid };
  await assert.rejects(deliver(h.manager, update), { writeOutcome: "content_not_written" });
  assert.equal(writes, priorWrites);
  delete saved.entries[duplicateUid];
  await deliver(h.manager, update);
  assert.equal(writes, priorWrites + 1);
  assert.equal(namespace(saved.entries[uid], "workshop_entry").version_id, "2");
  assert.equal(saved.entries[uid].disable, true);
  assert.deepEqual(saved.entries[uid].pluginData, { settings: [1, 2] });
  assert.deepEqual(saved.entries[uid].extra.plugin, { author: "new", hostOnly: "opaque", array: [3] });
  assert.equal(saved.entries[1].content, "新的已保存私人设定");
  assert.equal(saved.entries[2].content, "不可覆盖");
  assert.deepEqual(saved.bookPlugin, { binding: "preserve" });
  const newer = (await h.manager.scan()).instances.find((item) => item.projectId === "story");
  assert.equal(newer.version, "2");
  // The host may update its cache without actually persisting the deletion.
  const priorSaved = clone(saved);
  loseSave = true;
  await assert.rejects(deliver(h.manager, { action: "uninstall", instanceId: newer.instanceId }), {
    writeOutcome: "partial_write",
  });
  assert.equal(writes, priorWrites + 2);
  assert.deepEqual(saved, priorSaved);
  // A fresh scan using the still-persisted book can retry after explicit recovery.
  cache = clone(saved);
  updateHelper();
  loseSave = false;
  stripInsteadOfDelete = true;
  residualRow = clone(priorSaved.entries[uid]);
  const retryTarget = (await h.manager.scan()).instances.find((item) => item.projectId === "story");
  await assert.rejects(deliver(h.manager, { action: "uninstall", instanceId: retryTarget.instanceId }), {
    writeOutcome: "partial_write",
  });
  assert.equal(writes, priorWrites + 3);
  assert.equal(saved.entries[uid].content, "仍留在世界书");
  stripInsteadOfDelete = false;
  // The synthetic host is restored to its persisted pre-operation book for the final successful case.
  saved = clone(priorSaved);
  cache = clone(saved);
  // This unrelated malformed marker is present before the player's deletion;
  // it is not one of the known selected UIDs and must not bar their removal.
  const damaged = { uid: 906, comment: "其他旧条目", content: "<%#\nworkshop_entry:\n", disable: false };
  cache.entries[906] = saved.entries[906] = damaged;
  updateHelper();
  const recovered = (await h.manager.scan()).instances.find((item) => item.projectId === "story");
  await deliver(h.manager, { action: "uninstall", instanceId: recovered.instanceId });
  assert.equal(writes, priorWrites + 4);
  assert.equal(saved.entries[uid], undefined);
  assert.equal(saved.entries[1].content, "新的已保存私人设定");
  assert.equal(saved.entries[2].content, "不可覆盖");
  assert.deepEqual(saved.bookPlugin, { binding: "preserve" });
  assert.equal(
    (await h.manager.scan()).instances.some((item) => item.projectId === "story"),
    false,
  );
});

test("already reviewed duplicate project copies still use the existing cleanup path", async () => {
  const original = harness();
  await deliver(original.manager, bookInstall());
  original.state.books.A.push({ ...clone(entries(original.state.books.A)[0]), uid: 701 });
  const unexpected = () => {
    throw new Error("duplicate cleanup must not use the unique-project writer");
  };
  const reopened = harness(
    undefined,
    original.state,
    undefined,
    scopedWorldbookWrites({
      context: () => ({
        loadWorldInfo: unexpected,
        saveWorldInfo: unexpected,
        getRequestHeaders: () => ({}),
        reloadWorldInfoEditor: unexpected,
      }),
      request: unexpected,
      read: () => Promise.resolve(original.state.books.A),
      confirm: unexpected,
    }),
  );
  const next = bookInstall();
  next.project.version = "2";
  next.files.worldbook = files("2").worldbook;
  const preview = await reopened.manager.preview(next);
  assert.ok(preview.anomalies?.some((item) => item.scope === "worldbook"));
  await reopened.manager.confirm(preview.previewId);
  assert.equal(entries(original.state.books.A).length, 1);
  assert.equal(contentBody(entries(original.state.books.A)[0]), "2");
});

test("a scoped append that cannot continue or whose receipt is uncertain never falls back to a whole-book writer", async () => {
  for (const [apply, writeOutcome] of [
    [async () => false, "content_not_written"],
    [
      async () => {
        throw new HostAppendCancelled("已取消");
      },
      "content_not_written",
    ],
    [
      async () => {
        throw new Error("write result unknown");
      },
      "partial_write",
    ],
  ]) {
    let fallbackWrites = 0;
    const h = harness(undefined, undefined, undefined, {
      preflightScopedBook: async () => "",
      applyScopedBook: apply,
      updateBook: async () => {
        fallbackWrites++;
        throw new Error("unexpected fallback write");
      },
    });
    const preview = await h.manager.preview(bookInstall());
    await assert.rejects(h.manager.confirm(preview.previewId), { writeOutcome });
    assert.equal(fallbackWrites, 0);
    assert.deepEqual(h.state.books.A, []);
  }
});

test("updater rechecks latest content, preventing read/write gap overwrite", async () => {
  const h = harness();
  const id = seedRecordedInstall(h, "A");
  const p = await h.manager.preview({ action: "uninstall", instanceId: id });
  const writes = h.state.writes;
  h.state.beforeUpdate = () => {
    entries(h.state.books.A)[0].content += "racing edit";
  };
  await assert.rejects(h.manager.confirm(p.previewId), {
    writeOutcome: "content_not_written",
    message: /世界书已改变/,
  });
  assert.equal(h.state.writes, writes);
  assert.equal(h.state.records[p.instanceId].pending, undefined);
  assert.ok(entries(h.state.books.A)[0].content.includes("racing edit"));
  h.state.beforeUpdate = null;
  const retry = await h.manager.preview({ action: "uninstall", instanceId: id });
  await h.manager.confirm(retry.previewId);
  assert.deepEqual((await h.manager.scan()).instances, []);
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

test("explicit binding requests report manual attachment after saving the entire release", async () => {
  for (const mixed of [false, true]) {
    const h = harness();
    const intent = {
      action: "install",
      project: { id: "p", version: "1" },
      files: mixed ? files("entry") : { worldbook: files("entry").worldbook },
      targetWorldbook: "B",
      bindWorldbook: true,
    };
    const preview = await h.manager.preview(intent);
    await assert.rejects(h.manager.confirm(preview.previewId), {
      writeOutcome: "worldbook_written_binding_unconfirmed",
    });
    const scan = await h.manager.scan();
    assert.deepEqual(h.state.bindings.additional, []);
    assert.equal(h.state.records[preview.instanceId], undefined);
    assert.equal(scan.instances.length, 1);
    assert.equal(scan.instances[0].instanceId, preview.instanceId);
    assert.equal(scan.ambiguous.length, 0);
    assert.equal(h.state.regex.length, mixed ? 1 : 0);
    assert.equal(entries(h.state.books.B).length, 1);
  }
});

test("legacy EJS migration to a new book preserves unrelated rows", async () => {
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
  });
  assert.equal(h.state.writes, 0);
  await h.manager.confirm(p.previewId);
  assert.equal(entries(h.state.books.New).length, 1);
  assert.deepEqual(entries(h.state.books.A), [persistBook({ uid: 5, content: "unrelated" })]);
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].location.worldbook, "New");
  assert.equal(scan.instances[0].projectId, initial.instances[0].projectId);
  assert.equal(scan.instances[0].state, "baselineUnknown");
  assert.equal(scan.instances[0].tokenEntries[0].contentMatches, false);
});
test("cross-project conflicting legacy identity is left untouched, cannot be migrated, and does not block installs", async () => {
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
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.some((item) => item.location.startsWith("A /")));
  await assert.rejects(
    h.manager.preview({ action: "migrate", instanceId: "legacy:legacy:book:A", targetWorldbook: "B" }),
    /找不到对应的已装记录/,
  );
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.state.books, before);

  // Installing "legacy" into A leaves the cross-project row untouched with an unknown_ownership notice!
  const ownInstall = await h.manager.preview({
    action: "install",
    project: { id: "legacy", version: "2" },
    files: { worldbook: files("fresh-legacy").worldbook },
    targetWorldbook: "A",
  });
  assert.ok(ownInstall.notices?.some((n) => n.kind === "unknown_ownership"));
  await h.manager.confirm(ownInstall.previewId);
  assert.equal(entries(h.state.books.A).length, 2);

  // Unrelated project also installs cleanly into book A.
  const unrelated = await h.manager.preview({
    action: "install",
    project: { id: "unrelated-mod", version: "1" },
    files: { worldbook: files("fresh").worldbook },
    targetWorldbook: "A",
  });
  await h.manager.confirm(unrelated.previewId);
  assert.equal(entries(h.state.books.A).length, 3);
});
test("reinstall preserves player text when a second identity block cannot be attributed", async () => {
  for (const broken of [
    "<%#\nworkshop_entry:\n  project_id: other\n  bad: [\n%>",
    "<%#\nworkshop_entry:\n  project_id: other\n  version_id: v2",
    '<%# poem-workshop-meta:v1-start\n{"cw_project_id":"other",\npoem-workshop-meta:v1-end %>',
  ]) {
    const h = harness();
    await deliver(h.manager, bookInstall());
    const existing = entries(h.state.books.A)[0];
    existing.content += "\nPLAYER\n" + broken;
    const before = clone(existing);
    const preview = await h.manager.preview(bookInstall());
    assert.ok(preview.notices?.some((notice) => notice.kind === "unknown_ownership"));
    await h.manager.confirm(preview.previewId);
    assert.deepEqual(
      entries(h.state.books.A).find((row) => row.uid === before.uid),
      before,
    );
    assert.equal(entries(h.state.books.A).length, 2);
  }
});
test("newly installed book retains native source when persistent ownership is reused", async () => {
  const h = harness();
  const id = await install(h, "A");
  const instance = (await h.manager.scan()).instances.find((item) => item.instanceId === id);
  assert.equal(instance.source, "native");
});
test("duplicate legacy entry identities can be cleaned and overwritten cleanly after preview confirmation", async () => {
  const h = harness();
  const row = { content: "body", extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "same" } };
  h.state.books.A = [clone(row), clone(row)];
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.ok(scan.ambiguous.some((item) => item.projectId === "p"));
  // Installing/reinstalling discloses the anomaly and cleans both duplicate legacy rows on confirm.
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "2" },
    files: { worldbook: files("clean-v2").worldbook },
    targetWorldbook: "A",
  });
  assert.ok(preview.anomalies?.some((a) => a.scope === "worldbook"));
  await h.manager.confirm(preview.previewId);
  assert.equal(entries(h.state.books.A).length, 1);
  assert.equal(contentBody(entries(h.state.books.A)[0]), "clean-v2");
});

test("RegExp source and flags participate in diff and stale confirmation checks", async () => {
  const h = harness();
  const id = await install(h, "A");
  h.state.books.A[0].strategy.keys = [/foo/i];
  const p = await h.manager.preview({ action: "uninstall", instanceId: id });
  assert.ok(p.changes.some((d) => d.before?.includes('"$regexp":"foo"')));
  const writes = h.state.writes;
  h.state.books.A[0].strategy.keys = [/bar/g];
  await assert.rejects(h.manager.confirm(p.previewId), { writeOutcome: "content_not_written" });
  assert.equal(h.state.writes, writes);
});

test("legacy UUID rules upgrade to self-identifying rules without saving old content", async () => {
  const h = harness();
  const id = seedRecordedInstall(h, "A", "1");
  const p = await h.manager.preview({
    action: "update",
    instanceId: id,
    project: { id: "p", version: "2" },
    files: { worldbook: files("2").worldbook, regex: files("2").regex },
  });
  h.state.failFinalSave = true;
  await h.manager.confirm(p.previewId);
  assert.equal(h.state.regex[0].extensions, undefined);
  assert.match(h.state.regex[0].id, /^cw2_/);
  const scan = await harness(undefined, h.state).manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].regexCount, 1);
  assert.equal(scan.instances[0].state, "clean");
  assert.deepEqual(scan.ambiguous, []);
  const intent = {
    action: "install",
    project: { id: "p", version: "3" },
    files: files("3"),
    targetWorldbook: "A",
  };
  const retry = await h.manager.preview(intent);
  await h.manager.confirm(retry.previewId);
  assert.equal(h.state.records[id].instance.version, "1");
  assert.equal((await h.manager.scan()).instances[0].version, "3");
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
  const id = seedRecordedInstall(h, "A");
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
  assert.equal(h.state.records[id].instance.version, "1");
  const scan = await h.manager.scan();
  assert.ok(!scan.instances.some((i) => i.state === "clean"));
  assert.ok(scan.ambiguous.length || scan.instances.length);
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
  const id = seedRecordedInstall(h, "A");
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

test("same-project duplicate entries in target worldbook are disclosed in preview (without leaking private text) and cleaned on confirm", async () => {
  const h = harness();
  h.state.character = null;
  const target = "异常\u202e世界书";
  const conflictRow = {
    name: "blocked entry",
    content: "private-entry-text",
    extra: { cw_project_id: "p", cw_project_version: "1", cw_entry_key: "dup" },
  };
  h.state.books[target] = [clone(conflictRow), clone(conflictRow)];
  const preview = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: { worldbook: files("1").worldbook },
    targetWorldbook: target,
  });
  assert.equal(h.state.writes, 0);
  const anomaly = preview.anomalies?.find((a) => a.scope === "worldbook");
  assert.ok(anomaly, "expected worldbook anomaly disclosure");
  assert.match(anomaly.summary, /目标世界书「异常 世界书」/);
  assert.doesNotMatch(anomaly.summary, /private-entry-text|\u202e/);
  await h.manager.confirm(preview.previewId);
  assert.equal(entries(h.state.books[target]).length, 1);
  assert.equal(contentBody(entries(h.state.books[target])[0]), "1");
});

test("legacy unversioned regex attributable to target project is disclosed in preview, cleaned on confirm, and leaves unrelated projects unaffected", async () => {
  const h = harness();
  const sampleId = "creative_workshop:project:00000000-0000-4000-8000-000000000001";
  h.state.regex = [
    { id: sampleId, script_name: "private name", find_regex: "private pattern", replace_string: "private replacement" },
  ];
  const scan = await h.manager.scan();
  assert.equal(scan.instances.length, 0);
  assert.equal(scan.ambiguous[0]?.reason, "Error: 正则缺少有效的版本或安装记录");
  assert.equal(scan.ambiguous[0]?.projectId, "project");

  // Unrelated project installs cleanly while preserving the unversioned row untouched.
  const other = await h.manager.preview({
    action: "install",
    project: { id: "other-proj", version: "1" },
    files: { regex: files("1").regex },
  });
  await h.manager.confirm(other.previewId);
  assert.equal(h.state.regex.length, 2);
  assert.equal(h.state.regex[0].id, sampleId);

  // Target project discloses anomaly in preview and cleans up the legacy unversioned regex on confirm.
  const own = await h.manager.preview({
    action: "install",
    project: { id: "project", version: "1" },
    files: { regex: files("clean").regex },
  });
  assert.ok(own.anomalies?.some((a) => a.scope === "regex"));
  assert.equal(
    own.anomalies?.some((a) => a.summary.includes(sampleId) || a.summary.includes("private")),
    false,
  );
  await h.manager.confirm(own.previewId);
  assert.equal(h.state.regex.length, 2);
  assert.equal(
    h.state.regex.some((r) => r.id === sampleId),
    false,
  );
  assert.ok(h.state.regex.some((r) => /^cw2_project_[0-9a-f]{32}_[0-9a-f]{32}$/.test(r.id)));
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
  assert.match(h.state.regex.at(-1).id, new RegExp(`^cw2_${V0_REGEX_OTHER}_[0-9a-f]{32}_[0-9a-f]{32}$`));
  const after = await h.manager.scan();
  assert.deepEqual(after.ambiguous, before.ambiguous);
  assert.deepEqual(
    after.instances.map((instance) => instance.projectId),
    [V0_REGEX_OTHER],
  );
});

test("versionless rows for the same project are disclosed and cleaned cleanly on install, update, and uninstall", async () => {
  const h = harness();
  const intent = characterRegexIntent(V0_REGEX_PROJECT);
  const managed = await h.manager.preview(intent);
  await h.manager.confirm(managed.previewId);
  h.state.regex.push(unversionedRegexRow());

  // Update cleans both the managed rule and the leftover unversioned row for the same project.
  const upd = await h.manager.preview({
    ...intent,
    action: "update",
    instanceId: managed.instanceId,
    project: { ...intent.project, version: "2" },
    files: { regex: files("2").regex },
  });
  assert.ok(upd.anomalies?.some((a) => a.scope === "regex"));
  await h.manager.confirm(upd.previewId);
  assert.equal(h.state.regex.length, 1);
  assert.equal(h.state.regex[0].replace_string, "2");
  assert.match(h.state.regex[0].id, new RegExp(`^cw2_${V0_REGEX_PROJECT}_[0-9a-f]{32}_[0-9a-f]{32}$`));

  // Re-adding an unversioned row and uninstalling cleans everything owned by the project.
  h.state.regex.push(unversionedRegexRow());
  const scanAfter = await h.manager.scan();
  const rem = await h.manager.preview({ action: "uninstall", instanceId: scanAfter.instances[0].instanceId });
  await h.manager.confirm(rem.previewId);
  assert.deepEqual(h.state.regex, []);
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

test("known unrelated historical regex rows do not block worldbook-only installation", async () => {
  const h = harness();
  h.state.regex = [unversionedRegexRow()];
  const original = clone(h.state.regex);
  const preview = await h.manager.preview({
    ...characterRegexIntent(),
    files: { worldbook: files("1").worldbook },
    targetWorldbook: "B",
  });
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(h.state.regex, original);
  assert.equal(h.state.characterWrites, 0);
  assert.equal(entries(h.state.books.B).length, 1);
});

test("an unrelated regex edit before confirming is preserved when installing another rule", async () => {
  const h = harness();
  h.state.regex = [unversionedRegexRow()];
  h.state.rawRegex = h.state.regex.map(rawRegex);
  const preview = await h.manager.preview(characterRegexIntent());
  h.state.regex[0].replace_string = "concurrent player edit";
  h.state.rawRegex = h.state.regex.map(rawRegex);
  await h.manager.confirm(preview.previewId);
  assert.equal(h.state.regex[0].replace_string, "concurrent player edit");
  assert.equal(h.state.regex.length, 2);
});

test("new informational regex similarity does not invalidate a confirmed install", async () => {
  const h = harness();
  const preview = await h.manager.preview(characterRegexIntent());
  const other = persistRegex({ id: "other", script_name: "Personal rule", find_regex: "a", replace_string: "1" });
  h.state.regex.push(other);
  await h.manager.confirm(preview.previewId);
  assert.equal(h.state.regex.length, 2);
  assert.deepEqual(
    h.state.regex.find((rule) => rule.id === other.id),
    other,
  );
});

test("another copy's display metadata is not part of the selected update", async () => {
  const h = harness();
  const id = seedRecordedInstall(h, "A");
  const peer = seedRecordedInstall(h, "B");
  const preview = await h.manager.preview({
    action: "update",
    instanceId: id,
    project: { id: "p", version: "3" },
    files: files("3"),
  });
  const other = clone(h.state.books.B);
  h.state.records[peer].instance.title = "另一个副本";
  await h.manager.confirm(preview.previewId);
  assert.deepEqual(h.state.books.B, other);
  assert.equal(h.state.records[peer].instance.title, "另一个副本");
  assert.equal(contentBody(entries(h.state.books.A)[0]), "3");
});

test("an unchanged book project is verified without requiring unrelated draft synchronization", async () => {
  const h = harness();
  const { instanceId } = await deliver(h.manager, bookInstall());
  h.state.books.A.push(persistBook({ uid: 999, name: "other", content: "saved" }));
  const asNative = () => ({
    entries: Object.fromEntries(
      h.state.books.A.map((row) => [
        row.uid,
        {
          uid: row.uid,
          comment: row.name,
          content: row.content,
          disable: !row.enabled,
        },
      ]),
    ),
  });
  const saved = asNative();
  h.state.books.A.find((row) => row.uid === 999).content = "draft";
  const reopened = harness(undefined, h.state, undefined, {
    verifyBookSave: async () => {
      throw new Error("unrelated draft");
    },
    verifyBookProjectSave: (name, projectId, expected) =>
      verifyWorldbookProjectSave(
        name,
        projectId,
        expected,
        {
          loadWorldInfo: async () => asNative(),
          getRequestHeaders: () => ({}),
        },
        async () => Response.json(saved),
      ),
  });
  const intent = { ...bookInstall(), action: "update", instanceId };
  const preview = await reopened.manager.preview(intent);
  assert.equal(preview.changes.length, 0);
  const writes = h.state.writes;
  await reopened.manager.confirm(preview.previewId);
  assert.equal(h.state.writes, writes);
  assert.equal(h.state.books.A.find((row) => row.uid === 999).content, "draft");

  const retry = await reopened.manager.preview(intent);
  const selected = Object.values(saved.entries).find((row) => contentBody(row) === "1");
  selected.content = "not persisted";
  await assert.rejects(reopened.manager.confirm(retry.previewId), /无法核实/);
  assert.equal(h.state.writes, writes);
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

test("new installations write one YAML registry per book and isolate updates and removal", async () => {
  const h = harness();
  const bookOnly = (targetWorldbook, version) => ({
    action: "install",
    project: { id: "p", version },
    files: { worldbook: files(version).worldbook },
    targetWorldbook,
  });
  const { instanceId: a } = await deliver(h.manager, bookOnly("A", "1"));
  await deliver(h.manager, bookOnly("B", "2"));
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
  const instanceId = seedRecordedInstall(h, "A");
  const original = clone(h.state.records[instanceId].baseline);
  entries(h.state.books.A)[0].content += " player edit";
  h.state.regex[0].replace_string = "edited regex";
  h.state.regex.push(persistRegex({ id: "unrelated", script_name: "runs last", enabled: true }));
  const regexBefore = clone(h.state.regex);
  const writesBefore = h.state.characterWrites;
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  assert.deepEqual(move.playerChanges, []);
  assert.equal(move.instance.state, "localChanged");
  const result = await h.manager.confirm(move.previewId);
  assert.equal(h.state.characterWrites, writesBefore);
  assert.deepEqual(h.state.regex, regexBefore);
  assert.equal(result.scan.instances[0].location.worldbook, "B");
  assert.equal(result.scan.instances[0].state, "localChanged");
  assert.deepEqual(h.state.records[instanceId].baseline, original);
  const remove = await h.manager.preview({ action: "uninstall", instanceId });
  assert.ok(remove.changes.some((d) => d.before?.includes("edited regex")));
  assert.ok(remove.changes.some((d) => d.before?.includes("player edit")));
  await h.manager.confirm(remove.previewId);
  assert.deepEqual(h.state.regex, [regexBefore[1]]);
});

test("reinstalling the same release supersedes a pre-upgrade interrupted record after reopening", async () => {
  const h = harness();
  const id = seedRecordedInstall(h, "A");
  h.state.records[id].pending = true;
  h.state.failPendingSave = true;
  const preview = await h.manager.preview(mixedInstall("A"));
  assert.ok(preview.anomalies.some((item) => item.kind === "interrupted_record"));
  await h.manager.confirm(preview.previewId);
  const scan = await harness(undefined, h.state).manager.scan();
  assert.equal(scan.instances.length, 1);
  assert.equal(scan.instances[0].state, "clean");
  assert.equal(scan.instances[0].regexCount, 1);
  assert.equal(scan.ambiguous.length, 0);
});

test("a card-only interruption leaves an actionable repair even after the player removes the rows", async () => {
  for (const includeStart of [true, false]) {
    const h = harness();
    const release = linkedRelease();
    delete release.files.worldbook;
    delete release.targetWorldbook;
    if (!includeStart) delete release.files.start;
    const { instanceId, scan } = await deliver(h.manager, release);
    const instance = clone(scan.instances[0]);
    instance.location.worldbook = "A"; // Previous book → card update interrupted after the card write.
    h.state.records[instanceId] = {
      instance,
      pending: true,
      baseline: {
        book: [],
        regex: clone(h.state.regex),
        start: includeStart ? clone(h.state.packs.start.external["cw:tale"]) : null,
      },
    };
    const before = h.state.writes;
    const { manager } = harness(undefined, h.state);
    await assert.rejects(manager.preview(release), /待核对内容/);
    assert.ok((await manager.scan()).ambiguous.some((item) => item.repair?.kind === "recover-record"));
    h.state.regex = [];
    h.state.packs.start = null;
    await assert.rejects(manager.preview(release), /待核对内容/);
    assert.equal(h.state.writes, before);
    assert.ok((await manager.scan([])).ambiguous.some((item) => item.projectId === "tale"));
    const full = await manager.scan();
    const item = full.ambiguous.find((item) => item.repair?.kind === "clear-pending");
    const priorWrites = h.state.characterWrites;
    await manager.repairAmbiguous(full.scope.worldbooks, [item.repair.id]);
    assert.equal(h.state.characterWrites, priorWrites);
    await deliver(manager, release);
    assert.deepEqual((await harness(undefined, h.state).manager.scan()).ambiguous, []);
  }
});

test("a moved legacy UUID stays with the destination in a scoped scan, even after deleting the empty source", async () => {
  for (const deleted of [false, true]) {
    const h = harness();
    const instanceId = seedRecordedInstall(h, "A");
    await deliver(h.manager, { action: "migrate", instanceId, targetWorldbook: "B" });
    if (deleted) delete h.state.books.A;
    const { manager } = harness(undefined, h.state);
    const { instances } = await manager.scan(["B"]);
    assert.deepEqual(
      instances.map((i) => [i.location.worldbook, i.regexCount]),
      [["B", 1]],
    );
    await deliver(manager, { action: "uninstall", instanceId: instances[0].instanceId });
    assert.deepEqual(h.state.regex, []);
  }
});

// Recreate the old client's pending receipt, not an unreachable write failure in the current client.
function oldMove(h, id) {
  const record = h.state.records[id];
  record.pending = true;
  record.move = { source: "A", keys: ["uid:1"] };
  record.instance.location.worldbook = "B";
  h.state.books.B = h.state.books.A;
  h.state.books.A = [];
}

test("interrupted migration retains ownership of locally removed regexes", async () => {
  const h = harness();
  const instanceId = seedRecordedInstall(h, "A");
  const original = clone(h.state.records[instanceId].baseline);
  h.state.regex = [];
  oldMove(h, instanceId);
  const reopened = harness(undefined, h.state);
  const partial = await reopened.manager.scan(["B"]);
  assert.ok(partial.ambiguous.every((row) => !row.repair));
  const full = await reopened.manager.scan();
  assert.equal(full.instances.length, 0);
  const repair = full.ambiguous.find(
    (row) => row.repair?.kind === "recover-record" && row.repair.instanceId === instanceId,
  ).repair;
  const before = clone(h.state.books);
  const result = await reopened.manager.repairAmbiguous(["A", "B"], [repair.id]);
  assert.deepEqual(result, { repaired: 1, skipped: 0 });
  assert.deepEqual(h.state.books, before);
  assert.deepEqual(h.state.records[instanceId].baseline, original);
  assert.equal(h.state.records[instanceId].instance.location.worldbook, "B");
  assert.equal((await reopened.manager.scan()).instances[0].state, "localChanged");
});

for (const mode of ["unrelated changes", "retained source copy", "conflicting ownership", "unknown source ownership"]) {
  test(`record-only migration recovery verifies selected project rather than entire books: ${mode}`, async () => {
    const h = harness();
    const id = seedRecordedInstall(h, "A");
    const source = clone(h.state.books.A);
    oldMove(h, id);
    const asNative = (rows) => ({
      entries: Object.fromEntries(
        rows.map((row) => [
          row.uid,
          {
            uid: row.uid,
            comment: row.name,
            content: row.content,
            disable: !row.enabled,
            constant: true,
            position: 4,
            depth: 4,
            order: 100,
            // TH displays disabled probability as effective 100, even when raw
            // data retains another saved probability value.
            useProbability: false,
            probability: 40,
          },
        ]),
      ),
    });
    const saved = Object.fromEntries(Object.entries(h.state.books).map(([name, rows]) => [name, asNative(rows)]));
    const reopened = harness(undefined, h.state, undefined, {
      verifyBookSave: async () => {
        throw new Error("不应要求整本书一致");
      },
      verifyBookProjectSave: (name, projectId, expected) =>
        verifyWorldbookProjectSave(
          name,
          projectId,
          expected,
          {
            loadWorldInfo: async () => asNative(h.state.books[name]),
            getRequestHeaders: () => ({}),
          },
          async (_url, init) => Response.json(saved[JSON.parse(init.body).name]),
        ),
    });
    const scan = await reopened.manager.scan();
    const repair = scan.ambiguous.find(
      (row) => row.repair?.kind === "recover-record" && row.repair.instanceId === id,
    )?.repair;
    assert.ok(repair);
    const unrelated = persistBook({ uid: 1234, name: "另一个作品的设置", content: "玩家新修改" });
    h.state.books.B.push(unrelated);
    // Different state in saved and displayed copies, equally unrelated to the recovered project.
    saved.B.entries[1234] = { ...asNative([unrelated]).entries[1234], content: "原设置" };
    // Broken metadata known to belong to another project should not block the
    // source absence proof. Unattributed broken data is not evidence against
    // an otherwise confirmed present destination project.
    const uncertainRow = {
      uid: 2345,
      comment: "旧条目",
      content: "<%#\nworkshop_entry:\n",
      constant: true,
    };
    saved.A.entries[2345] = { ...uncertainRow, extensions: { cw_project_id: "other-project" } };
    saved.B.entries[2345] = { ...uncertainRow };
    if (mode === "unknown source ownership") delete saved.A.entries[2345].extensions;
    if (mode === "retained source copy") saved.A = asNative(source);
    if (mode === "conflicting ownership") {
      const row = Object.values(saved.B.entries).find((item) => namespace(item, "workshop_entry")?.project_id === "p");
      row.extensions = { cw_project_id: "some-other-project" };
    }
    const before = clone(h.state.books);
    const beforeSaved = clone(saved);
    const writes = h.state.writes;
    if (mode === "unrelated changes") {
      assert.deepEqual(await reopened.manager.repairAmbiguous(["A", "B"], [repair.id]), { repaired: 1, skipped: 0 });
      assert.equal(h.state.records[id].pending, undefined);
      assert.equal(h.state.records[id].instance.location.worldbook, "B");
      assert.equal(h.state.writes, writes + 1); // Only the local installation record was saved.
    } else {
      await assert.rejects(reopened.manager.repairAmbiguous(["A", "B"], [repair.id]), /无法核实/);
      assert.equal(h.state.records[id].pending, true);
      assert.equal(h.state.writes, writes);
    }
    assert.deepEqual(h.state.books, before);
    assert.deepEqual(saved, beforeSaved);
  });
}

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
    return (await h.manager.scan()).instances[0]?.instanceId;
  };
  const id = await apply(
    { action: "install", project: { id: "p", version: "1" }, files: files("1"), targetWorldbook: "A" },
    ["A"],
  );
  await apply({ action: "update", instanceId: id, project: { id: "p", version: "2" }, files: files("2") }, ["A"]);
  const moved = await apply({ action: "migrate", instanceId: id, targetWorldbook: "B" }, ["A", "B"]);
  await apply({ action: "uninstall", instanceId: moved }, ["B"]);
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

  // The content and index were written before the manual attachment receipt.
  const interrupted = await h.manager.preview({
    action: "install",
    project: { id: "p", version: "1" },
    files: files("interrupted-v1"),
    targetWorldbook: "A",
    bindWorldbook: true,
  });
  await assert.rejects(h.manager.confirm(interrupted.previewId), {
    writeOutcome: "worldbook_written_binding_unconfirmed",
  });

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
  const regId = seedRecordedInstall(h2, "A", "1", "reg-only");
  h2.state.books.A = [];
  h2.state.records[regId].instance.location.worldbook = null;
  h2.state.records[regId].baseline.book = [];
  h2.state.records[regId].pending = true;
  h2.state.regex = [];
  const retryReg = await h2.manager.preview({
    action: "install",
    project: { id: "reg-only", version: "2" },
    files: { regex: files("2").regex },
  });
  await h2.manager.confirm(retryReg.previewId);
  assert.deepEqual(
    (await h2.manager.scan()).ambiguous.filter((a) => a.projectId === "reg-only"),
    [],
  );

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
  const first = await deliver(h.manager, release("1"));
  pack.contents = [];
  await deliver(h.manager, release("2", first.instanceId));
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
    h.state.packs.start.external["cw:start-mod"].openings[0].text.value = "racing-selected-edit";
  };
  await assert.rejects(h.manager.confirm(preview.previewId), /所选开局设定已改变/);
  assert.equal(h.state.records[install.instanceId].pending, undefined);
  assert.ok(h.state.packs.start.external["cw:start-mod"]);
  h.state.beforeUpdate = () => {
    h.state.packs.start.user = { presets: [{ id: "racing-user-edit" }] };
    h.state.packs.start.external["third-party"] = { text: "late unrelated pack" };
  };
  const retry = await h.manager.preview(intent);
  await h.manager.confirm(retry.previewId);
  assert.deepEqual((await h.manager.scan()).instances, []);
  assert.equal(h.state.packs.start.external?.["cw:start-mod"], undefined);
  assert.deepEqual(h.state.packs.start.user.presets, [{ id: "racing-user-edit" }]);
  assert.deepEqual(h.state.packs.start.external["third-party"], { text: "late unrelated pack" });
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

  // Re-installing the same project's start pack on the same character discloses existing_copy and overwrites cleanly.
  const overwriteStart = await h.manager.preview({
    action: "install",
    project: { id: "start-mod", version: "2" },
    files: { start: startPackJson("v2") },
  });
  assert.ok(overwriteStart.anomalies?.some((a) => a.kind === "existing_copy" && a.scope === "start"));
  assert.ok(overwriteStart.warnings?.includes(overwriteStart.anomalies[0].summary));
  h.manager.cancel(overwriteStart.previewId);

  // 2. Local edit inside dp_content.external["cw:start-mod"] is detected as localChanged and surfaced in the live diff on update.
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
  assert.ok(pUpdate.changes.some((d) => d.kind === "start" && d.before?.includes("玩家手改剧情")));
  await h.manager.confirm(pUpdate.previewId);
  assert.equal(h.state.packs.start.external["cw:start-mod"].name, "[工坊] 边境骑士团");
  assert.equal(h.state.packs.start.external["cw:start-mod"].openings[0].text.value, "哨站剧情 v2");

  // Migrating hybrid instance's worldbook A -> B keeps start pack intact on current character.
  h.state.packs.start.external["cw:start-mod"].openings[0].text.value = "迁移前的修改";
  const writesBeforeMove = h.state.characterWrites;
  const pMigrate = await h.manager.preview({
    action: "migrate",
    instanceId: (await h.manager.scan()).instances[0].instanceId,
    targetWorldbook: "B",
  });
  await h.manager.confirm(pMigrate.previewId);
  assert.equal(h.state.characterWrites, writesBeforeMove);
  assert.equal(entries(h.state.books.A).length, 0);
  assert.equal(entries(h.state.books.B).length, 1);
  assert.equal(h.state.packs.start.external["cw:start-mod"].openings[0].text.value, "迁移前的修改");

  // Uninstalling removes worldbook + cw:start-mod while keeping user & third-party packs untouched.
  const pUninstall = await h.manager.preview({
    action: "uninstall",
    instanceId: (await h.manager.scan()).instances[0].instanceId,
  });
  assert.ok(pUninstall.changes.some((d) => d.kind === "start" && d.before?.includes("迁移前的修改")));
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

  // 5. A slot claimed by a third party must survive even a same-key reinstall.
  const externalPack = { id: "third-party", format: "destiny-start-content", text: "player data" };
  h.state.packs.start.external["cw:broken"] = clone(externalPack);
  await assert.rejects(
    h.manager.preview({
      action: "install",
      project: { id: "broken", version: "1" },
      files: { start: startPackJson("v1") },
    }),
    /归属/,
  );
  assert.deepEqual(h.state.packs.start.external["cw:broken"], externalPack);
  // A damaged pack with a matching identity can still be replaced after disclosure.
  h.state.packs.start.external["cw:broken"] = { id: "cw:broken", format: "destiny-start-content" };
  const brokenScan = await h.manager.scan();
  const brokenItem = brokenScan.ambiguous.find((a) => a.location.includes("cw:broken"));
  assert.ok(brokenItem?.repair?.kind === "remove-start-pack");
  assert.equal(brokenItem?.projectId, "broken");
  const brokenPreview = await h.manager.preview({
    action: "install",
    project: { id: "broken", version: "1" },
    files: { start: startPackJson("v1") },
  });
  assert.ok(brokenPreview.anomalies?.some((a) => a.kind === "corrupted_artifact" && a.scope === "start"));
  h.manager.cancel(brokenPreview.previewId);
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
  const disabledContent = "备用设定";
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
      content: disabledContent,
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
        content: disabledContent,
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
  // The same text costs the same with and without the appended identity and separator.
  assert.equal(summary.installed.disabledTokens, summary.other.disabledTokens);
  assert.equal(summary.total.constantTokens, summary.installed.constantTokens + summary.other.constantTokens);
  assert.equal(summary.total.conditionalTokens, summary.installed.conditionalTokens + summary.other.conditionalTokens);
  assert.equal(summary.total.disabledTokens, summary.installed.disabledTokens + summary.other.disabledTokens);

  h.state.regex[0].replace_string = "玩家只改了正则";
  const [regexEdited] = (await h.manager.scan()).instances;
  assert.equal(regexEdited.state, "localChanged");
  assert.equal(regexEdited.worldbookUnchanged, true);
  const [first, second] = h.state.books.A.filter((row) => namespace(row, "workshop_entry"));
  first.enabled = false;
  second.content = second.content.replace("按需触发的事件剧情描述。", "<%= event %>");
  const [edited] = (await h.manager.scan()).instances;
  assert.equal(edited.worldbookUnchanged, false);
  assert.deepEqual(
    edited.tokenEntries.map((e) => [e.entryKey, e.enabled, e.contentMatches, e.isPureDynamic]),
    [
      ["uid:1", false, true, false],
      ["uid:2", true, false, true],
      ["uid:3", false, true, false],
    ],
  );
  assert.notEqual(edited.tokenEntries[1].contentHash, inst.tokenEntries[1].contentHash);
});

test("keeps author and AI summaries independent across scan, migrate, and version updates", async () => {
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

  const aiEstimate = { schemaVersion: 1, peak: { min: 900, max: 1300 } };
  // The host stores only project ranges for each source.
  const installPreview = await h.manager.preview({
    action: "install",
    project: {
      id: "author-tok",
      version: "v1",
      title: "作者估算测试",
      authorTokenEstimate: { ...v1Estimate, entries: { "entry-1": { constant: { min: 500, max: 800 } } } },
      aiTokenEstimate: { ...aiEstimate, entries: { "entry-1": { peak: { min: 900, max: 1300 } } } },
    },
    files: { worldbook },
    targetWorldbook: "A",
  });
  const installed = await h.manager.confirm(installPreview.previewId);
  const inst1 = installed.scan.instances.find((i) => i.projectId === "author-tok");
  assert.deepEqual(inst1?.authorTokenEstimate, v1Estimate);
  assert.deepEqual(inst1.aiTokenEstimate, aiEstimate);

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
  const destination = migrated.scan.instances.find((i) => i.projectId === "author-tok" && i.location.worldbook === "B");
  assert.deepEqual(destination?.authorTokenEstimate, v1Estimate);
  assert.deepEqual(destination.aiTokenEstimate, aiEstimate);
  const { instanceId } = destination;

  // An older payload without the AI field must not carry v1's estimate into v2.
  const updatePreview = await h.manager.preview({
    action: "update",
    instanceId,
    project: { id: "author-tok", version: "v2", title: "作者估算测试", authorTokenEstimate: v2Estimate },
    files: { worldbook },
  });
  const updated = await h.manager.confirm(updatePreview.previewId);
  const next = updated.scan.instances.find((i) => i.projectId === "author-tok");
  assert.deepEqual(next?.authorTokenEstimate, v2Estimate);
  assert.equal(next.aiTokenEstimate, undefined);

  // Updating to v3 without authorTokenEstimate clears stale estimate.
  const clearPreview = await h.manager.preview({
    action: "update",
    instanceId,
    project: { id: "author-tok", version: "v3", title: "作者估算测试", authorTokenEstimate: null },
    files: { worldbook },
  });
  const cleared = await h.manager.confirm(clearPreview.previewId);
  assert.equal(cleared.scan.instances.find((i) => i.projectId === "author-tok")?.authorTokenEstimate, undefined);
});

function damagedRule() {
  return persistRegex({
    id: "cw-legacy-bad-regex",
    script_name: "[工坊]旧版异常正则",
    enabled: true,
    find_regex: "a",
    replace_string: "b",
  });
}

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
  const playerRule = persistRegex({
    id: "user-regex",
    script_name: "玩家自建正则",
    enabled: true,
    find_regex: "x",
    replace_string: "y",
  });
  h.state.regex.push(damagedRule(), clone(playerRule));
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
  const pendingItem = scan.ambiguous.find(
    (a) => a.repair?.kind === "clear-pending" && a.repair.instanceId === "pending-1",
  );

  assert.ok(indexItem?.targetName?.includes("工坊项目注册表"));
  assert.ok(brokenEntryItem?.targetName?.includes("损坏条目测试"));
  assert.equal(markerOnlyItem, undefined);
  assert.ok(badRegexItem?.targetName?.includes("旧版异常正则"));
  assert.ok(pendingItem);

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
  assert.ok(!h.state.regex.some((row) => row.id === "cw-legacy-bad-regex"));
  assert.deepEqual(
    h.state.regex.find((row) => row.id === playerRule.id),
    playerRule,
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
  h.state.regex.push(damagedRule());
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
  for (const [instanceId, worldbook, character] of [
    ["pending-cross-char", "A", "other-card.png"],
    ["pending-deleted-book", "DeletedBook", "avatar.png"],
    ["pending-out-of-scope", "B", "avatar.png"],
  ]) {
    h.state.records[instanceId] = {
      pending: true,
      instance: {
        instanceId,
        projectId: instanceId,
        version: "1",
        location: { worldbook, character },
        source: "native",
        state: "baselineUnknown",
        entryCount: 0,
        regexCount: 0,
        startCount: 0,
      },
      baseline: { book: [], regex: [], start: null },
    };
  }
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
  const idA = seedRecordedInstall(h, "A", "1");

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
  // A pre-upgrade book with duplicate history has no native comparison hints.
  h.state.books.A = entries(h.state.books.A);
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

  // 4. Non-object dp_content.user is preserved verbatim; corrupted dp_content.external blocks start only and resets while preserving user.
  h.state.packs.start = { user: "custom-card-string", external: "broken-external" };
  const containerScan = await h.manager.scan(["A"]);
  const resetItem = containerScan.ambiguous.find((a) => a.repair?.kind === "reset-start-container");
  assert.ok(resetItem?.repair);
  const book = await h.manager.preview({
    action: "install",
    project: { id: "wb-ok", version: "1" },
    files: { worldbook: files("ok").worldbook },
    targetWorldbook: "B",
  });
  await h.manager.confirm(book.previewId);
  assert.equal(entries(h.state.books.B).length, 1);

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
  const moved = (await h.manager.scan()).instances.find((i) => i.instanceId === idA);
  assert.deepEqual(moved.location, { worldbook: "B", character: "avatar.png" });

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

test("review regressions: legacy copy before native row removes only legacy, prune-records preserves regex when regex read fails, and duplicate unversioned regex cleans cleanly on install", async () => {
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
  const regMod = seedRecordedInstall(h2, "A", "1");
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

  // 3. Duplicate unversioned creative_workshop:<projectId>:... regex rows are disclosed and cleaned cleanly on install (while unrelated projects leave them untouched).
  const h3 = harness();
  h3.state.regex = [unversionedRegexRow(), unversionedRegexRow()];
  await deliver(h3.manager, characterRegexIntent(V0_REGEX_OTHER));
  assert.equal(h3.state.regex.length, 3);
  const ownPreview = await h3.manager.preview(characterRegexIntent(V0_REGEX_PROJECT));
  assert.ok(ownPreview.anomalies?.some((a) => a.scope === "regex"));
  await h3.manager.confirm(ownPreview.previewId);
  assert.equal(h3.state.regex.length, 2);
  assert.equal(
    h3.state.regex.some((r) => r.id.startsWith("creative_workshop:")),
    false,
  );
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

test("a declared rule count distinguishes a missing file from an intentional deletion", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const { books, regex, writes } = clone(h.state);
  const project = { id: "p", version: "2", entries: { worldbook: 1, regex: 1, start: 0 } };
  const update = {
    action: "update",
    instanceId,
    project,
    files: { worldbook: files("new").worldbook },
  };
  await assert.rejects(h.manager.preview(update));
  assert.equal(h.state.writes, writes);
  assert.deepEqual(h.state.books, books);
  assert.deepEqual(h.state.regex, regex);
  const preview = await h.manager.preview({
    ...update,
    project: { ...project, entries: { ...project.entries, regex: 0 } },
  });
  assert.ok(preview.changes.some((d) => d.kind === "regex" && d.after === null));
});

test("migration rechecks both lost receipts without repeating a write or removing the source too early", async () => {
  const h = harness();
  const instanceId = await install(h, "A");
  const move = await h.manager.preview({ action: "migrate", instanceId, targetWorldbook: "B" });
  const writes = [];
  h.state.afterBookUpdate = (name) => {
    writes.push(name);
    throw Error("receipt lost after saving");
  };
  const result = await h.manager.confirm(move.previewId);
  assert.equal(result.scan.instances[0].location.worldbook, "B");
  assert.deepEqual(writes, ["B", "A"]);
  assert.equal(entries(h.state.books.A).length, 0);
  assert.equal(contentBody(entries(h.state.books.B)[0]), "1");
  assert.equal(h.state.records[instanceId], undefined);
});

function legacyManifest(characterAvatar, projectId, regexId) {
  const project = { schemaVersion: 1, projectId, installedVersion: "1", entries: [{ regexId, entryKey: "one" }] };
  const data = { schemaVersion: 1, characterAvatar, pending: [], projects: [project] };
  return {
    uid: 1,
    enabled: false,
    content: "poem-workshop-character-regex-meta:v1\n" + JSON.stringify(data),
  };
}

test("opening repairs preflight the entire selection and merge two deletions into one write", async () => {
  const h = harness();
  h.state.packs.start = {
    user: { keep: 1 },
    external: { "cw:bad1": { id: "bad" }, "cw:bad2": { id: "bad" }, other: { keep: 1 } },
  };
  const repairs = async (manager) =>
    (await manager.scan(["A"])).ambiguous.filter((a) => a.repair?.kind === "remove-start-pack").map((a) => a.repair.id);
  const liveIds = await repairs(h.manager);
  assert.equal(liveIds.length, 2);
  h.state.preflightStart = () => {
    throw Error("cannot persist");
  };
  await assert.rejects(h.manager.repairAmbiguous(["A"], liveIds), /cannot persist/);
  assert.equal(h.state.writes, 0);
  h.state.preflightStart = undefined;
  await h.manager.repairAmbiguous(["A"], await repairs(h.manager));
  assert.equal(h.state.characterWrites, 1);
  assert.deepEqual(h.state.packs.start, { user: { keep: 1 }, external: { other: { keep: 1 } } });
});

function linkedRelease() {
  return {
    action: "install",
    project: { id: "tale", version: "1", regexKeys: ["a".repeat(32)] },
    files: { ...files("1"), start: startPackJson() },
    targetWorldbook: "A",
  };
}

test("a cold retry after a partial write resumes only the missing opening", async () => {
  const h = keyedHarness();
  h.state.failPendingSave = true;
  const intent = linkedRelease();
  h.state.beforeUpdate = () => {
    if (h.state.regex.length) throw Error("host disconnected");
  };
  await assert.rejects(deliver(h.manager, intent), { writeOutcome: "partial_write" });
  assert.equal(h.state.writes, 2);
  const original = clone(h.state.books);
  h.state.beforeUpdate = null;
  const next = harness(undefined, h.state).manager;
  const found = await next.scan(["A"]);
  assert.equal(found.instances.length, 1);
  assert.equal(found.instances[0].state, "baselineUnknown");
  const update = { ...intent, instanceId: found.instances[0].instanceId, action: "update" };
  const retry = await next.preview(update);
  assert.deepEqual(new Set(retry.changes.map((change) => change.kind)), new Set(["start"]));
  await next.confirm(retry.previewId);
  assert.equal(h.state.writes, 3);
  await deliver(next, update);
  assert.equal(h.state.writes, 3);
  assert.deepEqual(h.state.books, original);
  assert.deepEqual(h.state.records, {});
  const final = (await harness(undefined, h.state).manager.scan()).instances;
  assert.equal(final.length, 1);
  assert.deepEqual([final[0].entryCount, final[0].regexCount, final[0].startCount], [1, 1, 2]);
});

test("reusing a card component is informational but changing a shared rule or opening requires individual review", async () => {
  const { manager, state } = keyedHarness();
  const release = linkedRelease();
  const { instanceId } = await deliver(manager, release);
  const writes = state.characterWrites;
  const share = await manager.preview({ ...release, targetWorldbook: "B" });
  assert.deepEqual(new Set(share.notices?.map((n) => n.kind)), new Set(["shared_scope"]));
  await manager.confirm(share.previewId);
  assert.equal(state.characterWrites, writes);

  const update = { action: "update", instanceId, project: { ...release.project, version: "2" } };
  for (const filesOnly of [
    { regex: files("2").regex },
    { start: startPackJson("v2") },
    { regex: files("2").regex, start: startPackJson("v2") },
  ]) {
    await assert.rejects(manager.preview({ ...update, files: filesOnly }), /「B」仍共用/);
  }
  for (const change of [{ regex: files("2").regex }, { start: startPackJson("v2") }]) {
    const preview = await manager.preview({ ...update, files: { ...release.files, ...change } });
    assert.ok(
      preview.notices?.some((n) => n.kind === "host_write_risk"),
      Object.keys(change)[0],
    );
    manager.cancel(preview.previewId);
  }
  assert.equal(state.characterWrites, writes);
});

test("a missing index cannot authorize an update to silently overwrite or remove a linked card component", async () => {
  for (const kind of ["regex", "start"]) {
    const { manager, state } = keyedHarness();
    const release = linkedRelease();
    const other = kind === "regex" ? "start" : "regex";
    delete release.files[other];
    if (other === "regex") delete release.project.regexKeys;
    await deliver(manager, release);
    state.books.A = entries(state.books.A);
    const { instances } = await manager.scan();
    const standalone = instances.find((item) => item[kind + "Count"] > 0 && !item.location.worldbook);
    const update = (component) => ({
      action: "update",
      instanceId: standalone.instanceId,
      project: { id: "tale", version: "2", ...(component === "regex" ? { regexKeys: ["a".repeat(32)] } : {}) },
      files: component === "regex" ? { regex: files("2").regex } : { start: startPackJson("v2") },
    });
    const before = clone([state.regex, state.packs, state.records, state.writes]);
    const preview = await manager.preview(update(kind));
    assert.ok(preview.notices?.some((item) => item.kind === "host_write_risk"));
    manager.cancel(preview.previewId);
    await assert.rejects(manager.preview(update(other)), /无法核实/);
    assert.deepEqual([state.regex, state.packs, state.records, state.writes], before);
  }
});

test("a second book without its index still protects shared character rules and openings", async () => {
  const h = keyedHarness();
  const { instanceId } = await deliver(h.manager, linkedRelease());
  h.state.books.B = clone(entries(h.state.books.A));
  const before = clone([h.state.books.B, h.state.regex, h.state.packs]);
  const remove = await h.manager.preview({ action: "uninstall", instanceId });
  assert.deepEqual(new Set(remove.notices?.map((n) => n.kind)), new Set(["shared_scope"]));
  await h.manager.confirm(remove.previewId);
  assert.deepEqual([h.state.books.B, h.state.regex, h.state.packs], before);
  assert.equal(h.state.characterWrites, 2);
  assert.deepEqual(entries(h.state.books.A), []);
});
test("an unchanged release cannot confirm unpersisted character rules on retry", async () => {
  const h = keyedHarness();
  const intent = linkedRelease();
  const first = await deliver(h.manager, intent);
  const writes = h.state.writes;
  const retry = await h.manager.preview({ ...intent, action: "update", instanceId: first.instanceId });
  assert.deepEqual(retry.changes, []);
  h.state.preflightRegex = () => {
    throw Error("memory only");
  };
  await assert.rejects(h.manager.confirm(retry.previewId), {
    writeOutcome: "content_not_written",
    message: /memory only/,
  });
  assert.equal(h.state.writes, writes);
});

test("pending cleanup removes ordinary UUIDs only if ownership is verifiable and exclusive", async () => {
  for (const mode of ["claimed", "unreadable", "unfinished", "duplicate", "unshared"]) {
    const h = harness();
    const { manager, state } = h;
    const id = seedRecordedInstall(h, "A");
    state.records[id].pending = true;
    if (mode === "duplicate") state.regex.push({ ...state.regex[0], script_name: "player" });
    else if (mode !== "unshared") state.books.B = [legacyManifest(state.character, "other", state.regex[0].id)];
    if (mode === "unreadable") state.fail = "B";
    if (mode === "unfinished") state.books.B[0].content = "poem-workshop-character-regex-meta:v1\n{";
    entries(state.books.A)[0].content += " player edit";
    const scope = mode === "unreadable" ? ["A", "B"] : ["A"];
    const { ambiguous } = await manager.scan(scope);
    const repair = ambiguous.find((item) => item.repair?.kind === "clear-pending").repair;
    const before = clone([state.books, state.regex, state.records]);
    const cleanup = manager.repairAmbiguous(scope, [repair.id]);
    if (mode === "unshared") {
      assert.deepEqual(await cleanup, { repaired: 1, skipped: 0 });
      assert.deepEqual(state.regex, []);
      assert.equal(state.records[id], undefined);
    } else {
      await assert.rejects(cleanup, /正则归属/);
      assert.equal(state.writes, 0);
      assert.deepEqual([state.books, state.regex, state.records], before);
    }
  }
});

test("clearing an interrupted update removes only the selected book, keeping shared rules and openings", async () => {
  for (const mode of ["full", "indexless", "opening-only", "read-recovered"]) {
    const { manager, state } = keyedHarness();
    const release = linkedRelease();
    if (mode === "opening-only") {
      delete release.project.regexKeys;
      delete release.files.regex;
    }
    const { instanceId } = await deliver(manager, release);
    state.books.B = clone(mode === "indexless" ? entries(state.books.A) : state.books.A);
    await deliver(manager, { action: "migrate", instanceId, targetWorldbook: "C", createWorldbook: true });
    const instance = (await manager.scan(["C"])).instances.find((i) => i.location.worldbook === "C");
    // Old interrupted writes predate the self-contained completion marker.
    const index = state.books.C.find((row) => namespace(row, "workshop_index"));
    index.content = index.content.replace(/\s+self_contained: true/, "");
    state.records[instance.instanceId] = {
      instance: clone(instance),
      pending: true,
      baseline: {
        book: clone(entries(state.books.C)),
        regex: clone(state.regex),
        start: clone(state.packs.start.external["cw:tale"]),
      },
    };
    entries(state.books.C)[0].content += " player edit";
    const retry = mode === "read-recovered";
    if (retry) {
      state.books.B = [];
      state.fail = "B";
    }
    const scan = await manager.scan(mode === "full" ? undefined : retry ? ["B", "C"] : ["C"]);
    const repair = scan.ambiguous.find((item) => item.repair?.kind === "clear-pending").repair;
    if (retry) {
      state.regex[0].replace_string += " PLAYER";
      state.packs.start.external["cw:tale"].openings[0].text.value = "玩家手改剧情";
      let reads = 0;
      state.beforeRead = (name) => {
        if (name === "B" && ++reads === 2) state.fail = null;
      };
    }
    const before = clone([state.books.B, state.regex, state.packs]);
    await manager.repairAmbiguous(scan.scope.worldbooks, [repair.id]);
    assert.deepEqual(entries(state.books.C), []);
    assert.equal(state.records[instance.instanceId], undefined);
    assert.deepEqual([state.books.B, state.regex, state.packs], before);
  }
});
test("a mixed reinstall replaces a vacant script snapshot without blocking or duplicating ownership", async () => {
  const h = harness();
  const previous = seedRecordedInstall(h, "A");
  // A cold start with cleared storage exposes the old script record, including its provenance.
  h.state.records[previous].scriptSnapshot = true;
  h.state.books.A = [];
  h.state.regex = [];
  const reopened = harness(undefined, h.state);
  assert.deepEqual((await reopened.manager.scan()).instances, []);
  const current = await install(reopened, "A", "2");
  const { instances, ambiguous } = await harness(undefined, h.state).manager.scan();
  assert.deepEqual(ambiguous, []);
  assert.deepEqual(
    instances.map((i) => [i.instanceId, i.version, i.entryCount, i.regexCount]),
    [[current, "2", 1, 1]],
  );
});

test("a script snapshot alone cannot resurrect removed content or authorize cleanup of unreadable packs", async () => {
  const source = harness();
  const id = seedRecordedInstall(source, "A");
  const mixed = source.state.records[id];
  const opening = {
    instance: {
      ...mixed.instance,
      location: { worldbook: null, character: source.state.character },
      entryCount: 0,
      regexCount: 0,
      startCount: 2,
    },
    baseline: { book: [], regex: [], start: JSON.parse(startPackJson()) },
  };
  const { state, manager } = harness();
  state.records[id] = { ...opening, scriptSnapshot: true };
  assert.deepEqual((await manager.scan()).instances, []);
  const reopened = harness(undefined, clone(state));
  const plan = await reopened.manager.preview({
    action: "install",
    project: { id: opening.instance.projectId, version: "2" },
    files: { start: startPackJson() },
  });
  await reopened.manager.confirm(plan.previewId);
  const scan = await harness(undefined, reopened.state).manager.scan();
  assert.deepEqual(scan.ambiguous, []);
  assert.deepEqual(
    scan.instances.map((i) => i.startCount),
    [2],
  );

  delete state.books.A;
  state.records[id] = { ...mixed, scriptSnapshot: true, pending: true };
  const pending = (await manager.scan()).ambiguous.find((item) => item.repair?.kind === "clear-pending");
  assert.equal(pending?.repair.instanceId, id);
  state.records[id] = { ...opening, pending: true };
  state.failPacks = true;
  const { ambiguous } = await manager.scan([]);
  assert.ok(ambiguous.some((item) => item.location.includes(state.character)));
  assert.ok(!ambiguous.some((item) => item.repair?.instanceId === id));
  await assert.rejects(manager.repairAmbiguous([], [pending.repair.id]), /过期/);
  assert.equal(state.records[id].pending, true);
  assert.equal(state.writes, 0);
});

test("native book moves need no quota and never adopt player edits as their reference", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const { instanceId } = await deliver(h.manager, bookInstall());
  entries(h.state.books.A)[0].content += " player edit";
  const intent = { action: "migrate", instanceId, targetWorldbook: "B" };
  const result = await deliver(h.manager, intent);
  assert.equal(result.scan.instances.length, 1);
  assert.equal(result.instanceId, instanceId);
  const [dest] = result.scan.instances;
  assert.equal(dest.location.worldbook, "B");
  assert.notEqual(dest.instanceId, instanceId);
  assert.equal(dest.state, "localChanged");
  assert.equal(entries(h.state.books.A).length, 0);
  assert.match(entries(h.state.books.B)[0].content, /player edit/);
  assert.deepEqual(h.state.records, {});
});

test("interrupted book-only moves preserve both copies for independent review, without storage", async () => {
  const h = harness();
  h.state.failPendingSave = true;
  const { instanceId } = await deliver(h.manager, bookInstall());
  const intent = { action: "migrate", instanceId, targetWorldbook: "B" };
  const original = clone(h.state.books.A);
  h.state.verifyBookSave = (name) => !(name === "A" && entries(h.state.books.B).length);
  await assert.rejects(deliver(h.manager, intent), { writeOutcome: "partial_write" });
  h.state.verifyBookSave = undefined;
  assert.deepEqual(h.state.books.A, original);
  const reload = harness(undefined, h.state);
  const scan = await reload.manager.scan();
  assert.equal(scan.instances.length, 2);
  const before = clone(h.state.books);
  // Retrying move into B discloses existing copy in B and overwrites cleanly when confirmed, or user can uninstall A independently.
  const retryPreview = await reload.manager.preview(intent);
  assert.ok(retryPreview.anomalies?.some((a) => a.kind === "existing_copy" && a.scope === "worldbook"));
  reload.manager.cancel(retryPreview.previewId);
  assert.deepEqual(h.state.books, before);
  await deliver(reload.manager, { action: "uninstall", instanceId });
  assert.deepEqual(h.state.books.B, before.B);
  assert.deepEqual(h.state.records, {});
});

test("confirm preserves content_not_written when rejected before applyPlan (missing preview or busy)", async () => {
  let releaseLock;
  const lockBlocked = new Promise((resolve) => {
    releaseLock = resolve;
  });
  let lockEntered;
  const entered = new Promise((resolve) => {
    lockEntered = resolve;
  });
  const h = harness(undefined, undefined, async (op) => {
    lockEntered();
    await lockBlocked;
    return op();
  });
  await assert.rejects(h.manager.confirm("missing-preview-id"), (error) => {
    assert.equal(error.writeOutcome, "content_not_written");
    assert.match(error.receipt, /预览不存在或已取消/);
    return true;
  });

  const p1 = await h.manager.preview(bookInstall());
  const p2 = await h.manager.preview(bookInstall());
  const first = h.manager.confirm(p1.previewId);
  await entered;
  await assert.rejects(h.manager.confirm(p2.previewId), (error) => {
    assert.equal(error.writeOutcome, "content_not_written");
    assert.match(error.receipt, /另一个安装操作正在执行/);
    return true;
  });
  releaseLock();
  await first;
});

test("repairAmbiguous removes regex before updating worldbook so regex failure leaves worldbook untouched", async () => {
  const h = harness();
  const uuid = "4c748ef9-cdc8-4cfb-b47e-dc7bd4cdd49e";
  const rule = {
    id: uuid,
    script_name: "旧正则",
    enabled: true,
    find_regex: "a",
    replace_string: "b",
  };
  h.state.regex = [rule];
  const bookName = "A";
  const row = {
    uid: 1,
    name: "[工坊][DLC][其他][测试]条目",
    content: "body",
  };
  h.state.books[bookName] = [row];
  const instanceId = "pending-1";
  h.state.records[instanceId] = {
    pending: true,
    instance: {
      instanceId,
      projectId: "proj-1",
      version: "1",
      source: "native",
      state: "broken",
      location: { character: h.state.character, worldbook: bookName },
      entryCount: 1,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [row], regex: [rule], start: null },
  };
  const scan = await h.manager.scan([bookName]);
  const repair = scan.ambiguous.find((item) => item.repair?.id)?.repair;
  assert.ok(repair, "expected a repairable pending ambiguous item");
  const order = [];
  h.state.beforeRegexUpdate = () => {
    order.push("regex");
    throw new Error("regex write failed");
  };
  h.state.beforeUpdate = () => {
    order.push("book");
  };
  const bookBefore = clone(h.state.books[bookName]);
  await assert.rejects(h.manager.repairAmbiguous([bookName], [repair.id]), /regex write failed/);
  assert.deepEqual(order, ["regex"]);
  assert.deepEqual(h.state.books[bookName], bookBefore);
});

test("InstallWriteError separates plain Chinese primary receipt from structured diagnostic detail", async () => {
  const { InstallWriteError } = await loadClient("installation");
  const specific = new InstallWriteError("content_not_written", new Error("当前角色卡已切换，请重新预览"));
  assert.equal(specific.receipt, "作品内容尚未写入。当前角色卡已切换，请重新预览");
  assert.equal(specific.diagnostic, undefined);

  const noisy = new InstallWriteError("content_not_written", new TypeError("Failed to fetch"));
  assert.equal(noisy.receipt, "作品内容尚未写入，请核对角色卡、安装位置和记录后重新预览。");
  assert.equal(noisy.diagnostic, "TypeError: Failed to fetch");

  const mixed = new InstallWriteError(
    "content_not_written",
    new Error("世界书「A」写入失败：TypeError: Cannot read properties of undefined"),
  );
  assert.equal(mixed.receipt, "作品内容尚未写入，请核对角色卡、安装位置和记录后重新预览。");
  assert.equal(mixed.diagnostic, "世界书「A」写入失败：TypeError: Cannot read properties of undefined");

  const partial = new InstallWriteError("partial_write", new Error("世界书「A」写入被拒绝"));
  assert.equal(partial.receipt, "写入中途出错，部分条目可能已修改，请重新扫描检查。");
  assert.equal(partial.diagnostic, "世界书「A」写入被拒绝");

  const partialEnglish = new InstallWriteError("partial_write", new TypeError("Failed to fetch"));
  assert.equal(partialEnglish.receipt, "写入中途出错，部分条目可能已修改，请重新扫描检查。");
  assert.equal(partialEnglish.diagnostic, "TypeError: Failed to fetch");

  const unconfirmed = new InstallWriteError("worldbook_written_binding_unconfirmed", new Error("绑定接口返回超时"));
  assert.equal(
    unconfirmed.receipt,
    "世界书已写入，但无法确认是否绑定到原角色卡。请在原角色的「更多 → 链接到世界书」中核对或附加目标书，无需重装。",
  );
  assert.equal(unconfirmed.diagnostic, "绑定接口返回超时");
});

test("preview, convertLegacy, and repairAmbiguous separate plain receipt from diagnostic detail without Error: prefix", async () => {
  const h = harness();
  await assert.rejects(
    h.manager.preview({
      action: "install",
      targetWorldbook: "A",
      project: { id: "p", version: "1", entries: { worldbook: 1, regex: 0, start: 0 } },
      files: { worldbook: "{bad-json" },
    }),
    (err) => {
      assert.equal(err.receipt, "无法读取世界书文件，内容格式有误，请重新获取整个版本。");
      assert.match(err.diagnostic, /^世界书 JSON 解析失败：/);
      assert.ok(!err.receipt.includes("SyntaxError"));
      return true;
    },
  );

  await assert.rejects(
    h.manager.convertLegacy(null),
    (err) =>
      err instanceof Error &&
      err.receipt === "转换中途出错，部分条目可能已修改，请重新扫描检查。" &&
      err.diagnostic === "转换范围无效，请重新扫描并确认" &&
      !err.message.includes("Error:"),
  );
});

test("failing globalRegexIds does not block keyed regex install/update/uninstall, while real global collisions still block", async () => {
  const h = harness();
  h.state.realUuid = true;
  h.state.failGlobalRegex = true;
  const key = "a".repeat(32);

  // (a) Install, update, and uninstall with keyed native regex IDs succeed when host.globalRegexIds() throws.
  const installed = await deliver(h.manager, {
    action: "install",
    project: { id: "proj-g", version: "1", regexKeys: [key] },
    files: { regex: files("1").regex },
  });
  assert.equal(h.state.regex.length, 1);
  assert.match(h.state.regex[0].id, /^cw2_proj-g_[0-9a-f]{32}_a{32}$/);

  const updated = await deliver(h.manager, {
    action: "update",
    instanceId: installed.instanceId,
    project: { id: "proj-g", version: "2", regexKeys: [key] },
    files: { regex: files("2").regex },
  });
  assert.equal(h.state.regex[0].replace_string, "2");

  await deliver(h.manager, {
    action: "uninstall",
    instanceId: updated.instanceId,
  });
  assert.deepEqual(h.state.regex, []);

  // (b) When host.globalRegexIds() reports a colliding ID at preview time, never hard-block:
  // leave the colliding rule untouched, append fresh unique cw2_ IDs avoiding global IDs, and warn with Regex panel guidance.
  h.state.failGlobalRegex = false;
  const reinstall = await deliver(h.manager, {
    action: "install",
    project: { id: "proj-g", version: "1", regexKeys: [key] },
    files: { regex: files("1").regex },
  });
  const liveId = h.state.regex[0].id;
  const beforeRegex = clone(h.state.regex);

  h.state.globalRegexIds = [liveId];
  const collidingUpdate = await h.manager.preview({
    action: "update",
    instanceId: reinstall.instanceId,
    project: { id: "proj-g", version: "2", regexKeys: [key] },
    files: { regex: files("2").regex },
  });
  assert.ok(collidingUpdate.notices?.some((n) => n.kind === "unknown_ownership" && n.message.includes("正则")));
  await h.manager.confirm(collidingUpdate.previewId);
  assert.equal(h.state.regex.length, 2);
  assert.deepEqual(h.state.regex[0], beforeRegex[0]);
  assert.notEqual(h.state.regex[1].id, liveId);
  assert.match(h.state.regex[1].id, /^cw2_proj-g_[0-9a-f]{32}_a{32}$/);

  // Collision introduced AFTER preview still rejects confirm as a TOCTOU drift guard before writing.
  h.state.regex = clone(beforeRegex);
  h.state.globalRegexIds = [];
  const beforeWrites = h.state.writes;
  const updatePreview = await h.manager.preview({
    action: "update",
    instanceId: reinstall.instanceId,
    project: { id: "proj-g", version: "2", regexKeys: [key] },
    files: { regex: files("2").regex },
  });
  h.state.globalRegexIds = [liveId];
  await assert.rejects(h.manager.confirm(updatePreview.previewId), /全局正则状态已变化/);
  assert.equal(h.state.writes, beforeWrites);
  assert.deepEqual(h.state.regex, beforeRegex);
});

function legacyRegexManifest(projectId, pending = []) {
  return persistBook({
    uid: 99,
    name: "[WS]角色正则清单",
    enabled: false,
    content: `poem-workshop-character-regex-meta:v1\n${JSON.stringify({
      schemaVersion: 1,
      characterAvatar: "avatar.png",
      pending,
      projects: [
        {
          schemaVersion: 1,
          projectId,
          installedVersion: "1.0",
          entries: [{ regexId: "legacy-uuid-1", entryKey: "k1" }],
        },
      ],
    })}`,
  });
}

test("a failed or unfinished second manifest cannot authorize replacing a shared legacy UUID", async () => {
  for (const failedRead of [true, false]) {
    const { manager, state } = keyedHarness();
    const rule = persistRegex({
      id: "legacy-uuid-1",
      script_name: "旧规则",
      enabled: true,
      find_regex: "a",
      replace_string: "b",
    });
    state.regex = [clone(rule)];
    state.books.A = [legacyRegexManifest("story")];
    state.books.B = [legacyRegexManifest("other", failedRead ? [] : ["pending"])];
    if (failedRead) state.fail = "B";
    const before = clone(state.books);
    const preview = await manager.preview(keyedIntent([publishedRule("a")]));
    await manager.confirm(preview.previewId);
    assert.deepEqual(state.books, before);
    assert.deepEqual(
      state.regex.find((row) => row.id === rule.id),
      rule,
    );
    assert.ok(state.regex.some((row) => row.id.startsWith("cw2_story_")));
    assert.ok(preview.notices?.some((notice) => notice.kind === "unknown_ownership"));
  }
});

test("same-project existing regex across cw2, recorded UUID, creative_workshop, cw2s, unversioned, and legacy manifest discloses anomaly and cleans cleanly on confirm (never duplicating)", async () => {
  const key = "a".repeat(32);
  const regexFile = JSON.stringify([{ id: "r1", scriptName: "状态栏", findRegex: "a", replaceString: "b" }]);
  const keyedNewInstall = (targetWorldbook = "B") => ({
    action: "install",
    targetWorldbook,
    project: { id: "dup-proj", version: "2", title: "重复校验作品", regexKeys: [key] },
    files: { worldbook: files("2").worldbook, regex: regexFile },
  });

  // 1. Existing cw2_ keyed regex -> discloses anomaly -> confirm replaces cleanly with 1 regex (no duplicate).
  const hCw2 = keyedHarness();
  await deliver(hCw2.manager, {
    action: "install",
    project: { id: "dup-proj", version: "1", title: "重复校验作品", regexKeys: [key] },
    files: { regex: regexFile },
  });
  const pCw2 = await hCw2.manager.preview(keyedNewInstall());
  assert.ok(pCw2.anomalies?.some((a) => a.scope === "regex"));
  await hCw2.manager.confirm(pCw2.previewId);
  assert.equal(hCw2.state.regex.length, 1);
  assert.equal(hCw2.state.regex[0].script_name, "[工坊][重复校验作品]状态栏");

  // 2. Existing versioned creative_workshop: regex -> discloses anomaly -> confirm upgrades cleanly to cw2_.
  const hLegacyId = keyedHarness();
  hLegacyId.state.regex = [
    persistRegex({
      id: "creative_workshop:dup-proj:v1:k1:1.0",
      script_name: "[工坊] 重复校验作品 - 状态栏",
      enabled: true,
      find_regex: "old",
      replace_string: "old",
    }),
  ];
  const pLegacy = await hLegacyId.manager.preview(keyedNewInstall());
  assert.ok(pLegacy.anomalies?.some((a) => a.scope === "regex"));
  await hLegacyId.manager.confirm(pLegacy.previewId);
  assert.equal(hLegacyId.state.regex.length, 1);
  assert.match(hLegacyId.state.regex[0].id, /^cw2_dup-proj_[0-9a-f]{32}_a{32}$/);

  // 3. Existing legacy manifest regex -> discloses anomaly -> confirm replaces regex AND cleans legacy manifest.
  const hManifest = keyedHarness();
  hManifest.state.regex = [
    persistRegex({
      id: "legacy-uuid-1",
      script_name: "旧清单规则",
      enabled: true,
      find_regex: "old",
      replace_string: "old",
    }),
  ];
  hManifest.state.books.A = [legacyRegexManifest("dup-proj")];
  const pManifest = await hManifest.manager.preview({
    action: "install",
    project: { id: "dup-proj", version: "2", title: "重复校验作品", regexKeys: [key] },
    files: { regex: regexFile },
  });
  assert.ok(pManifest.anomalies?.some((a) => a.scope === "regex"));
  await hManifest.manager.confirm(pManifest.previewId);
  assert.equal(hManifest.state.regex.length, 1);
  assert.match(hManifest.state.regex[0].id, /^cw2_dup-proj_[0-9a-f]{32}_a{32}$/);
  assert.equal(hManifest.state.books.A.length, 0);

  // 4. Existing cw2s_ card-paired regex and unversioned creative_workshop:<proj>:... -> both clean & replace cleanly.
  const hCw2s = keyedHarness();
  hCw2s.state.regex = [
    persistRegex({
      id: `cw2s_dup-proj_${"1".repeat(32)}_${key}`,
      script_name: "[工坊][重复校验作品]状态栏",
      enabled: true,
      find_regex: "old",
      replace_string: "old",
    }),
  ];
  const pCw2s = await hCw2s.manager.preview(keyedNewInstall());
  assert.ok(pCw2s.anomalies?.some((a) => a.scope === "regex"));
  await hCw2s.manager.confirm(pCw2s.previewId);
  assert.equal(hCw2s.state.regex.length, 1);

  const hUnversioned = keyedHarness();
  hUnversioned.state.regex = [
    persistRegex({
      id: "creative_workshop:dup-proj:legacy-rule-1",
      script_name: "[工坊] 重复校验作品 - 状态栏",
      enabled: true,
      find_regex: "old",
      replace_string: "old",
    }),
  ];
  const pUnver = await hUnversioned.manager.preview(keyedNewInstall());
  assert.ok(pUnver.anomalies?.some((a) => a.scope === "regex"));
  await hUnversioned.manager.confirm(pUnver.previewId);
  assert.equal(hUnversioned.state.regex.length, 1);
  assert.match(hUnversioned.state.regex[0].id, /^cw2_dup-proj_[0-9a-f]{32}_a{32}$/);

  // 5. Updating book B from pure-worldbook v1 to regex-bearing v2 when book A already installed v2 regex reuses book A's copyId without duplicating regexes.
  const hUpgrade = keyedHarness();
  const bookV1 = (targetWorldbook) => ({
    action: "install",
    targetWorldbook,
    project: { id: "upgrade-proj", version: "1", title: "升级测试作品" },
    files: { worldbook: files("1").worldbook },
  });
  const instA = (await deliver(hUpgrade.manager, bookV1("A"))).instanceId;
  const instB = (await deliver(hUpgrade.manager, bookV1("B"))).instanceId;
  await deliver(hUpgrade.manager, {
    action: "update",
    instanceId: instA,
    project: { id: "upgrade-proj", version: "2", title: "升级测试作品", regexKeys: [key] },
    files: { worldbook: files("2").worldbook, regex: regexFile },
  });
  const pB = await hUpgrade.manager.preview({
    action: "update",
    instanceId: instB,
    project: { id: "upgrade-proj", version: "2", title: "升级测试作品", regexKeys: [key] },
    files: { worldbook: files("2").worldbook, regex: regexFile },
  });
  await hUpgrade.manager.confirm(pB.previewId);
  assert.equal(hUpgrade.state.regex.length, 1);
});

test("warns on unclaimed same-name or same-behavior regex without overwriting, ignores other Workshop projects, and avoids false warning on in-place update", async () => {
  const h = keyedHarness();
  const keyA = "a".repeat(32);
  const keyB = "b".repeat(32);
  const keyC = "c".repeat(32);
  const keyD = "d".repeat(32);
  const existingUnclaimed = [
    persistRegex({
      id: "u-name",
      script_name: "状态栏美化",
      enabled: true,
      find_regex: "legacy",
      replace_string: "old",
    }),
    persistRegex({
      id: "u-behav",
      script_name: "玩家自改名",
      enabled: true,
      find_regex: "same-pat",
      replace_string: "same-rep",
    }),
    persistRegex({
      id: "u-legacy",
      script_name: "[工坊] 星海物语 - 界面增强",
      enabled: true,
      find_regex: "diff3",
      replace_string: "r3",
    }),
    persistRegex({ id: "u-fourth", script_name: "气泡样式", enabled: true, find_regex: "diff4", replace_string: "r4" }),
  ];
  h.state.regex = clone(existingUnclaimed);

  const preview = await h.manager.preview({
    action: "install",
    project: { id: "star-sea", version: "1", title: "星海物语", regexKeys: [keyA, keyB, keyC, keyD] },
    files: {
      regex: JSON.stringify([
        { id: "r1", scriptName: "状态栏美化", findRegex: "new-pat", replaceString: "new-rep" },
        { id: "r2", scriptName: "全新规则名", findRegex: "same-pat", replaceString: "same-rep" },
        { id: "r3", scriptName: "界面增强", findRegex: "p3", replaceString: "v3" },
        { id: "r4", scriptName: "气泡样式", findRegex: "p4", replaceString: "v4" },
      ]),
    },
  });
  const warning = preview.warnings?.find((item) => item.includes("未绑定归属的同名或同内容正则"));
  assert.ok(warning, `expected unclaimed regex warning, got: ${JSON.stringify(preview.warnings)}`);
  assert.match(warning, /「状态栏美化」、「玩家自改名」、「\[工坊\] 星海物语 - 界面增强」等 4 条/);
  assert.match(warning, /酒馆「正则」面板/);
  assert.ok(preview.notices?.some((n) => n.kind === "unknown_ownership"));

  await h.manager.confirm(preview.previewId);
  // Original unclaimed rules remain untouched; formatted rules are added alongside them.
  assert.equal(h.state.regex.length, 8);
  assert.deepEqual(h.state.regex.slice(0, 4), existingUnclaimed);
  assert.deepEqual(
    h.state.regex.slice(4).map((r) => r.script_name),
    [
      "[工坊][星海物语]状态栏美化",
      "[工坊][星海物语]全新规则名",
      "[工坊][星海物语]界面增强",
      "[工坊][星海物语]气泡样式",
    ],
  );

  // Another Workshop project's bound regex with the same base name or behavior must NOT trigger an unclaimed warning.
  const hPeer = keyedHarness();
  await deliver(hPeer.manager, {
    action: "install",
    project: { id: "other-mod", version: "1", title: "另一工坊模组", regexKeys: [keyA] },
    files: {
      regex: JSON.stringify([{ id: "r1", scriptName: "状态栏美化", findRegex: "same-pat", replaceString: "same-rep" }]),
    },
  });
  const peerInstallPreview = await hPeer.manager.preview({
    action: "install",
    project: { id: "star-sea", version: "1", title: "星海物语", regexKeys: [keyB] },
    files: {
      regex: JSON.stringify([{ id: "r2", scriptName: "状态栏美化", findRegex: "same-pat", replaceString: "same-rep" }]),
    },
  });
  assert.equal(peerInstallPreview.warnings, undefined);
  await hPeer.manager.confirm(peerInstallPreview.previewId);
  assert.equal(hPeer.state.regex.length, 2);

  // Updating an existing legacy-named rule upgrades its name in place, preserves enabled=false, and emits no false warning.
  const hUpdate = keyedHarness();
  const oldRule = persistRegex({
    id: `cw2_star-sea_${"1".repeat(32)}_${keyA}`,
    script_name: "[工坊] 星海物语 - 状态栏美化",
    enabled: false,
    find_regex: "old",
    replace_string: "old",
  });
  hUpdate.state.regex = [oldRule];
  const scan = await hUpdate.manager.scan();
  const instanceId = scan.instances[0].instanceId;
  const updatePreview = await hUpdate.manager.preview({
    action: "update",
    instanceId,
    project: { id: "star-sea", version: "2", title: "星海物语", regexKeys: [keyA] },
    files: {
      regex: JSON.stringify([{ id: "r1", scriptName: "状态栏美化", findRegex: "new", replaceString: "new" }]),
    },
  });
  // Only the missing baseline is reported to older pages, never a spurious ownership conflict.
  const missingBaseline = updatePreview.anomalies?.find((item) => item.kind === "baseline_unknown");
  assert.ok(missingBaseline);
  assert.deepEqual(updatePreview.warnings, [missingBaseline.summary]);
  assert.equal(updatePreview.notices, undefined);
  await hUpdate.manager.confirm(updatePreview.previewId);
  assert.equal(hUpdate.state.regex.length, 1);
  assert.equal(hUpdate.state.regex[0].id, oldRule.id);
  assert.equal(hUpdate.state.regex[0].script_name, "[工坊][星海物语]状态栏美化");
  assert.equal(hUpdate.state.regex[0].enabled, false);
});

test("untagged exact duplicate-name worldbook entries are overwritten and collapsed while preserving same-group non-matching untagged entries", async () => {
  const h = harness();
  h.state.books.A = [
    persistBook({ uid: 1, name: "[工坊][DLC][角色][星海物语]主角设定", content: "旧同名1" }),
    persistBook({ uid: 2, name: "  [工坊][DLC][角色][星海物语]主角设定  ", content: "旧同名2" }),
    persistBook({ uid: 3, name: "[工坊][DLC][角色][星海物语]同组不同名", content: "必须保留" }),
    persistBook({ uid: 4, name: "普通条目", content: "普通内容" }),
  ];

  const preview = await h.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-star", version: "1", projectType: "角色", title: "星海物语" },
    files: {
      worldbook: JSON.stringify({
        entries: [{ uid: 1, name: "主角设定", content: "新版正文" }],
      }),
    },
  });
  const dupAnomaly = preview.anomalies?.find((a) => a.kind === "duplicate_name_overwrite" && a.scope === "worldbook");
  assert.ok(dupAnomaly);
  assert.equal(dupAnomaly.count, 2);
  assert.equal(preview.duplicateCollisions, undefined);

  await h.manager.confirm(preview.previewId);
  const contentRows = entries(h.state.books.A);
  assert.equal(contentRows.length, 3);
  assert.equal(contentRows.filter((r) => r.name.trim() === "[工坊][DLC][角色][星海物语]主角设定").length, 1);
  const overwritten = contentRows.find((r) => r.name === "[工坊][DLC][角色][星海物语]主角设定");
  assert.equal(namespace(overwritten, "workshop_entry")?.project_id, "proj-star");
  assert.equal(contentBody(overwritten), "新版正文");
  assert.ok(contentRows.some((r) => r.name === "[工坊][DLC][角色][星海物语]同组不同名" && r.content === "必须保留"));
  assert.ok(contentRows.some((r) => r.name === "普通条目" && r.content === "普通内容"));
});

test("cross-project worldbook duplicate collisions stay untouched by default, prune ghost index on opt-in when 0 entries remain, and keep index when entries remain", async () => {
  // Case 1: proj-other has 1 entry -> opting in removes it and prunes proj-other from workshop_index
  const hSingle = harness();
  await deliver(hSingle.manager, {
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-other", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "他人版本" }] }),
    },
  });

  const pUnchecked = await hSingle.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-new", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "新作品版本" }] }),
    },
  });
  assert.equal(pUnchecked.duplicateCollisions?.length, 1);
  assert.deepEqual(
    { ...pUnchecked.duplicateCollisions[0], token: "<token>" },
    {
      token: "<token>",
      kind: "worldbook",
      location: "A",
      entryName: "[工坊][DLC][角色][共享组]同名条目",
      ownerProjectId: "proj-other",
      count: 1,
    },
  );
  // Default confirm without overwriteDuplicateTokens leaves proj-other untouched.
  await hSingle.manager.confirm(pUnchecked.previewId);
  assert.equal(entries(hSingle.state.books.A).length, 2);

  // Stale/invalid overwriteDuplicateTokens rejects with content_not_written before writing.
  const hOptIn = harness();
  await deliver(hOptIn.manager, {
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-other", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "他人版本" }] }),
    },
  });
  const pOptIn = await hOptIn.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-new", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "新作品版本" }] }),
    },
  });
  const token = pOptIn.duplicateCollisions[0].token;
  await assert.rejects(
    () => hOptIn.manager.confirm(pOptIn.previewId, { overwriteDuplicateTokens: ["invalid-token"] }),
    (err) => err?.writeOutcome === "content_not_written" && /所选同名覆盖项已失效/.test(err.message),
  );
  assert.equal(entries(hOptIn.state.books.A).length, 1);

  const pRetry = await hOptIn.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-new", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "新作品版本" }] }),
    },
  });
  await hOptIn.manager.confirm(pRetry.previewId, { overwriteDuplicateTokens: [token] });
  assert.equal(entries(hOptIn.state.books.A).length, 1);
  assert.equal(namespace(entries(hOptIn.state.books.A)[0], "workshop_entry")?.project_id, "proj-new");
  const idxRowSingle = hOptIn.state.books.A.find((r) => r.name === registryName);
  assert.deepEqual(
    namespace(idxRowSingle, "workshop_index")?.projects.map((p) => p.project_id),
    ["proj-new"],
  );

  // Case 2: proj-other has 2 entries, only 1 collides -> opting in keeps proj-other in workshop_index.
  const hMulti = harness();
  await deliver(hMulti.manager, {
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-other", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({
        entries: [
          { uid: 1, name: "同名条目", content: "会被覆盖" },
          { uid: 2, name: "保留条目", content: "依然保留" },
        ],
      }),
    },
  });
  const pMulti = await hMulti.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-new", version: "1", projectType: "角色", title: "共享组" },
    files: {
      worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "新作品版本" }] }),
    },
  });
  await hMulti.manager.confirm(pMulti.previewId, {
    overwriteDuplicateTokens: [pMulti.duplicateCollisions[0].token],
  });
  const multiRows = entries(hMulti.state.books.A);
  assert.equal(multiRows.length, 2);
  assert.deepEqual(multiRows.map((r) => namespace(r, "workshop_entry")?.project_id).sort(), ["proj-new", "proj-other"]);
  const idxRowMulti = hMulti.state.books.A.find((r) => r.name === registryName);
  assert.deepEqual(
    namespace(idxRowMulti, "workshop_index")
      ?.projects.map((p) => p.project_id)
      .sort(),
    ["proj-new", "proj-other"],
  );

  // Case 3: In-place update with unchanged own entries + opted-in cross-project collision still executes and prunes ghost index.
  const hUpdateNoop = harness();
  const ownInstall = await deliver(hUpdateNoop.manager, {
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-new", version: "1", projectType: "角色", title: "共享组" },
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "稳定正文" }] }) },
  });
  // Add proj-other's single colliding entry into the same book (simulating prior unchecked install).
  const otherInstall = await hUpdateNoop.manager.preview({
    action: "install",
    targetWorldbook: "A",
    project: { id: "proj-other", version: "1", projectType: "角色", title: "共享组" },
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "他人版本" }] }) },
  });
  await hUpdateNoop.manager.confirm(otherInstall.previewId);
  const updatePlan = await hUpdateNoop.manager.preview({
    action: "update",
    instanceId: ownInstall.instanceId,
    project: { id: "proj-new", version: "1", projectType: "角色", title: "共享组" },
    files: { worldbook: JSON.stringify({ entries: [{ uid: 1, name: "同名条目", content: "稳定正文" }] }) },
  });
  assert.equal(updatePlan.duplicateCollisions?.length, 1);
  await hUpdateNoop.manager.confirm(updatePlan.previewId, {
    overwriteDuplicateTokens: [updatePlan.duplicateCollisions[0].token],
  });
  assert.equal(entries(hUpdateNoop.state.books.A).length, 1);
  assert.equal(namespace(entries(hUpdateNoop.state.books.A)[0], "workshop_entry")?.project_id, "proj-new");
  assert.deepEqual(
    namespace(
      hUpdateNoop.state.books.A.find((r) => r.name === registryName),
      "workshop_index",
    )?.projects.map((p) => p.project_id),
    ["proj-new"],
  );
});

test("untagged exact duplicate-name regex is overwritten without conflicting notice, and cross-project regex collision requires opt-in", async () => {
  const h = keyedHarness();
  const keyOther = "a".repeat(32);
  const keyNew = "b".repeat(32);

  await deliver(h.manager, {
    action: "install",
    project: { id: "proj-other", version: "1", title: "星海物语", regexKeys: [keyOther] },
    files: {
      regex: JSON.stringify([{ id: "r1", scriptName: "跨项目同名正则", findRegex: "old-other", replaceString: "o" }]),
    },
  });
  h.state.regex.push(
    persistRegex({
      id: "untagged-exact",
      script_name: "[工坊][星海物语]无标记同名正则",
      enabled: false,
      find_regex: "old-untagged",
      replace_string: "u",
    }),
    persistRegex({
      id: "untagged-keep",
      script_name: "[工坊][星海物语]保留无标记正则",
      enabled: true,
      find_regex: "keep",
      replace_string: "k",
    }),
  );

  const preview = await h.manager.preview({
    action: "install",
    project: { id: "proj-new", version: "1", title: "星海物语", regexKeys: [keyNew, keyOther] },
    files: {
      regex: JSON.stringify([
        { id: "r1", scriptName: "无标记同名正则", findRegex: "new-1", replaceString: "n1" },
        { id: "r2", scriptName: "跨项目同名正则", findRegex: "new-2", replaceString: "n2" },
      ]),
    },
  });

  const regexAnomaly = preview.anomalies?.find((a) => a.kind === "duplicate_name_overwrite" && a.scope === "regex");
  assert.ok(regexAnomaly);
  assert.equal(regexAnomaly.count, 1);
  // Untagged exact overwrite must NOT be contradicted by an unclaimedRegexConflictNotice.
  assert.equal(
    preview.warnings?.some((w) => w.includes("未绑定归属的同名或同内容正则")),
    false,
  );
  assert.equal(preview.duplicateCollisions?.length, 1);
  assert.equal(preview.duplicateCollisions[0].kind, "regex");
  assert.equal(preview.duplicateCollisions[0].ownerProjectId, "proj-other");

  // Default confirm without overwriteDuplicateTokens leaves proj-other's regex untouched while overwriting untagged duplicate.
  const hUnchecked = keyedHarness();
  hUnchecked.state.regex = clone(h.state.regex);
  const pDefault = await hUnchecked.manager.preview({
    action: "install",
    project: { id: "proj-new", version: "1", title: "星海物语", regexKeys: [keyNew, keyOther] },
    files: {
      regex: JSON.stringify([
        { id: "r1", scriptName: "无标记同名正则", findRegex: "new-1", replaceString: "n1" },
        { id: "r2", scriptName: "跨项目同名正则", findRegex: "new-2", replaceString: "n2" },
      ]),
    },
  });
  await hUnchecked.manager.confirm(pDefault.previewId);
  assert.ok(hUnchecked.state.regex.some((r) => r.id.startsWith("cw2_proj-other_")));
  assert.equal(
    hUnchecked.state.regex.some((r) => r.id === "untagged-exact"),
    false,
  );

  await h.manager.confirm(preview.previewId, {
    overwriteDuplicateTokens: [preview.duplicateCollisions[0].token],
  });
  assert.equal(h.state.regex.length, 3);
  assert.ok(h.state.regex.some((r) => r.id === "untagged-keep"));
  assert.equal(
    h.state.regex.some((r) => r.id === "untagged-exact"),
    false,
  );
  assert.equal(
    h.state.regex.some((r) => r.id.startsWith("cw2_proj-other_")),
    false,
  );
  assert.equal(h.state.regex.filter((r) => r.id.startsWith("cw2_proj-new_")).length, 2);
});
