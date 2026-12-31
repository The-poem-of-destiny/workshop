import assert from "node:assert/strict";
import test from "node:test";
import { worldbook as persistBook, regex as persistRegex, rawRegex } from "./host-fixture.mjs";
import { loadClient } from "./load-client.mjs";

// Bundle the real host adapter and install manager together, like the production client.
const { createInstallManager, characterRegexHost } = await loadClient("install", "regex-host");

const clone = (value) => structuredClone(value);

function makeHarness(options = {}) {
  let seq = 0;
  const state = {
    character: "Hero.png",
    books: { A: [], B: [] },
    regex: [],
    rawRegex: null,
    savedRegex: null,
    regexWrites: 0,
    reviews: [],
    globalRegexIds: [],
    packs: { start: { user: { custom: true }, external: {} } },
    records: {},
    bindings: { primary: "A", additional: [] },
  };
  const nextUuid = () => {
    const n = (++seq).toString(16).padStart(12, "0");
    return `00000000-0000-4000-8000-${n}`;
  };
  const nativeIo = options.nativeRegex
    ? {
        context: () => {
          const raw = state.rawRegex ?? state.regex.map(rawRegex);
          state.rawRegex = raw;
          return {
            characterId: 0,
            characters: [
              {
                avatar: state.character,
                data: { extensions: { regex_scripts: raw } },
                json_data: JSON.stringify({ data: { extensions: { regex_scripts: raw } } }),
              },
            ],
            getRequestHeaders: () => ({ "X-CSRF-Token": "test" }),
            async writeExtensionFieldBulk(_avatars, _field, rows) {
              state.rawRegex = clone(rows);
              if (state.savedRegex !== null) state.savedRegex = clone(rows);
              state.regexWrites++;
              state.regex = rows.map((r) =>
                persistRegex({
                  id: r.id,
                  script_name: r.scriptName,
                  enabled: !r.disabled,
                  find_regex: r.findRegex,
                  replace_string: r.replaceString,
                  trim_strings: r.trimStrings ?? [],
                  source: {
                    user_input: r.placement?.includes(1),
                    ai_output: r.placement?.includes(2),
                    slash_command: r.placement?.includes(3),
                    world_info: r.placement?.includes(5),
                    reasoning: r.placement?.includes(6),
                  },
                  destination: { display: Boolean(r.markdownOnly), prompt: Boolean(r.promptOnly) },
                  run_on_edit: Boolean(r.runOnEdit),
                  min_depth: r.minDepth ?? null,
                  max_depth: r.maxDepth ?? null,
                }),
              );
              await state.afterNativeWrite?.();
              return { updated: [state.character], failed: [], skipped: [] };
            },
          };
        },
        request: async (_url, init) =>
          Response.json({
            avatar: JSON.parse(init.body).avatar_url,
            data: { extensions: { regex_scripts: state.savedRegex ?? state.rawRegex ?? state.regex.map(rawRegex) } },
          }),
        confirm: async (_subject, diffs) => {
          state.reviews.push(clone(diffs));
          return state.approveReview ?? true;
        },
      }
    : undefined;

  const regexAdapter = nativeIo
    ? characterRegexHost(
        (opts) => (opts.type === "global" ? state.globalRegexIds.map((id) => ({ id })) : clone(state.regex)),
        async () => {
          throw new Error("unexpected fallback regex write");
        },
        nativeIo,
      )
    : {
        globalRegexIds: () => [...state.globalRegexIds],
        regex: () => clone(state.regex),
        updateRegex: async (updater) => {
          state.regex = updater(clone(state.regex)).map(persistRegex);
        },
      };

  const host = {
    character: () => state.character,
    names: () => Object.keys(state.books),
    bindings: () => clone(state.bindings),
    book: async (name) => clone(state.books[name] ?? []),
    verifyBookSave: async () => true,
    ...regexAdapter,
    ...(nativeIo
      ? {
          preflightScopedRegex: async (...args) => {
            const review = await regexAdapter.preflightScopedRegex(...args);
            await state.afterPreflight?.(review);
            return review;
          },
        }
      : {}),
    packs: () => clone(state.packs),
    updateBook: async (name, updater) => {
      state.books[name] = updater(clone(state.books[name] ?? [])).map(persistBook);
    },
    updatePack: async (kind, updater) => {
      state.packs[kind] = updater(clone(state.packs[kind]));
    },
    createBook: async (name) => {
      state.books[name] = [];
    },
    records: () => clone(state.records),
    saveRecords: async (updater) => {
      state.records = updater(clone(state.records));
    },
    uuid: nextUuid,
  };
  return { state, manager: createInstallManager(host) };
}

test("Issue 1: convertLegacy and migrate produce clean + native state (even with RegExp baseline, legacy regex scope, and read-only scriptSnapshot), while preserving real edit detection", async () => {
  const { state, manager } = makeHarness();
  const meta = {
    cw_project_id: "migrated-mod",
    cw_project_version: "1.0.0",
    cw_entry_key: "uid:1",
    cw_project_name_display: "旧版模组",
    cw_name_format_version: 4,
  };
  const legacyBookRow = persistBook({
    uid: 1,
    name: "[工坊][DLC][其他][旧版模组]设定",
    content: `正文内容\n<%# poem-workshop-meta:v1-start\n${JSON.stringify(meta)}\npoem-workshop-meta:v1-end %>`,
    strategy: { type: "selective", keys: [/勇者/i] },
    extra: { cw_project_id: "migrated-mod", cw_project_version: "1.0.0", cw_entry_key: "uid:1" },
  });
  // Stored baseline mimics persisted JSON: RegExp serialized as { $regexp, flags } + old implicit fields omitted + legacy regex scope.
  const persistedBaselineBookRow = {
    uid: 1,
    comment: "[工坊][DLC][其他][旧版模组]设定",
    content: legacyBookRow.content,
    strategy: { type: "selective", keys: [{ $regexp: "勇者", flags: "i" }] },
    extra: { cw_project_id: "migrated-mod", cw_project_version: "1.0.0", cw_entry_key: "uid:1" },
  };
  const liveRegex = persistRegex({
    id: "legacy-r-1",
    script_name: "旧规则",
    enabled: true,
    find_regex: "a",
    replace_string: "b",
  });
  state.books.A = [legacyBookRow];
  state.regex = [liveRegex];
  state.records["rec-legacy-1"] = {
    instance: {
      instanceId: "rec-legacy-1",
      projectId: "migrated-mod",
      version: "1.0.0",
      location: { worldbook: "A", character: "Hero.png" },
      source: "legacy",
      state: "clean",
      entryCount: 1,
      regexCount: 1,
      startCount: 0,
    },
    baseline: {
      book: [persistedBaselineBookRow],
      regex: [{ ...liveRegex, scope: "character", extensions: { cw_project_id: "migrated-mod" } }],
      start: null,
    },
  };

  // Convert legacy worldbook -> must scan as clean (NO false positive localChanged!).
  const converted = await manager.convertLegacy(["A"]);
  assert.deepEqual(converted, { converted: 1, skipped: 0 });
  const afterConvert = await manager.scan(["A"]);
  assert.equal(afterConvert.instances.length, 1);
  assert.equal(afterConvert.instances[0].state, "clean");

  // Even if localStorage is cleared and a read-only scriptSnapshot with legacy metadata is exposed, canonical diff stays clean.
  state.records["rec-legacy-1"] = {
    ...state.records["rec-legacy-1"],
    scriptSnapshot: true,
    baseline: {
      book: [persistedBaselineBookRow],
      regex: [{ ...liveRegex, scope: "character", extensions: { cw_project_id: "migrated-mod" } }],
      start: null,
    },
  };
  const afterSnapshot = await manager.scan(["A"]);
  assert.equal(afterSnapshot.instances[0].state, "clean");

  // Worldbook-only converted instance flips source to "native" immediately.
  state.regex = [];
  state.records["rec-legacy-1"].instance.location.character = null;
  state.records["rec-legacy-1"].instance.regexCount = 0;
  state.records["rec-legacy-1"].baseline.regex = [];
  const bookOnlyScan = await manager.scan(["A"]);
  assert.equal(bookOnlyScan.instances[0].source, "native");
  assert.equal(bookOnlyScan.instances[0].state, "clean");

  // Genuine user edit is still accurately detected as localChanged.
  state.books.A[0].content = state.books.A[0].content.replace("正文内容", "玩家手改正文");
  const editedScan = await manager.scan(["A"]);
  assert.equal(editedScan.instances[0].state, "localChanged");

  // Top-placed legacy block + CRLF and tail-placed legacy block with trailing newline must also convert to clean without masking real trailing-newline edits.
  const hEdge = makeHarness();
  const topMeta = { ...meta, cw_entry_key: "uid:top" };
  const tailNlMeta = { ...meta, cw_entry_key: "uid:tail-nl" };
  const topRow = persistBook({
    uid: 10,
    name: "[工坊][DLC][其他][旧版模组]顶置块",
    content: `<%# poem-workshop-meta:v1-start\r\n${JSON.stringify(topMeta)}\r\npoem-workshop-meta:v1-end %>\r\n顶置正文`,
  });
  const tailNlRow = persistBook({
    uid: 11,
    name: "[工坊][DLC][其他][旧版模组]尾空行",
    content: `尾空行正文\n\n<%# poem-workshop-meta:v1-start\n${JSON.stringify(tailNlMeta)}\npoem-workshop-meta:v1-end %>`,
  });
  hEdge.state.books.A = [clone(topRow), clone(tailNlRow)];
  hEdge.state.records["rec-edge"] = {
    instance: {
      instanceId: "rec-edge",
      projectId: "migrated-mod",
      version: "1.0.0",
      location: { worldbook: "A", character: null },
      source: "legacy",
      state: "clean",
      entryCount: 2,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [clone(topRow), clone(tailNlRow)], regex: [], start: null },
    scriptSnapshot: true,
  };
  await hEdge.manager.convertLegacy(["A"]);
  const edgeScan = await hEdge.manager.scan(["A"]);
  assert.equal(edgeScan.instances.length, 1);
  assert.equal(edgeScan.instances[0].source, "native");
  assert.equal(edgeScan.instances[0].state, "clean");
  // Removing the genuine trailing newline before workshop_entry IS detected as localChanged.
  const convertedTail = hEdge.state.books.A.find((row) => row.uid === 11);
  convertedTail.content = convertedTail.content.replace("尾空行正文\n\n<%#", "尾空行正文\n<%#");
  const edgeEditedScan = await hEdge.manager.scan(["A"]);
  assert.equal(edgeEditedScan.instances[0].state, "localChanged");

  // Migrating an unmodified legacy recorded book upgrades it cleanly to native + clean.
  const h2 = makeHarness();
  h2.state.books.A = [clone(legacyBookRow)];
  h2.state.records["rec-move"] = {
    instance: {
      instanceId: "rec-move",
      projectId: "migrated-mod",
      version: "1.0.0",
      location: { worldbook: "A", character: null },
      source: "legacy",
      state: "clean",
      entryCount: 1,
      regexCount: 0,
      startCount: 0,
    },
    baseline: { book: [clone(persistedBaselineBookRow)], regex: [], start: null },
  };
  const movePrev = await h2.manager.preview({ action: "migrate", instanceId: "rec-move", targetWorldbook: "B" });
  const moveDone = await h2.manager.confirm(movePrev.previewId);
  assert.equal(moveDone.scan.instances[0].location.worldbook, "B");
  assert.equal(moveDone.scan.instances[0].source, "native");
  assert.equal(moveDone.scan.instances[0].state, "clean");
});

test("Issue 2B + PR #434: preserves substituteRegex, coerces string placement/depths, and keeps bracket script naming", async () => {
  const { state, manager } = makeHarness({ nativeRegex: true });
  const key = "b".repeat(32);
  const regexPayload = JSON.stringify([
    {
      id: "raw-1",
      scriptName: "莉莉丝对话框",
      findRegex: "/{{char}}/",
      replaceString: "<div>ok</div>",
      placement: ["2", 5],
      substituteRegex: 1,
      minDepth: "1",
      maxDepth: "6",
      markdownOnly: true,
      runOnEdit: true,
    },
  ]);
  const preview = await manager.preview({
    action: "install",
    project: { id: "lilith-core", version: "1.6.0", title: "莉莉丝核心", regexKeys: [key] },
    files: { regex: regexPayload },
  });
  await manager.confirm(preview.previewId);
  assert.equal(state.rawRegex.length, 1);
  assert.equal(state.rawRegex[0].scriptName, "[工坊][莉莉丝核心]莉莉丝对话框");
  assert.equal(state.rawRegex[0].substituteRegex, 1);
  assert.deepEqual(state.rawRegex[0].placement, [2, 5]);
  assert.equal(state.rawRegex[0].minDepth, 1);
  assert.equal(state.rawRegex[0].maxDepth, 6);

  const update = {
    action: "update",
    instanceId: preview.instanceId,
    project: { id: "lilith-core", version: "1.6.1", title: "莉莉丝核心", regexKeys: [key] },
    files: { regex: JSON.stringify([{ ...JSON.parse(regexPayload)[0], substituteRegex: 2 }]) },
  };
  const next = await manager.preview(update);
  assert.match(next.changes[0]?.before ?? "", /"substitute_regex":1/);
  assert.match(next.changes[0]?.after ?? "", /"substitute_regex":2/);
  await manager.confirm(next.previewId);
  assert.equal(state.rawRegex[0].substituteRegex, 2);
  assert.deepEqual((await manager.preview(update)).changes, []);
});

test("updating or uninstalling one standalone regex copy leaves its peers and their records intact", async () => {
  const { state, manager } = makeHarness();
  const key = "f".repeat(32);
  state.regex = ["1", "2"].map((copy) =>
    persistRegex({ id: `cw2_A_${copy.repeat(32)}_${key}`, script_name: copy, find_regex: copy, replace_string: copy }),
  );
  const peer = clone(state.regex[1]);
  const { instances } = await manager.scan();
  assert.equal(instances.length, 2);
  const [target, other] = ["1", "2"].map((copy) => instances.find((i) => i.instanceId.includes(copy.repeat(32))));
  const record = { instance: other, baseline: { book: [], regex: [peer], start: null } };
  state.records[other.instanceId] = clone(record);
  const preview = await manager.preview({
    action: "update",
    instanceId: target.instanceId,
    project: { id: "A", version: "2", title: "A", regexKeys: [key] },
    files: { regex: JSON.stringify([{ id: "r1", scriptName: "rule", findRegex: "x", replaceString: "new" }]) },
  });
  assert.ok(preview.changes.every((change) => change.key !== peer.id));
  await manager.confirm(preview.previewId);
  assert.equal(state.regex[0].replace_string, "new");
  assert.deepEqual(state.regex[1], peer);
  assert.deepEqual(state.records[other.instanceId], record);
  const removal = await manager.preview({ action: "uninstall", instanceId: target.instanceId });
  await manager.confirm(removal.previewId);
  assert.deepEqual(state.regex, [peer]);
  assert.deepEqual(state.records[other.instanceId], record);
});

test("upgrading legacy standalone regex reviews the source ID and verifies the new copy on rescan", async () => {
  const { state, manager } = makeHarness();
  state.regex = [
    persistRegex({ id: "creative_workshop:A:v1:k1:1.0", script_name: "old", find_regex: "a", replace_string: "b" }),
  ];
  const [{ instanceId }] = (await manager.scan()).instances;
  const preview = await manager.preview({
    action: "update",
    instanceId,
    project: { id: "A", version: "2", title: "A", regexKeys: ["f".repeat(32)] },
    files: { regex: JSON.stringify([{ id: "r1", scriptName: "rule", findRegex: "x", replaceString: "new" }]) },
  });
  assert.equal(preview.instanceId, instanceId);
  const receipt = await manager.confirm(preview.previewId);
  assert.equal(receipt.instanceId, instanceId);
  assert.equal(receipt.scan.instances.length, 1);
  assert.equal(receipt.scan.instances[0].state, "clean");
  assert.equal(receipt.scan.instances[0].version, "2");
});

const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "Entry", content: "body" }] });
const rules = (...values) =>
  JSON.stringify(values.map((value) => ({ id: value, scriptName: value, findRegex: "x", replaceString: value })));

test("adding rules to a selected book preserves same-key standalone and different-key book copies", async () => {
  for (const standalone of [true, false]) {
    const { manager, state } = makeHarness();
    const project = { id: "A", title: "A", version: "1" };
    const install = { action: "install", targetWorldbook: "A", project, files: { worldbook } };
    const first = await manager.preview(install);
    await manager.confirm(first.previewId);
    const key = "c".repeat(32);
    if (standalone) {
      state.regex = [persistRegex({ id: `cw2_A_${"1".repeat(32)}_${key}`, script_name: "old", find_regex: "x" })];
    } else {
      const peer = await manager.preview({
        ...install,
        targetWorldbook: "B",
        project: { ...project, regexKeys: [key] },
        files: { worldbook, regex: rules("peer") },
      });
      await manager.confirm(peer.previewId);
    }
    const original = clone(state.regex[0]);
    const update = await manager.preview({
      action: "update",
      instanceId: first.instanceId,
      project: { ...project, version: "2", regexKeys: [standalone ? key : "d".repeat(32)] },
      files: { worldbook, regex: rules("new") },
    });
    assert.ok(!update.changes.some((change) => change.key === original.id));
    const receipt = await manager.confirm(update.previewId);
    assert.deepEqual(state.regex[0], original);
    assert.deepEqual(
      receipt.scan.instances.map((i) => i.regexCount),
      [1, 1],
    );
    // A fresh install has no selected source, even when A is the target.
    await assert.rejects(
      manager.preview({
        ...install,
        project: { ...project, version: "3", regexKeys: [key] },
        files: { worldbook, regex: rules("replace") },
      }),
      /多份正则/,
    );
  }
});

test("missing keys keep a linked copy ID, and forced rotation preserves references even without an index", async () => {
  const keys = ["a".repeat(32), "b".repeat(32)];
  for (const rotate of [false, true]) {
    const { manager, state } = makeHarness();
    const first = await manager.preview({
      action: "install",
      targetWorldbook: "A",
      project: { id: "A", title: "A", version: "1", regexKeys: keys },
      files: { worldbook, regex: rules("one", "two") },
    });
    await manager.confirm(first.previewId);
    state.books.B = clone(state.books.A.filter((row) => !rotate || !row.content.includes("workshop_index")));
    const original = clone(state.regex);
    if (rotate) state.globalRegexIds = [original[0].id];
    const update = await manager.preview({
      action: "update",
      instanceId: first.instanceId,
      project: { id: "A", title: "A", version: "2" },
      files: { worldbook, regex: rules("new") },
    });
    const receipt = await manager.confirm(update.previewId);
    if (rotate) {
      assert.deepEqual(state.regex.slice(0, 2), original);
      assert.equal(state.regex.length, 3);
    } else {
      assert.equal(state.regex[0].id.split("_")[2], original[0].id.split("_")[2]);
      assert.deepEqual(
        receipt.scan.instances.map((i) => i.regexCount),
        [1, 1],
      );
    }
  }
});

test("competing hidden records stay attached to a shared legacy UUID across successive installs", async () => {
  const { manager, state } = makeHarness();
  const records = ["A", "B"].map((projectId) => {
    const record = {
      schemaVersion: 1,
      projectId,
      installedVersion: "1",
      entries: [{ regexId: "shared", entryKey: "k" }],
    };
    return persistRegex({
      id: projectId,
      enabled: false,
      replace_string: `poem-workshop-regex-meta:v1\n${JSON.stringify(record)}`,
    });
  });
  const original = [persistRegex({ id: "shared", script_name: "old", find_regex: "old" }), ...records];
  state.regex = clone(original);
  for (const id of ["A", "B"]) {
    const preview = await manager.preview({
      action: "install",
      project: { id, title: id, version: "2", regexKeys: ["a".repeat(32)] },
      files: { regex: rules("new") },
    });
    await manager.confirm(preview.previewId);
    assert.deepEqual(state.regex.slice(0, 3), original);
  }
});

test("omitted regexKeys synthesizes deterministic cw2_ IDs without blocking, discloses anomaly when replacing prior keyed rules, while malformed present regexKeys still blocks", async () => {
  const { state, manager } = makeHarness();
  const regexFile = JSON.stringify([{ id: "r1", scriptName: "状态栏", findRegex: "x", replaceString: "y" }]);

  // Present-but-malformed regexKeys still hard-blocks (Floor 2b).
  await assert.rejects(
    manager.preview({
      action: "install",
      project: { id: "proj-keys", version: "1", title: "测试", regexKeys: ["not-32-hex"] },
      files: { regex: regexFile },
    }),
    /作品正则数据不完整/,
  );

  // Omitted regexKeys produces trackable cw2_ IDs instead of random UUIDs.
  const first = await manager.preview({
    action: "install",
    project: { id: "proj-keys", version: "1", title: "测试" },
    files: { regex: regexFile },
  });
  await manager.confirm(first.previewId);
  assert.equal(state.regex.length, 1);
  assert.match(state.regex[0].id, /^cw2_proj-keys_[0-9a-f]{32}_[0-9a-f]{32}$/);

  // Replacing prior keyed rules with an omitted-regexKeys version discloses anomaly and succeeds cleanly.
  const scan = await manager.scan();
  const second = await manager.preview({
    action: "update",
    instanceId: scan.instances[0].instanceId,
    project: { id: "proj-keys", version: "2", title: "测试" },
    files: { regex: JSON.stringify([{ id: "r1", scriptName: "状态栏", findRegex: "x2", replaceString: "y2" }]) },
  });
  assert.ok(second.anomalies?.some((a) => a.kind === "legacy_format" && a.summary.includes("缺少正则跟踪标识")));
  assert.equal(second.instanceId, scan.instances[0].instanceId);
  await manager.confirm(second.previewId);
  assert.equal(state.regex.length, 1);
  assert.equal(state.regex[0].replace_string, "y2");
  assert.match(state.regex[0].id, /^cw2_proj-keys_[0-9a-f]{32}_[0-9a-f]{32}$/);
});

test("duplicate target-owned regex IDs clean up end-to-end via native persistence, while mixed duplicates and cross-project conflicts stay untouched and append fresh cw2_ IDs with Regex panel guidance", async () => {
  // 1. All-owned duplicate IDs -> full removal succeeds via native runNativeRules.
  const hOwned = makeHarness({ nativeRegex: true });
  const key = "c".repeat(32);
  const dupId = `cw2_dup-mod_${"1".repeat(32)}_${key}`;
  const dupRule = persistRegex({ id: dupId, script_name: "旧重复", find_regex: "a", replace_string: "b" });
  hOwned.state.regex = [dupRule, clone(dupRule)];
  hOwned.state.rawRegex = hOwned.state.regex.map(rawRegex);

  const pOwned = await hOwned.manager.preview({
    action: "install",
    project: { id: "dup-mod", version: "2", title: "去重模组", regexKeys: [key] },
    files: { regex: JSON.stringify([{ id: "r1", scriptName: "主规则", findRegex: "new", replaceString: "clean" }]) },
  });
  assert.ok(pOwned.anomalies?.some((a) => a.scope === "regex"));
  await hOwned.manager.confirm(pOwned.previewId);
  assert.equal(hOwned.state.regex.length, 1);
  assert.notEqual(hOwned.state.regex[0].id, dupId);
  assert.equal(hOwned.state.regex[0].replace_string, "clean");

  // 2. Cross-project conflicting UUID claim -> NEVER deleted, NEVER blocks, appends fresh cw2_ ID + Regex panel guidance.
  const hCross = makeHarness({ nativeRegex: true });
  const sharedRule = persistRegex({
    id: "shared-uuid",
    script_name: "冲突旧规则",
    find_regex: "z",
    replace_string: "w",
  });
  hCross.state.regex = [sharedRule];
  hCross.state.rawRegex = [rawRegex(sharedRule)];
  hCross.state.records["rec-a"] = {
    instance: {
      instanceId: "rec-a",
      projectId: "mod-a",
      version: "1",
      location: { worldbook: null, character: "Hero.png" },
      source: "legacy",
      state: "clean",
      entryCount: 0,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [], regex: [clone(sharedRule)], start: null },
  };
  hCross.state.records["rec-b"] = {
    instance: {
      instanceId: "rec-b",
      projectId: "mod-b",
      version: "1",
      location: { worldbook: null, character: "Hero.png" },
      source: "legacy",
      state: "clean",
      entryCount: 0,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [], regex: [clone(sharedRule)], start: null },
  };

  const pCross = await hCross.manager.preview({
    action: "install",
    project: { id: "mod-a", version: "2", title: "模组A", regexKeys: [key] },
    files: { regex: JSON.stringify([{ id: "r1", scriptName: "新规则", findRegex: "n", replaceString: "v" }]) },
  });
  assert.ok(pCross.notices?.some((n) => n.kind === "unknown_ownership" && n.message.includes("酒馆「正则」面板")));
  await hCross.manager.confirm(pCross.previewId);
  assert.equal(hCross.state.regex.length, 2);
  assert.deepEqual(hCross.state.regex[0], sharedRule);
  assert.match(hCross.state.regex[1].id, /^cw2_mod-a_[0-9a-f]{32}_c{32}$/);

  // 3. Mixed-ownership duplicate regex ID (1 target-owned + 1 unrelated user row sharing the same ID) -> both stay untouched, fresh cw2_ appended with Regex panel guidance.
  const hMixed = makeHarness({ nativeRegex: true });
  const mixedId = "shared-dup-uuid";
  const targetRow = persistRegex({ id: mixedId, script_name: "旧模组规则", find_regex: "m1", replace_string: "r1" });
  const userRow = persistRegex({ id: mixedId, script_name: "玩家同名ID规则", find_regex: "u1", replace_string: "r2" });
  hMixed.state.regex = [targetRow, userRow];
  hMixed.state.rawRegex = hMixed.state.regex.map(rawRegex);
  hMixed.state.records["rec-mixed"] = {
    instance: {
      instanceId: "rec-mixed",
      projectId: "mod-mix",
      version: "1",
      location: { worldbook: null, character: "Hero.png" },
      source: "legacy",
      state: "clean",
      entryCount: 0,
      regexCount: 1,
      startCount: 0,
    },
    baseline: { book: [], regex: [clone(targetRow)], start: null },
  };
  const pMixed = await hMixed.manager.preview({
    action: "install",
    project: { id: "mod-mix", version: "2", title: "混合重号模组", regexKeys: [key] },
    files: { regex: JSON.stringify([{ id: "r1", scriptName: "全新规则", findRegex: "n2", replaceString: "v2" }]) },
  });
  assert.ok(pMixed.notices?.some((n) => n.kind === "unknown_ownership" && n.message.includes("酒馆「正则」面板")));
  await hMixed.manager.confirm(pMixed.previewId);
  assert.equal(hMixed.state.regex.length, 3);
  assert.deepEqual(hMixed.state.regex.slice(0, 2), [targetRow, userRow]);
  assert.match(hMixed.state.regex[2].id, /^cw2_mod-mix_[0-9a-f]{32}_c{32}$/);
});

const packJson = JSON.stringify({
  format: "destiny-start-content",
  schemaVersion: 1,
  id: "raw-start",
  name: "新开局",
  officialContentVersion: "1.0.0",
  openings: [
    {
      id: "o1",
      name: "开场1",
      text: { value: "你好", mode: "required" },
      character: { race: { value: "人类", mode: "recommended" } },
      selections: [],
    },
  ],
  contents: [],
});

test("adding an opening to existing rules preserves the native macro mode, custom fields and extra placements", async () => {
  const { state, manager } = makeHarness({ nativeRegex: true });
  const project = { id: "rule-pair", title: "配套", version: "1", regexKeys: ["a".repeat(32)] };
  const first = await manager.preview({ action: "install", project, files: { regex: rules("v1") } });
  await manager.confirm(first.previewId);
  const row = state.rawRegex[0];
  row.custom = { keep: 42 };
  row.placement.push(7);
  row.substituteRegex = 2;
  state.savedRegex = clone(state.rawRegex);
  const update = await manager.preview({
    action: "update",
    instanceId: first.instanceId,
    project: { ...project, version: "2" },
    files: { regex: rules("v2"), start: packJson },
  });
  await manager.confirm(update.previewId);
  const result = state.savedRegex[0];
  assert.equal(result.replaceString, "v2");
  assert.equal(result.substituteRegex, 2);
  assert.deepEqual(result.custom, { keep: 42 });
  assert.deepEqual(result.placement, row.placement);
});

test("start installs repair corrupt slots, preserve nonstandard keys and reject conflicting project IDs or containers", async () => {
  const { state, manager } = makeHarness();
  state.packs.start = {
    user: { keep: "player-preset" },
    external: {
      "third-party": { id: "third-party", keep: true },
      "mismatched-slot": { id: "cw:proj-s", format: "destiny-start-content" },
      "cw:proj-s": { broken: true },
    },
  };
  const preview = await manager.preview({
    action: "install",
    project: { id: "proj-s", version: "1", title: "开局模组" },
    files: { start: packJson },
  });
  assert.ok(preview.anomalies?.some((a) => a.kind === "corrupted_artifact" && a.scope === "start"));
  await manager.confirm(preview.previewId);
  assert.deepEqual(state.packs.start.user, { keep: "player-preset" });
  assert.deepEqual(state.packs.start.external["third-party"], { id: "third-party", keep: true });
  assert.deepEqual(state.packs.start.external["mismatched-slot"], { id: "cw:proj-s", format: "destiny-start-content" });
  assert.equal(state.packs.start.external["cw:proj-s"].id, "cw:proj-s");

  const conflicting = { ...JSON.parse(packJson), id: "cw:other" };
  state.packs.start.external["cw:proj-s"] = clone(conflicting);
  await assert.rejects(
    manager.preview({
      action: "install",
      project: { id: "proj-s", version: "2", title: "开局模组" },
      files: { start: packJson },
    }),
    /不同作品/,
  );
  assert.deepEqual(state.packs.start.external["cw:proj-s"], conflicting);

  // Floor (2a): corrupted shared container still hard-blocks start writes.
  state.packs.start = { user: { keep: "player-preset" }, external: "not-an-object" };
  await assert.rejects(
    manager.preview({
      action: "install",
      project: { id: "proj-s", version: "2", title: "开局模组" },
      files: { start: packJson },
    }),
    /开局设定存储区异常/,
  );
});

test("installation uses verified scoped receipt: latest unrelated enabled and native options survive but new rule body reaches disk", async () => {
  for (const phase of ["after-preview", "after-preflight"]) {
    const { state, manager } = makeHarness({ nativeRegex: true });
    const project = { id: "scope-regex", version: "1", title: "范围测试", regexKeys: ["a".repeat(32)] };
    const files = (replaceString) => ({
      regex: JSON.stringify([{ id: "r", scriptName: "规则", findRegex: "x", replaceString }]),
    });
    const intent = { action: "install", project, files: files("old"), regexKeys: ["a".repeat(32)] };
    const installed = await manager.preview(intent);
    await manager.confirm(installed.previewId);
    const owned = state.rawRegex[0].id;
    const external = persistRegex({
      id: "external",
      script_name: "本地条目",
      enabled: true,
      find_regex: "z",
      replace_string: "keep",
    });
    state.regex.unshift(external);
    state.rawRegex.unshift({ ...rawRegex(external), custom: { plugin: true }, substituteRegex: 2 });
    state.savedRegex = clone(state.rawRegex);
    const update = await manager.preview({
      action: "update",
      instanceId: installed.instanceId,
      project: { ...project, version: "2" },
      files: files("new"),
    });
    const edit = () => {
      const row = state.rawRegex.find((r) => r.id === owned);
      row.disabled = true;
      row.external = { unknown: true };
      state.regex.find((r) => r.id === owned).enabled = false;
      const newcomer = persistRegex({
        id: "new-local",
        script_name: "刚新增",
        enabled: true,
        find_regex: "l",
        replace_string: "saved",
      });
      state.rawRegex.push(rawRegex(newcomer));
      state.regex.push(newcomer);
      state.savedRegex = clone(state.rawRegex);
    };
    if (phase === "after-preview") edit();
    else state.afterPreflight = edit;
    await manager.confirm(update.previewId);
    assert.equal(state.regexWrites, 2);
    assert.deepEqual(
      state.savedRegex.map((r) => r.id),
      ["external", owned, "new-local"],
    );
    const result = state.savedRegex.find((r) => r.id === owned);
    assert.equal(result.replaceString, "new");
    assert.equal(result.disabled, true);
    assert.deepEqual(result.external, { unknown: true });
    assert.deepEqual(state.savedRegex[0].custom, { plugin: true });
    assert.equal(state.savedRegex[0].substituteRegex, 2);
    assert.equal(state.reviews.length, 0);
  }
});

test("installation offers actual live/saved/raw result values; declining current field differences writes zero, approval saves chosen values", async () => {
  for (const approve of [false, true]) {
    const { state, manager } = makeHarness({ nativeRegex: true });
    const project = { id: "dirty-regex", version: "1", title: "差异测试", regexKeys: ["a".repeat(32)] };
    const files = (value) => ({
      regex: JSON.stringify([{ id: "r", scriptName: "规则", findRegex: "x", replaceString: value }]),
    });
    const initial = await manager.preview({ action: "install", project, files: files("old") });
    await manager.confirm(initial.previewId);
    const local = persistRegex({
      id: "player",
      script_name: "玩家额外规则",
      enabled: true,
      find_regex: "x",
      replace_string: "saved text",
    });
    state.regex.push(local);
    state.rawRegex.push(rawRegex(local));
    state.savedRegex = clone(state.rawRegex);
    state.rawRegex[1].replaceString = "live edit";
    state.regex[1].replace_string = "live edit";
    state.approveReview = approve;
    const next = await manager.preview({
      action: "update",
      instanceId: initial.instanceId,
      project: { ...project, version: "2" },
      files: files("new"),
    });
    if (approve) await manager.confirm(next.previewId);
    else await assert.rejects(manager.confirm(next.previewId), /取消正则/);
    assert.ok(state.reviews.length >= 1);
    assert.ok(
      state.reviews[0].some(
        (d) =>
          d.item.includes("玩家额外规则") &&
          d.field === "替换文本" &&
          d.current === "live edit" &&
          d.saved === "saved text" &&
          d.result === "saved text",
      ),
    );
    assert.equal(state.regexWrites, approve ? 2 : 1);
    assert.equal(state.savedRegex[0].replaceString, approve ? "new" : "old");
    assert.equal(state.rawRegex[1].replaceString, approve ? "saved text" : "live edit");
  }
});

test("scope-aware confirmation still refuses a changed selected rule body after review", async () => {
  const { state, manager } = makeHarness({ nativeRegex: true });
  const project = { id: "scope-body", title: "规则正文", version: "1", regexKeys: ["d".repeat(32)] };
  const files = (v) => ({ regex: JSON.stringify([{ id: "r", scriptName: "规则", findRegex: "x", replaceString: v }]) });
  const initial = await manager.preview({ action: "install", project, files: files("old") });
  await manager.confirm(initial.previewId);
  const next = await manager.preview({
    action: "update",
    instanceId: initial.instanceId,
    project: { ...project, version: "2" },
    files: files("new"),
  });
  state.rawRegex[0].replaceString = "玩家新正文";
  state.regex[0].replace_string = "玩家新正文";
  await assert.rejects(manager.confirm(next.previewId), /重新预览/);
  assert.equal(state.regexWrites, 1);
  assert.equal(state.rawRegex[0].replaceString, "玩家新正文");
});

test("installation preserves author's explicit macro intent even when preview macro matches and changes before write; omitted mode retains latest", async () => {
  for (const explicit of [true, false]) {
    const { state, manager } = makeHarness({ nativeRegex: true });
    const project = { id: "scope-macro", title: "宏参数", version: "1", regexKeys: ["b".repeat(32)] };
    const files = (v, mode) => ({
      regex: JSON.stringify([
        {
          id: "r",
          scriptName: "规则",
          findRegex: "x",
          replaceString: v,
          ...(mode === undefined ? {} : { substituteRegex: mode }),
        },
      ]),
    });
    const initial = await manager.preview({ action: "install", project, files: files("old", 1) });
    await manager.confirm(initial.previewId);
    const next = await manager.preview({
      action: "update",
      instanceId: initial.instanceId,
      project: { ...project, version: "2" },
      files: files("new", explicit ? 1 : undefined),
    });
    state.savedRegex = clone(state.rawRegex);
    state.afterPreflight = () => {
      state.rawRegex[0].substituteRegex = 2;
      state.savedRegex[0].substituteRegex = 2;
    };
    await manager.confirm(next.previewId);
    assert.equal(state.savedRegex[0].replaceString, "new");
    assert.equal(state.savedRegex[0].substituteRegex, explicit ? 1 : 2);
    assert.equal(state.reviews.length, explicit ? 1 : 0);
    if (explicit)
      assert.ok(
        state.reviews[0].some((d) => d.field === "宏替换" && d.current === 2 && d.saved === 2 && d.result === 1),
      );
  }
});

test("legacy regex update reports uncertain write after switching to an invalid card name", async () => {
  const { state, manager } = makeHarness({ nativeRegex: true });
  const project = { id: "regex-after-post", title: "旧安装记账", version: "1", regexKeys: ["e".repeat(32)] };
  const files = (value) => ({
    regex: JSON.stringify([{ id: "r", scriptName: "规则", findRegex: "x", replaceString: value }]),
  });
  const first = await manager.preview({ action: "install", project, files: files("old") });
  await manager.confirm(first.previewId);
  const instance = (await manager.scan()).instances[0];
  // Installed releases from before journal-free regexes kept a durable record.
  state.records[instance.instanceId] = {
    instance: clone(instance),
    baseline: { book: [], regex: clone(state.regex), start: null },
  };
  const next = await manager.preview({
    action: "update",
    instanceId: instance.instanceId,
    project: { ...project, version: "2" },
    files: files("new"),
  });
  state.savedRegex = clone(state.rawRegex);
  state.afterNativeWrite = () => {
    state.character = "invalid.jpg";
  };
  await assert.rejects(manager.confirm(next.previewId), (error) => {
    assert.equal(error.writeOutcome, "partial_write");
    return true;
  });
  assert.equal(state.regexWrites, 2);
  assert.equal(state.savedRegex[0].replaceString, "new");
  assert.equal(state.records[instance.instanceId].instance.version, "1");
  assert.ok(!state.records[instance.instanceId].pending);
});

test("legacy regex update cancelled during final local field review leaves record unchanged", async () => {
  const { state, manager } = makeHarness({ nativeRegex: true });
  const project = { id: "regex-before-post", title: "旧记录", version: "1", regexKeys: ["e".repeat(32)] };
  const files = (v) => ({ regex: JSON.stringify([{ id: "r", scriptName: "规则", findRegex: "x", replaceString: v }]) });
  const first = await manager.preview({ action: "install", project, files: files("old") });
  await manager.confirm(first.previewId);
  const instance = (await manager.scan()).instances[0];
  const original = { instance: clone(instance), baseline: { book: [], regex: clone(state.regex), start: null } };
  state.records[instance.instanceId] = clone(original);
  const next = await manager.preview({
    action: "update",
    instanceId: instance.instanceId,
    project: { ...project, version: "2" },
    files: files("new"),
  });
  state.savedRegex = clone(state.rawRegex);
  state.afterPreflight = () => {
    state.rawRegex[0].external = { myUnsaved: true };
    state.approveReview = false;
  };
  await assert.rejects(manager.confirm(next.previewId), (error) => {
    assert.equal(error.writeOutcome, "content_not_written");
    return true;
  });
  assert.equal(state.regexWrites, 1);
  assert.deepEqual(state.records[instance.instanceId], original);
  assert.equal(state.savedRegex[0].replaceString, "old");
});
