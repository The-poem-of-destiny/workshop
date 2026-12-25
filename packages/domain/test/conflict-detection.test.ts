import { describe, expect, it } from "vitest";
import { detectConflicts } from "../src/conflict-detection.js";

describe("conflict-detection unified pure engine", () => {
  it("marks defaultChecked only for explicit conflicts/overrides on enabled worldbook or character regex, never global regex", () => {
    const result = detectConflicts({
      incomingProjectId: "proj-new",
      incomingWorldbookEntries: [
        {
          name: "[工坊][DLC][玩法机制][新抽卡]主条目",
          destinedMeta: {
            version: 1,
            relations: {
              dependencies: [],
              conflicts: [
                { mode: "override", kind: "worldbook", target: "[命运抽卡]", reason: "新版抽卡替代原版" },
                { mode: "conflict", kind: "regex", target: "状态栏美化", reason: "与旧状态栏冲突" },
              ],
            },
          },
        },
      ],
      hostWorldbookEntries: [
        {
          bookName: "命定之诗",
          uid: 10,
          name: "[DLC][玩法机制][命运抽卡]命运抽卡",
          enabled: true,
        },
        {
          bookName: "命定之诗",
          uid: 11,
          name: "[DLC][玩法机制][命运抽卡]已关闭的旧条目",
          enabled: false,
        },
        // Own entries during update should be excluded from self-conflict
        {
          bookName: "命定之诗",
          uid: 12,
          name: "[DLC][玩法机制][命运抽卡]自身旧版本条目",
          enabled: true,
          workshopProjectId: "proj-new",
        },
      ],
      hostCharacterRegexes: [{ id: "char-rx-1", scriptName: "状态栏美化", enabled: true, findRegex: "/<status>/g" }],
      hostGlobalRegexes: [{ id: "global-rx-1", scriptName: "状态栏美化", enabled: true, findRegex: "/<status>/g" }],
    });

    const wbEnabled = result.items.find((i) => i.uid === 10);
    const wbDisabled = result.items.find((i) => i.uid === 11);
    const wbSelf = result.items.find((i) => i.uid === 12);
    const charRx = result.items.find((i) => i.regexId === "char-rx-1");
    const globalRx = result.items.find((i) => i.regexId === "global-rx-1");

    expect(wbSelf).toBeUndefined();
    expect(wbEnabled).toMatchObject({
      source: "destined_meta",
      mode: "override",
      defaultChecked: true,
      canAutoDisable: true,
    });
    expect(wbDisabled).toMatchObject({
      source: "destined_meta",
      mode: "override",
      defaultChecked: false,
      canAutoDisable: false,
    });
    expect(charRx).toMatchObject({
      source: "destined_meta",
      mode: "conflict",
      scope: "character_regex",
      defaultChecked: true,
      canAutoDisable: true,
    });
    expect(globalRx).toMatchObject({
      source: "destined_meta",
      mode: "conflict",
      scope: "global_regex",
      defaultChecked: false,
      canAutoDisable: false,
    });
  });

  it("detects heuristic regex conflicts by normalized findRegex or overlapping XML tags and source/destination", () => {
    const result = detectConflicts({
      incomingRegexes: [
        {
          scriptName: "新状态栏渲染",
          findRegex: "/<StatusPlaceHolderImpl\\/>/g",
          source: ["ai_output"],
          destination: ["display"],
        },
        {
          scriptName: "自定义更新脚本",
          findRegex: "/<updatevariable>([\\s\\S]*?)<\\/updatevariable>/gi",
          source: ["ai_output"],
          destination: ["prompt"],
        },
        {
          scriptName: "普通HTML排版",
          findRegex: "/<div>(.*?)<\\/div>/g",
          source: ["ai_output"],
          destination: ["display"],
        },
      ],
      hostCharacterRegexes: [
        {
          id: "rx-same-pattern",
          scriptName: "旧状态栏",
          enabled: true,
          findRegex: "<StatusPlaceHolderImpl\\/>",
          source: ["ai_output"],
          destination: ["display"],
        },
        {
          id: "rx-same-tag",
          scriptName: "另一套变量更新",
          enabled: true,
          findRegex: "/<UpdateVariable>.*?<\\/UpdateVariable>/g",
          source: ["ai_output"],
          destination: ["prompt", "display"],
        },
        {
          id: "rx-disjoint-dest",
          scriptName: "仅显示层变量美化",
          enabled: true,
          findRegex: "/<updatevariable>.*?<\\/updatevariable>/g",
          source: ["ai_output"],
          destination: ["display"],
        },
        {
          id: "rx-disabled",
          scriptName: "已关闭状态栏",
          enabled: false,
          findRegex: "/<StatusPlaceHolderImpl\\/>/g",
          source: ["ai_output"],
          destination: ["display"],
        },
        {
          id: "rx-generic-div",
          scriptName: "无关卡片排版",
          enabled: true,
          findRegex: '/<div class="card">(.*?)<\\/div>/g',
          source: ["ai_output"],
          destination: ["display"],
        },
      ],
      hostGlobalRegexes: [
        {
          id: "global-rx-status",
          scriptName: "全局状态栏",
          enabled: true,
          findRegex: "/<StatusPlaceHolderImpl\\/>/gi",
          source: ["ai_output"],
          destination: ["display"],
        },
      ],
    });

    const hitIds = result.items.map((i) => i.regexId).sort();
    expect(hitIds).toEqual(["global-rx-status", "rx-same-pattern", "rx-same-tag"]);
    for (const item of result.items) {
      expect(item.source).toBe("heuristic");
      expect(item.mode).toBe("heuristic");
      expect(item.defaultChecked).toBe(false);
    }
    expect(result.items.find((i) => i.regexId === "rx-same-pattern")?.canAutoDisable).toBe(true);
    expect(result.items.find((i) => i.regexId === "global-rx-status")?.canAutoDisable).toBe(false);
  });

  it("deduplicates overlapping conflict declarations by source priority", () => {
    const result = detectConflicts({
      incomingProjectId: "proj-incoming",
      incomingWorldbookEntries: [
        {
          name: "[工坊][DLC][玩法机制][新系统][!命运抽卡]新系统",
          destinedMeta: {
            version: 1,
            relations: {
              dependencies: [],
              conflicts: [{ mode: "override", kind: "worldbook", target: "[命运抽卡]", reason: "Meta 精准说明" }],
            },
          },
        },
      ],
      requirements: {
        conflicts: [
          {
            mode: "conflict",
            target: { kind: "original-entry", entryKind: "worldbook", key: "[DLC][玩法机制][命运抽卡]" },
          },
        ],
      },
      hostWorldbookEntries: [
        {
          bookName: "命定之诗",
          uid: 42,
          name: "[DLC][玩法机制][命运抽卡]命运抽卡",
          enabled: true,
        },
      ],
    });

    // Entry uid 42 matched by destined_meta, requirements, and legacy_title -> deduplicated to destined_meta
    const wbHits = result.items.filter((i) => i.uid === 42);
    expect(wbHits).toHaveLength(1);
    expect(wbHits[0]).toMatchObject({
      source: "destined_meta",
      mode: "override",
      reason: "Meta 精准说明",
      defaultChecked: true,
    });
  });
});
