import { describe, expect, it } from "vitest";
import {
  MAX_VARIABLE_USAGE_ENTRIES,
  mergeExtractedVariableUsage,
  normalizeVariablePath,
  type VariableUsage,
} from "../src/variable-usage.js";

describe("variable-usage domain helpers", () => {
  it("preserves bracket-quoted segments containing dots in normalizeVariablePath", () => {
    expect(normalizeVariablePath('foo["bar.baz"]', "message")).toBe('foo["bar.baz"]');
    expect(normalizeVariablePath("stat_data.事件['a.b'].阶段", "stat_data")).toBe('事件["a.b"].阶段');
  });

  it("preserves existing manual declarations and reports overflow at capacity", () => {
    const existing: VariableUsage = {
      schemaVersion: 1,
      entries: Array.from({ length: MAX_VARIABLE_USAGE_ENTRIES }, (_, index) => ({
        scope: "stat_data" as const,
        path: `manual_key_${String(index).padStart(3, "0")}`,
        access: "write" as const,
        source: "manual" as const,
      })),
    };
    const extracted = [
      { scope: "stat_data" as const, path: "aaa_new_auto", access: "write" as const, source: "auto" as const },
      { scope: "stat_data" as const, path: "manual_key_000", access: "read" as const, source: "auto" as const },
    ];

    const result = mergeExtractedVariableUsage(existing, extracted);
    expect(result.overflowCount).toBe(1);
    expect(result.usage.entries).toHaveLength(MAX_VARIABLE_USAGE_ENTRIES);
    expect(result.usage.entries.some((entry) => entry.path === "manual_key_000" && entry.access === "write")).toBe(
      true,
    );
    expect(result.usage.entries.some((entry) => entry.path === "aaa_new_auto")).toBe(false);
  });
});
