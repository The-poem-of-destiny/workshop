import type {
  InstallPreview,
  RegexManagerSnapshot,
  RegexManagerSummary,
  WorldbookManagerEntrySummary,
  WorldbookManagerSnapshot,
} from "@workshop/contracts";
import { resolveEffectiveWorldbookRoles } from "@workshop/domain";
import { buildWorldbookTree, evaluateWorldbookToggleImpact } from "@workshop/domain/worldbook-tree";
import { describe, expect, it } from "vitest";
import { hasOverrideRelationInPreview } from "../web/src/features/installed/installConflictHelper";
import type { InstalledItem } from "../web/src/features/installed/installedStats";
import { resolveEffectiveWorldbooks } from "../web/src/features/installed/scanScope";
import {
  applyPendingWorldbookToggles,
  applyRegexToggleResultToLocalState,
  applyWorldbookToggleResultToLocalState,
  buildParsedWorldbookEntryMap,
  buildWorldbookLinkedSuggestions,
  buildWorldbookRelationCountMap,
  buildWorldbookTogglePayload,
  collectSubtreeEntryKeys,
  countHiddenWorldbookEntries,
  detectActiveRegexConflicts,
  filterRegexSummaries,
  filterWorldbookEntries,
  findMultiCoreEntriesFromParsed,
  findNewlyBrokenIndentWarnings,
  matchWorldbookTokenEstimates,
  mergeWorldbookLinkedSuggestions,
  reconcilePendingAfterSnapshotRefresh,
  reconcilePendingToggle,
  toggleSaveFeedback,
  worldbookEntryKey,
} from "../web/src/features/worldbook-manager/worldbookManagerModel";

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
  it("resolves effective worldbooks and binding roles including global", () => {
    const bindings = {
      primary: "主书",
      additional: ["附加书"],
      chat: "聊天书",
      global: ["全局书", "主书"],
      available: ["主书", "附加书", "聊天书", "全局书", "未绑定书"],
    };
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

  it("retains a matched annotation across toggles, but never assigns it to a stale or ambiguous copy", () => {
    const identity = { workshopProjectId: "p", workshopVersionId: "v1", workshopEntryKey: "k", contentHash: "a" };
    const entry = makeEntry({ ...identity, isPureDynamic: true, tokenEstimate: 0 });
    const token = {
      entryKey: "k",
      contentHash: "a",
      contentMatches: true,
      enabled: true,
      staticTokens: 0,
      isPureDynamic: true,
    };
    const item: InstalledItem = {
      failed: false,
      project: null,
      instance: {
        instanceId: "i",
        projectId: "p",
        version: "v1",
        location: { worldbook: entry.bookName, character: null },
        source: "native",
        state: "localChanged",
        entryCount: 1,
        regexCount: 0,
        startCount: 0,
        tokenEntries: [token],
      },
      authorTokenEstimate: { schemaVersion: 1, entries: { k: { constant: { min: 200, max: 300 } } } },
      aiTokenEstimate: { schemaVersion: 1, entries: { k: { peak: { min: 400, max: 500 } } } },
    };
    const tree = (entries: WorldbookManagerEntrySummary[], pending = new Map<string, boolean>()) =>
      buildWorldbookTree(applyPendingWorldbookToggles(matchWorldbookTokenEstimates(entries, [item]), pending), {
        mode: "merged",
      });
    expect(tree([entry]).stats.normalTokens).toEqual({ min: 200, max: 300, dynamic: false });
    const off = tree([entry], new Map([[worldbookEntryKey(entry.bookName, entry.uid), false]]));
    expect(off.stats.normalTokens.max).toBe(0);
    expect(off.roots[0]?.stats.peakTokens).toMatchObject({ min: 400, max: 500 });
    for (const copy of [
      [{ ...entry, workshopVersionId: "v2" }],
      [{ ...entry, contentHash: "edited" }],
      [{ ...entry, workshopEntryKey: undefined }],
      [entry, { ...entry, uid: 2 }],
    ]) {
      const { normalTokens, peakTokens } = tree(copy).stats;
      expect(normalTokens).toEqual({ min: 0, max: 0, dynamic: true });
      expect(peakTokens).toEqual(normalTokens);
    }
    token.contentMatches = false;
    expect(tree([entry]).stats).toMatchObject({ annotatedEntries: 0, aiEntries: 0 });
  });

  it("reconciles pending toggle drafts back to clean state and collects subtree toggles", () => {
    const entries = [
      makeEntry({ uid: 1, name: "[DLC][玩法]条目A", enabled: true }),
      makeEntry({ uid: 2, name: "[DLC][玩法]条目B", enabled: false }),
    ];
    let pending = reconcilePendingToggle(entries, new Map(), [{ bookName: "主世界书", uid: 1, enabled: false }]);
    expect(pending.size).toBe(1);
    expect(applyPendingWorldbookToggles(entries, pending)[0]!.enabled).toBe(false);

    // Toggling back to original removes pending entry.
    pending = reconcilePendingToggle(entries, pending, [{ bookName: "主世界书", uid: 1, enabled: true }]);
    expect(pending.size).toBe(0);

    // Subtree batch toggle
    const tree = buildWorldbookTree(entries, { mode: "merged" });
    const keys = collectSubtreeEntryKeys(tree.roots[0]!);
    expect(keys).toHaveLength(2);
    pending = reconcilePendingToggle(
      entries,
      new Map(),
      keys.map((k) => ({ ...k, enabled: true })),
    );
    expect(buildWorldbookTogglePayload(entries, pending)).toEqual([
      { bookName: "主世界书", uid: 2, expectedName: "[DLC][玩法]条目B", enabled: true },
    ]);
  });

  it("detects newly broken indent children when disabling a parent entry", () => {
    const entries = [
      makeEntry({ uid: 1, name: "[本体][玩法]父级", enabled: true, order: 10, indentLevel: 0 }),
      makeEntry({ uid: 2, name: "[本体][玩法]子级", enabled: true, order: 20, indentLevel: 1 }),
    ];
    const pending = new Map([[worldbookEntryKey("主世界书", 1), false]]);
    const broken = findNewlyBrokenIndentWarnings(entries, pending);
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
    expect(
      filterRegexSummaries(charRegexes, { search: "状态栏", status: "enabled", workshopOnly: true, projectId: null }),
    ).toHaveLength(1);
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
    const suggestions = buildWorldbookLinkedSuggestions(impact, [], entries, pending);

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      bookName: "主世界书",
      uid: 10,
      name: "[DLC][玩法]既有方案B",
      enabled: false,
    });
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
    const wbReconciled = applyWorldbookToggleResultToLocalState(wbSnapshot, wbPending, {
      updated: [{ bookName: "主世界书", uid: 1, name: "条目1", enabled: false }],
      skipped: [],
    });
    expect(wbReconciled.nextPending.has(worldbookEntryKey("主世界书", 1))).toBe(false);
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
    const rxReconciled = applyRegexToggleResultToLocalState(rxSnapshot, rxPending, {
      updated: [{ id: "r1", scriptName: "正则1", enabled: false }],
      skipped: [{ id: "r2", expectedName: "正则2", reason: "已删除" }],
    });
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
    const suggestions = buildWorldbookLinkedSuggestions(impact, [], entries, userPending);
    expect(suggestions).toHaveLength(1);

    const checked = new Set([suggestions[0]!.key]);
    const effectivePending = mergeWorldbookLinkedSuggestions(entries, userPending, suggestions, checked);
    expect(effectivePending.get(worldbookEntryKey("书A", 1))).toBe(true);
    expect(effectivePending.get(worldbookEntryKey("书B", 2))).toBe(false);

    // 书A succeeds, 书B fails: reconcile against effectivePending must retain 书B's linked suggestion.
    const reconciled = applyWorldbookToggleResultToLocalState(snapshot, effectivePending, {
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
    const afterRefresh = reconcilePendingAfterSnapshotRefresh(refreshedEntries, reconciled.nextPending);
    expect(Array.from(afterRefresh.entries())).toEqual([[worldbookEntryKey("书B", 2), false]]);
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
    const parsedMap = buildParsedWorldbookEntryMap(entries);
    expect(countHiddenWorldbookEntries(entries, parsedMap)).toEqual({ internal: 1, control: 1 });
    expect(buildWorldbookRelationCountMap(entries).get(worldbookEntryKey("主世界书", 1))).toBe(1);
    expect(findMultiCoreEntriesFromParsed(entries, parsedMap).map((e) => e.uid)).toEqual([1, 2]);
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
    expect(hasOverrideRelationInPreview(preview, null)).toBe(true);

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
    expect(hasOverrideRelationInPreview(yamlOverridePreview, null)).toBe(true);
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
    expect(hasOverrideRelationInPreview(projectNamedWithAngleBracket, null)).toBe(false);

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
    expect(hasOverrideRelationInPreview(wrappedRealOverride, null)).toBe(true);
  });
});
