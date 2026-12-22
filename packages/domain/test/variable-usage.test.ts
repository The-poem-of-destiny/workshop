import { describe, expect, it } from "vitest";
import {
  classifyVariableWriteRisk,
  hasInvalidVariableWildcard,
  isEventSignalBusPath,
  MAX_VARIABLE_USAGE_ENTRIES,
  mergeExtractedVariableUsage,
  normalizeVariablePath,
  summarizeVariableUsage,
  syncExtractedVariableUsage,
  type VariableUsage,
} from "../src/variable-usage.js";

describe("variable-usage domain helpers", () => {
  it("preserves bracket-quoted segments containing dots in normalizeVariablePath", () => {
    expect(normalizeVariablePath('foo["bar.baz"]', "message")).toBe('foo["bar.baz"]');
    expect(normalizeVariablePath("stat_data.事件['a.b'].阶段", "stat_data")).toBe('事件["a.b"].阶段');
    expect(normalizeVariablePath("stat_data.*", "stat_data")).toBe("*");
    expect(normalizeVariablePath("stat_data.关系列表.*._隐藏", "stat_data")).toBe("关系列表.*._隐藏");
  });

  it("validates single-segment wildcard syntax and rejects partial or globstar wildcards", () => {
    expect(hasInvalidVariableWildcard("*", "stat_data")).toBe(false);
    expect(hasInvalidVariableWildcard("关系列表.*.好感度", "stat_data")).toBe(false);
    expect(hasInvalidVariableWildcard("主角.背包.*.数量", "stat_data")).toBe(false);
    expect(hasInvalidVariableWildcard("事件.星陨.*", "stat_data")).toBe(false);
    expect(hasInvalidVariableWildcard("**", "stat_data")).toBe(true);
    expect(hasInvalidVariableWildcard("事件.**", "stat_data")).toBe(true);
    expect(hasInvalidVariableWildcard("主角.背*", "stat_data")).toBe(true);
    expect(hasInvalidVariableWildcard("关系列表.艾*亚.好感度", "stat_data")).toBe(true);
  });

  it("classifies 4-tier variable write risk accurately across core schema paths", () => {
    const risk = (path: string, extra: Partial<VariableUsage["entries"][number]> = {}) =>
      classifyVariableWriteRisk({ scope: "stat_data", path, access: "write", ...extra });

    // Red: root, 6 core object domains (NOT 命运点数), and 主角.*
    expect(risk("*")).toEqual({ tier: "red", kind: "root" });
    expect(risk("*.好感度")).toEqual({ tier: "red", kind: "root" });
    expect(classifyVariableWriteRisk({ scope: "chat", path: "*", access: "write" })).toEqual({
      tier: "red",
      kind: "root",
    });
    expect(classifyVariableWriteRisk({ scope: "chat", path: "*.foo", access: "write" })).toEqual({
      tier: "red",
      kind: "root",
    });
    expect(risk("新闻.阿斯塔利亚快讯.*.foo")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    for (const root of ["事件", "主角", "世界", "任务列表", "关系列表", "新闻"]) {
      expect(risk(root)).toEqual({ tier: "red", kind: "core_domain" });
    }
    expect(risk("主角.*")).toEqual({ tier: "red", kind: "core_wildcard" });
    expect(risk("主角.*.上限")).toEqual({ tier: "red", kind: "core_wildcard" });

    // High-Yellow: literal empty container clears on player shared containers
    for (const container of ["背包", "技能", "装备", "状态效果", "资产", "身份", "职业"]) {
      expect(risk(`主角.${container}`, { clearContainer: true })).toEqual({
        tier: "high_yellow",
        kind: "clear_container",
      });
      expect(risk(`主角.${container}`)).toEqual({
        tier: "yellow",
        kind: "shared_container",
      });
    }

    // Normal Yellow: composite blocks, shared wildcards, whole single partner, whole news board
    expect(risk("主角.属性")).toEqual({ tier: "yellow", kind: "composite_container" });
    expect(risk("主角.生命值")).toEqual({ tier: "yellow", kind: "composite_container" });
    expect(risk("主角.生命值.上限")).toEqual({ tier: "yellow", kind: "composite_container" });
    expect(risk("主角.登神长阶")).toEqual({ tier: "yellow", kind: "composite_container" });
    expect(risk("主角.登神长阶.权能")).toEqual({ tier: "yellow", kind: "composite_container" });
    expect(risk("事件.*")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("任务列表.*")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("关系列表.*")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("关系列表.*._隐藏")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("主角.背包.*")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("主角.背包.*.数量")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("关系列表.艾莉亚")).toEqual({ tier: "yellow", kind: "partner_object" });
    expect(risk("关系列表.艾莉亚.*")).toEqual({ tier: "yellow", kind: "shared_wildcard" });
    expect(risk("新闻.阿斯塔利亚快讯")).toEqual({ tier: "yellow", kind: "news_board" });

    // Green: top-level scalar 命运点数, player scalars, mod event namespaces, 事件.信号, concrete items/fields, chat/global
    expect(risk("命运点数")).toBeNull();
    expect(risk("世界.时间")).toBeNull();
    expect(risk("主角.金钱")).toBeNull();
    expect(risk("主角.生命值.当前")).toBeNull();
    expect(risk("主角.生命值.上限.额外")).toBeNull();
    expect(risk("主角.背包.治愈药水")).toBeNull();
    expect(risk("任务列表.主线第一章")).toBeNull();
    expect(risk("事件.星陨")).toBeNull();
    expect(risk("事件.星陨.阶段")).toBeNull();
    expect(risk("事件.星陨.*")).toBeNull();
    expect(risk("事件.信号")).toBeNull();
    expect(isEventSignalBusPath({ scope: "stat_data", path: "事件.信号" })).toBe(true);
    expect(risk("关系列表.艾莉亚.好感度")).toBeNull();
    expect(risk("新闻.阿斯塔利亚快讯.头条")).toBeNull();
    expect(classifyVariableWriteRisk({ scope: "chat", path: "系统核心", access: "write" })).toBeNull();
    expect(classifyVariableWriteRisk({ scope: "stat_data", path: "关系列表", access: "read" })).toBeNull();
  });

  it("adds only missing paths and preserves declarations outside the scan, source, and notes", () => {
    const existing: VariableUsage = {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "事件.旧世界书", access: "write", source: "auto" },
        { scope: "chat", path: "score", access: "read", source: "manual", note: "玩家积分" },
        { scope: "global", path: "score", access: "write", source: "manual", note: "跨对话积分" },
      ],
    };
    const extracted = [
      { scope: "chat", path: "score", access: "write", source: "auto", note: "不应覆盖作者备注" },
      { scope: "global", path: "score", access: "read", source: "auto" },
      { scope: "chat", path: "new_start", access: "write", source: "auto" },
      { scope: "chat", path: "new_start", access: "read", source: "auto" },
    ] satisfies VariableUsage["entries"];

    const expected: VariableUsage = {
      ...existing,
      entries: [
        existing.entries[0]!,
        { scope: "chat", path: "score", access: "write", source: "manual", note: "玩家积分" },
        existing.entries[2]!,
        { scope: "chat", path: "new_start", access: "write", source: "auto" },
      ],
    };
    expect(mergeExtractedVariableUsage(existing, extracted)).toEqual({ usage: expected, overflowCount: 0 });
    expect(mergeExtractedVariableUsage(expected, extracted)).toEqual({ usage: expected, overflowCount: 0 });
    expect(mergeExtractedVariableUsage(expected, []).usage).toEqual(expected);
  });

  it("preserves existing manual declarations and reports overflow at capacity", () => {
    const existing: VariableUsage = {
      schemaVersion: 1,
      entries: Array.from({ length: MAX_VARIABLE_USAGE_ENTRIES }, (_, index) => ({
        scope: "stat_data" as const,
        path: `manual_key_${String(index).padStart(3, "0")}`,
        access: (index === 1 ? "read" : "write") as "read" | "write",
        source: "manual" as const,
      })),
    };
    const extracted = [
      { scope: "stat_data" as const, path: "aaa_new_auto", access: "write" as const, source: "auto" as const },
      { scope: "stat_data" as const, path: "manual_key_000", access: "read" as const, source: "auto" as const },
      { scope: "stat_data" as const, path: "manual_key_001", access: "write" as const, source: "auto" as const },
    ];

    const result = mergeExtractedVariableUsage(existing, extracted);
    expect(result.overflowCount).toBe(1);
    expect(result.usage.entries).toHaveLength(MAX_VARIABLE_USAGE_ENTRIES);
    expect(result.usage.entries.some((entry) => entry.path === "manual_key_000" && entry.access === "write")).toBe(
      true,
    );
    expect(result.usage.entries.some((entry) => entry.path === "aaa_new_auto")).toBe(false);
    expect(result.usage.entries[1]).toEqual({
      scope: "stat_data",
      path: "manual_key_001",
      access: "write",
      source: "manual",
    });
  });

  it("refreshes stale auto entries while preserving manual confirmations and legacy notes in syncExtractedVariableUsage", () => {
    const existing: VariableUsage = {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "关系列表", access: "write", source: "manual" },
        { scope: "stat_data", path: "事件.老自动", access: "write", source: "auto" },
        { scope: "stat_data", path: "事件.老说明", access: "read", source: "auto", note: "老项目手写说明" },
      ],
    };
    const extracted: VariableUsage["entries"] = [
      { scope: "stat_data", path: "事件.老说明", access: "write", source: "auto" },
      { scope: "stat_data", path: "事件.新任务.阶段", access: "write", source: "auto" },
      { scope: "stat_data", path: "主角.金钱", access: "read", source: "auto" },
    ];

    expect(syncExtractedVariableUsage(existing, extracted)).toEqual({
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "关系列表", access: "write", source: "manual" },
        { scope: "stat_data", path: "事件.老说明", access: "write", source: "auto", note: "老项目手写说明" },
        { scope: "stat_data", path: "事件.新任务.阶段", access: "write", source: "auto" },
        { scope: "stat_data", path: "主角.金钱", access: "read", source: "auto" },
      ],
    });
    expect(syncExtractedVariableUsage(null, [])).toBeNull();

    // A legacy read-only declaration on a wide-scope container upgraded to write must NOT become a manual confirmation,
    // and clearContainer extracted from code must be propagated for detail-page display.
    const legacyReadWide: VariableUsage = {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "主角.背包", access: "read", source: "manual", note: "仅读取背包" },
        { scope: "stat_data", path: "主角.身份", access: "write", source: "manual", note: "转生重置" },
      ],
    };
    const syncedWide = syncExtractedVariableUsage(legacyReadWide, [
      { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
      { scope: "stat_data", path: "主角.身份", access: "write", source: "auto", clearContainer: true },
    ]);
    expect(syncedWide).toEqual({
      schemaVersion: 1,
      entries: [
        {
          scope: "stat_data",
          path: "主角.身份",
          access: "write",
          source: "manual",
          note: "转生重置",
          clearContainer: true,
        },
        {
          scope: "stat_data",
          path: "主角.背包",
          access: "write",
          source: "auto",
          note: "仅读取背包",
          clearContainer: true,
        },
      ],
    });

    // Malformed extracted entries from remote checker must be ignored safely without throwing
    const malformed = [
      null,
      { scope: "stat_data", path: 123, access: "write", source: "auto" },
      { scope: "unknown", path: "事件.坏作用域", access: "write", source: "auto" },
      { scope: "stat_data", path: "事件.含控制符\u0007", access: "write", source: "auto" },
      { scope: "stat_data", path: "事件.正常项", access: "write", source: "auto" },
    ] as unknown as VariableUsage["entries"];
    expect(syncExtractedVariableUsage(null, malformed)).toEqual({
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.正常项", access: "write", source: "auto" }],
    });
  });

  it("summarizes entry counts and highest write risk severity without inflating read-only paths", () => {
    expect(summarizeVariableUsage(null)).toBeNull();
    expect(summarizeVariableUsage(undefined)).toBeNull();
    expect(summarizeVariableUsage({ schemaVersion: 1, entries: [] })).toBeNull();

    // Ordinary writes and core-domain reads must stay at highestRisk: "none"
    expect(
      summarizeVariableUsage({
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "事件.星陨.阶段", access: "write", source: "auto" },
          { scope: "stat_data", path: "关系列表", access: "read", source: "auto" },
          { scope: "stat_data", path: "主角.金钱", access: "read", source: "manual" },
        ],
      }),
    ).toEqual({
      total: 3,
      writeCount: 1,
      readCount: 2,
      highestRisk: "none",
    });

    // Yellow wide write
    expect(
      summarizeVariableUsage({
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "事件.星陨.阶段", access: "write", source: "auto" },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto" },
        ],
      }),
    ).toEqual({
      total: 2,
      writeCount: 2,
      readCount: 0,
      highestRisk: "yellow",
    });

    // High-yellow outranks yellow
    expect(
      summarizeVariableUsage({
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "关系列表.艾莉亚", access: "write", source: "auto" },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
          { scope: "stat_data", path: "主角.金钱", access: "read", source: "auto" },
        ],
      }),
    ).toEqual({
      total: 3,
      writeCount: 2,
      readCount: 1,
      highestRisk: "high_yellow",
    });

    // Red outranks high_yellow and yellow regardless of entry order
    expect(
      summarizeVariableUsage({
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
          { scope: "stat_data", path: "关系列表", access: "write", source: "manual" },
          { scope: "stat_data", path: "关系列表.艾莉亚", access: "write", source: "auto" },
          { scope: "stat_data", path: "世界.时间", access: "read", source: "auto" },
        ],
      }),
    ).toEqual({
      total: 4,
      writeCount: 3,
      readCount: 1,
      highestRisk: "red",
    });
  });
});
