import { describe, expect, it } from "vitest";
import {
  buildWorldbookTree,
  evaluateWorldbookToggleImpact,
  findIndentAttachWarnings,
  findMultiCoreEntries,
  parseWorldbookEntrySegments,
  type WorldbookTreeEntryInput,
} from "../src/worldbook-tree.js";

function makeEntry(overrides: Partial<WorldbookTreeEntryInput> & { name: string }): WorldbookTreeEntryInput {
  return {
    bookName: "命定之诗",
    uid: 1,
    enabled: true,
    strategyType: "selective",
    keys: [],
    secondaryKeys: [],
    positionType: "before_character_definition",
    order: 100,
    tokenEstimate: 100,
    ...overrides,
  };
}

describe("worldbook-tree parsing, multi-book tree building and diagnostics", () => {
  it("parses real-world 2-7 level names, slash categories, relation tags, control entries, cores and custom entries", () => {
    const deep = parseWorldbookEntrySegments(
      "[本体][势力][兽族联盟][鼠族王国][风信子城][主城区][圣录城区]圣录城区(快乐柠萌茶)",
    );
    expect(deep.originKind).toBe("base");
    expect(deep.segments).toEqual(["本体", "势力", "兽族联盟", "鼠族王国", "风信子城", "主城区", "圣录城区"]);
    expect(deep.displayName).toBe("圣录城区(快乐柠萌茶)");
    expect(deep.isControlEntry).toBe(false);
    expect(deep.isProtectedCore).toBe(false);

    const slashDlc = parseWorldbookEntrySegments(
      "[DLC][世界与事件/地区势力][克苏鲁扩展][食尸鬼势力]食尸鬼势力(风见幽冷)",
    );
    expect(slashDlc.originKind).toBe("builtin_dlc");
    expect(slashDlc.segments).toEqual(["DLC", "世界与事件", "地区势力", "克苏鲁扩展", "食尸鬼势力"]);

    const withRelation = parseWorldbookEntrySegments("[DLC][玩法机制][命运抽卡][!命运抽卡阿比核心]命运抽卡(作者十七)");
    expect(withRelation.segments).toEqual(["DLC", "玩法机制", "命运抽卡"]);
    expect(withRelation.legacyRelations.conflicts).toHaveLength(1);

    const divider = parseWorldbookEntrySegments("[本体][势力][诺斯加德联盟][分割线]重要家族与集团");
    expect(divider.isControlEntry).toBe(true);
    expect(divider.segments).toEqual(["本体", "势力", "诺斯加德联盟"]);

    const boundaryStart = parseWorldbookEntrySegments(
      "[本体][额外设定][非专用预设需开启的条目]➡️非专用预设需开启的条目起",
    );
    expect(boundaryStart.isControlEntry).toBe(true);

    const protectedVar = parseWorldbookEntrySegments("[本体][变量][InitVar]世界初始设定");
    expect(protectedVar.isProtectedCore).toBe(true);

    const protectedWorld = parseWorldbookEntrySegments("[本体][世界设定]世界规则");
    expect(protectedWorld.isProtectedCore).toBe(true);

    const coreControl = parseWorldbookEntrySegments("[本体][命定系统]➡️系统开始");
    expect(coreControl.isControlEntry).toBe(true);
    expect(coreControl.isCoreSystem).toBe(false);

    const coreActive = parseWorldbookEntrySegments("[本体][命定系统]小夜莺核心(fishfish)");
    expect(coreActive.isCoreSystem).toBe(true);

    const wsEntry = parseWorldbookEntrySegments("[工坊][DLC][角色][角色页][角色页][<港口]简介", {
      workshopProjectId: "proj-1",
    });
    expect(wsEntry.originKind).toBe("workshop");
    expect(wsEntry.segments).toEqual(["工坊", "DLC", "角色", "角色页"]);
    expect(wsEntry.legacyRelations.dependencies).toMatchObject([{ target: "[港口]" }]);

    const custom = parseWorldbookEntrySegments("玩家随手写的普通条目");
    expect(custom.originKind).toBe("custom");
    expect(custom.segments).toEqual([]);
    expect(custom.displayName).toBe("玩家随手写的普通条目");
  });

  it("builds merged and per_book trees with accurate token stats, filtering, and ungrouped fallback", () => {
    const entries: WorldbookTreeEntryInput[] = [
      makeEntry({
        bookName: "命定之诗",
        uid: 1,
        name: "[DLC][世界与事件/地区势力][克苏鲁扩展]概览",
        enabled: true,
        strategyType: "constant",
        tokenEstimate: 300,
        tokenOverride: { constant: { min: 320, max: 400 }, peak: { min: 480, max: 500 } },
      }),
      makeEntry({
        bookName: "额外扩展书",
        uid: 2,
        name: "[DLC][世界与事件/地区势力][克苏鲁扩展]补充条目",
        enabled: true,
        strategyType: "selective",
        tokenEstimate: 200,
      }),
      makeEntry({
        bookName: "额外扩展书",
        uid: 3,
        name: "无前缀自定义条目",
        enabled: false,
        strategyType: "constant",
        tokenEstimate: 50,
        tokenOverride: { peak: { min: 30, max: 80 } },
      }),
      makeEntry({
        bookName: "命定之诗",
        uid: 4,
        name: "[本体][势力]➡️势力开始",
        enabled: false,
        tokenEstimate: 10,
      }),
      makeEntry({
        bookName: "命定之诗",
        uid: 5,
        name: "[工坊]创意工坊项目注册表",
        enabled: false,
        tokenEstimate: 80,
        isInternal: true,
      }),
    ];

    const merged = buildWorldbookTree(entries, { mode: "merged", hideInternal: true, hideControl: true });
    expect(merged.hiddenInternalCount).toBe(1);
    expect(merged.hiddenControlCount).toBe(1);
    expect(merged.stats).toEqual({
      totalEntries: 3,
      enabledEntries: 2,
      annotatedEntries: 2,
      aiEntries: 0,
      constantTokens: { min: 320, max: 400, dynamic: false },
      conditionalTokens: { min: 200, max: 200, dynamic: false },
      disabledTokens: { min: 30, max: 80, dynamic: false },
      normalTokens: { min: 520, max: 600, dynamic: false },
      peakTokens: { min: 710, max: 780, dynamic: false },
      books: ["命定之诗", "额外扩展书"],
    });
    expect(merged.roots.map((n) => n.label)).toEqual(["DLC", "未分组"]);
    const dlcRoot = merged.roots[0]!;
    expect(dlcRoot.stats.books).toEqual(["命定之诗", "额外扩展书"]);
    expect(dlcRoot.children[0]?.label).toBe("世界与事件");
    expect(dlcRoot.children[0]?.children[0]?.label).toBe("地区势力");
    expect(dlcRoot.children[0]?.children[0]?.children[0]?.entries).toHaveLength(2);

    const perBook = buildWorldbookTree(entries, { mode: "per_book", hideInternal: true, hideControl: true });
    expect(perBook.roots.map((n) => n.label)).toEqual(["命定之诗", "额外扩展书"]);
    expect(perBook.roots[0]?.bookName).toBe("命定之诗");
    expect(perBook.roots[1]?.stats.disabledTokens).toMatchObject({ min: 30, max: 80 });
  });

  it("detects multi-core conflicts and indented child entries attached to disabled parents", () => {
    const singleCore = findMultiCoreEntries([
      makeEntry({ uid: 1, name: "[本体][命定系统]➡️系统开始", enabled: true }),
      makeEntry({ uid: 2, name: "[本体][命定系统]小夜莺核心(fishfish)", enabled: true }),
      makeEntry({ uid: 3, name: "[本体][命定系统]阿米娅核心(秋天的咸鱼)", enabled: false }),
    ]);
    expect(singleCore).toEqual([]);

    const dualCore = findMultiCoreEntries([
      makeEntry({ uid: 2, name: "[本体][命定系统]小夜莺核心(fishfish)", enabled: true }),
      makeEntry({ uid: 3, name: "[本体][命定系统]阿米娅核心(秋天的咸鱼)", enabled: true }),
    ]);
    expect(dualCore.map((e) => e.uid)).toEqual([2, 3]);

    const indentWarnings = findIndentAttachWarnings([
      // Control marker before enabled child should not trigger a false warning
      makeEntry({ bookName: "书A", uid: 1, name: "[本体][势力]➡️势力开始", enabled: false, order: 10, indentLevel: 0 }),
      // Disabled parent (order 20) with enabled indented child (order 30) -> warning
      makeEntry({ bookName: "书A", uid: 2, name: "[DLC][角色][A]主条目", enabled: false, order: 20, indentLevel: 0 }),
      makeEntry({ bookName: "书A", uid: 3, name: "[DLC][角色][A]子条目", enabled: true, order: 30, indentLevel: 1 }),
      // Different positionType should not inherit disabled parent from before_character_definition
      makeEntry({
        bookName: "书A",
        uid: 4,
        name: "[DLC][角色][B]独立深度子条目",
        enabled: true,
        positionType: "at_depth",
        role: "system",
        depth: 4,
        order: 35,
        indentLevel: 1,
      }),
      // at_depth disabled parent at depth=4, role=system
      makeEntry({
        bookName: "书A",
        uid: 5,
        name: "[DLC][角色][C]深度4主条目",
        enabled: false,
        positionType: "at_depth",
        role: "system",
        depth: 4,
        order: 40,
        indentLevel: 0,
      }),
      // Different depth (depth=2) should NOT attach to depth=4 disabled parent
      makeEntry({
        bookName: "书A",
        uid: 6,
        name: "[DLC][角色][C]深度2子条目",
        enabled: true,
        positionType: "at_depth",
        role: "system",
        depth: 2,
        order: 45,
        indentLevel: 1,
      }),
      // Different role (role=user) should NOT attach to role=system disabled parent
      makeEntry({
        bookName: "书A",
        uid: 7,
        name: "[DLC][角色][C]用户角色子条目",
        enabled: true,
        positionType: "at_depth",
        role: "user",
        depth: 4,
        order: 46,
        indentLevel: 1,
      }),
      // Same depth=4 and role=system SHOULD attach to disabled parent uid 5
      makeEntry({
        bookName: "书A",
        uid: 8,
        name: "[DLC][角色][C]同深度同角色子条目",
        enabled: true,
        positionType: "at_depth",
        role: "system",
        depth: 4,
        order: 50,
        indentLevel: 1,
      }),
    ]);
    expect(indentWarnings).toEqual([
      {
        bookName: "书A",
        positionType: "before_character_definition",
        childUid: 3,
        childName: "[DLC][角色][A]子条目",
        childIndentLevel: 1,
        parentUid: 2,
        parentName: "[DLC][角色][A]主条目",
        parentIndentLevel: 0,
      },
      {
        bookName: "书A",
        positionType: "at_depth",
        childUid: 8,
        childName: "[DLC][角色][C]同深度同角色子条目",
        childIndentLevel: 1,
        parentUid: 5,
        parentName: "[DLC][角色][C]深度4主条目",
        parentIndentLevel: 0,
      },
    ]);
  });

  it("evaluates toggle impact for protected cores, multi-core activation, conflicts and dependencies", () => {
    const entries: WorldbookTreeEntryInput[] = [
      makeEntry({ uid: 1, name: "[本体][变量]variables", enabled: true }),
      makeEntry({ uid: 2, name: "[本体][命定系统]小夜莺核心(fishfish)", enabled: true }),
      makeEntry({ uid: 3, name: "[本体][命定系统]阿米娅核心(秋天的咸鱼)", enabled: false }),
      makeEntry({ uid: 4, name: "[DLC][玩法机制][命运抽卡][!命运抽卡阿比核心]命运抽卡", enabled: true }),
      makeEntry({
        uid: 5,
        name: "[DLC][玩法机制][命运抽卡阿比核心]命运抽卡阿比核心",
        enabled: false,
        destinedMeta: {
          version: 1,
          relations: {
            dependencies: [],
            conflicts: [{ mode: "conflict", kind: "worldbook", target: "[命运抽卡]", reason: "同属抽卡系统" }],
          },
        },
      }),
      makeEntry({ uid: 6, name: "[DLC][世界与事件/种族生态][种族-东方龙裔]东方龙裔", enabled: true }),
      makeEntry({ uid: 7, name: "[DLC][角色][傲雪][<种族-东方龙裔]龙娘傲雪", enabled: true }),
      makeEntry({ uid: 8, name: "[DLC][角色][索尔希艾拉][<种族-羽民]索尔希艾拉", enabled: false }),
    ];

    const impact = evaluateWorldbookToggleImpact(entries, [
      { bookName: "命定之诗", uid: 1, enabled: false }, // disabling protected core
      { bookName: "命定之诗", uid: 3, enabled: true }, // enabling second core
      { bookName: "命定之诗", uid: 5, enabled: true }, // conflicts with uid 4
      { bookName: "命定之诗", uid: 6, enabled: false }, // breaks dependent uid 7
      { bookName: "命定之诗", uid: 8, enabled: true }, // missing dependency [种族-羽民]
    ]);

    expect(impact.protectedCoreDisabled.map((e) => e.uid)).toEqual([1]);
    expect(impact.multiCoreEnabled.map((e) => e.uid)).toEqual([2, 3]);
    expect(impact.notices.map((n) => n.kind)).toEqual(["conflict", "missing_dependency", "broken_dependent"]);
    expect(impact.notices[0]?.source).toBe("destined_meta");
    expect(impact.notices[0]?.reason).toBe("同属抽卡系统");
    expect(impact.notices[1]?.targetSpec).toBe("[种族-羽民]");
    expect(impact.notices[2]?.sourceEntry.uid).toBe(7);
    expect(impact.notices[2]?.targetEntry?.uid).toBe(6);
  });
});
