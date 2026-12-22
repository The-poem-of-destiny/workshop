import { analyzeProjectCodeV2, type CheckerReport, LOCAL_CHECKER_LIMITS } from "@workshop/content";
import { collectReportFindingFingerprints, indexProjectContent } from "@workshop/domain";
import { describe, expect, it } from "vitest";
import type { AdminSubmissionDetail } from "../web/src/api";
import {
  type CheckFinding,
  type CheckReport,
  isBlockingFinding,
  parseCheckReport,
} from "../web/src/features/review/check-report";
import {
  buildLocalRecheckBinding,
  canReuseServerBaselineFingerprints,
  canSplitReviewDecisionBaselineBlocking,
  classifyLocalRecheck,
  collectChangedEntryKeysFromDiff,
  hasRegexSequenceChangedInDiff,
  hasStartPackHeaderChangedInDiff,
  inferBaselineAssetKinds,
  isSameLocalRecheckBinding,
  LOCAL_CHECKER_REVISION,
  partitionIncrementalFindings,
  shouldAutoRunLocalRecheck,
  shouldOfferLocalRecheck,
} from "../web/src/features/review/local-recheck";

function makeFinding(overrides: Partial<CheckFinding>): CheckFinding {
  return {
    ruleId: "L1",
    severity: "high",
    title: "test",
    detail: "",
    suggestion: "",
    visibility: "uploader_detailed",
    entryId: "0:worldbook.json:0",
    book: "worldbook.json",
    entry: "Entry 0",
    uid: 0,
    line: 1,
    column: 1,
    index: null,
    riskEvidence: null,
    ...overrides,
  };
}

function makeDetail(overrides?: {
  status?: string;
  checkStatus?: string;
  routeGate?: string | null;
  versionId?: string;
  manifestHash?: string | null;
  checkReportHash?: string | null;
  checkerVersion?: string | null;
}): AdminSubmissionDetail {
  return {
    submission: {
      id: "sub-1",
      projectId: "proj-1",
      versionId: overrides?.versionId ?? "ver-1",
      status: overrides?.status ?? "pending",
      submittedBy: "user-1",
      submittedAt: "2026-12-17T00:00:00.000Z",
      resolvedAt: null,
      clientGate: "pass",
      clientCheckerVersion: "v2",
      checkStatus: overrides?.checkStatus ?? "needs_human",
      checkAttempts: 1,
      checkError: null,
      checkReport: null,
      checkReportHash: overrides?.checkReportHash !== undefined ? overrides.checkReportHash : "rep-hash-1",
      reportCleanedAt: null,
      routeGate: overrides?.routeGate !== undefined ? overrides.routeGate : "block",
      durationMs: 12,
      checkedAt: "2026-12-17T00:00:01.000Z",
      checkerVersion: overrides?.checkerVersion !== undefined ? overrides.checkerVersion : "rev-1",
      autoPublishedAt: null,
    },
    project: {
      id: "proj-1",
      title: "Test Project",
      summary: null,
      changelog: null,
      description: null,
      visibility: "private",
      author: { id: "user-1", name: "Author" },
    },
    version: {
      id: overrides?.versionId ?? "ver-1",
      versionNo: 1,
      title: "Test Project",
      summary: null,
      changelog: null,
      description: null,
      projectType: "世界与事件",
      includedTypes: [],
      searchTags: [],
      variableUsage: null,
      manifestHash: overrides?.manifestHash !== undefined ? overrides.manifestHash : "abcdef1234567890",
      createdAt: "2026-12-17T00:00:00.000Z",
    },
    assets: [
      {
        id: "a1",
        kind: "worldbook",
        sha256: "sha1",
        bytes: 120,
        mime: "application/json",
        r2Key: "projects/proj-1/ver-1/worldbook.json",
      },
    ],
    review: null,
  };
}

function makeServerReport(overrides?: Partial<CheckReport>): CheckReport {
  return {
    gate: "accept",
    audit: "green",
    certification: "pass",
    engine: "v2",
    parserCompatibility: "test",
    generatedAt: "2026-12-17T00:00:01.000Z",
    routeGate: "block",
    metadata: { gate: "pass", findings: [] },
    files: [],
    findings: [],
    removedFindings: [],
    raw: {},
    ...overrides,
  };
}

function makeLocalReport(overrides?: Partial<CheckerReport>): CheckerReport {
  return {
    generatedAt: "2026-12-17T00:00:02.000Z",
    tool: "Poem Workshop EJS / Regex Check",
    standard: "PW-CODE-CHECK-v1",
    engine: "v2",
    policyVersion: "2026.04",
    parserCompatibility: "test",
    phase: "server",
    gate: "accept",
    audit: "green",
    certification: "pass",
    rules: "all",
    files: [],
    findings: [],
    ...overrides,
  };
}

describe("review check-report isBlockingFinding", () => {
  it("matches all blocking rules and excludes warn-only rules like VAR2 and M5", () => {
    expect(isBlockingFinding(makeFinding({ ruleId: "L1", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "L7", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "M1", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "M4", severity: "warn" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "VAR1", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "VAR3", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "FILE", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "CHECKER-LIMIT", severity: "high" }))).toBe(true);
    expect(isBlockingFinding(makeFinding({ ruleId: "CHECKER-INTERNAL", severity: "high" }))).toBe(true);

    expect(isBlockingFinding(makeFinding({ ruleId: "VAR2", severity: "warn" }))).toBe(false);
    expect(isBlockingFinding(makeFinding({ ruleId: "M5", severity: "high" }))).toBe(false);
    expect(isBlockingFinding(makeFinding({ ruleId: "U2", severity: "warn" }))).toBe(false);
    expect(isBlockingFinding(makeFinding({ ruleId: "AH1", severity: "hint" }))).toBe(false);
  });
});

describe("review local full recheck eligibility, tiering, and binding", () => {
  it("offers local recheck for every pending submission and auto-runs when assets exist and not checking", () => {
    const limitReport = makeServerReport({
      findings: [makeFinding({ ruleId: "CHECKER-LIMIT", severity: "high" })],
    });
    expect(shouldOfferLocalRecheck(makeDetail(), limitReport, "block")).toBe(true);
    expect(shouldOfferLocalRecheck(makeDetail({ checkStatus: "failed", routeGate: null }), null, null)).toBe(true);
    expect(shouldOfferLocalRecheck(makeDetail({ checkStatus: "needs_human", routeGate: null }), null, null)).toBe(true);
    expect(
      shouldOfferLocalRecheck(
        makeDetail({ checkStatus: "needs_human", routeGate: "block" }),
        makeServerReport({ findings: [makeFinding({ ruleId: "M1", severity: "high" })] }),
        "block",
      ),
    ).toBe(true);
    expect(
      shouldOfferLocalRecheck(
        makeDetail({ checkStatus: "done", routeGate: "warn" }),
        makeServerReport({ findings: [makeFinding({ ruleId: "VAR2", severity: "warn" })] }),
        "warn",
      ),
    ).toBe(true);

    // Not offered when already resolved
    expect(shouldOfferLocalRecheck(makeDetail({ status: "approved" }), limitReport, "block")).toBe(false);
    expect(shouldOfferLocalRecheck(makeDetail({ status: "rejected" }), limitReport, "block")).toBe(false);

    // Auto-run only for pending submissions with checkable assets and idle server check
    expect(shouldAutoRunLocalRecheck(makeDetail({ checkStatus: "needs_human" }), false)).toBe(true);
    expect(shouldAutoRunLocalRecheck(makeDetail({ checkStatus: "done" }), false)).toBe(true);
    expect(shouldAutoRunLocalRecheck(makeDetail({ checkStatus: "queued" }), false)).toBe(false);
    expect(shouldAutoRunLocalRecheck(makeDetail({ checkStatus: "running" }), false)).toBe(false);
    expect(shouldAutoRunLocalRecheck(makeDetail({ checkStatus: "needs_human" }), true)).toBe(false);
    expect(shouldAutoRunLocalRecheck(makeDetail({ status: "approved" }), false)).toBe(false);
  });

  it("classifies Tier 1 (clean) with structured quick-approve reason only when code and server metadata are clean", () => {
    const detail = makeDetail();
    const binding = buildLocalRecheckBinding(detail, 1);

    const tier1 = classifyLocalRecheck({
      binding,
      localReport: makeLocalReport(),
      localGate: "pass",
      fileCount: 1,
      checkedAllAssets: true,
      serverReport: makeServerReport({ metadata: { gate: "pass", findings: [] } }),
      elapsedMs: 42,
    });
    expect(tier1.tier).toBe("clean");
    expect(tier1.quickApproveReason).toBe("[本地完整复核通过] checker=v2/2026.04 manifest=abcdef12 findings=0");
    expect((tier1.quickApproveReason ?? "").length).toBeGreaterThanOrEqual(8);

    // Missing server metadata report (DO failed before running) must fall back to Tier 2
    const unverifiedMeta = classifyLocalRecheck({
      binding,
      localReport: makeLocalReport(),
      localGate: "pass",
      fileCount: 1,
      checkedAllAssets: true,
      serverReport: null,
      elapsedMs: 42,
    });
    expect(unverifiedMeta.tier).toBe("inspect");
    expect(unverifiedMeta.metadataUnverified).toBe(true);
    expect(unverifiedMeta.quickApproveReason).toBeNull();

    // Server metadata warn/block must fall back to Tier 2
    const warnMeta = classifyLocalRecheck({
      binding,
      localReport: makeLocalReport(),
      localGate: "pass",
      fileCount: 1,
      checkedAllAssets: true,
      serverReport: makeServerReport({
        metadata: { gate: "warn", findings: [{ field: "title", severity: "warn", message: "check" }] },
      }),
      elapsedMs: 42,
    });
    expect(warnMeta.tier).toBe("inspect");
    expect(warnMeta.quickApproveReason).toBeNull();

    // Zero checked files or non-pass metadata gate must fall back to Tier 2 (fail-closed)
    expect(
      classifyLocalRecheck({
        binding,
        localReport: makeLocalReport(),
        localGate: "pass",
        fileCount: 0,
        checkedAllAssets: true,
        serverReport: makeServerReport({ metadata: { gate: "pass", findings: [] } }),
        elapsedMs: 1,
      }).tier,
    ).toBe("inspect");
    expect(
      classifyLocalRecheck({
        binding,
        localReport: makeLocalReport(),
        localGate: "pass",
        fileCount: 1,
        checkedAllAssets: true,
        serverReport: makeServerReport({ metadata: { gate: "unknown", findings: [] } }),
        elapsedMs: 1,
      }).tier,
    ).toBe("inspect");

    // Any local warn/high/hint finding must fall back to Tier 2
    const withVar2 = classifyLocalRecheck({
      binding,
      localReport: makeLocalReport({
        certification: "review",
        audit: "yellow",
        findings: [
          {
            ruleId: "VAR2",
            severity: "warn",
            title: "动态写入",
            detail: "",
            suggestion: "",
            visibility: "uploader_detailed",
            entryId: "0:worldbook.json:0",
            book: "worldbook.json",
            entry: "Entry",
            uid: 0,
            line: 1,
            column: 1,
            index: 0,
            bookOrder: 0,
            entryOrder: 0,
          },
        ],
      }),
      localGate: "warn",
      fileCount: 1,
      checkedAllAssets: true,
      serverReport: makeServerReport({ metadata: { gate: "pass", findings: [] } }),
      elapsedMs: 42,
    });
    expect(withVar2.tier).toBe("inspect");
    expect(withVar2.quickApproveReason).toBeNull();
  });

  it("invalidates binding when submission, version, manifestHash, reportHash, or sessionGeneration changes", () => {
    const base = buildLocalRecheckBinding(makeDetail(), 1);
    expect(isSameLocalRecheckBinding(base, buildLocalRecheckBinding(makeDetail(), 1))).toBe(true);
    expect(isSameLocalRecheckBinding(base, buildLocalRecheckBinding(makeDetail(), 2))).toBe(false);
    expect(isSameLocalRecheckBinding(base, buildLocalRecheckBinding(makeDetail({ versionId: "ver-2" }), 1))).toBe(
      false,
    );
    expect(
      isSameLocalRecheckBinding(base, buildLocalRecheckBinding(makeDetail({ manifestHash: "other-hash" }), 1)),
    ).toBe(false);
    expect(
      isSameLocalRecheckBinding(base, buildLocalRecheckBinding(makeDetail({ checkReportHash: "rep-hash-2" }), 1)),
    ).toBe(false);
  });

  it("partitions incremental vs baseline findings accurately and fails open on unmapped findings", () => {
    const baseText = JSON.stringify({
      entries: [
        { uid: 1, comment: "OldBlock", content: "<% function exposedOld(){} %>" },
        { uid: 2, comment: "Clean", content: "plain" },
      ],
    });
    const currText = JSON.stringify({
      entries: [
        { uid: 1, comment: "OldBlock", content: "<% function exposedOld(){} %>" },
        { uid: 2, comment: "Clean", content: "<% eval('newRisk') %>" },
      ],
    });
    const baseReport = analyzeProjectCodeV2([{ fileName: "worldbook.json", type: "worldbook", text: baseText }], {
      limits: LOCAL_CHECKER_LIMITS,
    });
    const currReport = analyzeProjectCodeV2([{ fileName: "worldbook.json", type: "worldbook", text: currText }], {
      limits: LOCAL_CHECKER_LIMITS,
    });
    const baseIndex = indexProjectContent([{ kind: "worldbook", text: baseText }]);
    const currIndex = indexProjectContent([{ kind: "worldbook", text: currText }]);
    expect(baseIndex).not.toBeNull();
    expect(currIndex).not.toBeNull();
    if (!baseIndex || !currIndex) return;

    const baselineFingerprints = new Set(collectReportFindingFingerprints(baseReport, baseIndex).fingerprints);
    const parsedCurr = parseCheckReport(currReport);
    expect(parsedCurr).not.toBeNull();
    if (!parsedCurr) return;

    const partition = partitionIncrementalFindings({
      parsedFindings: parsedCurr.findings,
      rawFindings: currReport.findings,
      contentIndex: currIndex,
      baselineFingerprints,
    });
    expect(partition.baselineFindings.some((f) => f.ruleId === "L3")).toBe(true);
    expect(partition.incrementalFindings.some((f) => f.ruleId === "M1")).toBe(true);
    expect(partition.incrementalFindings.some((f) => f.ruleId === "L3")).toBe(false);
    expect(partition.incrementalBlockingCount).toBeGreaterThanOrEqual(1);
    expect(partition.baselineBlockingCount).toBeGreaterThanOrEqual(1);

    // Fail-open: when contentIndex is null, every finding stays in incrementalFindings
    const failOpen = partitionIncrementalFindings({
      parsedFindings: parsedCurr.findings,
      rawFindings: currReport.findings,
      contentIndex: null,
      baselineFingerprints,
    });
    expect(failOpen.baselineFindings).toHaveLength(0);
    expect(failOpen.incrementalFindings).toHaveLength(parsedCurr.findings.length);
    expect(failOpen.unmappedCount).toBe(parsedCurr.findings.length);

    // Regex reorder / index-fallback regex findings must stay in incrementalFindings (fail-open)
    const noIdRegexText = JSON.stringify([
      { scriptName: "NoId", findRegex: "/a/", replaceString: "<script>eval('1')</script>" },
    ]);
    const regexReport = analyzeProjectCodeV2([{ fileName: "regex.json", type: "regex", text: noIdRegexText }], {
      limits: LOCAL_CHECKER_LIMITS,
    });
    const regexIndex = indexProjectContent([{ kind: "regex", text: noIdRegexText }]);
    const parsedRegex = parseCheckReport(regexReport);
    expect(regexIndex).not.toBeNull();
    expect(parsedRegex).not.toBeNull();
    if (regexIndex && parsedRegex) {
      const regexFingerprints = new Set(collectReportFindingFingerprints(regexReport, regexIndex).fingerprints);
      const regexPartition = partitionIncrementalFindings({
        parsedFindings: parsedRegex.findings,
        rawFindings: regexReport.findings,
        contentIndex: regexIndex,
        baselineFingerprints: regexFingerprints,
        regexSequenceChanged: false,
      });
      expect(regexPartition.baselineFindings).toHaveLength(0);
      expect(regexPartition.incrementalFindings.length).toBe(parsedRegex.findings.length);
    }

    // Regex addition/deletion (even without reorder) must keep ID-keyed regex findings in incrementalFindings (fail-open)
    const idRegexText = JSON.stringify([
      { id: "rx-1", scriptName: "WithId", findRegex: "/a/", replaceString: "<script>eval('1')</script>" },
    ]);
    const idRegexReport = analyzeProjectCodeV2([{ fileName: "regex.json", type: "regex", text: idRegexText }], {
      limits: LOCAL_CHECKER_LIMITS,
    });
    const idRegexIndex = indexProjectContent([{ kind: "regex", text: idRegexText }]);
    const parsedIdRegex = parseCheckReport(idRegexReport);
    expect(idRegexIndex).not.toBeNull();
    expect(parsedIdRegex).not.toBeNull();
    if (idRegexIndex && parsedIdRegex) {
      const idRegexFingerprints = new Set(collectReportFindingFingerprints(idRegexReport, idRegexIndex).fingerprints);
      const addedRegexDiff = {
        versionId: "v2",
        previousVersionId: "v1",
        versionNo: 2,
        previousVersionNo: 1,
        findingBaseline: { versionId: "v1", submissionId: "s1", available: true },
        metadata: { before: null, after: {} },
        worldbook: { added: [], modified: [], deleted: [], unchanged: 0, entries: [] },
        regex: {
          added: [{ entryKey: "id:rx-2", name: "Added", before: null, after: {} }],
          modified: [],
          deleted: [],
          reordered: [],
          unchanged: 1,
          entries: [],
        },
        start: { added: [], modified: [], deleted: [], unchanged: 0, entries: [] },
        cover: { changed: false, beforeSha256: null, afterSha256: null },
        findings: null,
      };
      expect(hasRegexSequenceChangedInDiff(addedRegexDiff)).toBe(true);
      const seqChangedPartition = partitionIncrementalFindings({
        parsedFindings: parsedIdRegex.findings,
        rawFindings: idRegexReport.findings,
        contentIndex: idRegexIndex,
        baselineFingerprints: idRegexFingerprints,
        regexSequenceChanged: hasRegexSequenceChangedInDiff(addedRegexDiff),
      });
      expect(seqChangedPartition.baselineFindings).toHaveLength(0);
      expect(seqChangedPartition.incrementalFindings.length).toBe(parsedIdRegex.findings.length);
    }

    // canReuseServerBaselineFingerprints requires exact checker revision match and rejects drift or diffError
    const serverDetail = makeDetail({ checkerVersion: LOCAL_CHECKER_REVISION });
    const activeResult = classifyLocalRecheck({
      binding: buildLocalRecheckBinding(serverDetail, 1),
      localReport: currReport,
      localGate: "block",
      checkerFiles: [{ fileName: "worldbook.json", type: "worldbook", text: currText }],
      fileCount: 1,
      checkedAllAssets: true,
      serverReport: makeServerReport({ engine: "v2" }),
      elapsedMs: 10,
    });
    const validDiff = {
      versionId: "v2",
      previousVersionId: "v1",
      versionNo: 2,
      previousVersionNo: 1,
      findingBaseline: {
        versionId: "v1",
        submissionId: "s1",
        available: true,
        source: "stored" as const,
        checkerVersionMatches: true,
        baselineFingerprints: [...baselineFingerprints],
      },
      metadata: { before: null, after: {} },
      worldbook: { added: [], modified: [], deleted: [], unchanged: 1, entries: [] },
      regex: { added: [], modified: [], deleted: [], reordered: [], unchanged: 0, entries: [] },
      start: { added: [], modified: [], deleted: [], unchanged: 0, entries: [] },
      cover: { changed: false, beforeSha256: null, afterSha256: null },
      findings: null,
    };
    expect(
      canReuseServerBaselineFingerprints({
        detail: serverDetail,
        diff: validDiff,
        diffError: null,
        serverReport: makeServerReport({ engine: "v2" }),
        activeResult,
      }),
    ).toBe(true);
    expect(
      canReuseServerBaselineFingerprints({
        detail: makeDetail({ checkerVersion: "stale-checker-revision" }),
        diff: validDiff,
        diffError: null,
        serverReport: makeServerReport({ engine: "v2" }),
        activeResult,
      }),
    ).toBe(false);
    expect(
      canReuseServerBaselineFingerprints({
        detail: serverDetail,
        diff: validDiff,
        diffError: "network error",
        serverReport: makeServerReport({ engine: "v2" }),
        activeResult,
      }),
    ).toBe(false);

    expect(
      inferBaselineAssetKinds({
        versionId: "v2",
        previousVersionId: "v1",
        versionNo: 2,
        previousVersionNo: 1,
        findingBaseline: { versionId: "v1", submissionId: "s1", available: true },
        metadata: { before: null, after: {} },
        worldbook: { added: [], modified: [], deleted: [], unchanged: 2, entries: [] },
        regex: {
          added: [{ entryKey: "r1", name: "R1", before: null, after: {} }],
          modified: [],
          deleted: [],
          unchanged: 0,
          entries: [],
        },
        start: {
          added: [],
          modified: [],
          deleted: [{ entryKey: "opening:1", name: "O1", before: {}, after: null }],
          unchanged: 0,
          entries: [],
        },
        cover: { changed: false, beforeSha256: null, afterSha256: null },
        findings: null,
      }),
    ).toEqual(["worldbook", "start"]);
  });

  it("never folds modified-entry findings (even at same offset) or unmodified M1-M4/red VAR1 capabilities", () => {
    const baseText = JSON.stringify({
      entries: [
        {
          uid: 1,
          comment: "ModifiedEntry",
          content: "<% function exposed(){} const c = document.cookie; %>\nold tail",
        },
        { uid: 2, comment: "UnmodifiedHighRisk", content: "<% eval('1'); setMessageVar('stat_data.关系列表', {}); %>" },
        { uid: 3, comment: "UnmodifiedLowRisk", content: "<% function oldLow(){} %>" },
      ],
    });
    const currText = JSON.stringify({
      entries: [
        {
          uid: 1,
          comment: "ModifiedEntry",
          content: "<% function exposed(){} const c = document.cookie; %>\nnew tail added",
        },
        { uid: 2, comment: "UnmodifiedHighRisk", content: "<% eval('1'); setMessageVar('stat_data.关系列表', {}); %>" },
        { uid: 3, comment: "UnmodifiedLowRisk", content: "<% function oldLow(){} %>" },
      ],
    });
    const baseReport = analyzeProjectCodeV2([{ fileName: "worldbook.json", type: "worldbook", text: baseText }], {
      limits: LOCAL_CHECKER_LIMITS,
      variableUsage: null,
      enforceVariableUsage: true,
    });
    const currReport = analyzeProjectCodeV2([{ fileName: "worldbook.json", type: "worldbook", text: currText }], {
      limits: LOCAL_CHECKER_LIMITS,
      variableUsage: null,
      enforceVariableUsage: true,
    });
    const baseIndex = indexProjectContent([{ kind: "worldbook", text: baseText }]);
    const currIndex = indexProjectContent([{ kind: "worldbook", text: currText }]);
    const parsedCurr = parseCheckReport(currReport);
    expect(baseIndex).not.toBeNull();
    expect(currIndex).not.toBeNull();
    expect(parsedCurr).not.toBeNull();
    if (!baseIndex || !currIndex || !parsedCurr) return;

    const baselineFingerprints = new Set(collectReportFindingFingerprints(baseReport, baseIndex).fingerprints);
    const diffWithModified = {
      versionId: "v2",
      previousVersionId: "v1",
      versionNo: 2,
      previousVersionNo: 1,
      findingBaseline: { versionId: "v1", submissionId: "s1", available: true },
      metadata: { before: null, after: {} },
      worldbook: {
        added: [],
        modified: [{ entryKey: "uid:1", name: "ModifiedEntry", before: {}, after: {} }],
        deleted: [],
        unchanged: 2,
        entries: [],
      },
      regex: { added: [], modified: [], deleted: [], reordered: [], unchanged: 0, entries: [] },
      start: { added: [], modified: [], deleted: [], unchanged: 0, entries: [] },
      cover: { changed: false, beforeSha256: null, afterSha256: null },
      findings: null,
    };

    const partition = partitionIncrementalFindings({
      parsedFindings: parsedCurr.findings,
      rawFindings: currReport.findings,
      contentIndex: currIndex,
      baselineFingerprints,
      changedEntryKeys: collectChangedEntryKeysFromDiff(diffWithModified),
      startPackHeaderChanged: hasStartPackHeaderChangedInDiff(diffWithModified),
    });

    // Entry 1 (modified, same-offset L3 + M3) stays unfolded in incrementalFindings.
    expect(partition.incrementalFindings.some((f) => f.entry === "ModifiedEntry" && f.ruleId === "L3")).toBe(true);
    expect(partition.incrementalFindings.some((f) => f.entry === "ModifiedEntry" && f.ruleId === "M3")).toBe(true);
    expect(partition.baselineFindings.some((f) => f.entry === "ModifiedEntry")).toBe(false);

    // Entry 2 (unmodified, M1 + red-tier VAR1) NEVER folds into baselineFindings.
    expect(partition.incrementalFindings.some((f) => f.entry === "UnmodifiedHighRisk" && f.ruleId === "M1")).toBe(true);
    expect(
      partition.incrementalFindings.some(
        (f) => f.entry === "UnmodifiedHighRisk" && f.ruleId === "VAR1" && f.riskEvidence?.wideScopeTier === "red",
      ),
    ).toBe(true);
    expect(partition.baselineFindings.some((f) => f.entry === "UnmodifiedHighRisk")).toBe(false);

    // Entry 3 (unmodified, L3) folds into baselineFindings.
    expect(partition.baselineFindings.some((f) => f.entry === "UnmodifiedLowRisk" && f.ruleId === "L3")).toBe(true);
    expect(partition.incrementalFindings.some((f) => f.entry === "UnmodifiedLowRisk")).toBe(false);
  });

  it("blocks ReviewDecisionDialog baseline splitting on index: fallback regex entries or CHECKER-LIMIT reports", () => {
    const baseDiff = {
      versionId: "v2",
      previousVersionId: "v1",
      versionNo: 2,
      previousVersionNo: 1,
      findingBaseline: {
        versionId: "v1",
        submissionId: "s1",
        available: true,
        source: "stored" as const,
        checkerVersionMatches: true,
      },
      metadata: { before: null, after: {} },
      worldbook: { added: [], modified: [], deleted: [], unchanged: 1, entries: [] },
      regex: { added: [], modified: [], deleted: [], reordered: [], unchanged: 0, entries: [] },
      start: { added: [], modified: [], deleted: [], unchanged: 0, entries: [] },
      cover: { changed: false, beforeSha256: null, afterSha256: null },
      findings: { accepted: [], changed: [], added: [], removed: [] },
    };

    expect(canSplitReviewDecisionBaselineBlocking(baseDiff, makeServerReport())).toBe(true);

    // index: fallback regex entry must disable splitting
    const indexRegexDiff = {
      ...baseDiff,
      regex: {
        ...baseDiff.regex,
        unchanged: 1,
        entries: [{ entryKey: "index:0", name: "NoId", value: {} }],
      },
    };
    expect(canSplitReviewDecisionBaselineBlocking(indexRegexDiff, makeServerReport())).toBe(false);

    // Current report with CHECKER-LIMIT must disable splitting
    const limitServerReport = makeServerReport({
      findings: [makeFinding({ ruleId: "CHECKER-LIMIT", severity: "high" })],
    });
    expect(canSplitReviewDecisionBaselineBlocking(baseDiff, limitServerReport)).toBe(false);
  });
});
