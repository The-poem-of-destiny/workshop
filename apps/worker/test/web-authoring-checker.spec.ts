import { describe, expect, it } from "vitest";
import { isUploaderBlockingFinding, runLocalCheck } from "../web/src/features/projects/authoring/checker";
import { buildProjectExternalLinksSummary } from "../web/src/features/projects/projectExternalLinks";

describe("authoring local check synchronization and blocking separation", () => {
  it("runs against already-saved draft assets and separates blocking findings from advisories", () => {
    const savedWorldbook = {
      entries: {
        0: {
          uid: 0,
          comment: "测试条目",
          content: [
            "<%",
            '  setMessageVar("stat_data.事件.测试.状态", 1);',
            '  const k = getvar("dyn");',
            "  setvar(k, 2);",
            '  await fetch("https://example.org/api");',
            "%>",
          ].join("\n"),
        },
      },
    };

    const result = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: savedWorldbook }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    ).check;
    expect(result).not.toBeNull();
    expect(result?.gate).toBe("block");
    expect(result?.files).toHaveLength(1);
    expect(result?.files[0]?.fileName).toBe("已保存的世界书");

    // VAR1 and M4 (-> SCRIPT-REVIEW) block auto-publish; VAR2 is advisory only; reviewer-only U2 stays hidden.
    const blockingRules = result?.blockingFindings.map((item) => item.ruleId) ?? [];
    const advisoryRules = result?.advisoryFindings.map((item) => item.ruleId) ?? [];
    expect(blockingRules).toContain("VAR1");
    expect(blockingRules).toContain("SCRIPT-REVIEW");
    expect(advisoryRules).toContain("VAR2");
    expect(result?.report.findings.some((item) => item.ruleId === "U2")).toBe(false);
    expect(isUploaderBlockingFinding({ ruleId: "SCRIPT-RISK", severity: "high" })).toBe(true);
    expect(isUploaderBlockingFinding({ ruleId: "SCRIPT-REVIEW", severity: "warn" })).toBe(true);
    expect(isUploaderBlockingFinding({ ruleId: "VAR2", severity: "warn" })).toBe(false);
  });

  it("passes clean for whitelisted character template variables and wsrv.nl catbox proxy", () => {
    const savedWorldbook = {
      entries: {
        0: {
          uid: 0,
          comment: "哈桑",
          content: [
            "<%# char-info-ejs-builder:start:v2 %>",
            "<%_",
            "{",
            '  const profile = { "characterName": "哈桑", "avatarUrl": "https://wsrv.nl/?url=files.catbox.moe/isagz7.png", "gallery": [{ "title": "主立绘", "sources": ["https://wsrv.nl/?url=files.catbox.moe/isagz7.png"] }] };',
            "  const npcName = profile.characterName;",
            `  setLocalVar(\`char_info.profiles[\${JSON.stringify(npcName)}]\`, { schema_version: 2, gallery: profile.gallery.map(image => ({ title: image.title, sources: image.sources })) });`,
            `  setLocalVar(\`status.externalAvatars.partners[\${JSON.stringify(npcName)}].url\`, profile.avatarUrl);`,
            "}",
            "_%>",
            "<%# char-info-ejs-builder:end:v2 %>",
          ].join("\n"),
        },
      },
    };

    const result = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: savedWorldbook }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    ).check;
    expect(result).not.toBeNull();
    expect(result?.gate).toBe("pass");
    expect(result?.blockingFindings).toHaveLength(0);
    expect(result?.advisoryFindings).toHaveLength(0);
  });

  it("preserves M5 non-blocking classification even after sanitization to SCRIPT-RISK", () => {
    const savedWorldbook = {
      entries: {
        0: {
          uid: 0,
          comment: "循环提示测试",
          content: "<% { while (true) { break; } } %>",
        },
      },
    };

    const result = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: savedWorldbook }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    ).check;
    expect(result).not.toBeNull();
    expect(result?.gate).toBe("warn");
    expect(result?.blockingFindings).toHaveLength(0);
    expect(result?.advisoryFindings.some((item) => item.ruleId === "SCRIPT-RISK")).toBe(true);
    expect(result?.advisoryFindings.every((item) => !isUploaderBlockingFinding(item))).toBe(true);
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
