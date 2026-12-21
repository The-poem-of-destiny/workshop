import { describe, expect, it } from "vitest";
import { runLocalCheck } from "../web/src/features/projects/authoring/checker";
import { evaluateSubmissionReadiness } from "../web/src/features/projects/authoring/submissionReadiness";
import { buildProjectExternalLinksSummary } from "../web/src/features/projects/projectExternalLinks";
import type { ProjectForm } from "../web/src/features/projects/projectMetadata";

function sampleForm(overrides: Partial<ProjectForm> = {}): ProjectForm {
  return {
    title: "冒险手记",
    summary: "测试简介",
    changelog: "修复若干问题",
    description: "详细说明",
    requirements: { schemaVersion: 1, dependencies: [], conflicts: [], notes: "" },
    variableUsage: { schemaVersion: 1, entries: [] },
    authorTokenEstimate: { constantMin: "", constantMax: "", peakMin: "", peakMax: "", entries: {} },
    versionLabel: "1.0.0",
    projectType: "玩法机制",
    includedTypes: [],
    schemaVersion: "",
    discordThreadUrl: "",
    coverPositionX: "50",
    coverPositionY: "50",
    coverZoom: "1",
    tags: [],
    ...overrides,
  };
}

describe("authoring local check synchronization and blocking separation", () => {
  it("separates blocking findings, advisories, and info maintenance items while hiding reviewer-only details", () => {
    const content = `<%
      function helper() { var localTmp = 1; return localTmp; }
      setMessageVar("stat_data.关系列表", {});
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
    expect(check?.infoFindings.map((item) => item.ruleId)).toEqual(expect.arrayContaining(["L1"]));
    expect(check?.advisoryGroups.flatMap((group) => group.findings).some((item) => item.severity === "info")).toBe(
      false,
    );
    expect(check?.infoGroups.flatMap((group) => group.findings).every((item) => item.severity === "info")).toBe(true);
    expect(check?.report.findings.map((item) => item.ruleId)).not.toContain("U2");
    expect(variablePreview).toMatchObject({
      status: "ready",
      fileCount: 1,
      dynamicWriteCount: 1,
      redWideScopeWarnings: [
        expect.objectContaining({
          path: "关系列表",
          risk: { tier: "red", kind: "core_domain" },
        }),
      ],
      highYellowConfirmations: [],
      yellowConfirmations: [],
      extractedEntries: expect.arrayContaining([
        expect.objectContaining({ scope: "stat_data", path: "事件.阶段", access: "write" }),
        expect.objectContaining({ scope: "stat_data", path: "关系列表", access: "write" }),
      ]),
    });
  });

  it("separates Red (non-confirmable) from High-Yellow & Yellow confirmations and clears Yellow/High-Yellow after confirmation", () => {
    const content = `<% {
      setMessageVar("stat_data.主角.背包", {});
      setMessageVar("stat_data.关系列表.艾莉亚", { 好感度: 50 });
      const npc = getvar("npc");
      setMessageVar(\`stat_data.关系列表.\${npc}._隐藏\`, true);
      setMessageVar("stat_data.事件.支线.状态", "进行中");
      setMessageVar("stat_data.命运点数", 2);
    } %>`;
    const unconfirmed = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    expect(unconfirmed.check?.gate).toBe("block");
    expect(unconfirmed.variablePreview.status).toBe("ready");
    if (unconfirmed.variablePreview.status !== "ready") return;
    expect(unconfirmed.variablePreview.redWideScopeWarnings).toEqual([]);
    expect(unconfirmed.variablePreview.highYellowConfirmations.map((item) => [item.path, item.risk])).toEqual([
      ["主角.背包", { tier: "high_yellow", kind: "clear_container" }],
    ]);
    expect(unconfirmed.variablePreview.yellowConfirmations.map((item) => [item.path, item.risk])).toEqual([
      ["关系列表.艾莉亚", { tier: "yellow", kind: "partner_object" }],
      ["关系列表.*._隐藏", { tier: "yellow", kind: "shared_wildcard" }],
    ]);
    expect(unconfirmed.variablePreview.extractedEntries.map((item) => item.path)).toEqual(
      expect.arrayContaining(["事件.支线.状态", "命运点数", "主角.背包", "关系列表.艾莉亚", "关系列表.*._隐藏"]),
    );

    const confirmed = runLocalCheck(
      [],
      {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: true },
          { scope: "stat_data", path: "关系列表.艾莉亚", access: "write", source: "manual" },
          { scope: "stat_data", path: "关系列表.*._隐藏", access: "write", source: "manual" },
        ],
      },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    expect(confirmed.check?.gate).toBe("pass");
    expect(confirmed.check?.blockingFindings).toEqual([]);
    expect(
      confirmed.variablePreview.status === "ready"
        ? [
            confirmed.variablePreview.redWideScopeWarnings,
            confirmed.variablePreview.highYellowConfirmations,
            confirmed.variablePreview.yellowConfirmations,
          ]
        : null,
    ).toEqual([[], [], []]);

    // Red-tier writes remain blocked even when listed manually
    const redContent = `<% { setMessageVar("stat_data", {}); setMessageVar("stat_data.关系列表", {}); } %>`;
    const redResult = runLocalCheck(
      [],
      {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "*", access: "write", source: "manual" },
          { scope: "stat_data", path: "关系列表", access: "write", source: "manual" },
        ],
      },
      {
        saved: { worldbook: { entries: [{ content: redContent }] } },
        expectedCounts: { worldbook: 1, regex: 0, start: 0 },
      },
    );
    expect(redResult.check?.gate).toBe("block");
    expect(redResult.variablePreview.status).toBe("ready");
    if (redResult.variablePreview.status !== "ready") return;
    expect(redResult.variablePreview.redWideScopeWarnings.map((item) => [item.path, item.risk.kind])).toEqual([
      ["关系列表", "core_domain"],
      ["*", "root"],
    ]);
  });

  it("retains valid variable previews alongside partialParseWarning when another entry has a parse error", () => {
    const validEntry = { content: `<% { setMessageVar("stat_data.主角.背包", {}); } %>` };
    const brokenEntry = { content: `<% if ( { %>` };
    const { variablePreview } = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      {
        saved: { worldbook: { entries: [validEntry, brokenEntry] } },
        expectedCounts: { worldbook: 2, regex: 0, start: 0 },
      },
    );
    expect(variablePreview.status).toBe("ready");
    if (variablePreview.status !== "ready") return;
    expect(variablePreview.partialParseWarning).toBeTruthy();
    expect(variablePreview.highYellowConfirmations.map((item) => item.path)).toEqual(["主角.背包"]);
  });
});

describe("submission readiness preview", () => {
  it("reports auto-publish when only non-blocking warnings or info items exist", () => {
    const content = `<% {
      const helper = () => { var x = 1; return x; };
      const k = getvar("dyn");
      setvar(k, helper());
    } %>`;
    const { check } = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    const readiness = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 1,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: false,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm(),
      check,
    });
    expect(readiness.outcome).toBe("auto_publish");
    expect(readiness.requirements).toEqual([]);
  });

  it("reports manual review with specific fixable vs policy requirements when blocking findings exist", () => {
    const content = `<%
      setMessageVar("stat_data.主角.背包", {});
      setMessageVar("stat_data.关系列表", {});
      await fetch("https://example.org/api");
    %>`;
    const { check } = runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    const readiness = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 1,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: false,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm(),
      check,
    });
    expect(readiness.outcome).toBe("manual_review");
    expect(readiness.requirements.map((item) => [item.id, item.kind, item.action])).toEqual([
      ["variable-blockers", "manual_fixable", "variables"],
      ["variable-red-blockers", "manual_policy", "variables"],
      ["script-review-blockers", "manual_policy", "check"],
    ]);
  });

  it("blocks submission when required metadata or content is missing, and warns manual review when local check is absent", () => {
    const missingContent = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 0,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: true,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm({ title: "" }),
      check: null,
    });
    expect(missingContent.outcome).toBe("cannot_submit");
    expect(missingContent.requirements.map((item) => item.id)).toEqual(["metadata", "no-content", "pending-gallery"]);

    const missingCheck = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 1,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: false,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm(),
      check: null,
    });
    expect(missingCheck.outcome).toBe("manual_review");
    expect(missingCheck.requirements.map((item) => item.id)).toEqual(["missing-local-check"]);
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
