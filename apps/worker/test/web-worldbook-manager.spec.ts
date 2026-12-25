import type {
  InstallPreview,
  RegexManagerSnapshot,
  RegexManagerSummary,
  WorldbookManagerEntrySummary,
  WorldbookManagerSnapshot,
} from "@workshop/contracts";
import { detectConflicts } from "@workshop/domain/conflict-detection";
import { buildWorldbookTree, evaluateWorldbookToggleImpact } from "@workshop/domain/worldbook-tree";
import { describe, expect, it, vi } from "vitest";
import {
  applyConflictDisables,
  buildConflictDisablePayloads,
  buildInitialSelectedConflictIds,
  formatLegacyRequirementConflictHints,
  hasOverrideRelationInPreview,
  parseIncomingRegexes,
  parseIncomingWorldbookEntries,
} from "../web/src/features/installed/installConflictHelper";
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
  getWorldbookBindingRoles,
  mergeWorldbookLinkedSuggestions,
  reconcilePendingAfterSnapshotRefresh,
  reconcilePendingToggle,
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
    expect(getWorldbookBindingRoles("主书", bindings)).toEqual(["primary", "global"]);
    expect(getWorldbookBindingRoles("未绑定书", bindings)).toEqual(["available"]);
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
  it("parses incoming worldbook destined_meta and regex placement, runs detectConflicts, and selects only explicit auto-disable targets", () => {
    const incomingWbJson = JSON.stringify({
      entries: {
        "0": {
          comment: "[工坊][DLC][玩法机制][新抽卡]核心",
          content: [
            "<%#",
            "destined_meta:",
            "  version: 1",
            "  relations:",
            "    conflicts:",
            "      - mode: override",
            "        kind: worldbook",
            '        target: "[DLC][玩法机制][命运抽卡]"',
            '        reason: "新版抽卡将覆盖原版"',
            "%>",
            "正文内容",
          ].join("\n"),
          disable: false,
          key: ["抽卡"],
        },
        "1": {
          comment: "[工坊]创意工坊项目注册表",
          content: "<%# workshop_index: {} %>",
          disable: false,
        },
      },
    });
    const incomingRegexJson = JSON.stringify([
      {
        id: "in-rx",
        scriptName: "新状态栏美化",
        findRegex: "/<destiny_hud>[\\s\\S]*?<\\/destiny_hud>/g",
        placement: [2],
        markdownOnly: true,
        disabled: false,
      },
    ]);

    const parsedEntries = parseIncomingWorldbookEntries(incomingWbJson);
    expect(parsedEntries).toHaveLength(1);
    expect(parsedEntries[0]!.destinedMeta?.relations?.conflicts[0]?.mode).toBe("override");

    const parsedRegexes = parseIncomingRegexes(incomingRegexJson);
    expect(parsedRegexes).toHaveLength(1);
    expect(parsedRegexes[0]!.source).toEqual(["ai_output"]);
    expect(parsedRegexes[0]!.destination).toEqual(["display"]);

    const detected = detectConflicts({
      incomingProjectId: "new-proj",
      incomingWorldbookEntries: parsedEntries,
      incomingRegexes: parsedRegexes,
      hostWorldbookEntries: [{ bookName: "主书", uid: 10, name: "[DLC][玩法机制][命运抽卡]原版核心", enabled: true }],
      hostCharacterRegexes: [
        {
          id: "host-char-rx",
          scriptName: "旧状态栏美化",
          enabled: true,
          findRegex: "/<destiny_hud>(.*?)<\\/destiny_hud>/g",
          source: ["ai_output"],
          destination: ["display"],
        },
      ],
      hostGlobalRegexes: [
        {
          id: "host-global-rx",
          scriptName: "全局状态栏美化",
          enabled: true,
          findRegex: "/<destiny_hud>(.*?)<\\/destiny_hud>/g",
          source: ["ai_output"],
          destination: ["display"],
        },
      ],
    });

    const initialSelected = buildInitialSelectedConflictIds(detected.items);
    const wbHit = detected.items.find((i) => i.scope === "worldbook");
    const charHeuristicHit = detected.items.find((i) => i.scope === "character_regex");
    const globalHit = detected.items.find((i) => i.scope === "global_regex");

    expect(wbHit?.defaultChecked).toBe(true);
    expect(initialSelected.has(wbHit!.id)).toBe(true);
    expect(charHeuristicHit?.defaultChecked).toBe(false);
    expect(initialSelected.has(charHeuristicHit!.id)).toBe(false);
    expect(globalHit?.canAutoDisable).toBe(false);
    expect(initialSelected.has(globalHit!.id)).toBe(false);

    const payloads = buildConflictDisablePayloads(detected.items, initialSelected);
    expect(payloads.worldbookChanges).toEqual([
      {
        bookName: "主书",
        uid: 10,
        expectedName: "[DLC][玩法机制][命运抽卡]原版核心",
        enabled: false,
      },
    ]);
    expect(payloads.regexChanges).toEqual([]);
  });

  it("detects override hints on uninstall and formats legacy requirement conflict notices", () => {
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

    // Also verifies explicit parseSimpleDestinedMetaYaml parsing inside hasOverrideRelationInPreview.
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

    const hints = formatLegacyRequirementConflictHints({
      conflicts: [
        {
          mode: "override",
          target: { kind: "original-entry", entryKind: "worldbook", key: "[原版抽卡]", name: "原版抽卡系统" },
        },
      ],
    });
    expect(hints).toEqual(["与本体世界书条目「原版抽卡系统」将覆盖替代"]);
  });

  it("executes post-confirm disables without throwing on partial failures", async () => {
    const bridge = {
      toggleWorldbooks: vi.fn().mockResolvedValue({
        updated: [{ bookName: "主书", uid: 1, name: "旧条目", enabled: false }],
        skipped: [{ bookName: "主书", uid: 2, expectedName: "已改名条目", reason: "名称不匹配" }],
        failures: [],
        booksSaved: ["主书"],
      }),
      toggleCharacterRegexes: vi.fn().mockRejectedValue(new Error("角色已切换")),
    };

    const summary = await applyConflictDisables({
      bridge,
      worldbookChanges: [
        { bookName: "主书", uid: 1, expectedName: "旧条目", enabled: false },
        { bookName: "主书", uid: 2, expectedName: "已改名条目", enabled: false },
      ],
      regexChanges: [{ id: "r1", expectedName: "旧正则", enabled: false }],
      expectedCharacter: "主角卡",
    });

    expect(summary.disabledCount).toBe(1);
    expect(summary.failedItems).toHaveLength(2);
    expect(summary.failedItems[0]!.label).toContain("已改名条目");
    expect(summary.failedItems[1]!.reason).toContain("角色已切换");

    // Missing snapshot character skips regex toggle cleanly without guessing display name.
    const missingCharBridge = {
      toggleWorldbooks: vi.fn(),
      toggleCharacterRegexes: vi.fn(),
    };
    const missingCharSummary = await applyConflictDisables({
      bridge: missingCharBridge,
      worldbookChanges: [],
      regexChanges: [{ id: "r1", expectedName: "旧正则", enabled: false }],
      expectedCharacter: null,
    });
    expect(missingCharBridge.toggleCharacterRegexes).not.toHaveBeenCalled();
    expect(missingCharSummary.disabledCount).toBe(0);
    expect(missingCharSummary.failedItems).toHaveLength(1);
    expect(missingCharSummary.failedItems[0]!.reason).toContain("未识别到角色卡");
  });
});
