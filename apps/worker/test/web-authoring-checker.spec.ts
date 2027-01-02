import { evaluateBaselineBlockingExemption, normalizeUploadedProjectContent } from "@workshop/domain";
import { describe, expect, it } from "vitest";
import { runLocalCheck } from "../web/src/features/projects/authoring/checker";
import { editCharacterPage, loadWorldbookAsset } from "../web/src/features/projects/authoring/preview";
import { evaluateSubmissionReadiness } from "../web/src/features/projects/authoring/submissionReadiness";
import { buildProjectExternalLinksSummaryAsync } from "../web/src/features/projects/project-external-links";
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
  it("writes the selected character page to the upload without moving author tags or changing the saved book", async () => {
    const original = { comment: "[DLC][角色][角色页][<港口]莉亚", content: "正文", uid: 2 };
    const other = { name: "[角色页][剧情]露娜", content: "另一条" };
    const saved = { entries: { a: original, b: other } };
    const edited = editCharacterPage(saved, "object:a");
    const name = "[DLC][角色][<港口]莉亚";
    expect(JSON.parse(await edited.file.text())).toEqual({
      entries: { a: { ...original, name, comment: name }, b: other },
    });
    const abbreviated = editCharacterPage(
      { entries: [{ name: "[DLC][角色]莉亚" }, { name: "[DLC][角色][旧标题]露娜" }] },
      "index:0",
    );
    const normalized = normalizeUploadedProjectContent(JSON.parse(await abbreviated.file.text()), "worldbook", {
      projectType: "角色",
      projectTitle: "新标题",
    });
    expect(normalized).toEqual({
      entries: [{ name: "[工坊][DLC][角色][新标题][角色页]莉亚" }, { name: "[工坊][DLC][角色][旧标题]露娜" }],
    });
    expect(edited.entries[0]?.rawName).toBe(original.comment);
    const toggledBack = editCharacterPage(edited.raw, "object:a", edited.file.name, edited.entries);
    expect(toggledBack.entries[0]?.rawName).toBe(original.comment);
    expect(original.comment).toBe("[DLC][角色][角色页][<港口]莉亚");
    expect(editCharacterPage(edited.raw, "object:b").entries[1]?.name).toBe("[剧情]露娜");
  });

  it("separates blocking findings, advisories, and info maintenance items while hiding reviewer-only details", async () => {
    const content = `<%
      function helper() { var localTmp = 1; return localTmp; }
      setMessageVar("stat_data.关系列表", {});
      setMessageVar("stat_data.事件.阶段", 1);
      const k = getvar("dyn");
      setvar(k, 2);
      while (true) { break; }
      await fetch("https://example.org/api");
    %>`;
    const { check, variablePreview } = await runLocalCheck(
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

  it("separates Red (non-confirmable) from High-Yellow & Yellow confirmations and clears Yellow/High-Yellow after confirmation", async () => {
    const content = `<% {
      setMessageVar("stat_data.主角.背包", {});
      setMessageVar("stat_data.关系列表.艾莉亚", { 好感度: 50 });
      const npc = getvar("npc");
      setMessageVar(\`stat_data.关系列表.\${npc}._隐藏\`, true);
      setMessageVar("stat_data.事件.支线.状态", "进行中");
      setMessageVar("stat_data.命运点数", 2);
    } %>`;
    const unconfirmed = await runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: { entries: [{ content }] } }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    expect(unconfirmed.check?.gate).toBe("block");
    expect(
      unconfirmed.check?.rawReport.findings.every(
        (finding) => finding.riskEvidence?.variableDeclarationAction === undefined,
      ),
    ).toBe(true);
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

    const confirmed = await runLocalCheck(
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
    const redResult = await runLocalCheck(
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

  it("retains valid variable previews alongside partialParseWarning when another entry has a parse error", async () => {
    const validEntry = { content: `<% { setMessageVar("stat_data.主角.背包", {}); } %>` };
    const brokenEntry = { content: `<% if ( { %>` };
    const { variablePreview } = await runLocalCheck(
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
  it("reports auto-publish when only non-blocking warnings or info items exist", async () => {
    const content = `<% {
      const helper = () => { var x = 1; return x; };
      const k = getvar("dyn");
      setvar(k, helper());
    } %>`;
    const { check } = await runLocalCheck(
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

  it("reports manual review with specific fixable vs policy requirements when blocking findings exist", async () => {
    const content = `<%
      setMessageVar("stat_data.主角.背包", {});
      setMessageVar("stat_data.关系列表", {});
      await fetch("https://example.org/api");
    %>`;
    const { check } = await runLocalCheck(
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

  it("predicts manual review for >200k JS scripts when remote checker is disabled, and auto-publish via Tier 0 when identical to published baseline", async () => {
    const bigContent = `<% { const payload = "${"a".repeat(210_000)}"; void payload; } %>`;
    const bigFileText = JSON.stringify({ entries: [{ uid: 1, comment: "Big", content: bigContent }] });
    const { check } = await runLocalCheck(
      [],
      { schemaVersion: 1, entries: [] },
      { saved: { worldbook: JSON.parse(bigFileText) }, expectedCounts: { worldbook: 1, regex: 0, start: 0 } },
    );
    expect(check).not.toBeNull();
    if (!check) return;
    expect(check.gate).toBe("pass");

    // Without baseline and without remote checker -> must NOT falsely claim auto_publish
    const noRemote = evaluateSubmissionReadiness({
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
      remoteCheckerEnabled: false,
    });
    expect(noRemote.outcome).toBe("manual_review");
    expect(noRemote.requirements.map((r) => r.id)).toContain("server-checker-limit");

    // With remote checker enabled (<6 MiB) -> server can fall back to remote checker and auto-publish
    const withRemote = evaluateSubmissionReadiness({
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
      remoteCheckerEnabled: true,
    });
    expect(withRemote.outcome).toBe("auto_publish");

    // Even without remote checker, Tier 0 identical published baseline exempts >200k unchanged content
    // even when the browser's 1M local check produces 0 blocking findings in check.rawReport.
    const tier0Exemption = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: bigFileText, sha256: "same" }],
      baselineFiles: [{ kind: "worldbook", text: bigFileText, sha256: "same" }],
      currentHashes: { worldbook: "same" },
      baselineHashes: { worldbook: "same" },
      currentReport: check.rawReport,
      baselineReport: check.rawReport,
    });
    expect(tier0Exemption.eligible).toBe(true);
    expect(tier0Exemption.tier).toBe("tier0_content_identical");
    const tier0Exempt = evaluateSubmissionReadiness({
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
      remoteCheckerEnabled: false,
      baselineExemption: tier0Exemption,
    });
    expect(tier0Exempt.outcome).toBe("auto_publish");
    expect(tier0Exempt.baselineExemptionTier).toBe("tier0_content_identical");

    // If the >200k script actually changed, Tier 0 must NOT apply and readiness stays manual_review.
    const changedBigText = JSON.stringify({
      entries: [{ uid: 1, comment: "BigScript", content: `<% { const s = "${"b".repeat(210_000)}"; void s; } %>` }],
    });
    const tier0Changed = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: changedBigText, sha256: "changed" }],
      baselineFiles: [{ kind: "worldbook", text: bigFileText, sha256: "same" }],
      currentHashes: { worldbook: "changed" },
      baselineHashes: { worldbook: "same" },
      currentReport: check.rawReport,
      baselineReport: check.rawReport,
    });
    expect(tier0Changed.eligible).toBe(false);
    const changedReadiness = evaluateSubmissionReadiness({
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
      remoteCheckerEnabled: false,
      baselineExemption: tier0Changed,
    });
    expect(changedReadiness.outcome).toBe("manual_review");
  });

  it("predicts Tier 1 baseline exemption for unchanged L-rule blockers and rejects M1 when another entry changes", async () => {
    const baseText = JSON.stringify({
      entries: [
        { uid: 1, comment: "Block", content: "<% function exposed(){} %>" },
        { uid: 2, comment: "Safe", content: "v1" },
      ],
    });
    const currText = JSON.stringify({
      entries: [
        { uid: 1, comment: "Block", content: "<% function exposed(){} %>" },
        { uid: 2, comment: "Safe", content: "v2" },
      ],
    });
    const baseCheck = (
      await runLocalCheck(
        [],
        { schemaVersion: 1, entries: [] },
        { saved: { worldbook: JSON.parse(baseText) }, expectedCounts: { worldbook: 2, regex: 0, start: 0 } },
      )
    ).check;
    const currCheck = (
      await runLocalCheck(
        [],
        { schemaVersion: 1, entries: [] },
        { saved: { worldbook: JSON.parse(currText) }, expectedCounts: { worldbook: 2, regex: 0, start: 0 } },
      )
    ).check;
    const tier1Exemption = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: currCheck?.rawReport ?? null,
      baselineReport: baseCheck?.rawReport ?? null,
    });

    const exempted = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 2,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: false,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm(),
      check: currCheck,
      baselineExemption: tier1Exemption,
    });
    expect(exempted.outcome).toBe("auto_publish");
    expect(exempted.baselineExemptionTier).toBe("tier1_blocking_unchanged");

    // Tier 1 + >200k script without remote checker must NOT claim auto_publish
    const currHugeText = JSON.stringify({
      entries: [
        { uid: 1, comment: "Block", content: "<% function exposed(){} %>" },
        { uid: 2, comment: "HugeSafe", content: `<% { const s = "${"a".repeat(210_000)}"; void s; } %>` },
      ],
    });
    const currHugeCheck = (
      await runLocalCheck(
        [],
        { schemaVersion: 1, entries: [] },
        { saved: { worldbook: JSON.parse(currHugeText) }, expectedCounts: { worldbook: 2, regex: 0, start: 0 } },
      )
    ).check;
    const tier1HugeExemption = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currHugeText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: currHugeCheck?.rawReport ?? null,
      baselineReport: baseCheck?.rawReport ?? null,
    });
    expect(tier1HugeExemption.tier).toBe("tier1_blocking_unchanged");
    const tier1HugeReadiness = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 2,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: false,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm(),
      check: currHugeCheck,
      remoteCheckerEnabled: false,
      baselineExemption: tier1HugeExemption,
    });
    expect(tier1HugeReadiness.outcome).toBe("manual_review");
    expect(tier1HugeReadiness.requirements.map((r) => r.id)).toContain("server-checker-limit");

    // M1 in modified project must stay manual_review
    const baseM1 = JSON.stringify({
      entries: [
        { uid: 1, comment: "Eval", content: "<% eval('1') %>" },
        { uid: 2, comment: "Safe", content: "v1" },
      ],
    });
    const currM1 = JSON.stringify({
      entries: [
        { uid: 1, comment: "Eval", content: "<% eval('1') %>" },
        { uid: 2, comment: "Safe", content: "v2" },
      ],
    });
    const baseM1Check = (
      await runLocalCheck(
        [],
        { schemaVersion: 1, entries: [] },
        { saved: { worldbook: JSON.parse(baseM1) }, expectedCounts: { worldbook: 2, regex: 0, start: 0 } },
      )
    ).check;
    const currM1Check = (
      await runLocalCheck(
        [],
        { schemaVersion: 1, entries: [] },
        { saved: { worldbook: JSON.parse(currM1) }, expectedCounts: { worldbook: 2, regex: 0, start: 0 } },
      )
    ).check;
    const m1Exemption = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currM1 }],
      baselineFiles: [{ kind: "worldbook", text: baseM1 }],
      currentReport: currM1Check?.rawReport ?? null,
      baselineReport: baseM1Check?.rawReport ?? null,
    });

    const notExempted = evaluateSubmissionReadiness({
      hasWorkingVersion: true,
      frozen: false,
      checkingFiles: false,
      inventoryLoading: false,
      inventoryError: null,
      inventoryProvenance: "confirmed",
      savedEntryCount: 2,
      pendingFileLabels: [],
      fileError: false,
      pendingCover: false,
      pendingGallery: false,
      metadataDirty: false,
      metadataInvalid: false,
      metadataError: null,
      metadataIssue: null,
      form: sampleForm(),
      check: currM1Check,
      baselineExemption: m1Exemption,
    });
    expect(notExempted.outcome).toBe("manual_review");
    expect(notExempted.baselineExemptionTier).toBeNull();
  });
});

describe("project detail external links summary", () => {
  it("groups links by hostname and distinguishes trusted wsrv.nl media from unlisted hosts", async () => {
    const summary = await buildProjectExternalLinksSummaryAsync({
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

it("counts astral code points accurately on worldbook load and preserves rawName", async () => {
  const raw = { entries: [{ uid: 0, comment: "入口", content: "冒险🌟记录", constant: true, enabled: true }] };
  const loaded = await loadWorldbookAsset(new File([JSON.stringify(raw)], "book.json", { type: "application/json" }), {
    projectType: "玩法机制",
    projectTitle: "星海",
  });
  expect(loaded.ok).toBe(true);
  if (!loaded.ok) return;
  expect(loaded.value.entries[0]?.contentChars).toBe(5);
  expect(loaded.value.entries[0]?.rawName).toBe("入口");
});
