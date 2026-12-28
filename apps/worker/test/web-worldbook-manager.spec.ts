import type {
  InstallPreview,
  RegexManagerSnapshot,
  RegexManagerSummary,
  WorldbookManagerEntrySummary,
  WorldbookManagerSnapshot,
} from "@workshop/contracts";
import { resolveEffectiveWorldbookRoles } from "@workshop/domain";
import {
  buildWorldbookTree,
  evaluateWorldbookToggleImpact,
  findIndentAttachWarnings,
} from "@workshop/domain/worldbook-tree";
import { describe, expect, it } from "vitest";
import { hasOverrideRelationInPreview } from "../web/src/features/installed/installConflictHelper";
import { resolveEffectiveWorldbooks } from "../web/src/features/installed/scanScope";
import {
  buildWorldbookLinkedSuggestions,
  collectSubtreeEntryKeys,
  detectActiveRegexConflicts,
  filterRegexSummaries,
  filterWorldbookEntries,
  findMultiCoreEntries,
  findNewlyBrokenIndentWarnings,
  formatEntryReadError,
  mergeWorldbookLinkedSuggestions,
  projectToggles,
  reconcilePendingAfterSnapshotRefresh,
  reconcilePendingToggle,
  settleToggles,
  toggleSaveFeedback,
  uniqueToggleTargets,
  worldbookEntryKey,
  worldbookEntryMetadata,
} from "../web/src/features/worldbook-manager/worldbookManagerModel";
import { filterNamedOptions, knownWorldbookNames, whitespaceLabels } from "../web/src/lib/worldbookNames";

function makeEntry(partial: Partial<WorldbookManagerEntrySummary> = {}): WorldbookManagerEntrySummary {
  return {
    bookName: "主世界书",
    uid: 1,
    name: "[本体][设定]世界观",
    enabled: true,
    strategyType: "constant",
    keys: ["世界"],
    secondaryKeys: [],
    positionType: "before_character_definition",
    order: 100,
    tokenEstimate: 120,
    indentLevel: 0,
    ...partial,
  };
}

describe("worldbookManagerModel pure logic", () => {
  it("keeps unavailable bindings known but preselects only available books once in binding order", () => {
    const bindings = {
      primary: "主书",
      additional: ["附加书", "缺失书"],
      chat: "聊天书",
      global: ["全局书", "主书", "附加书", "缺失全局书"],
      available: ["主书", "附加书", "聊天书", "全局书", "未绑定书"],
    };
    expect(knownWorldbookNames(bindings).sort()).toEqual([...bindings.available, "缺失书", "缺失全局书"].sort());
    expect(resolveEffectiveWorldbooks(bindings)).toEqual(["主书", "附加书", "聊天书", "全局书"]);
    const roles = resolveEffectiveWorldbookRoles(bindings, bindings.available);
    expect(roles.get("主书")).toEqual(["primary", "global"]);
    expect(roles.has("未绑定书")).toBe(false);
    expect(resolveEffectiveWorldbookRoles(bindings, []).size).toBe(0);
  });

  it("filters entries by search, origin, status, projectId, and hides internal/control by default", () => {
    const entries: WorldbookManagerEntrySummary[] = [
      makeEntry({ uid: 1, name: "[本体][设定]主设定", enabled: true, strategyType: "constant" }),
      makeEntry({
        uid: 2,
        name: "[工坊][DLC][角色][艾莉]背景",
        enabled: false,
        strategyType: "selective",
        keys: ["艾莉"],
        workshopProjectId: "p-ally",
      }),
      makeEntry({ uid: 3, name: "[工坊]创意工坊项目注册表", isInternal: true }),
      makeEntry({ uid: 4, name: "[分割线]分隔符" }),
    ];

    const defaultVisible = filterWorldbookEntries(entries, {
      search: "",
      origin: "all",
      status: "all",
      projectId: null,
      showInternalAndControl: false,
    });
    expect(defaultVisible.map((e) => e.uid)).toEqual([1, 2]);

    const withInternal = filterWorldbookEntries(entries, {
      search: "",
      origin: "all",
      status: "all",
      projectId: null,
      showInternalAndControl: true,
    });
    expect(withInternal.map((e) => e.uid)).toEqual([1, 2, 3, 4]);

    const byProject = filterWorldbookEntries(entries, {
      search: "",
      origin: "all",
      status: "all",
      projectId: "p-ally",
      showInternalAndControl: false,
    });
    expect(byProject.map((e) => e.uid)).toEqual([2]);

    const byKeySearch = filterWorldbookEntries(entries, {
      search: "艾莉",
      origin: "workshop",
      status: "disabled",
      projectId: null,
      showInternalAndControl: false,
    });
    expect(byKeySearch.map((e) => e.uid)).toEqual([2]);
  });

  it("reconciles pending toggle drafts back to clean state and collects subtree toggles", () => {
    const entries = [
      makeEntry({ uid: 1, name: "[DLC][玩法]条目A", enabled: true }),
      makeEntry({ uid: 2, name: "[DLC][玩法]条目B", enabled: false }),
    ];
    const targets = uniqueToggleTargets(entries);
    let pending = reconcilePendingToggle(targets, new Map(), [{ bookName: "主世界书", uid: 1, enabled: false }]);
    expect(pending.size).toBe(1);
    expect(projectToggles(entries, pending).rows[0]!.enabled).toBe(false);

    // Toggling back to original removes pending entry.
    pending = reconcilePendingToggle(targets, pending, [{ bookName: "主世界书", uid: 1, enabled: true }]);
    expect(pending.size).toBe(0);

    // Subtree batch toggle
    const tree = buildWorldbookTree(entries, { mode: "merged" });
    const keys = collectSubtreeEntryKeys(tree.roots[0]!);
    expect(keys).toHaveLength(2);
    pending = reconcilePendingToggle(
      targets,
      new Map(),
      keys.map((k) => ({ ...k, enabled: true })),
    );
    expect(projectToggles(entries, pending).changes).toEqual([
      { bookName: "主世界书", uid: 2, expectedName: "[DLC][玩法]条目B", enabled: true },
    ]);
  });

  it("never writes another row sharing a selected identifier, even when filtered out", () => {
    const first = makeEntry({ uid: 0, name: "甲" });
    const other = { ...first, bookName: "另一本" };
    const changes = new Map([first, other].map((row) => [worldbookEntryKey(row.bookName, row.uid), false]));
    expect(projectToggles([first, { ...first, name: "乙" }, other], changes).changes).toEqual([
      { bookName: other.bookName, uid: 0, expectedName: "甲", enabled: false },
    ]);
    const rule: RegexManagerSummary = {
      id: "a",
      scriptName: "甲",
      enabled: true,
      scope: "character",
      findRegex: "",
      source: [],
      destination: [],
    };
    const rules = [rule, { ...rule, scriptName: "乙" }, { ...rule, id: " " }, { ...rule, id: "b" }];
    expect(projectToggles(rules, new Map(rules.map((row) => [row.id, false]))).changes).toEqual([
      { id: "b", expectedName: "甲", enabled: false },
    ]);
  });

  it("detects newly broken indent children when disabling a parent entry", () => {
    const entries = [
      makeEntry({ uid: 1, name: "[本体][玩法]父级", enabled: true, order: 10, indentLevel: 0 }),
      makeEntry({ uid: 2, name: "[本体][玩法]子级", enabled: true, order: 20, indentLevel: 1 }),
    ];
    const pending = new Map([[worldbookEntryKey("主世界书", 1), false]]);
    const broken = findNewlyBrokenIndentWarnings(
      entries,
      findIndentAttachWarnings(projectToggles(entries, pending).rows),
    );
    expect(broken).toHaveLength(1);
    expect(broken[0]!.childUid).toBe(2);
    expect(broken[0]!.parentUid).toBe(1);
  });

  it("detects heuristic regex overlaps across character and global regexes", () => {
    const charRegexes: RegexManagerSummary[] = [
      {
        id: "c1",
        scriptName: "状态栏A",
        enabled: true,
        scope: "character",
        findRegex: "/<status_panel>[\\s\\S]*?<\\/status_panel>/g",
        source: ["ai_output"],
        destination: ["display"],
      },
      {
        id: "c2",
        scriptName: "状态栏B",
        enabled: true,
        scope: "character",
        findRegex: "/<status_panel>(.*?)<\\/status_panel>/gs",
        source: ["ai_output"],
        destination: ["display"],
        workshopProjectId: "p1",
      },
    ];
    const globalRegexes: RegexManagerSummary[] = [
      {
        id: "g1",
        scriptName: "全局状态栏",
        enabled: true,
        scope: "global",
        findRegex: "/<status_panel>[\\s\\S]*?<\\/status_panel>/g",
        source: ["ai_output"],
        destination: ["display"],
      },
    ];

    const conflicts = detectActiveRegexConflicts(charRegexes, globalRegexes);
    expect(conflicts.length).toBeGreaterThanOrEqual(2);
    expect(filterRegexSummaries(charRegexes, { search: "状态栏", status: "enabled", workshopOnly: true })).toHaveLength(
      1,
    );
  });

  it("suggests disabling the existing conflicting entry on reverse conflicts rather than the newly enabled entry", () => {
    const existingB = makeEntry({
      uid: 10,
      name: "[DLC][玩法]既有方案B",
      enabled: true,
      destinedMeta: {
        version: 1,
        relations: {
          dependencies: [],
          conflicts: [{ mode: "conflict", kind: "worldbook", target: "[新方案A]", reason: "与新方案A互斥" }],
        },
      },
    });
    const newlyEnabledA = makeEntry({
      uid: 20,
      name: "[DLC][玩法][新方案A]核心",
      enabled: false,
    });
    const entries = [existingB, newlyEnabledA];
    const pending = new Map([[worldbookEntryKey("主世界书", 20), true]]);
    const impact = evaluateWorldbookToggleImpact(entries, [{ bookName: "主世界书", uid: 20, enabled: true }]);
    const suggestions = buildWorldbookLinkedSuggestions(impact, [], uniqueToggleTargets(entries), pending);

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      bookName: "主世界书",
      uid: 10,
      name: "[DLC][玩法]既有方案B",
      enabled: false,
    });
  });

  it("keeps literal whitespace markers distinct even in a partial snapshot", () => {
    const names = ["港  岸", "港〔2个空格〕岸", "港〔原文·2个空格〕岸"];
    const labels = names.map(whitespaceLabels(names).display);
    expect(labels).toEqual(["港〔2个空格〕岸", "港〔原文·2个空格〕岸", "港〔原文·原文·2个空格〕岸"]);
    const mixed = ["〔空格〕 ", " 〔空格〕", "港〔2个空格〕南  岸", "港  南〔2个空格〕岸"];
    const all = [...names, ...mixed];
    const full = all.map(whitespaceLabels(all).display);
    expect(new Set(full).size).toBe(all.length);
    expect(all.map((name) => whitespaceLabels([name]).display(name))).toEqual(full);
  });

  it("distinguishes a saved book from its similarly named failed copy and searches by label or exact name", () => {
    const names = ["远洋 航线", "远洋  航线"];
    const labels = whitespaceLabels(names);
    for (const query of ["远洋  航线", "远洋〔2个空格〕航线"]) {
      expect(filterNamedOptions(names, query, labels.display)).toEqual(["远洋  航线"]);
    }
    const result = toggleSaveFeedback(
      {
        updated: [{ bookName: "远洋  航线", uid: 1, name: "归港信号", enabled: false }],
        skipped: [],
        failures: [{ bookName: "远洋 航线", reason: "写入失败" }],
        booksSaved: ["远洋  航线"],
      },
      undefined,
      labels,
    );
    expect(result.notice).toContain("远洋〔2个空格〕航线");
    expect(result.error?.message).toContain("「远洋 航线」写入失败");
    expect(result.error?.message).not.toContain("〔2个空格〕");
  });

  it("keeps the selected book identifiable in host read and save errors", () => {
    const bookName = "远洋〔2个空格〕航线";
    const label = "远洋〔原文·2个空格〕航线";
    const message = `世界书「${bookName}」中未找到条目（UID 12）`;
    expect(formatEntryReadError(message, bookName, 12)).toBe(`世界书「${label}」中未找到条目（UID 12）`);
    expect(formatEntryReadError(message, bookName, 13)).toBe(message);
    const reason = `无法读取世界书「${bookName}」的原生数据`;
    const feedback = toggleSaveFeedback(
      { updated: [], skipped: [], failures: [{ bookName, reason }], booksSaved: [] },
      undefined,
      whitespaceLabels([bookName]),
    );
    expect(feedback.error?.message).toContain(`无法读取世界书「${label}」的原生数据`);
    expect(feedback.error?.message).not.toContain(reason);
  });

  it("keeps the failed book and save reason alongside a later refresh error without reporting success", () => {
    const failure = { bookName: "书甲", reason: "无法核实存盘结果" };
    const refresh = { message: "读取失败", detail: "snapshot timeout" };
    const feedback = toggleSaveFeedback({ updated: [], skipped: [], failures: [failure], booksSaved: [] }, refresh);
    expect(feedback.notice).toBeNull();
    expect(feedback.error?.message).toContain("未能确认");
    expect(feedback.error?.message).toContain(failure.bookName);
    expect(feedback.error?.message).toContain(failure.reason);
    expect(feedback.error?.detail).toBe(refresh.detail);
  });

  it("reconciles local snapshot and prunes saved pending toggles immediately even if follow-up refresh fails", () => {
    const wbSnapshot: WorldbookManagerSnapshot = {
      books: [],
      entries: [
        makeEntry({ uid: 1, name: "条目1", enabled: true }),
        makeEntry({ uid: 2, name: "条目2", enabled: false }),
      ],
      failures: [],
      worldbooks: { primary: "主世界书", additional: [], chat: null, global: [], available: ["主世界书"] },
    };
    const wbPending = new Map([
      [worldbookEntryKey("主世界书", 1), false],
      [worldbookEntryKey("主世界书", 2), true],
    ]);
    const wbReconciled = settleToggles(wbSnapshot, wbPending, {
      booksSaved: [],
      failures: [],
      updated: [{ bookName: "主世界书", uid: 1, name: "条目1", enabled: false }],
      skipped: [],
    });
    expect(wbReconciled.invalid).toBe(true);
    expect(wbReconciled.nextPending.has(worldbookEntryKey("主世界书", 2))).toBe(true);
    expect(wbReconciled.nextSnapshot?.entries[0]?.enabled).toBe(false);
    expect(wbReconciled.nextSnapshot?.entries[1]?.enabled).toBe(false);

    const rxSnapshot: RegexManagerSnapshot = {
      character: "hero.png",
      characterRegexEnabled: true,
      characterRegexes: [
        {
          id: "r1",
          scriptName: "正则1",
          enabled: true,
          scope: "character",
          findRegex: "/a/g",
          source: [],
          destination: [],
        },
        {
          id: "r2",
          scriptName: "正则2",
          enabled: false,
          scope: "character",
          findRegex: "/b/g",
          source: [],
          destination: [],
        },
      ],
      globalRegexes: [],
      rewriteWarning: null,
    };
    const rxPending = new Map([
      ["r1", false],
      ["r2", true],
    ]);
    const rxReconciled = settleToggles(rxSnapshot, rxPending, {
      character: "hero.png",
      failures: [],
      updated: [{ id: "r1", scriptName: "正则1", enabled: false }],
      skipped: [{ id: "r2", expectedName: "正则2", reason: "已删除" }],
    });
    const mismatch = {
      character: "hero.png",
      updated: [{ id: "r1", scriptName: "同号改名", enabled: false }],
      skipped: [],
      failures: [],
    };
    expect(settleToggles(rxSnapshot, rxPending, mismatch).nextPending).toEqual(rxPending);
    expect(() => settleToggles(rxSnapshot, rxPending, { ...mismatch, character: "other.png" })).toThrow();
    expect(rxReconciled.nextPending.size).toBe(0);
    expect(rxReconciled.nextSnapshot?.characterRegexes[0]?.enabled).toBe(false);
  });

  it("preserves failed linked suggestions in pending across reconcile and post-save snapshot refresh", () => {
    const newEntry = makeEntry({
      bookName: "书A",
      uid: 1,
      name: "[工坊][DLC][玩法]新机制",
      enabled: false,
      destinedMeta: {
        version: 1,
        relations: {
          dependencies: [],
          conflicts: [{ mode: "override", kind: "worldbook", target: "[旧机制]", reason: "替代旧机制" }],
        },
      },
    });
    const oldEntry = makeEntry({
      bookName: "书B",
      uid: 2,
      name: "[DLC][玩法][旧机制]核心",
      enabled: true,
    });
    const entries = [newEntry, oldEntry];
    const snapshot: WorldbookManagerSnapshot = {
      books: [],
      entries,
      failures: [],
      worldbooks: { primary: "书A", additional: ["书B"], chat: null, global: [], available: ["书A", "书B"] },
    };

    const userPending = new Map([[worldbookEntryKey("书A", 1), true]]);
    const impact = evaluateWorldbookToggleImpact(entries, [{ bookName: "书A", uid: 1, enabled: true }]);
    const targets = uniqueToggleTargets(entries);
    const suggestions = buildWorldbookLinkedSuggestions(impact, [], targets, userPending);
    expect(suggestions).toHaveLength(1);

    const checked = new Set([suggestions[0]!.key]);
    const effectivePending = mergeWorldbookLinkedSuggestions(targets, userPending, suggestions, checked);
    expect(effectivePending.get(worldbookEntryKey("书A", 1))).toBe(true);
    expect(effectivePending.get(worldbookEntryKey("书B", 2))).toBe(false);

    // 书A succeeds, 书B fails: reconcile against effectivePending must retain 书B's linked suggestion.
    const reconciled = settleToggles(snapshot, effectivePending, {
      booksSaved: [],
      failures: [{ bookName: "书B", reason: "未核验" }],
      updated: [{ bookName: "书A", uid: 1, name: newEntry.name, enabled: true }],
      skipped: [],
    });
    expect(reconciled.nextPending.has(worldbookEntryKey("书A", 1))).toBe(false);
    expect(reconciled.nextPending.get(worldbookEntryKey("书B", 2))).toBe(false);

    // After follow-up snapshot refresh where 书A is enabled and 书B is still enabled, 书B stays pending.
    const refreshedEntries = [
      { ...newEntry, enabled: true },
      { ...oldEntry, enabled: true },
    ];
    const afterRefresh = reconcilePendingAfterSnapshotRefresh(entries, refreshedEntries, reconciled.nextPending);
    expect(afterRefresh.unverified).toBe(0);
    expect(Array.from(afterRefresh.pending.entries())).toEqual([[worldbookEntryKey("书B", 2), false]]);
  });

  it("never retargets a retry to a reused entry number after a partial save", () => {
    const entry = makeEntry({ workshopProjectId: "port", workshopVersionId: "1" });
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    const remaining = new Map([[key, false]]);
    const retry = (...entries: WorldbookManagerEntrySummary[]) =>
      reconcilePendingAfterSnapshotRefresh([entry], entries, remaining);
    for (const replacement of [
      { ...entry, name: "晨报" },
      { ...entry, workshopProjectId: "weather" },
      { ...entry, workshopProjectId: null },
      { ...entry, workshopVersionId: "2" },
    ]) {
      expect(retry(replacement)).toEqual({ pending: new Map(), unverified: 1 });
    }
    expect(retry().unverified).toBe(1);
    expect(retry(entry, entry).unverified).toBe(1);
    expect(retry({ ...entry, enabled: false })).toEqual({ pending: new Map(), unverified: 0 });
    expect(retry({ ...entry, order: 11 }).pending.get(key)).toBe(false);
  });

  it("precomputes parsed metadata, hidden counts, relation counts, and multi-core checks without rebuilding trees", () => {
    const entries = [
      makeEntry({
        uid: 1,
        name: "[本体][命定系统]核心A",
        enabled: true,
        destinedMeta: {
          version: 1,
          relations: {
            dependencies: [{ kind: "worldbook", target: "[前置]" }],
            conflicts: [],
          },
        },
      }),
      makeEntry({ uid: 2, name: "[工坊][命定系统]核心B", enabled: true }),
      makeEntry({ uid: 3, name: "[工坊]创意工坊项目注册表", isInternal: true }),
      makeEntry({ uid: 4, name: "[分割线]分隔符" }),
    ];
    const { parsedMap, relationCountMap, hidden, coreIndices } = worldbookEntryMetadata(entries);
    expect(hidden).toEqual({ internal: 1, control: 1 });
    expect(relationCountMap.get(worldbookEntryKey("主世界书", 1))).toBe(1);
    expect(findMultiCoreEntries(entries, coreIndices).map((e) => e.uid)).toEqual([1, 2]);
    expect(
      filterWorldbookEntries(
        entries,
        { search: "", origin: "all", status: "all", projectId: null, showInternalAndControl: false },
        parsedMap,
      ).map((e) => e.uid),
    ).toEqual([1, 2]);
  });
});

describe("installConflictHelper", () => {
  it("detects override hints on uninstall", () => {
    const preview: InstallPreview = {
      previewId: "p1",
      instanceId: "i1",
      action: "uninstall",
      instance: null,
      target: { worldbook: "主书", character: null },
      playerChanges: [],
      changes: [
        {
          kind: "worldbook",
          key: "k1",
          before: JSON.stringify({ comment: "[工坊][>原版抽卡]新抽卡", content: "hi" }),
          after: null,
        },
      ],
    };
    expect(hasOverrideRelationInPreview(preview)).toBe(true);

    // Also verifies destined_meta override detection via hasDestinedMetaOverride inside hasOverrideRelationInPreview.
    const yamlOverridePreview: InstallPreview = {
      ...preview,
      changes: [
        {
          kind: "worldbook",
          key: "k2",
          before: JSON.stringify({
            comment: "[工坊][DLC][玩法机制]新系统",
            content: [
              "<%#",
              "destined_meta:",
              "  version: 1",
              "  relations:",
              "    conflicts:",
              "      - mode: override",
              "        kind: worldbook",
              '        target: "[本体][旧系统]"',
              "%>",
            ].join("\n"),
          }),
          after: null,
        },
      ],
    };
    expect(hasOverrideRelationInPreview(yamlOverridePreview)).toBe(true);
  });

  it("ignores Workshop wrapper group names starting with '>' while still detecting real wrapped override prefixes", () => {
    const basePreview: InstallPreview = {
      previewId: "p2",
      instanceId: "i2",
      action: "uninstall",
      instance: null,
      target: { worldbook: "主书", character: null },
      playerChanges: [],
      changes: [],
    };

    const projectNamedWithAngleBracket: InstallPreview = {
      ...basePreview,
      changes: [
        {
          kind: "worldbook",
          key: "k3",
          before: JSON.stringify({
            comment: "[工坊][DLC][其他][>2.0重制版]世界观介绍",
            content: "普通设定内容",
          }),
          after: null,
        },
      ],
    };
    expect(hasOverrideRelationInPreview(projectNamedWithAngleBracket)).toBe(false);

    const wrappedRealOverride: InstallPreview = {
      ...basePreview,
      changes: [
        {
          kind: "worldbook",
          key: "k4",
          before: JSON.stringify({
            comment: "[工坊][DLC][其他][>2.0重制版][>旧战斗]新战斗",
            content: "替代旧战斗系统",
          }),
          after: null,
        },
      ],
    };
    expect(hasOverrideRelationInPreview(wrappedRealOverride)).toBe(true);
  });
});
