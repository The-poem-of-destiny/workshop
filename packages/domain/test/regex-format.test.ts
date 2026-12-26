import { describe, expect, it } from "vitest";
import {
  extractWorkshopRegexGroup,
  formatRegexScriptName,
  hasWorkshopRegexPrefix,
  normalizeRegexBaseName,
} from "../src/regex-format.js";

describe("formatRegexScriptName", () => {
  it("formats plain names into canonical bracket format and escapes title brackets", () => {
    expect(formatRegexScriptName("状态栏美化", { projectTitle: "星海物语" })).toBe("[工坊][星海物语]状态栏美化");
    expect(formatRegexScriptName("状态栏美化", { projectTitle: "[重制]星海物语" })).toBe(
      "[工坊][【重制】星海物语]状态栏美化",
    );
    expect(formatRegexScriptName("状态栏美化")).toBe("[工坊][未命名项目]状态栏美化");
    expect(formatRegexScriptName("状态栏美化", { projectTitle: "   " })).toBe("[工坊][未命名项目]状态栏美化");
  });

  it("is idempotent, trims whitespace after group prefix, and deduplicates workshop prefixes", () => {
    const formatted = formatRegexScriptName("状态栏美化", { projectTitle: "星海物语" });
    expect(formatRegexScriptName(formatted, { projectTitle: "星海物语" })).toBe("[工坊][星海物语]状态栏美化");
    expect(formatRegexScriptName("[工坊][星海物语]   状态栏", { projectTitle: "星海物语" })).toBe(
      "[工坊][星海物语]状态栏",
    );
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
  it("strips workshop group or legacy dash prefixes only when a workshop prefix is present", () => {
    expect(normalizeRegexBaseName("[工坊][星海物语]状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[WS][星海物语]状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[工坊] [星海物语]战斗 - 隐藏标签")).toBe("战斗 - 隐藏标签");
    expect(normalizeRegexBaseName("[工坊] 星海物语 - 状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[WS] 星海物语 - 状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[工坊]状态栏美化")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("[工坊]")).toBe("");
    expect(normalizeRegexBaseName("[工坊][星海物语]")).toBe("");
  });

  it("preserves author bracket or dash prefixes on non-workshop regex names", () => {
    expect(normalizeRegexBaseName("[情欲UI]对AI隐藏")).toBe("[情欲UI]对AI隐藏");
    expect(normalizeRegexBaseName("[战斗UI]状态栏")).toBe("[战斗UI]状态栏");
    expect(normalizeRegexBaseName("第一章 - 状态栏")).toBe("第一章 - 状态栏");
    expect(normalizeRegexBaseName("  状态栏美化  ")).toBe("状态栏美化");
    expect(normalizeRegexBaseName("foo-bar")).toBe("foo-bar");
  });
});

describe("hasWorkshopRegexPrefix & extractWorkshopRegexGroup", () => {
  it("recognizes workshop regex prefixes and extracts bracket or legacy dash groups while ignoring prose", () => {
    expect(hasWorkshopRegexPrefix("[工坊][星海物语]状态栏")).toBe(true);
    expect(hasWorkshopRegexPrefix("[WS][星海物语]状态栏")).toBe(true);
    expect(hasWorkshopRegexPrefix("  [工坊]状态栏  ")).toBe(true);
    expect(hasWorkshopRegexPrefix("矮人锻造工坊")).toBe(false);
    expect(hasWorkshopRegexPrefix("[情欲UI]矮人锻造工坊")).toBe(false);

    expect(extractWorkshopRegexGroup("[工坊][星海物语]状态栏")).toBe("星海物语");
    expect(extractWorkshopRegexGroup("[WS][星海物语]状态栏")).toBe("星海物语");
    expect(extractWorkshopRegexGroup("[工坊] 星海物语 - 状态栏")).toBe("星海物语");
    expect(extractWorkshopRegexGroup("[工坊]状态栏")).toBeNull();
    expect(extractWorkshopRegexGroup("矮人锻造工坊")).toBeNull();
  });
});
