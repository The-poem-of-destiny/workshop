import { describe, expect, it } from "vitest";
import { runLocalCheck } from "../web/src/features/projects/authoring/checker";
import { buildProjectExternalLinksSummary } from "../web/src/features/projects/projectExternalLinks";
import { copyTextToClipboard } from "../web/src/lib/clipboard";

describe("authoring local check synchronization and blocking separation", () => {
  it("separates blocking findings from advisories and hides reviewer-only details", () => {
    const content = `<%
      setMessageVar("stat_data.事件.阶段", 1);
      const k = getvar("dyn");
      setvar(k, 2);
      while (true) { break; }
      await fetch("https://example.org/api");
    %>`;
    const { check, variablePreview } = runLocalCheck(
      [{ type: "regex", fileName: "pending.json", text: '{"scriptName":"R","replaceString":"ok"}' }],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    expect(check?.gate).toBe("block");
    expect(check?.blockingFindings.map((item) => item.ruleId)).toEqual(
      expect.arrayContaining(["VAR1", "SCRIPT-REVIEW"]),
    );
    expect(check?.advisoryFindings.map((item) => item.ruleId)).toEqual(expect.arrayContaining(["VAR2", "SCRIPT-RISK"]));
    expect(check?.report.findings.map((item) => item.ruleId)).not.toContain("U2");
    expect(variablePreview).toMatchObject({
      status: "ready",
      fileCount: 1,
      warnings: expect.arrayContaining([
        expect.objectContaining({
          candidate: expect.objectContaining({ scope: "stat_data", path: "事件.阶段", access: "write" }),
        }),
      ]),
    });
  });

  it("exempts official system-core chat variables only when projectType is 系统核心", () => {
    const content = `
      {{setvar::系统名::命定之诗}}
      {{setvar::系统核心名::命定之灵}}
      {{setvar::系统核心::测试核心}}
      {{setvar::fp定义::核心资源}}
      {{setvar::爆料风格::风格}}
      {{setvar::登神长阶系统优势::加护}}
      {{setvar::生命层级成长系统优势::}}
      {{setvar::技能获取系统优势::加护}}
      {{setvar::经验值获取系统优势::}}
      {{setvar::复活机制::复活}}
    `;
    const draft = {
      saved: { worldbook: { entries: [{ content }] } },
      expectedCounts: { worldbook: 1, regex: 0, start: 0 },
    };

    const coreResult = runLocalCheck([], { schemaVersion: 1, entries: [] }, draft, "系统核心");
    expect(coreResult.check?.gate).toBe("pass");
    expect(coreResult.variablePreview).toMatchObject({ status: "ready", warnings: [] });

    const roleResult = runLocalCheck([], { schemaVersion: 1, entries: [] }, draft, "角色");
    expect(roleResult.check?.gate).toBe("block");
    expect(roleResult.variablePreview).toMatchObject({
      status: "ready",
      warnings: expect.arrayContaining([
        expect.objectContaining({
          candidate: expect.objectContaining({ scope: "chat", path: "系统核心", access: "write" }),
        }),
      ]),
    });
  });

  it("preserves confirmable variable declaration suggestions when another entry has a parse error", () => {
    const { variablePreview } = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      {
        saved: {
          worldbook: {
            entries: [
              { comment: "正常条目", content: `<% { setMessageVar("stat_data.事件.支线.阶段", 1); } %>` },
              { comment: "语法错误条目", content: `<% { const broken = ; } %>` },
            ],
          },
        },
        expectedCounts: { worldbook: 2, regex: 0, start: 0 },
      },
    );
    expect(variablePreview).toMatchObject({
      status: "ready",
      partialParseWarning: expect.stringContaining("语法解析错误"),
      warnings: expect.arrayContaining([
        expect.objectContaining({
          candidate: expect.objectContaining({ scope: "stat_data", path: "事件.支线.阶段", access: "write" }),
        }),
      ]),
    });

    const parseOnly = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      {
        saved: { worldbook: { entries: [{ comment: "仅错误", content: `<% { const broken = ; } %>` }] } },
        expectedCounts: { worldbook: 1, regex: 0, start: 0 },
      },
    );
    expect(parseOnly.variablePreview).toMatchObject({ status: "incomplete" });
  });
});

describe("clipboard fallback helper", () => {
  it("falls back to execCommand when navigator.clipboard.writeText rejects", async () => {
    const originalNavigator = globalThis.navigator;
    const originalDocument = globalThis.document;
    let copiedText = "";
    let removed = false;
    const fakeTextarea = {
      value: "",
      style: {} as Record<string, string>,
      setAttribute() {},
      focus() {},
      select() {},
      setSelectionRange() {},
      remove() {
        removed = true;
      },
    };
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        clipboard: {
          writeText: async () => {
            throw new Error("Permissions-Policy denied");
          },
        },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: null,
        body: {
          appendChild(node: typeof fakeTextarea) {
            copiedText = node.value;
          },
        },
        createElement: () => fakeTextarea,
        execCommand: (cmd: string) => cmd === "copy",
      },
    });
    try {
      const ok = await copyTextToClipboard("fix prompt text");
      expect(ok).toBe(true);
      expect(copiedText).toBe("fix prompt text");
      expect(removed).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: originalNavigator });
      Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
    }
  });
});

describe("project detail external links summary", () => {
  it("groups links by hostname and distinguishes trusted wsrv.nl media from unlisted hosts", () => {
    const summary = buildProjectExternalLinksSummary({
      description: "参考攻略：https://docs.example.org/guide",
      requirements: { notes: "见 https://wiki.example.net/faq" },
      worldbookEntries: [
        {
          content: '<img src="https://wsrv.nl/?url=files.catbox.moe/isagz7.png">',
        },
      ],
    });

    expect(summary.totalLinks).toBe(3);
    const byHost = new Map(summary.hostGroups.map((group) => [group.hostname, group]));
    expect(byHost.get("wsrv.nl")?.trustedOnly).toBe(true);
    expect(byHost.get("docs.example.org")?.trustedOnly).toBe(false);
    expect(byHost.get("wiki.example.net")?.trustedOnly).toBe(false);
  });
});
