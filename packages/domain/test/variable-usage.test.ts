import { describe, expect, it } from "vitest";
import {
  MAX_VARIABLE_USAGE_ENTRIES,
  mergeExtractedVariableUsage,
  normalizeVariablePath,
  syncExtractedVariableUsage,
  type VariableUsage,
} from "../src/variable-usage.js";

describe("variable-usage domain helpers", () => {
  it("preserves bracket-quoted segments containing dots in normalizeVariablePath", () => {
    expect(normalizeVariablePath('foo["bar.baz"]', "message")).toBe('foo["bar.baz"]');
    expect(normalizeVariablePath("stat_data.事件['a.b'].阶段", "stat_data")).toBe('事件["a.b"].阶段');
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

    // A legacy read-only declaration on a wide-scope core root upgraded to write must NOT become a manual confirmation
    const legacyReadWide: VariableUsage = {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "关系列表", access: "read", source: "manual", note: "仅读取关系" }],
    };
    const syncedWide = syncExtractedVariableUsage(legacyReadWide, [
      { scope: "stat_data", path: "关系列表", access: "write", source: "auto" },
    ]);
    expect(syncedWide).toEqual({
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "关系列表", access: "write", source: "auto", note: "仅读取关系" }],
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
});
