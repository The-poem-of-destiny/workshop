import { describe, expect, it } from "vitest";
import {
  estimateTextTokens,
  estimateWorldbookEntryTokens,
  estimateWorldbookTokens,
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
});
