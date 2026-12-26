import assert from "node:assert/strict";
import test from "node:test";
import { rawRegex, regex, worldbook } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

const { createWorldbookManager, disableNativeBookEntries, characterRegexHost, entryIdentity, MANIFEST, REGEX_RECORD } =
  await loadClient("worldbook-manager", "regex-host", "workshop-yaml", "install-model");

function makeBaseHost(overrides = {}) {
  const lockCalls = [];
  const defaultBooks = new Map([
    [
      "PrimaryBook",
      [
        worldbook({
          uid: 10,
          name: "[DLC][玩法机制][测试]主条目",
          enabled: true,
          strategy: { type: "constant", keys: ["主词", "/触发\\d+/i"] },
          position: { type: "at_depth", role: "system", depth: 2, order: 100 },
          content: [
            "<%#",
            "destined_meta:",
            "  version: 1",
            "  relations:",
            "    conflicts:",
            "      - mode: conflict",
            '        target: "[冲突目标]"',
            "-%>",
            "<%#",
            "workshop_entry:",
            "  version: 1",
            "  project_id: proj-alpha",
            "  entry_key: entry-1",
            "  version_id: ver-1",
            "%>",
            "这是世界书主条目正文内容。",
          ].join("\n"),
        }),
        worldbook({
          uid: 11,
          name: "[DLC][玩法机制][测试]子条目",
          enabled: true,
          strategy: { type: "selective", keys: ["副词"] },
          position: { type: "at_depth", role: "user", depth: 4, order: 110 },
          content: "<%# 普通人类注释: [未闭合 %>\n\n  - 缩进子条目内容",
          effect: { sticky: 3, cooldown: 2, delay: 1 },
        }),
        worldbook({
          uid: 12,
          name: "[工坊]创意工坊项目注册表",
          enabled: false,
          content: "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>",
        }),
      ],
    ],
    [
      "GlobalBook",
      [
        worldbook({
          uid: 20,
          name: "[全局]条目",
          enabled: false,
          strategy: { type: "selective", keys: ["glob"] },
          content: "<%#\ndestined_meta:\n  version: 99\n%>\n全局内容",
        }),
      ],
    ],
    [
      "UnboundBook",
      [
        worldbook({
          uid: 30,
          name: "[未绑定]条目",
          enabled: true,
          content: "未绑定正文",
        }),
      ],
    ],
  ]);

  const books = overrides.books ?? defaultBooks;
  const charRegexes = overrides.charRegexes ?? [];
  const globalRegexes = overrides.globalRegexes ?? [];
  const context = overrides.context ?? {
    characterId: 0,
    characters: [{ name: "Hero", avatar: "hero.png", data: { extensions: { regex_scripts: [] } } }],
  };

  return {
    lockCalls,
    host: {
      getContext: () => context,
      getCharWorldbookNames: () => ({ primary: "PrimaryBook", additional: [] }),
      getChatWorldbookName: () => null,
      getGlobalWorldbookNames: () => ["GlobalBook"],
      getWorldbookNames: () => [...books.keys()],
      getWorldbook: async (name) => structuredClone(books.get(name) ?? []),
      updateWorldbookWith: async (name, updater) => {
        const next = updater(structuredClone(books.get(name) ?? []));
        books.set(name, next);
        return next;
      },
      verifyWorldbookSave: async () => true,
      isCharacterTavernRegexesEnabled: () => true,
      getTavernRegexes: (options) => structuredClone(options.type === "character" ? charRegexes : globalRegexes),
      preflightRegex: async () => {},
      updateRegex: async (updater) => {
        const next = updater(structuredClone(charRegexes));
        charRegexes.splice(0, charRegexes.length, ...next);
      },
      regexRewriteWarning: () => null,
      withInstallLock: async (operation) => {
        lockCalls.push("enter");
        try {
          return await operation();
        } finally {
          lockCalls.push("exit");
        }
      },
      ...overrides.hostOverrides,
    },
  };
}

test("snapshotWorldbooks scans bound books by default, omits long content, computes indentLevel/meta/tokens, and isolates failures", async () => {
  const { host } = makeBaseHost({
    hostOverrides: {
      getCharWorldbookNames: () => ({ primary: "PrimaryBook", additional: ["BrokenBook"] }),
      getWorldbookNames: () => ["PrimaryBook", "BrokenBook", "GlobalBook", "UnboundBook"],
      getWorldbook: async (name) => {
        if (name === "BrokenBook") throw new Error("read failure");
        return makeBaseHost().host.getWorldbook(name);
      },
    },
  });
  const manager = createWorldbookManager(host);

  const snap = await manager.snapshotWorldbooks();
  assert.deepEqual(snap.worldbooks, {
    primary: "PrimaryBook",
    additional: ["BrokenBook"],
    chat: null,
    global: ["GlobalBook"],
    available: ["PrimaryBook", "BrokenBook", "GlobalBook", "UnboundBook"],
  });
  // UnboundBook is not scanned by default when active bound books exist.
  assert.deepEqual(
    snap.books.map((b) => ({ name: b.name, boundRoles: b.boundRoles, entryCount: b.entryCount })),
    [
      { name: "PrimaryBook", boundRoles: ["primary"], entryCount: 3 },
      { name: "GlobalBook", boundRoles: ["global"], entryCount: 1 },
    ],
  );
  assert.deepEqual(snap.failures, [{ location: "BrokenBook", reason: "read failure" }]);

  // Entries must NOT carry long content.
  for (const entry of snap.entries) {
    assert.equal("content" in entry, false);
  }

  const main = snap.entries.find((e) => e.bookName === "PrimaryBook" && e.uid === 10);
  assert.ok(main);
  assert.equal(main.workshopProjectId, "proj-alpha");
  assert.equal(main.workshopVersionId, "ver-1");
  assert.deepEqual(main.keys, ["主词", "/触发\\d+/i"]);
  assert.equal(main.destinedMeta?.version, 1);
  assert.equal(main.destinedMeta?.relations?.conflicts[0]?.target, "[冲突目标]");
  assert.equal(main.destinedMetaError, null);
  assert.equal(main.isInternal, false);
  assert.equal(main.indentLevel, 0);
  assert.ok(main.tokenEstimate > 0);

  const child = snap.entries.find((e) => e.bookName === "PrimaryBook" && e.uid === 11);
  assert.ok(child);
  assert.equal(child.indentLevel, 2);
  assert.equal(child.sticky, 3);
  assert.equal(child.cooldown, 2);
  assert.equal(child.delay, 1);

  const registry = snap.entries.find((e) => e.bookName === "PrimaryBook" && e.uid === 12);
  assert.equal(registry?.isInternal, true);

  const globalEntry = snap.entries.find((e) => e.bookName === "GlobalBook" && e.uid === 20);
  assert.equal(globalEntry?.destinedMeta, null);
  assert.match(globalEntry?.destinedMetaError ?? "", /仅支持 1/);

  // Explicit requestedBooks filters against available.
  const selected = await manager.snapshotWorldbooks(["UnboundBook", "MissingBook"]);
  assert.deepEqual(
    selected.books.map((b) => ({ name: b.name, boundRoles: b.boundRoles })),
    [{ name: "UnboundBook", boundRoles: ["available"] }],
  );

  // readEntry returns full content & recursion details on demand.
  const detail = await manager.readEntry("PrimaryBook", 11);
  assert.equal(detail.content, "<%# 普通人类注释: [未闭合 %>\n\n  - 缩进子条目内容");
  assert.deepEqual(detail.recursion, { preventIncoming: false, preventOutgoing: false, delayUntil: null });
  await assert.rejects(() => manager.readEntry("PrimaryBook", 999), /未找到条目/);
  await assert.rejects(() => manager.readEntry("NoSuchBook", 1), /不存在/);
});

test("toggleWorldbooks native lossless path flips only disable, preserves unknown fields, skips name mismatches, and verifies disk save", async () => {
  const nativeStore = new Map([
    [
      "BookA",
      {
        entries: {
          1: {
            uid: 1,
            comment: "条目甲",
            disable: false,
            content: "正文",
            thirdPartyMeta: { nested: [1, 2], flag: true },
            customWeight: 99,
          },
          2: {
            uid: 2,
            comment: "已改名条目",
            disable: false,
            content: "正文2",
            unknownTag: "keep-me",
          },
        },
        bookExtensionData: { untouched: "yes" },
      },
    ],
    [
      "BookFail",
      {
        entries: {
          7: { uid: 7, comment: "会失败的条目", disable: false },
        },
      },
    ],
  ]);

  const savedCalls = [];
  const verifiedBooks = [];
  const { host, lockCalls } = makeBaseHost({
    context: {
      characterId: 0,
      characters: [{ name: "Hero", avatar: "hero.png" }],
      loadWorldInfo: async (name) => nativeStore.get(name) ?? null,
      saveWorldInfo: async (name, data, immediately) => {
        savedCalls.push({ name, immediately });
        if (name === "BookFail") throw new Error("disk write failed");
        nativeStore.set(name, structuredClone(data));
      },
    },
    hostOverrides: {
      verifyWorldbookSave: async (name) => {
        verifiedBooks.push(name);
        return true;
      },
    },
  });
  const manager = createWorldbookManager(host);

  const result = await manager.toggleWorldbooks([
    { bookName: "BookA", uid: 1, expectedName: "条目甲", enabled: false },
    { bookName: "BookA", uid: 2, expectedName: "旧条目名", enabled: false },
    { bookName: "BookA", uid: 99, expectedName: "不存在", enabled: true },
    { bookName: "BookFail", uid: 7, expectedName: "会失败的条目", enabled: false },
  ]);

  assert.deepEqual(lockCalls, ["enter", "exit"]);
  assert.deepEqual(savedCalls, [
    { name: "BookA", immediately: true },
    { name: "BookFail", immediately: true },
  ]);
  assert.deepEqual(verifiedBooks, ["BookA", "BookA", "BookFail"]);
  assert.deepEqual(result.booksSaved, ["BookA"]);
  assert.deepEqual(result.updated, [{ bookName: "BookA", uid: 1, name: "条目甲", enabled: false }]);
  assert.equal(result.skipped.length, 2);
  assert.equal(result.skipped[0].uid, 2);
  assert.match(result.skipped[0].reason, /名称已变化/);
  assert.equal(result.skipped[1].uid, 99);
  assert.match(result.skipped[1].reason, /不存在/);
  assert.deepEqual(result.failures, [{ bookName: "BookFail", reason: "disk write failed" }]);

  // Unknown and third-party fields on BookA must survive 100% intact.
  const savedBookA = nativeStore.get("BookA");
  assert.equal(savedBookA.entries[1].disable, true);
  assert.equal("enabled" in savedBookA.entries[1], false);
  assert.deepEqual(savedBookA.entries[1].thirdPartyMeta, { nested: [1, 2], flag: true });
  assert.equal(savedBookA.entries[1].customWeight, 99);
  assert.equal(savedBookA.entries[2].disable, false);
  assert.equal(savedBookA.entries[2].unknownTag, "keep-me");
  assert.deepEqual(savedBookA.bookExtensionData, { untouched: "yes" });
});

test("conflict deactivation preserves fields missing from TavernHelper's projection", async () => {
  const original = { entries: { 1: { uid: 1, disable: false }, 2: { uid: 2, delayUntilRecursion: true } }, extra: 42 };
  let saved;
  await disableNativeBookEntries(
    "Book",
    {
      loadWorldInfo: async () => structuredClone(original),
      saveWorldInfo: async (_, data) => {
        saved = data;
      },
    },
    async () => [worldbook({ uid: 1 }), worldbook({ uid: 2 })],
    (rows) => new Set([rows[0].uid]),
  );
  assert.deepEqual(saved, { ...original, entries: { ...original.entries, 1: { uid: 1, disable: true } } });
});

test("a stale cache cannot replace the disk copy when toggling a different entry", async () => {
  const cache = { entries: { 1: { uid: 1, comment: "甲" }, 2: { uid: 2, content: "旧稿" } } };
  let disk = structuredClone(cache);
  disk.entries[2].content = "新稿";
  const { host } = makeBaseHost({
    context: {
      loadWorldInfo: async () => structuredClone(cache),
      saveWorldInfo: async (_, data) => {
        disk = data;
      },
    },
    hostOverrides: {
      verifyWorldbookSave: async () => JSON.stringify(disk) === JSON.stringify(cache),
    },
  });
  const result = await createWorldbookManager(host).toggleWorldbooks([
    { bookName: "BookA", uid: 1, expectedName: "甲", enabled: false },
  ]);
  assert.equal(result.failures.length, 1);
  assert.deepEqual(result.booksSaved, []);
  assert.equal(disk.entries[2].content, "新稿");
});

test("toggleWorldbooks fallback path uses updateWorldbookWith when native load/saveWorldInfo are absent and skips writing when nothing matches", async () => {
  const books = new Map([
    [
      "LegacyBook",
      [worldbook({ uid: 1, name: "甲", enabled: true }), worldbook({ uid: 2, name: "乙", enabled: false })],
    ],
  ]);
  let updateCalls = 0;
  const { host } = makeBaseHost({
    books,
    context: { characterId: 0, characters: [{ avatar: "hero.png" }] },
    hostOverrides: {
      updateWorldbookWith: async (name, updater) => {
        updateCalls += 1;
        const next = updater(structuredClone(books.get(name) ?? []));
        books.set(name, next);
        return next;
      },
    },
  });
  const manager = createWorldbookManager(host);

  // All skipped -> must not call updateWorldbookWith at all.
  const allSkipped = await manager.toggleWorldbooks([
    { bookName: "LegacyBook", uid: 1, expectedName: "错误名称", enabled: false },
  ]);
  assert.equal(updateCalls, 0);
  assert.deepEqual(allSkipped.booksSaved, []);
  assert.equal(allSkipped.skipped.length, 1);

  // Valid toggle -> updates via fallback.
  const toggled = await manager.toggleWorldbooks([
    { bookName: "LegacyBook", uid: 1, expectedName: "甲", enabled: false },
    { bookName: "LegacyBook", uid: 2, expectedName: "乙", enabled: true },
  ]);
  assert.equal(updateCalls, 1);
  assert.deepEqual(toggled.booksSaved, ["LegacyBook"]);
  assert.equal(books.get("LegacyBook")[0].enabled, false);
  assert.equal(books.get("LegacyBook")[1].enabled, true);
});

test("snapshotRegexes summarizes character and read-only global regexes, excludes REGEX_RECORD markers, and truncates large replacements", async () => {
  const bigHtml = "<div>" + "x".repeat(500) + "</div>";
  const cwId = `cw2_proj-ui_${"a".repeat(32)}_${"b".repeat(32)}`;
  const charRow = regex({
    id: cwId,
    script_name: "[工坊]界面美化",
    enabled: true,
    find_regex: "/foo/g",
    replace_string: bigHtml,
    source: { ai_output: true },
    destination: { display: true },
  });
  const charMarkerRow = regex({
    id: "sys-char-marker",
    script_name: "工坊内部正则记录",
    enabled: false,
    find_regex: "/^$/",
    replace_string: `${REGEX_RECORD}{}`,
  });
  const globalRow = regex({
    id: "global-1",
    script_name: "全局美化",
    enabled: true,
    find_regex: "/bar/g",
    replace_string: "ok",
    source: { user_input: true },
    destination: { prompt: true },
  });
  const globalMarkerRow = regex({
    id: "sys-global-marker",
    script_name: "全局工坊内部正则记录",
    enabled: false,
    find_regex: "/^$/",
    replace_string: `${REGEX_RECORD}{}`,
  });

  const { host } = makeBaseHost({
    charRegexes: [charRow, charMarkerRow],
    globalRegexes: [globalRow, globalMarkerRow],
    hostOverrides: {
      regexRewriteWarning: () => "测试备份提醒",
    },
  });
  const manager = createWorldbookManager(host);

  const snap = await manager.snapshotRegexes();
  assert.equal(snap.character, "hero.png");
  assert.equal(snap.characterRegexEnabled, true);
  assert.equal(snap.rewriteWarning, "测试备份提醒");
  assert.equal(snap.characterRegexes.length, 1);
  assert.equal(snap.characterRegexes[0].id, cwId);
  assert.equal(snap.characterRegexes[0].workshopProjectId, "proj-ui");
  assert.equal(snap.characterRegexes[0].replacementLength, bigHtml.length);
  assert.equal(snap.characterRegexes[0].replaceStringPreview.length, 161);
  assert.deepEqual(snap.characterRegexes[0].source, ["ai_output"]);
  assert.deepEqual(snap.characterRegexes[0].destination, ["display"]);
  assert.equal(snap.globalRegexes.length, 1);
  assert.equal(snap.globalRegexes[0].id, "global-1");
  assert.equal(snap.globalRegexes[0].scope, "global");
});

test("toggleCharacterRegexes preserves native raw fields, skips name mismatches, never mutates global regexes, and rejects character switch", async () => {
  const r1 = regex({ id: "r1", script_name: "规则一", enabled: true, find_regex: "/a/", replace_string: "b" });
  const r2 = regex({ id: "r2", script_name: "规则二", enabled: false, find_regex: "/c/", replace_string: "d" });
  const globalRule = regex({
    id: "g1",
    script_name: "全局规则",
    enabled: true,
    find_regex: "/g/",
    replace_string: "h",
  });

  const raw1 = { ...rawRegex(r1), substituteRegex: 2, customExtra: { keep: 1 } };
  const raw2 = rawRegex(r2);
  const state = {
    characterId: 0,
    visible: [r1, r2],
    global: [globalRule],
    cards: [
      {
        name: "Hero",
        avatar: "hero.png",
        data: { extensions: { regex_scripts: [structuredClone(raw1), structuredClone(raw2)] } },
      },
      {
        name: "Other",
        avatar: "other.png",
        data: { extensions: { regex_scripts: [] } },
      },
    ],
    disk: {
      "hero.png": { extensions: { regex_scripts: [structuredClone(raw1), structuredClone(raw2)] } },
      "other.png": { extensions: { regex_scripts: [] } },
    },
    writes: [],
  };

  const getContext = () => ({
    characterId: state.characterId,
    characters: state.cards,
    getRequestHeaders: () => ({ "X-CSRF-Token": "tok" }),
    writeExtensionFieldBulk: async (avatars, field, rows) => {
      state.writes.push({ avatars, field, rows: structuredClone(rows) });
      const avatar = avatars[0];
      const card = state.cards.find((c) => c.avatar === avatar);
      card.data.extensions.regex_scripts = structuredClone(rows);
      state.disk[avatar].extensions.regex_scripts = structuredClone(rows);
      state.visible = state.visible.map((item) => {
        const updated = rows.find((r) => r.id === item.id);
        return updated ? { ...item, enabled: !updated.disabled } : item;
      });
      return { updated: avatars, failed: [], skipped: [] };
    },
  });

  const regexHost = characterRegexHost(
    (options) => structuredClone(options.type === "character" ? state.visible : state.global),
    async () => {
      throw new Error("unexpected whole-card fallback");
    },
    {
      context: getContext,
      request: async (_url, init) => {
        const { avatar_url } = JSON.parse(String(init.body));
        return Response.json({ avatar: avatar_url, data: state.disk[avatar_url] });
      },
    },
  );

  const { host, lockCalls } = makeBaseHost({
    hostOverrides: {
      getContext,
      getTavernRegexes: (options) => structuredClone(options.type === "character" ? state.visible : state.global),
      preflightRegex: regexHost.preflightRegex,
      updateRegex: regexHost.updateRegex,
    },
  });
  const manager = createWorldbookManager(host);

  // 1. Toggle r1 off, skip r2 due to expectedName mismatch, skip missing g1 (global regex cannot be touched).
  const res = await manager.toggleCharacterRegexes("hero.png", [
    { id: "r1", expectedName: "规则一", enabled: false },
    { id: "r2", expectedName: "已改名", enabled: true },
    { id: "g1", expectedName: "全局规则", enabled: false },
  ]);

  assert.deepEqual(lockCalls, ["enter", "exit"]);
  assert.deepEqual(res.updated, [{ id: "r1", scriptName: "规则一", enabled: false }]);
  assert.equal(res.skipped.length, 2);
  assert.equal(state.writes.length, 1);
  assert.deepEqual(state.writes[0].avatars, ["hero.png"]);
  assert.equal(state.disk["hero.png"].extensions.regex_scripts[0].disabled, true);
  assert.equal(state.disk["hero.png"].extensions.regex_scripts[0].substituteRegex, 2);
  assert.deepEqual(state.disk["hero.png"].extensions.regex_scripts[0].customExtra, { keep: 1 });
  assert.equal(state.global[0].enabled, true);

  // 2. Character switch protection: reject immediately when current card != expectedCharacter.
  state.characterId = 1;
  await assert.rejects(
    () => manager.toggleCharacterRegexes("hero.png", [{ id: "r1", expectedName: "规则一", enabled: true }]),
    /角色卡已切换/,
  );
  assert.equal(state.writes.length, 1);
});

test("parseExactUid prevents empty/whitespace uid from matching uid 0 across native toggle, fallback toggle, and readEntry", async () => {
  // 1. Native path: uid: "" and uid: " " must never match uid: 0.
  const nativeStore = new Map([
    [
      "BlankOnlyBook",
      {
        entries: {
          0: { uid: "", comment: "空UID条目", disable: false, content: "blank" },
          1: { uid: " ", comment: "空白UID条目", disable: false, content: "space" },
        },
      },
    ],
    [
      "MixedZeroBook",
      {
        entries: {
          0: { uid: "", comment: "空UID干扰项", disable: false, content: "blank" },
          1: { uid: 0, comment: "真正零号条目", disable: false, content: "real-zero" },
        },
      },
    ],
  ]);
  const savedBooks = [];
  const { host: nativeHost } = makeBaseHost({
    context: {
      characterId: 0,
      characters: [{ name: "Hero", avatar: "hero.png" }],
      loadWorldInfo: async (name) => nativeStore.get(name) ?? null,
      saveWorldInfo: async (name, data) => {
        savedBooks.push(name);
        nativeStore.set(name, structuredClone(data));
      },
    },
  });
  const nativeManager = createWorldbookManager(nativeHost);

  const nativeRes = await nativeManager.toggleWorldbooks([
    { bookName: "BlankOnlyBook", uid: 0, expectedName: "空UID条目", enabled: false },
    { bookName: "MixedZeroBook", uid: 0, expectedName: "真正零号条目", enabled: false },
  ]);
  assert.deepEqual(savedBooks, ["MixedZeroBook"]);
  assert.deepEqual(nativeRes.updated, [{ bookName: "MixedZeroBook", uid: 0, name: "真正零号条目", enabled: false }]);
  assert.equal(nativeRes.skipped.length, 1);
  assert.equal(nativeRes.skipped[0].bookName, "BlankOnlyBook");
  assert.match(nativeRes.skipped[0].reason, /不存在/);
  assert.equal(nativeStore.get("BlankOnlyBook").entries[0].disable, false);
  assert.equal(nativeStore.get("MixedZeroBook").entries[0].disable, false);
  assert.equal(nativeStore.get("MixedZeroBook").entries[1].disable, true);

  // 2. Fallback path + readEntry: uid: "" / " " must not match uid: 0.
  const books = new Map([
    [
      "FallbackBlank",
      [
        { uid: 10, name: "十号", enabled: true, content: "ten" },
        { uid: "", name: "空UID条目", enabled: true, content: "blank" },
        { uid: " ", name: "空白UID条目", enabled: true, content: "space" },
      ],
    ],
    [
      "ReadPriority",
      [
        { uid: "", name: "空UID占位", enabled: true, content: "blank-at-0" },
        { uid: 0, name: "真正零号", enabled: true, content: "real-zero-at-1" },
      ],
    ],
  ]);
  let fallbackWrites = 0;
  const { host: fallbackHost } = makeBaseHost({
    books,
    context: { characterId: 0, characters: [{ avatar: "hero.png" }] },
    hostOverrides: {
      updateWorldbookWith: async (name, updater) => {
        fallbackWrites += 1;
        const next = updater(structuredClone(books.get(name) ?? []));
        books.set(name, next);
        return next;
      },
    },
  });
  const fallbackManager = createWorldbookManager(fallbackHost);

  const fallbackRes = await fallbackManager.toggleWorldbooks([
    { bookName: "FallbackBlank", uid: 0, expectedName: "空UID条目", enabled: false },
  ]);
  assert.equal(fallbackWrites, 0);
  assert.deepEqual(fallbackRes.booksSaved, []);
  assert.equal(fallbackRes.skipped.length, 1);
  assert.match(fallbackRes.skipped[0].reason, /不存在/);

  await assert.rejects(() => fallbackManager.readEntry("FallbackBlank", 0), /未找到条目/);
  const exactZero = await fallbackManager.readEntry("ReadPriority", 0);
  assert.equal(exactZero.name, "真正零号");
  assert.equal(exactZero.content, "real-zero-at-1");
});

test("toggleWorldbooks native path safely skips duplicate UIDs without mutating or saving", async () => {
  const nativeStore = new Map([
    [
      "DupBook",
      {
        entries: {
          0: { uid: 0, comment: "重复条目", disable: false, content: "first" },
          1: { uid: "0", comment: "重复条目", disable: false, content: "second" },
          2: { uid: 2, comment: "唯一条目", disable: false, content: "unique" },
        },
      },
    ],
  ]);
  const savedBooks = [];
  const { host } = makeBaseHost({
    context: {
      characterId: 0,
      characters: [{ name: "Hero", avatar: "hero.png" }],
      loadWorldInfo: async (name) => nativeStore.get(name) ?? null,
      saveWorldInfo: async (name, data) => {
        savedBooks.push(name);
        nativeStore.set(name, structuredClone(data));
      },
    },
  });
  const manager = createWorldbookManager(host);

  // Only duplicate UID requested -> must skip and never save.
  const onlyDup = await manager.toggleWorldbooks([
    { bookName: "DupBook", uid: 0, expectedName: "重复条目", enabled: false },
  ]);
  assert.deepEqual(savedBooks, []);
  assert.deepEqual(onlyDup.booksSaved, []);
  assert.deepEqual(onlyDup.updated, []);
  assert.equal(onlyDup.skipped.length, 1);
  assert.match(onlyDup.skipped[0].reason, /重复 UID/);
  assert.equal(nativeStore.get("DupBook").entries[0].disable, false);
  assert.equal(nativeStore.get("DupBook").entries[1].disable, false);

  // Duplicate UID alongside a valid unique UID -> duplicate skipped, unique toggled.
  const mixed = await manager.toggleWorldbooks([
    { bookName: "DupBook", uid: 0, expectedName: "重复条目", enabled: false },
    { bookName: "DupBook", uid: 2, expectedName: "唯一条目", enabled: false },
  ]);
  assert.deepEqual(savedBooks, ["DupBook"]);
  assert.deepEqual(mixed.updated, [{ bookName: "DupBook", uid: 2, name: "唯一条目", enabled: false }]);
  assert.equal(mixed.skipped.length, 1);
  assert.equal(mixed.skipped[0].uid, 0);
  assert.match(mixed.skipped[0].reason, /重复 UID/);
  assert.equal(nativeStore.get("DupBook").entries[0].disable, false);
  assert.equal(nativeStore.get("DupBook").entries[1].disable, false);
  assert.equal(nativeStore.get("DupBook").entries[2].disable, true);
});

test("snapshotWorldbooks -> readEntry round-trips entries whose raw uid is missing", async () => {
  const books = new Map([
    [
      "NoUidBook",
      [
        { name: "无UID首条", enabled: true, content: "正文零" },
        { uid: 50, name: "显式UID条目", enabled: true, content: "正文五十" },
        { name: "无UID第三条", enabled: false, content: "正文二" },
      ],
    ],
  ]);
  const { host } = makeBaseHost({
    books,
    hostOverrides: {
      getCharWorldbookNames: () => ({ primary: "NoUidBook", additional: [] }),
      getGlobalWorldbookNames: () => [],
    },
  });
  const manager = createWorldbookManager(host);

  const snap = await manager.snapshotWorldbooks(["NoUidBook"]);
  assert.deepEqual(
    snap.entries.map((e) => ({ uid: e.uid, name: e.name })),
    [
      { uid: 0, name: "无UID首条" },
      { uid: 50, name: "显式UID条目" },
      { uid: 2, name: "无UID第三条" },
    ],
  );

  const detail0 = await manager.readEntry("NoUidBook", snap.entries[0].uid);
  assert.equal(detail0.uid, 0);
  assert.equal(detail0.name, "无UID首条");
  assert.equal(detail0.content, "正文零");

  const detail50 = await manager.readEntry("NoUidBook", snap.entries[1].uid);
  assert.equal(detail50.uid, 50);
  assert.equal(detail50.content, "正文五十");

  const detail2 = await manager.readEntry("NoUidBook", snap.entries[2].uid);
  assert.equal(detail2.uid, 2);
  assert.equal(detail2.name, "无UID第三条");
  assert.equal(detail2.content, "正文二");
});

test("toggleCharacterRegexes supports camelCase host rows (scriptName + disabled)", async () => {
  const charRegexes = [
    {
      id: "camel-1",
      scriptName: "驼峰规则一",
      disabled: false,
      findRegex: "/foo/g",
      replaceString: "bar",
      placement: [2],
      markdownOnly: true,
      promptOnly: false,
      runOnEdit: true,
      customFlag: "keep",
    },
    {
      id: "camel-2",
      scriptName: "驼峰规则二",
      disabled: true,
      findRegex: "/baz/g",
      replaceString: "qux",
      placement: [1],
    },
  ];
  const { host } = makeBaseHost({ charRegexes });
  const manager = createWorldbookManager(host);

  const snapBefore = await manager.snapshotRegexes();
  assert.deepEqual(
    snapBefore.characterRegexes.map((r) => ({ id: r.id, scriptName: r.scriptName, enabled: r.enabled })),
    [
      { id: "camel-1", scriptName: "驼峰规则一", enabled: true },
      { id: "camel-2", scriptName: "驼峰规则二", enabled: false },
    ],
  );

  const result = await manager.toggleCharacterRegexes("hero.png", [
    { id: "camel-1", expectedName: "驼峰规则一", enabled: false },
    { id: "camel-2", expectedName: "驼峰规则二", enabled: true },
  ]);

  assert.deepEqual(result.skipped, []);
  assert.deepEqual(result.updated, [
    { id: "camel-1", scriptName: "驼峰规则一", enabled: false },
    { id: "camel-2", scriptName: "驼峰规则二", enabled: true },
  ]);
  assert.equal(charRegexes[0].disabled, true);
  assert.equal("enabled" in charRegexes[0], false);
  assert.equal(charRegexes[0].customFlag, "keep");
  assert.equal(charRegexes[1].disabled, false);
  assert.equal("enabled" in charRegexes[1], false);

  const snapAfter = await manager.snapshotRegexes();
  assert.deepEqual(
    snapAfter.characterRegexes.map((r) => ({ id: r.id, enabled: r.enabled })),
    [
      { id: "camel-1", enabled: false },
      { id: "camel-2", enabled: true },
    ],
  );
});

test("snapshotWorldbooks parses destined_meta v1 author and description (pure YAML and Frontmatter markdown body)", async () => {
  const books = new Map([
    [
      "MetaBook",
      [
        worldbook({
          uid: 1,
          name: "[DLC][种族]龙裔",
          enabled: true,
          content: [
            "<%#",
            "---",
            "destined_meta:",
            "  version: 1",
            "  author:",
            "    - 大白兔泡芙",
            "    - 风见幽冷",
            "    - 大白兔泡芙",
            "---",
            "**龙裔**，游历大陆。",
            "",
            "---",
            "",
            "附带分隔线。",
            "-%>",
            "条目正文",
          ].join("\n"),
        }),
        worldbook({
          uid: 2,
          name: "[DLC][玩法]纯YAML描述",
          enabled: true,
          content: [
            "<%#",
            "destined_meta:",
            "  version: 1",
            "  author: 十七",
            "  description: |-",
            "    第一行",
            "    ---",
            "    第二行",
            "%>",
            "条目正文",
          ].join("\n"),
        }),
        worldbook({
          uid: 3,
          name: "[DLC][异常]双重描述与空作者",
          enabled: true,
          content: [
            "<%#",
            "destined_meta:",
            "  version: 1",
            "  author: []",
            "  description: YAML描述",
            "---",
            "Frontmatter正文",
            "%>",
          ].join("\n"),
        }),
      ],
    ],
  ]);

  const { host } = makeBaseHost({
    books,
    hostOverrides: {
      getCharWorldbookNames: () => ({ primary: "MetaBook", additional: [] }),
      getGlobalWorldbookNames: () => [],
    },
  });
  const manager = createWorldbookManager(host);

  const snap = await manager.snapshotWorldbooks(["MetaBook"]);
  const e1 = snap.entries.find((e) => e.uid === 1);
  assert.equal(e1?.destinedMetaError, null);
  assert.deepEqual(e1?.destinedMeta, {
    version: 1,
    author: "大白兔泡芙、风见幽冷",
    description: "**龙裔**，游历大陆。\n\n---\n\n附带分隔线。",
  });

  const e2 = snap.entries.find((e) => e.uid === 2);
  assert.equal(e2?.destinedMetaError, null);
  assert.deepEqual(e2?.destinedMeta, {
    version: 1,
    author: "十七",
    description: "第一行\n---\n第二行",
  });

  const e3 = snap.entries.find((e) => e.uid === 3);
  assert.deepEqual(e3?.destinedMeta, {
    version: 1,
    description: "Frontmatter正文",
  });
  assert.match(e3?.destinedMetaError ?? "", /author/);
  assert.match(e3?.destinedMetaError ?? "", /Frontmatter/);
});

test("entryIdentity and worldbook-manager snapshot ignore workshop_entry/workshop_index mentioned in destined_meta Markdown body", async () => {
  const mixedDocContent = [
    "<%#",
    "destined_meta:",
    "  version: 1",
    "  author: 测试作者",
    "---",
    "本条目兼容 workshop_entry 与 workshop_index 机制说明。",
    "-%>",
    "<%#",
    "workshop_entry:",
    "  version: 1",
    "  project_id: proj-compat",
    "  entry_key: entry-compat",
    "  version_id: ver-compat",
    "%>",
    "条目正文内容",
  ].join("\n");

  const identity = entryIdentity(mixedDocContent);
  assert.deepEqual(identity, {
    projectId: "proj-compat",
    key: "entry-compat",
    version: "ver-compat",
  });

  // If workshop_entry appears inside yamlPart alongside a --- separator, still reject as corrupted YAML
  assert.throws(
    () =>
      entryIdentity(
        ["<%#", "workshop_entry:", "  version: 1", "destined_meta:", "  version: 1", "---", "正文", "%>"].join("\n"),
      ),
    /workshop_entry YAML 损坏或重复/,
  );

  const books = new Map([
    [
      "CompatBook",
      [
        worldbook({
          uid: 101,
          name: "[DLC][兼容]说明提到workshop_entry",
          enabled: true,
          content: mixedDocContent,
        }),
      ],
    ],
  ]);

  const { host } = makeBaseHost({
    books,
    hostOverrides: {
      getCharWorldbookNames: () => ({ primary: "CompatBook", additional: [] }),
      getGlobalWorldbookNames: () => [],
    },
  });
  const manager = createWorldbookManager(host);

  const snap = await manager.snapshotWorldbooks(["CompatBook"]);
  const item = snap.entries.find((e) => e.uid === 101);
  assert.ok(item);
  assert.equal(item.workshopProjectId, "proj-compat");
  assert.equal(item.workshopVersionId, "ver-compat");
  assert.equal(item.destinedMetaError, null);
  assert.deepEqual(item.destinedMeta, {
    version: 1,
    author: "测试作者",
    description: "本条目兼容 workshop_entry 与 workshop_index 机制说明。",
  });
});

test("worldbook-manager blocks toggling internal Workshop system rows/regexes while allowing Workshop mod entries/regexes", async () => {
  const modContent = [
    "<%#",
    "workshop_entry:",
    "  version: 1",
    "  project_id: mod-toggle-ok",
    "  entry_key: e1",
    "  version_id: v1",
    "%>",
    "模组正文",
  ].join("\n");
  const indexContent = "<%#\nworkshop_index:\n  version: 1\n  projects: []\n%>";
  const manifestContent = `${MANIFEST}{"schemaVersion":1,"pending":[],"projects":[]}`;

  const nativeStore = new Map([
    [
      "SystemGuardBook",
      {
        entries: {
          1: { uid: 1, comment: "[DLC][玩法][某模组]玩家可开关的模组条目", disable: false, content: modContent },
          2: { uid: 2, comment: "[工坊]创意工坊项目注册表", disable: false, content: indexContent },
          3: { uid: 3, comment: "旧版工坊正则清单", disable: true, content: manifestContent },
        },
      },
    ],
  ]);
  const { host: nativeHost } = makeBaseHost({
    context: {
      characterId: 0,
      characters: [{ name: "Hero", avatar: "hero.png" }],
      loadWorldInfo: async (name) => nativeStore.get(name) ?? null,
      saveWorldInfo: async (name, data) => {
        nativeStore.set(name, structuredClone(data));
      },
    },
  });
  const nativeManager = createWorldbookManager(nativeHost);
  const nativeRes = await nativeManager.toggleWorldbooks([
    { bookName: "SystemGuardBook", uid: 1, expectedName: "[DLC][玩法][某模组]玩家可开关的模组条目", enabled: false },
    { bookName: "SystemGuardBook", uid: 2, expectedName: "[工坊]创意工坊项目注册表", enabled: true },
    { bookName: "SystemGuardBook", uid: 3, expectedName: "旧版工坊正则清单", enabled: true },
  ]);
  assert.deepEqual(nativeRes.updated, [
    { bookName: "SystemGuardBook", uid: 1, name: "[DLC][玩法][某模组]玩家可开关的模组条目", enabled: false },
  ]);
  assert.equal(nativeRes.skipped.length, 2);
  assert.match(nativeRes.skipped[0].reason, /内部系统条目不允许切换/);
  assert.match(nativeRes.skipped[1].reason, /内部系统条目不允许切换/);
  assert.equal(nativeStore.get("SystemGuardBook").entries[1].disable, true);
  assert.equal(nativeStore.get("SystemGuardBook").entries[2].disable, false);
  assert.equal(nativeStore.get("SystemGuardBook").entries[3].disable, true);

  // Fallback worldbook path + character regex path
  const modCwId = `cw2_mod-rx_${"a".repeat(32)}_${"b".repeat(32)}`;
  const charRegexes = [
    regex({ id: modCwId, script_name: "[工坊]模组正则", enabled: true, find_regex: "/a/", replace_string: "b" }),
    regex({
      id: "sys-rx-meta",
      script_name: "工坊内部正则记录",
      enabled: false,
      find_regex: "/x/",
      replace_string: `${REGEX_RECORD}{}`,
    }),
  ];
  const fallbackBooks = new Map([
    [
      "FallbackGuardBook",
      [
        worldbook({ uid: 10, name: "模组条目", enabled: true, content: modContent }),
        worldbook({ uid: 11, name: "[工坊]创意工坊项目注册表", enabled: false, content: indexContent }),
      ],
    ],
  ]);
  const { host: fallbackHost } = makeBaseHost({
    books: fallbackBooks,
    charRegexes,
    context: { characterId: 0, characters: [{ avatar: "hero.png" }] },
  });
  const fallbackManager = createWorldbookManager(fallbackHost);

  const fallbackRes = await fallbackManager.toggleWorldbooks([
    { bookName: "FallbackGuardBook", uid: 10, expectedName: "模组条目", enabled: false },
    { bookName: "FallbackGuardBook", uid: 11, expectedName: "[工坊]创意工坊项目注册表", enabled: true },
  ]);
  assert.equal(fallbackRes.updated.length, 1);
  assert.equal(fallbackRes.skipped.length, 1);
  assert.match(fallbackRes.skipped[0].reason, /内部系统条目不允许切换/);
  assert.equal(fallbackBooks.get("FallbackGuardBook")[0].enabled, false);
  assert.equal(fallbackBooks.get("FallbackGuardBook")[1].enabled, false);

  const rxRes = await fallbackManager.toggleCharacterRegexes("hero.png", [
    { id: modCwId, expectedName: "[工坊]模组正则", enabled: false },
    { id: "sys-rx-meta", expectedName: "工坊内部正则记录", enabled: true },
  ]);
  assert.deepEqual(rxRes.updated, [{ id: modCwId, scriptName: "[工坊]模组正则", enabled: false }]);
  assert.equal(rxRes.skipped.length, 1);
  assert.match(rxRes.skipped[0].reason, /内部系统正则不允许切换/);
  assert.equal(charRegexes[0].enabled, false);
  assert.equal(charRegexes[1].enabled, false);
});
