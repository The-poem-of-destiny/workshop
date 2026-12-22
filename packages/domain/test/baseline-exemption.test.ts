import { describe, expect, it } from "vitest";
import {
  areContentFilesIdentical,
  type CheckerFindingLike,
  computeFindingFingerprint,
  evaluateBaselineBlockingExemption,
  hasVariableUsageConfirmationsRegressed,
  indexProjectContent,
  isBlockingCheckerFinding,
  mapFindingToDomainEntryKey,
} from "../src/baseline-exemption.ts";
import { markWorldbookNames } from "../src/project-content.ts";

function worldbookJson(entries: unknown): string {
  return JSON.stringify({ entries });
}

function regexJson(scripts: unknown): string {
  return JSON.stringify(scripts);
}

describe("baseline-exemption domain rules", () => {
  it("Tier 0 exempts identical content even when currentReport hits CHECKER-LIMIT (>200k)", () => {
    const fileText = worldbookJson([{ uid: 1, comment: "Big", content: "<% /* huge */ %>" }]);
    const result = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: fileText, sha256: "same-hash" }],
      baselineFiles: [{ kind: "worldbook", text: fileText, sha256: "same-hash" }],
      currentHashes: { worldbook: "same-hash" },
      baselineHashes: { worldbook: "same-hash" },
      currentReport: {
        gate: "reject",
        findings: [{ ruleId: "CHECKER-LIMIT", severity: "high", title: "limit" }],
      },
      baselineReport: null,
    });
    expect(result.eligible).toBe(true);
    expect(result.tier).toBe("tier0_content_identical");
    expect(result.reason).toBe("exempted_content_identical");
  });

  it("Tier 0 normalizes pretty-printed JSON and same-source worldbook title/type prefix rename", () => {
    const baseObj = {
      entries: [
        {
          uid: 1,
          comment: "核心设定",
          content: "<% eval('1') %>",
          disable: false,
        },
      ],
    };
    markWorldbookNames(baseObj, { projectTitle: "旧标题", projectType: "角色" });
    const currObj = structuredClone(baseObj);
    markWorldbookNames(
      currObj,
      { projectTitle: "新标题", projectType: "玩法机制" },
      { projectTitle: "旧标题", projectType: "角色" },
    );
    const baselineText = JSON.stringify(baseObj, null, 2);
    const currentText = JSON.stringify({
      entries: [
        {
          disable: currObj.entries[0]!.disable,
          content: currObj.entries[0]!.content,
          comment: currObj.entries[0]!.comment,
          name: (currObj.entries[0] as Record<string, unknown>).name,
          uid: currObj.entries[0]!.uid,
        },
      ],
    });
    expect(
      areContentFilesIdentical({
        currentFiles: [{ kind: "worldbook", text: currentText }],
        baselineFiles: [{ kind: "worldbook", text: baselineText }],
        currentWorldbookContext: { projectTitle: "新标题", projectType: "玩法机制" },
        baselineWorldbookContext: { projectTitle: "旧标题", projectType: "角色" },
      }),
    ).toBe(true);

    const result = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currentText }],
      baselineFiles: [{ kind: "worldbook", text: baselineText }],
      currentWorldbookContext: { projectTitle: "新标题", projectType: "玩法机制" },
      baselineWorldbookContext: { projectTitle: "旧标题", projectType: "角色" },
      currentReport: {
        gate: "accept",
        findings: [
          {
            ruleId: "M1",
            severity: "high",
            carrierKind: "worldbook",
            rawKey: { kind: "worldbook", container: "array", index: 0 },
            index: 3,
          },
        ],
      },
    });
    expect(result.eligible).toBe(true);
    expect(result.tier).toBe("tier0_content_identical");

    // Pre-indexed content snapshots must produce identical Tier 0 normalization results.
    const currentIndex = indexProjectContent([{ kind: "worldbook", text: currentText }]);
    const baselineIndex = indexProjectContent([{ kind: "worldbook", text: baselineText }], {
      normalizeWorldbookTo: { projectTitle: "新标题", projectType: "玩法机制" },
      normalizeWorldbookFrom: { projectTitle: "旧标题", projectType: "角色" },
    });
    const preindexedResult = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currentText }],
      baselineFiles: [{ kind: "worldbook", text: baselineText }],
      currentWorldbookContext: { projectTitle: "新标题", projectType: "玩法机制" },
      baselineWorldbookContext: { projectTitle: "旧标题", projectType: "角色" },
      currentIndex,
      baselineIndex,
      currentReport: {
        gate: "accept",
        findings: [
          {
            ruleId: "M1",
            severity: "high",
            carrierKind: "worldbook",
            rawKey: { kind: "worldbook", container: "array", index: 0 },
            index: 3,
          },
        ],
      },
    });
    expect(preindexedResult).toEqual(result);
  });

  it("Tier 0 rejects when metadata is blocked or variable_usage manual confirmation regresses", () => {
    const fileText = worldbookJson([{ uid: 1, comment: "A", content: "plain" }]);

    const metaBlocked = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "block",
      currentFiles: [{ kind: "worldbook", text: fileText, sha256: "h1" }],
      baselineFiles: [{ kind: "worldbook", text: fileText, sha256: "h1" }],
      currentHashes: { worldbook: "h1" },
      baselineHashes: { worldbook: "h1" },
    });
    expect(metaBlocked.eligible).toBe(false);
    expect(metaBlocked.reason).toBe("metadata_blocked");

    const varRegressed = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: fileText, sha256: "h1" }],
      baselineFiles: [{ kind: "worldbook", text: fileText, sha256: "h1" }],
      currentHashes: { worldbook: "h1" },
      baselineHashes: { worldbook: "h1" },
      baselineVariableUsage: {
        schemaVersion: 1,
        entries: [{ scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: true }],
      },
      currentVariableUsage: { schemaVersion: 1, entries: [] },
    });
    expect(varRegressed.eligible).toBe(false);
    expect(varRegressed.reason).toBe("variable_usage_regressed");
  });

  it("Tier 1 exempts unchanged L-rule blocking entry when another unrelated entry changes", () => {
    const baseText = worldbookJson([
      { uid: 1, comment: "BlockEntry", content: "<% function exposed(){} %>" },
      { uid: 2, comment: "Other", content: "v1" },
    ]);
    const currText = worldbookJson([
      { uid: 1, comment: "BlockEntry", content: "<% function exposed(){} %>" },
      { uid: 2, comment: "Other", content: "v2 edited" },
    ]);
    const finding: CheckerFindingLike = {
      ruleId: "L3",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 0 },
      index: 3,
    };

    const result = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "reject", findings: [finding] },
      baselineReport: { gate: "reject", findings: [finding] },
    });
    expect(result.eligible).toBe(true);
    expect(result.tier).toBe("tier1_blocking_unchanged");
    expect(result.matchedEntryKeys).toEqual(["worldbook:uid:1"]);
  });

  it("Tier 1 rejects M1-M4 and red-tier VAR1/VAR3 when any other content entry changed", () => {
    const baseText = worldbookJson([
      { uid: 1, comment: "ExecEntry", content: "<% eval('1') %>" },
      { uid: 2, comment: "Other", content: "v1" },
    ]);
    const currText = worldbookJson([
      { uid: 1, comment: "ExecEntry", content: "<% eval('1') %>" },
      { uid: 2, comment: "Other", content: "v2" },
    ]);

    const m1Finding: CheckerFindingLike = {
      ruleId: "M1",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 0 },
      index: 3,
    };
    const m1Res = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "accept", findings: [m1Finding] },
      baselineReport: { gate: "accept", findings: [m1Finding] },
    });
    expect(m1Res.eligible).toBe(false);
    expect(m1Res.reason).toBe("dynamic_exec_or_io_requires_identical_content");

    const redVarFinding: CheckerFindingLike = {
      ruleId: "VAR1",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 0 },
      index: 3,
      riskEvidence: { variableScope: "stat_data", variablePath: "关系列表", wideScopeTier: "red" },
    };
    const redRes = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "accept", findings: [redVarFinding] },
      baselineReport: { gate: "accept", findings: [redVarFinding] },
    });
    expect(redRes.eligible).toBe(false);
    expect(redRes.reason).toBe("red_variable_requires_identical_content");
  });

  it("Tier 1 rejects regex reorder and index-fallback regex blockers", () => {
    const baseRegex = regexJson([
      { id: "r1", scriptName: "One", findRegex: "/a/", replaceString: "x" },
      { id: "r2", scriptName: "Two", findRegex: "/b/", replaceString: "y" },
    ]);
    const reorderedRegex = regexJson([
      { id: "r2", scriptName: "Two", findRegex: "/b/", replaceString: "y" },
      { id: "r1", scriptName: "One", findRegex: "/a/", replaceString: "x" },
    ]);
    const resReordered = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "regex", text: reorderedRegex }],
      baselineFiles: [{ kind: "regex", text: baseRegex }],
      currentReport: {
        gate: "reject",
        findings: [
          { ruleId: "L3", severity: "high", carrierKind: "regex", rawKey: { kind: "regex", index: 1 }, index: 0 },
        ],
      },
      baselineReport: {
        gate: "reject",
        findings: [
          { ruleId: "L3", severity: "high", carrierKind: "regex", rawKey: { kind: "regex", index: 0 }, index: 0 },
        ],
      },
    });
    expect(resReordered.eligible).toBe(false);
    expect(resReordered.reason).toBe("regex_reordered");

    const baseNoId = regexJson([
      { scriptName: "NoId", findRegex: "/a/", replaceString: "x" },
      { scriptName: "Other", findRegex: "/b/", replaceString: "v1" },
    ]);
    const currNoId = regexJson([
      { scriptName: "NoId", findRegex: "/a/", replaceString: "x" },
      { scriptName: "Other", findRegex: "/b/", replaceString: "v2" },
    ]);
    const noIdFinding: CheckerFindingLike = {
      ruleId: "L3",
      severity: "high",
      carrierKind: "regex",
      rawKey: { kind: "regex", index: 0 },
      index: 0,
    };
    const resNoId = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "regex", text: currNoId }],
      baselineFiles: [{ kind: "regex", text: baseNoId }],
      currentReport: { gate: "reject", findings: [noIdFinding] },
      baselineReport: { gate: "reject", findings: [noIdFinding] },
    });
    expect(resNoId.eligible).toBe(false);
    expect(resNoId.reason).toBe("regex_reordered");

    // Inserting a new regex script before an existing blocking regex changes pipeline order -> must reject
    const insertedRegex = regexJson([
      { id: "r0", scriptName: "Inserted", findRegex: "/z/", replaceString: "z" },
      { id: "r1", scriptName: "One", findRegex: "/a/", replaceString: "x" },
      { id: "r2", scriptName: "Two", findRegex: "/b/", replaceString: "y" },
    ]);
    const resInserted = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "regex", text: insertedRegex }],
      baselineFiles: [{ kind: "regex", text: baseRegex }],
      currentReport: {
        gate: "reject",
        findings: [
          { ruleId: "L3", severity: "high", carrierKind: "regex", rawKey: { kind: "regex", index: 1 }, index: 0 },
        ],
      },
      baselineReport: {
        gate: "reject",
        findings: [
          { ruleId: "L3", severity: "high", carrierKind: "regex", rawKey: { kind: "regex", index: 0 }, index: 0 },
        ],
      },
    });
    expect(resInserted.eligible).toBe(false);
    expect(resInserted.reason).toBe("regex_reordered");
  });

  it("Tier 1 rejects when EJS-PARSE or JS-PARSE makes AST analysis incomplete", () => {
    const baseText = worldbookJson([
      { uid: 1, comment: "BlockEntry", content: "<% function exposed(){} %>" },
      { uid: 2, comment: "Other", content: "v1" },
    ]);
    const currText = worldbookJson([
      { uid: 1, comment: "BlockEntry", content: "<% function exposed(){} %>" },
      { uid: 2, comment: "Other", content: "<% if ( { %>" },
    ]);
    const oldL3: CheckerFindingLike = {
      ruleId: "L3",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 0 },
      index: 3,
    };
    const parseErr: CheckerFindingLike = {
      ruleId: "EJS-PARSE",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 1 },
      index: 0,
    };
    const res = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: currText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "reject", findings: [oldL3, parseErr] },
      baselineReport: { gate: "reject", findings: [oldL3] },
    });
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe("checker_incomplete");
  });

  it("Tier 1 handles L6 collision order-invariance and rejects when a 3rd colliding entry is added or a related entry flips disable", () => {
    const baseText = worldbookJson([
      { uid: 10, comment: "A", content: "<% function dup(){} %>", disable: false },
      { uid: 20, comment: "B", content: "<% function dup(){} %>", disable: false },
      { uid: 30, comment: "C", content: "v1", disable: false },
    ]);
    const reorderedText = worldbookJson([
      { uid: 20, comment: "B", content: "<% function dup(){} %>", disable: false },
      { uid: 10, comment: "A", content: "<% function dup(){} %>", disable: false },
      { uid: 30, comment: "C", content: "v2", disable: false },
    ]);
    const baseL6: CheckerFindingLike = {
      ruleId: "L6",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 0 },
      relatedRawKeys: [
        { kind: "worldbook", container: "array", index: 0 },
        { kind: "worldbook", container: "array", index: 1 },
      ],
      collisionSymbol: "dup",
    };
    const currL6Reordered: CheckerFindingLike = {
      ruleId: "L6",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "array", index: 0 },
      relatedRawKeys: [
        { kind: "worldbook", container: "array", index: 0 },
        { kind: "worldbook", container: "array", index: 1 },
      ],
      collisionSymbol: "dup",
    };
    const exemptOk = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: reorderedText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "reject", findings: [currL6Reordered] },
      baselineReport: { gate: "reject", findings: [baseL6] },
    });
    expect(exemptOk.eligible).toBe(true);
    expect(exemptOk.tier).toBe("tier1_blocking_unchanged");

    const flippedText = worldbookJson([
      { uid: 10, comment: "A", content: "<% function dup(){} %>", disable: true },
      { uid: 20, comment: "B", content: "<% function dup(){} %>", disable: false },
      { uid: 30, comment: "C", content: "v2", disable: false },
    ]);
    const resFlipped = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: flippedText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "reject", findings: [baseL6] },
      baselineReport: { gate: "reject", findings: [baseL6] },
    });
    expect(resFlipped.eligible).toBe(false);
    expect(resFlipped.reason).toBe("related_entry_modified");

    const thirdL6: CheckerFindingLike = {
      ...baseL6,
      relatedRawKeys: [
        { kind: "worldbook", container: "array", index: 0 },
        { kind: "worldbook", container: "array", index: 1 },
        { kind: "worldbook", container: "array", index: 2 },
      ],
    };
    const resThird = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: reorderedText }],
      baselineFiles: [{ kind: "worldbook", text: baseText }],
      currentReport: { gate: "reject", findings: [thirdL6] },
      baselineReport: { gate: "reject", findings: [baseL6] },
    });
    expect(resThird.eligible).toBe(false);
    expect(resThird.reason).toBe("new_or_changed_finding");
  });

  it("Tier 1 rejects when start packHeader changed while a start blocker exists", () => {
    const baseStart = JSON.stringify({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "pack-1",
      name: "Pack A",
      officialContentVersion: "1.0.0",
      openings: [
        { id: "o1", name: "Opening 1", text: { value: "x", mode: "required" }, character: {}, selections: [] },
      ],
      contents: [],
    });
    const currStart = JSON.stringify({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "pack-1",
      name: "Pack B",
      officialContentVersion: "1.0.0",
      openings: [
        { id: "o1", name: "Opening 1", text: { value: "x", mode: "required" }, character: {}, selections: [] },
      ],
      contents: [],
    });
    const startFinding: CheckerFindingLike = {
      ruleId: "L3",
      severity: "high",
      carrierKind: "start",
      rawKey: { kind: "start", section: "opening", index: 0 },
      index: 0,
    };
    const res = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "start", text: currStart }],
      baselineFiles: [{ kind: "start", text: baseStart }],
      currentReport: { gate: "reject", findings: [startFinding] },
      baselineReport: { gate: "reject", findings: [startFinding] },
    });
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe("start_pack_header_modified");
  });

  it("maps legacy entryId without rawKey and produces identical fingerprints across object-keyed worldbook", () => {
    const wb = JSON.stringify({
      entries: {
        alpha: { uid: 42, comment: "Alpha", content: "<% function x(){} %>" },
      },
    });
    const idx = indexProjectContent([{ kind: "worldbook", text: wb }]);
    expect(idx).not.toBeNull();
    if (!idx) throw new Error("Expected content index");
    const withRawKey: CheckerFindingLike = {
      ruleId: "L3",
      severity: "high",
      carrierKind: "worldbook",
      rawKey: { kind: "worldbook", container: "object", objectKey: "alpha" },
      index: 5,
    };
    const legacyOnly: CheckerFindingLike = {
      ruleId: "L3",
      severity: "high",
      book: "worldbook.json",
      entryId: "0:worldbook.json:alpha",
      index: 5,
    };
    const r1 = mapFindingToDomainEntryKey(withRawKey, idx);
    const r2 = mapFindingToDomainEntryKey(legacyOnly, idx);
    expect(r1).toEqual(r2);
    expect(computeFindingFingerprint(withRawKey, r1)).toBe(computeFindingFingerprint(legacyOnly, r2));
    expect(isBlockingCheckerFinding({ ruleId: "M5", severity: "high" })).toBe(false);
    expect(isBlockingCheckerFinding({ ruleId: "VAR1", severity: "high" })).toBe(true);
  });

  it("defends against empty content inputs and still grants Tier 0 when currentReport has 0 blocking findings", () => {
    expect(
      areContentFilesIdentical({
        currentFiles: [],
        baselineFiles: [],
      }),
    ).toBe(false);

    const cleanFile = worldbookJson([{ uid: 1, comment: "BigClean", content: "<% const x = 1; void x; %>" }]);
    const modifiedFile = worldbookJson([{ uid: 1, comment: "BigClean", content: "<% const x = 2; void x; %>" }]);

    // Local 1M checker produces 0 blocking findings for a clean >200k script; Tier 0 must still pass when identical.
    const tier0Clean = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: cleanFile, sha256: "same" }],
      baselineFiles: [{ kind: "worldbook", text: cleanFile, sha256: "same" }],
      currentHashes: { worldbook: "same" },
      baselineHashes: { worldbook: "same" },
      currentReport: { gate: "accept", findings: [] },
      baselineReport: { gate: "accept", findings: [] },
    });
    expect(tier0Clean.eligible).toBe(true);
    expect(tier0Clean.tier).toBe("tier0_content_identical");

    // When content actually changed and report has 0 blocking findings, Tier 1 rejects as no_blocking_findings.
    const changedClean = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: modifiedFile, sha256: "diff" }],
      baselineFiles: [{ kind: "worldbook", text: cleanFile, sha256: "same" }],
      currentHashes: { worldbook: "diff" },
      baselineHashes: { worldbook: "same" },
      currentReport: { gate: "accept", findings: [] },
      baselineReport: { gate: "accept", findings: [] },
    });
    expect(changedClean.eligible).toBe(false);
    expect(changedClean.reason).toBe("no_blocking_findings");
  });

  it("Tier 0 blocks erasing or downgrading baseline auto write disclosures when extraction is incomplete (>200k CHECKER-LIMIT)", () => {
    const fileText = worldbookJson([{ uid: 1, comment: "Huge", content: "<% /* >200k */ %>" }]);
    const baselineUsage = {
      schemaVersion: 1 as const,
      entries: [
        { scope: "stat_data" as const, path: "关系列表", access: "write" as const, source: "auto" as const },
        { scope: "stat_data" as const, path: "事件.阶段", access: "write" as const, source: "auto" as const },
        {
          scope: "stat_data" as const,
          path: "主角.背包",
          access: "write" as const,
          source: "auto" as const,
          clearContainer: true,
        },
        { scope: "stat_data" as const, path: "世界.天气", access: "read" as const, source: "auto" as const },
      ],
    };
    const limitReport = {
      gate: "reject",
      findings: [{ ruleId: "CHECKER-LIMIT", severity: "high", title: "limit" }],
    };

    // Erasing a red-tier auto write must reject Tier 0 when CHECKER-LIMIT prevents server re-extraction.
    const erased = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: fileText, sha256: "same" }],
      baselineFiles: [{ kind: "worldbook", text: fileText, sha256: "same" }],
      currentHashes: { worldbook: "same" },
      baselineHashes: { worldbook: "same" },
      baselineVariableUsage: baselineUsage,
      currentVariableUsage: { schemaVersion: 1, entries: [] },
      currentReport: limitReport,
      extractionComplete: false,
    });
    expect(erased.eligible).toBe(false);
    expect(erased.reason).toBe("variable_usage_regressed");

    // Downgrading write -> read or dropping clearContainer on an auto write must also reject Tier 0.
    const downgraded = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: fileText, sha256: "same" }],
      baselineFiles: [{ kind: "worldbook", text: fileText, sha256: "same" }],
      currentHashes: { worldbook: "same" },
      baselineHashes: { worldbook: "same" },
      baselineVariableUsage: baselineUsage,
      currentVariableUsage: {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "关系列表", access: "read", source: "auto" },
          { scope: "stat_data", path: "事件.阶段", access: "write", source: "auto" },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto" },
        ],
      },
      currentReport: limitReport,
      extractionComplete: false,
    });
    expect(downgraded.eligible).toBe(false);
    expect(downgraded.reason).toBe("variable_usage_regressed");

    // Preserving all baseline write disclosures (reads are optional) still allows Tier 0 exemption.
    const preserved = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: [{ kind: "worldbook", text: fileText, sha256: "same" }],
      baselineFiles: [{ kind: "worldbook", text: fileText, sha256: "same" }],
      currentHashes: { worldbook: "same" },
      baselineHashes: { worldbook: "same" },
      baselineVariableUsage: baselineUsage,
      currentVariableUsage: {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "关系列表", access: "write", source: "auto" },
          { scope: "stat_data", path: "事件.阶段", access: "write", source: "manual" },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
        ],
      },
      currentReport: limitReport,
      extractionComplete: false,
    });
    expect(preserved.eligible).toBe(true);
    expect(preserved.tier).toBe("tier0_content_identical");
  });

  it("merges duplicate scope:path entries independently in hasVariableUsageConfirmationsRegressed", () => {
    const baseline = {
      schemaVersion: 1 as const,
      entries: [
        {
          scope: "stat_data" as const,
          path: "主角.背包",
          access: "write" as const,
          source: "manual" as const,
          clearContainer: true,
        },
      ],
    };

    // Later auto entry with clearContainer must NOT clobber earlier manual source.
    expect(
      hasVariableUsageConfirmationsRegressed(baseline, {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "主角.背包", access: "write", source: "manual" },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
        ],
      }),
    ).toBe(false);

    // Reverse order also preserves both manual and clearContainer.
    expect(
      hasVariableUsageConfirmationsRegressed(baseline, {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "manual" },
        ],
      }),
    ).toBe(false);

    // A manual read paired with an auto write must NOT satisfy a manual write confirmation.
    expect(
      hasVariableUsageConfirmationsRegressed(baseline, {
        schemaVersion: 1,
        entries: [
          { scope: "stat_data", path: "主角.背包", access: "read", source: "manual" },
          { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
        ],
      }),
    ).toBe(true);
  });
});
