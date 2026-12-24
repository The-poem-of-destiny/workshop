import { describe, expect, it } from "vitest";
import { inspectProjectMetadata } from "../src/metadata.js";

describe("project metadata", () => {
  it("passes valid metadata", () => {
    expect(
      inspectProjectMetadata({
        title: "项目",
        description: "描述",
        tags: ["奇幻", "角色"],
        versionLabel: "v1",
        coverPositionX: 50,
        coverZoom: 1,
      }),
    ).toEqual({ gate: "pass", findings: [] });
  });

  it("blocks control characters and invalid cover presentation", () => {
    const result = inspectProjectMetadata({
      title: "bad\u0000title",
      coverPositionX: 120,
      coverZoom: 4,
    });
    expect(result.gate).toBe("block");
    expect(result.findings.map((item) => item.field).sort()).toEqual(["coverPositionX", "coverZoom", "title"]);
  });

  it("blocks duplicate tags", () => {
    const result = inspectProjectMetadata({ title: "项目", tags: ["a", "a"] });
    expect(result.gate).toBe("block");
    expect(result.findings[0]).toMatchObject({ field: "tags", severity: "block" });
  });

  it("accepts twenty ordinary tags and blocks a twenty-first", () => {
    const tags = Array.from({ length: 20 }, (_, index) => `标签${index}`);
    expect(inspectProjectMetadata({ title: "项目", tags }).gate).toBe("pass");
    expect(inspectProjectMetadata({ title: "项目", tags: [...tags, "第21个"] }).gate).toBe("block");
  });

  it.each([
    ["51 astral code points", "🧪".repeat(51)],
    ["100 astral code points", "🧪".repeat(100)],
    ["U+0085 boundaries", "\u0085tag\u0085"],
  ])("accepts a canonical tag with %s", (_, tag) => {
    expect(inspectProjectMetadata({ title: "项目", tags: [tag] })).toEqual({ gate: "pass", findings: [] });
  });

  it.each([
    ["leading NUL", "\u0000x"],
    ["embedded US control char", "tag\u001fname"],
    ["DEL control char", "tag\u007f"],
    ["embedded newline", "tag\nname"],
    ["embedded carriage return", "tag\rname"],
    ["embedded tab", "tag\tname"],
  ])("blocks control characters in tags (%s)", (_, tag) => {
    const result = inspectProjectMetadata({ title: "项目", tags: [tag] });
    expect(result.gate).toBe("block");
    expect(result.findings).toEqual([{ field: "tags", severity: "block", message: "包含控制字符" }]);
  });

  it.each([
    ["newline", "主角.名称\n注入"],
    ["carriage return", "主角.名称\r注入"],
    ["tab", "主角.名称\t注入"],
    ["pipe", "主角.名称|分支"],
    ["backtick", "主角.`名称`"],
  ])("blocks disallowed characters in variable usage path (%s)", (_, path) => {
    const result = inspectProjectMetadata({
      title: "项目",
      variableUsage: {
        schemaVersion: 1,
        entries: [{ scope: "stat_data", path, access: "read", source: "manual" }],
      },
    });
    expect(result.gate).toBe("block");
    expect(result.findings).toEqual([
      { field: "variableUsage", severity: "block", message: "变量路径无效或包含控制字符" },
    ]);
  });

  it.each([
    ["101 astral code points", "🧪".repeat(101)],
    ["102 mixed code points", `a中${"🧪".repeat(100)}`],
    ["101 BMP code points", "中".repeat(101)],
  ])("blocks a tag with %s", (_, tag) => {
    const result = inspectProjectMetadata({ title: "项目", tags: [tag] });
    expect(result.gate).toBe("block");
    expect(result.findings).toEqual([{ field: "tags", severity: "block", message: "单个标签过长" }]);
  });

  it.each(["", " ", " tag", "tag ", "\ttag\t", "\uFEFFtag\uFEFF", "\u0000tag\t", "\t\u0000tag"])(
    "blocks a noncanonical ordinary tag (%j)",
    (tag) => {
      expect(inspectProjectMetadata({ title: "项目", tags: [tag] }).gate).toBe("block");
    },
  );

  it("accepts 50-code-point card summary and blocks 51", () => {
    expect(inspectProjectMetadata({ title: "项目", summary: "字".repeat(50) })).toEqual({ gate: "pass", findings: [] });
    expect(inspectProjectMetadata({ title: "项目", summary: "🧪".repeat(50) })).toEqual({ gate: "pass", findings: [] });
    const blocked = inspectProjectMetadata({ title: "项目", summary: "字".repeat(51) });
    expect(blocked.gate).toBe("block");
    expect(blocked.findings[0]).toMatchObject({ field: "summary", severity: "block" });
  });

  it("accepts changelogs up to 50,000 code points and blocks above that limit", () => {
    expect(inspectProjectMetadata({ title: "项目", changelog: "更".repeat(50_000) })).toEqual({
      gate: "pass",
      findings: [],
    });
    expect(inspectProjectMetadata({ title: "项目", changelog: "🧪".repeat(50_000) })).toEqual({
      gate: "pass",
      findings: [],
    });
    const blocked = inspectProjectMetadata({ title: "项目", changelog: "更".repeat(50_001) });
    expect(blocked.gate).toBe("block");
    expect(blocked.findings[0]).toMatchObject({ field: "changelog", severity: "block" });
  });
});
