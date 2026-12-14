import { describe, expect, it } from "vitest";
import {
  estimateTextTokens,
  estimateWorldbookEntryTokens,
  estimateWorldbookTokens,
  extractWorldbookEntryTokenSummaries,
  mergeWorldbookEntryTokenEstimates,
  stripEjsForTokenEstimate,
} from "../src/token-estimate.js";

describe("token-estimate", () => {
  it("returns 0 for empty or whitespace text", () => {
    expect(estimateTextTokens("")).toBe(0);
    expect(estimateTextTokens("   \n\t  ")).toBe(0);
  });

  it("estimates Chinese, English, and mixed text reasonably", () => {
    const zh = estimateTextTokens("这是一段用于测试的世界书设定内容，包含人物背景与规则说明。");
    expect(zh).toBeGreaterThanOrEqual(20);
    expect(zh).toBeLessThanOrEqual(35);

    const en = estimateTextTokens("The quick brown fox jumps over the lazy dog.");
    expect(en).toBeGreaterThanOrEqual(8);
    expect(en).toBeLessThanOrEqual(16);
  });

  it("strips EJS control blocks and comments while preserving literal text", () => {
    const content = `<%# 内部注释不应计入 %>
<% if (getvar("stat_data.flag")) { %>
角色拥有特殊状态：<%= getvar("stat_data.name") %>
<% } %>
<%% 保留字面量`;

    const result = stripEjsForTokenEstimate(content);
    expect(result.hasEjs).toBe(true);
    expect(result.hasDynamicOutput).toBe(true);
    expect(result.staticText).toContain("角色拥有特殊状态：");
    expect(result.staticText).toContain("<% 保留字面量");
    expect(result.staticText).not.toContain("内部注释");
    expect(result.staticText).not.toContain("getvar");
  });

  it("marks pure EJS script entries as isPureDynamic", () => {
    const pure = estimateWorldbookEntryTokens("<% const x = getvar('a'); print(x); %>");
    expect(pure.hasEjs).toBe(true);
    expect(pure.tokens).toBe(0);
    expect(pure.isPureDynamic).toBe(true);

    const mixed = estimateWorldbookEntryTokens("<% if (ok) { %>这是一段静态设定文本<% } %>");
    expect(mixed.hasEjs).toBe(true);
    expect(mixed.tokens).toBeGreaterThan(0);
    expect(mixed.isPureDynamic).toBe(false);
  });

  it("separates constant, conditional, and disabled worldbook entries", () => {
    const raw = {
      entries: {
        "0": {
          uid: 0,
          comment: "常驻核心",
          constant: true,
          disable: false,
          content: "这是常驻世界书条目内容。",
        },
        "1": {
          uid: 1,
          comment: "按需条目",
          constant: false,
          disable: false,
          content: "<% if (flag) { %>这是按需触发条目内容。<% } %>",
        },
        "2": {
          uid: 2,
          comment: "默认关闭条目",
          constant: true,
          disable: true,
          content: "<% const ignored = 1; %>这是默认关闭的条目内容。",
        },
      },
    };

    const summary = estimateWorldbookTokens(raw);
    expect(summary.schemaVersion).toBe(1);
    expect(summary.constantCount).toBe(1);
    expect(summary.conditionalCount).toBe(1);
    expect(summary.disabledCount).toBe(1);
    expect(summary.constantTokens).toBeGreaterThan(0);
    expect(summary.conditionalTokens).toBeGreaterThan(0);
    expect(summary.disabledTokens).toBeGreaterThan(0);
    expect(summary.hasEjs).toBe(true);
    expect(summary.ejsEntryCount).toBe(1);
  });

  it("merges per-entry estimates: normal sums enabled entries (ignoring lamp), peak sums all entries", () => {
    const raw = {
      entries: {
        "0": { uid: 0, comment: "蓝灯开启", constant: true, disable: false, content: "一二三四五六七八九十" },
        "1": { uid: 1, comment: "绿灯开启", constant: false, disable: false, content: "一二三四五六七八九十" },
        "2": { uid: 2, comment: "默认关闭", constant: true, disable: true, content: "一二三四五六七八九十" },
      },
    };
    const entries = extractWorldbookEntryTokenSummaries(raw);
    expect(entries).toHaveLength(3);
    const staticEach = entries[0]!.staticTokens;
    expect(staticEach).toBeGreaterThan(0);

    // Without overrides: normal = 2 enabled entries, peak = all 3 entries.
    const base = mergeWorldbookEntryTokenEstimates(entries);
    expect(base.constant).toEqual({ min: staticEach * 2, max: staticEach * 2 });
    expect(base.peak).toEqual({ min: staticEach * 3, max: staticEach * 3 });
    expect(base.enabledCount).toBe(2);
    expect(base.totalCount).toBe(3);
    expect(base.annotatedCount).toBe(0);

    // With per-entry overrides (range for normal on entry 0, single peak on entry 1, peak range on disabled entry 2).
    const merged = mergeWorldbookEntryTokenEstimates(entries, {
      [entries[0]!.entryKey]: { constant: { min: 100, max: 300 }, peak: { min: 400, max: 600 } },
      [entries[1]!.entryKey]: { constant: { min: 50, max: 50 } },
      [entries[2]!.entryKey]: { peak: { min: 200, max: 500 } },
    });
    // Normal: entry 0 (100~300) + entry 1 (50~50), entry 2 disabled so excluded.
    expect(merged.constant).toEqual({ min: 150, max: 350 });
    // Peak: entry 0 (400~600) + entry 1 (fallback to constant 50~50) + entry 2 (200~500).
    expect(merged.peak).toEqual({ min: 650, max: 1150 });
    expect(merged.annotatedCount).toBe(3);
  });
});
