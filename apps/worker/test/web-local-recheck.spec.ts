import type { CheckerReport } from "@workshop/content";
import { describe, expect, it } from "vitest";
import type { AdminSubmissionDetail } from "../web/src/api";
import { type CheckFinding, type CheckReport, isBlockingFinding } from "../web/src/features/review/check-report";
import {
  buildLocalRecheckBinding,
  classifyLocalRecheck,
  isSameLocalRecheckBinding,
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
      checkerVersion: "rev-1",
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
});
