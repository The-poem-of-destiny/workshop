import { describe, expect, it } from "vitest";
import { runLocalCheck } from "../web/src/features/projects/authoring/checker";
import { buildProjectExternalLinksSummary } from "../web/src/features/projects/projectExternalLinks";

describe("authoring local check synchronization and blocking separation", () => {
  const checkBook = (content: string) =>
    runLocalCheck(
      [{ type: "regex", fileName: "pending.json", text: '{"scriptName":"R","replaceString":"ok"}' }],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );

  it("separates blocking findings from advisories and hides reviewer-only details", () => {
    const { check, variablePreview } = checkBook(`<%
      setMessageVar("stat_data.事件.阶段", 1);
      const k = getvar("dyn");
      setvar(k, 2);
      await fetch("https://example.org/api");
    %>`);
    expect(check?.gate).toBe("block");
    expect(check?.blockingFindings.map((item) => item.ruleId)).toEqual(
      expect.arrayContaining(["VAR1", "SCRIPT-REVIEW"]),
    );
    expect(check?.advisoryFindings.map((item) => item.ruleId)).toContain("VAR2");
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

  it("preserves M5 non-blocking classification even after sanitization to SCRIPT-RISK", () => {
    const { check } = checkBook("<% { while (true) { break; } } %>");
    expect(check?.gate).toBe("warn");
    expect(check?.blockingFindings).toHaveLength(0);
    expect(check?.advisoryFindings.map((item) => item.ruleId)).toContain("SCRIPT-RISK");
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
