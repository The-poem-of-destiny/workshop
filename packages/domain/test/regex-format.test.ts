import { describe, expect, it } from "vitest";
import { formatRegexScriptName, normalizeRegexBaseName } from "../src/regex-format.js";

describe("formatRegexScriptName", () => {
  it("formats plain names into canonical bracket format and escapes title brackets", () => {
    expect(formatRegexScriptName("状态栏美化", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]状态栏美化");
    expect(formatRegexScriptName("状态栏美化", { projectTitle: "[重制]星海物语" })).toBe(
      "[工坊][【重制】星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("状态栏美化")).toBe("[工坊][未命名项目]状态栏美化");
    expect(formatRegexScriptName("状态栏美化", { projectTitle: "   " })).toBe("[工坊][未命名项目]状态栏美化");
  });

  it("is idempotent and deduplicates existing workshop or group prefixes", () => {
    const formatted = formatRegexScriptName("状态栏美化", { projectTitle: "星海物语" });
    expect(formatRegexScriptName(formatted, { projectTitle: "星海物语" })).toBe("[工坊][星海物语]状态栏美化");
    expect(formatRegexScriptName("[WS][星海物语]状态栏美化", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("[工坊] [工坊] [星海物语]状态栏美化", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("[星海物语]状态栏美化", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("[工坊]状态栏美化", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]状态栏美化");
  });

  it("upgrades legacy 24271699 workshop dash prefixes without duplicating project title", () => {
    expect(formatRegexScriptName("[工坊] 星海物语 - 状态栏美化", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("[WS] 星海物语 - 状态栏美化", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("[工坊] [旧]星海 - 状态栏美化", { projectTitle: "[旧]星海" })).toBe(
      "[工坊][【旧】星海]状态栏美化",
    );
    expect(formatRegexScriptName("[工坊] 【旧】星海 - 状态栏美化", { projectTitle: "[旧]星海" })).toBe(
      "[工坊][【旧】星海]状态栏美化",
    );
    expect(formatRegexScriptName("[工坊] 未命名项目 - 状态栏美化")).toBe("[工坊][未命名项目]状态栏美化");
  });

  it("falls back to 未命名正则 when the effective regex name is empty", () => {
    expect(formatRegexScriptName("", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]未命名正则");
    expect(formatRegexScriptName("   ", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]未命名正则");
    expect(formatRegexScriptName("[工坊]", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]未命名正则");
    expect(formatRegexScriptName("[工坊][星海物语]", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]未命名正则");
    expect(formatRegexScriptName("[工坊] 星海物语 - ", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]未命名正则",
    );
  });
});

describe("normalizeRegexBaseName", () => {
  it("strips workshop, bracket group, and legacy dash prefixes for warning comparison", () => {
    expect(normalizeRegexBaseName("[工坊][星海物语]状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[WS][星海物语]状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[工坊] 星海物语 - 状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[工坊] [旧]星海 - 状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("星海物语 - 状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[星海物语] 状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("  状态栏美化  ")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("foo-bar")).toBe("foo-bar");
    expect(normalizeRegexBaseName("[工坊]")).toBe("");
    expect(normalizeRegexBaseName("[工坊][星海物语]")).toBe("");
  });
});
