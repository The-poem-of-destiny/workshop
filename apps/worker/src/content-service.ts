import type { CheckerReport } from "@workshop/content";
import {
  type ProjectEntryIndex,
  storedProjectTagsSchema,
  storedRequirementsSchema,
  storedVariableUsageSchema,
  type VariableUsageContract,
  variableUsageSchema,
} from "@workshop/contracts";
import {
  type BaselineExemptionResult,
  type ContentFileSnapshot,
  evaluateBaselineBlockingExemption,
  extractProjectEntries,
  inspectProjectMetadata,
  type ProjectEntryKind,
  type ProjectType,
  serializeRegexBehavior,
  summarizeWorldbookTokens,
  syncExtractedVariableUsage,
  validateProjectContentPresence,
  validateProjectContentText,
} from "@workshop/domain";
import type { z } from "zod";
import { analyzeFiles, REVIEW_CHECKER_VERSION, routeGate } from "./content-checker";
import type { RunTarget } from "./data/contracts";
import type { Env } from "./env";
import { getVersionId, logEvent } from "./observability";
import { hasCheckerLimitFinding, tryRemoteCheck } from "./remote-checker";
import { validateContentStream } from "./streaming-content";
import { isMaintenanceUnavailableError, maintenanceUnavailable, withWriteBarrier } from "./write-barrier";

function parseStoredReviewField<T>(
  raw: string,
  schema: z.ZodType<T>,
  context: { table: string; column: string; rowId: string; versionId: string },
): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON";
    logEvent("error", "storage_parse_error", { ...context, reason });
    throw new Error(`[${context.table}.${context.column} row=${context.rowId} version=${context.versionId}] ${reason}`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.slice(0, 10).map((issue) => {
      const issuePath = issue.path.length > 0 ? issue.path.join(".") : "$";
      return `${issuePath}: ${issue.message}`;
    });
    const reason = `Schema validation failed (${issues.join("; ")})`;
    logEvent("error", "storage_parse_error", { ...context, reason, issues });
    throw new Error(`[${context.table}.${context.column} row=${context.rowId} version=${context.versionId}] ${reason}`);
  }
  return result.data;
}

type BaselineMetaSnapshot = NonNullable<
  Awaited<ReturnType<Cloudflare.Exports["DataService"]["contentLoadBaselineMeta"]>>
>;

function isVariableExtractionComplete(report: CheckerReport): boolean {
  return (
    Array.isArray(report.extractedVariables?.entries) &&
    !hasCheckerLimitFinding(report) &&
    !report.findings.some(
      (item) =>
        item.ruleId === "FILE" ||
        item.ruleId === "CHECKER-INTERNAL" ||
        item.ruleId === "EJS-PARSE" ||
        item.ruleId === "JS-PARSE",
    )
  );
}

function buildStoredReviewReport(
  report: CheckerReport,
  metadataReport: ReturnType<typeof inspectProjectMetadata>,
  route: "pass" | "warn" | "block",
  target: RunTarget,
  baselineExemption: BaselineExemptionResult | null,
): string {
  return JSON.stringify({
    ...report,
    metadata: metadataReport,
    routeGate: route,
    checkerVersion: REVIEW_CHECKER_VERSION,
    ...(baselineExemption
      ? {
          baselineExemption: {
            applied: baselineExemption.eligible,
            tier: baselineExemption.tier,
            reason: baselineExemption.reason,
            baseVersionId: target.base_published_version_id,
            matchedCount: baselineExemption.matchedFingerprints.length,
          },
        }
      : {}),
  });
}

function inspectSubmissionMetadata(
  versionId: string,
  metadata: NonNullable<Awaited<ReturnType<Cloudflare.Exports["DataService"]["contentLoadSubmission"]>>["metadata"]>,
  parsedVariableUsage: VariableUsageContract | null,
) {
  return inspectProjectMetadata({
    title: metadata.title,
    summary: metadata.summary,
    changelog: metadata.changelog,
    description: metadata.description,
    requirements:
      metadata.requirements === null
        ? null
        : parseStoredReviewField(metadata.requirements, storedRequirementsSchema, {
            table: "project_versions",
            column: "requirements",
            rowId: versionId,
            versionId,
          }),
    variableUsage: parsedVariableUsage,
    versionLabel: metadata.version_label,
    tags: parseStoredReviewField(metadata.tags, storedProjectTagsSchema, {
      table: "project_versions",
      column: "tags",
      rowId: versionId,
      versionId,
    }),
    coverPositionX: metadata.cover_position_x,
    coverPositionY: metadata.cover_position_y,
    coverZoom: metadata.cover_zoom,
  });
}

const MAX_ATTEMPTS = 3;

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function buildEntryIndex(files: ReadonlyArray<{ kind: ProjectEntryKind; text: string | null }>) {
  const entries: ProjectEntryIndex["entries"] = [];
  const regexBehaviorHashes: string[] = [];
  const regexScriptNames: string[] = [];
  for (const file of files) {
    if (file.text === null) throw new Error(`Content index asset is missing: ${file.kind}`);
    let raw: unknown;
    try {
      raw = JSON.parse(file.text);
    } catch {
      throw new Error(`Content index asset is not valid JSON: ${file.kind}`);
    }
    for (const ref of extractProjectEntries(raw, file.kind)) {
      if (file.kind === "regex") {
        regexBehaviorHashes.push(await sha256(serializeRegexBehavior(ref.entry)));
        // Use the field that is actually installed, not the display index's name/comment fallback.
        regexScriptNames.push(String(ref.entry.scriptName));
      }
      const content =
        typeof ref.entry.content === "string"
          ? ref.entry.content
          : typeof ref.entry.replaceString === "string"
            ? ref.entry.replaceString
            : "";
      const name = [ref.entry.name, ref.entry.comment, ref.entry.scriptName].find(
        (value): value is string => typeof value === "string" && !!value.trim(),
      );
      entries.push({
        kind: file.kind,
        entryKey: ref.entryKey,
        name: name ?? ref.entryKey,
        contentLength: Array.from(content).length,
      });
    }
  }
  return { entries, regexBehaviorHashes, regexScriptNames };
}

export class ContentService implements DurableObject {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
    const url = new URL(request.url);
    if (url.pathname === "/validate-stream" || url.pathname === "/normalize-content") {
      const kind = url.searchParams.get("kind");
      const normalize = url.pathname === "/normalize-content";
      if (
        (kind !== "worldbook" && kind !== "regex" && kind !== "start") ||
        !request.body ||
        (normalize && kind !== "worldbook" && kind !== "start")
      ) {
        return Response.json({ error: "bad_request" }, { status: 400 });
      }
      const result = await validateContentStream(request.body, kind, normalize, {
        projectId: url.searchParams.get("projectId"),
        projectType: url.searchParams.get("projectType"),
        projectTitle: url.searchParams.get("projectTitle"),
      });
      return result instanceof Response ? result : Response.json(result);
    }
    let submissionId = "";
    let validateVersion = "";
    let validateProjectId = "";
    try {
      const body = (await request.json()) as {
        submissionId?: unknown;
        validateVersion?: unknown;
        projectId?: unknown;
      };
      if (typeof body.submissionId === "string") submissionId = body.submissionId;
      if (typeof body.validateVersion === "string") validateVersion = body.validateVersion;
      if (typeof body.projectId === "string") validateProjectId = body.projectId;
    } catch {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    if (validateVersion) {
      return this.validateVersion(validateVersion, validateProjectId);
    }
    if (!submissionId) return Response.json({ error: "bad_request" }, { status: 400 });
    try {
      const result = await withWriteBarrier(this.env, "content", async () => {
        try {
          return await this.runSubmission(submissionId);
        } catch (error) {
          if (isMaintenanceUnavailableError(error)) return maintenanceUnavailable();
          throw error;
        }
      });
      return result.admitted ? result.value : maintenanceUnavailable();
    } catch (error) {
      logEvent("error", "write_barrier_content_failed", {
        submissionId,
        versionId: getVersionId(this.env),
        error,
      });
      return maintenanceUnavailable();
    }
  }

  private async runSubmission(submissionId: string): Promise<Response> {
    const data = this.state.exports.DataService;
    const target = await data.contentGetTarget(submissionId);
    if (!target) return Response.json({ error: "not_found" }, { status: 404 });
    if (target.status === "approved" || target.status === "rejected" || target.status === "superseded") {
      return Response.json({ skipped: "resolved" });
    }
    if (target.check_status === "running" && target.lease_until && Date.parse(target.lease_until) > Date.now()) {
      return Response.json({ skipped: "leased" });
    }
    if (target.check_status === "done" || target.check_status === "needs_human") {
      return Response.json({ skipped: target.check_status });
    }
    if (target.check_attempts >= MAX_ATTEMPTS) {
      await data.contentNeedsHuman(submissionId, "检查超时次数已达上限，转人工审核。", target.lease_token);
      return Response.json({ skipped: "attempts" });
    }
    if (target.checker_version && target.checker_version !== REVIEW_CHECKER_VERSION) {
      await data.contentNeedsHuman(submissionId, "固定检查器版本不可用，转人工审核。", target.lease_token);
      return Response.json({ skipped: "checker_version_unavailable" });
    }

    const leaseToken = await data.contentClaim(submissionId);
    if (!leaseToken) return Response.json({ skipped: "not_claimed" });

    try {
      return await this.checkSubmission(target, submissionId, leaseToken);
    } catch (error) {
      if (isMaintenanceUnavailableError(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const attempts = target.check_attempts + 1;
      logEvent("error", "content_review_failed", {
        submissionId,
        projectId: target.project_id,
        versionId: target.version_id,
        attempts,
        maxAttempts: MAX_ATTEMPTS,
        escalatedToHuman: attempts >= MAX_ATTEMPTS,
        workerVersionId: getVersionId(this.env),
        error,
      });
      if (attempts >= MAX_ATTEMPTS) {
        await data.contentNeedsHuman(submissionId, message, leaseToken);
      } else {
        await data.contentRequeue(submissionId, message, leaseToken);
      }
      return Response.json({ ok: false, error: message, attempts }, { status: 500 });
    }
  }

  private async evaluateTier0Exemption(ctx: {
    metadataGate: string;
    currentSnapshots: ContentFileSnapshot[];
    currentHashes: Record<ProjectEntryKind, string | null>;
    currentWorldbookContext: { projectType: ProjectType; projectTitle: string };
    parsedVariableUsage: VariableUsageContract | null;
    report: CheckerReport;
    baselineMeta: BaselineMetaSnapshot;
    baselineVariableUsage: VariableUsageContract | null;
    loadBaselineFiles: () => Promise<ContentFileSnapshot[] | null>;
  }): Promise<BaselineExemptionResult | null> {
    const baselineWorldbookContext = {
      projectType: ctx.baselineMeta.projectType,
      projectTitle: ctx.baselineMeta.title,
    };
    const extractionComplete = isVariableExtractionComplete(ctx.report);
    const rawHashesMatch = (["worldbook", "regex", "start"] as const).every(
      (kind) => ctx.currentHashes[kind] === ctx.baselineMeta.assetHashes[kind],
    );
    if (rawHashesMatch) {
      return evaluateBaselineBlockingExemption({
        hasBaseline: true,
        metadataGate: ctx.metadataGate,
        currentFiles: ctx.currentSnapshots,
        baselineFiles: [],
        currentHashes: ctx.currentHashes,
        baselineHashes: ctx.baselineMeta.assetHashes,
        currentWorldbookContext: ctx.currentWorldbookContext,
        baselineWorldbookContext,
        currentVariableUsage: ctx.parsedVariableUsage,
        baselineVariableUsage: ctx.baselineVariableUsage,
        currentReport: ctx.report,
        extractionComplete,
      });
    }
    const onlyWorldbookHashDiffers =
      ctx.currentHashes.regex === ctx.baselineMeta.assetHashes.regex &&
      ctx.currentHashes.start === ctx.baselineMeta.assetHashes.start &&
      ctx.currentHashes.worldbook !== null &&
      ctx.baselineMeta.assetHashes.worldbook !== null;
    if (!onlyWorldbookHashDiffers) return null;

    const baselineFiles = await ctx.loadBaselineFiles();
    if (!baselineFiles) return null;
    const candidate = evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: ctx.metadataGate,
      currentFiles: ctx.currentSnapshots,
      baselineFiles,
      currentHashes: ctx.currentHashes,
      baselineHashes: ctx.baselineMeta.assetHashes,
      currentWorldbookContext: ctx.currentWorldbookContext,
      baselineWorldbookContext,
      currentVariableUsage: ctx.parsedVariableUsage,
      baselineVariableUsage: ctx.baselineVariableUsage,
      currentReport: ctx.report,
      extractionComplete,
    });
    return candidate.eligible && candidate.tier === "tier0_content_identical" ? candidate : null;
  }

  private async resolveBaselineReportForTier1(
    baselineMeta: BaselineMetaSnapshot,
    baselineFiles: ContentFileSnapshot[],
    baselineVariableUsage: VariableUsageContract | null,
    currentReport: CheckerReport,
    logContext: { projectId: string; versionId: string; submissionId: string },
  ): Promise<CheckerReport | null> {
    const data = this.state.exports.DataService;
    const approved = baselineMeta.approvedSubmission;
    if (
      approved &&
      approved.checkerVersion === REVIEW_CHECKER_VERSION &&
      approved.reportCleanedAt === null &&
      approved.reportR2Key &&
      approved.reportHash
    ) {
      const rawStored = await data.contentLoadBaselineReport(
        approved.reportR2Key,
        approved.reportHash,
        approved.reportCleanedAt,
      );
      if (rawStored) {
        try {
          const parsed = JSON.parse(rawStored) as CheckerReport;
          if (parsed && Array.isArray(parsed.findings) && !hasCheckerLimitFinding(parsed)) {
            return parsed;
          }
        } catch {
          // Fall through to recompute cleanly.
        }
      }
    }
    if (hasCheckerLimitFinding(currentReport)) return null;
    const checkerBaselineFiles = baselineFiles.map((file) => ({
      fileName: `${file.kind}.json`,
      type: file.kind,
      text: file.text,
    }));
    let recomputed = analyzeFiles(checkerBaselineFiles, {
      variableUsage: baselineVariableUsage,
      enforceVariableUsage: true,
    });
    if (hasCheckerLimitFinding(recomputed)) {
      const remoteBaseline = await tryRemoteCheck(
        this.env,
        checkerBaselineFiles,
        baselineVariableUsage,
        undefined,
        logContext,
      );
      if (remoteBaseline) recomputed = remoteBaseline;
    }
    return recomputed;
  }

  private buildSyncedVariableUsageJson(
    report: CheckerReport,
    parsedVariableUsage: VariableUsageContract | null,
  ): string | null | undefined {
    if (!isVariableExtractionComplete(report) || !report.extractedVariables) return undefined;
    const synced = syncExtractedVariableUsage(parsedVariableUsage, report.extractedVariables.entries);
    if (synced === null) return null;
    const validated = variableUsageSchema.safeParse(synced);
    return validated.success ? JSON.stringify(validated.data) : undefined;
  }

  private async checkSubmission(target: RunTarget, submissionId: string, leaseToken: string): Promise<Response> {
    const data = this.state.exports.DataService;
    const startedAt = Date.now();
    const { files: inputFiles, metadata } = await data.contentLoadSubmission(target.version_id);
    if (inputFiles.length === 0) throw new Error("冻结内容没有世界书、正则或开局设定文件");
    const files = inputFiles.map((file) => {
      if (file.text === null) throw new Error(`冻结文件缺失：${file.kind}`);
      const validation = validateProjectContentText(file.text, file.kind);
      if (!validation.valid) throw new Error(`冻结文件无效：${file.kind}：${validation.error}`);
      return { fileName: `${file.kind}.json`, type: file.kind, text: file.text, sha256: file.sha256 };
    });
    if (!metadata) throw new Error("冻结资料缺失");
    const parsedVariableUsage =
      metadata.variable_usage === null
        ? null
        : parseStoredReviewField(metadata.variable_usage, storedVariableUsageSchema, {
            table: "project_versions",
            column: "variable_usage",
            rowId: target.version_id,
            versionId: target.version_id,
          });
    let report = analyzeFiles(files, { variableUsage: parsedVariableUsage, enforceVariableUsage: true });
    const metadataReport = inspectSubmissionMetadata(target.version_id, metadata, parsedVariableUsage);

    const currentHashes: Record<ProjectEntryKind, string | null> = { worldbook: null, regex: null, start: null };
    const currentSnapshots: ContentFileSnapshot[] = files.map((file) => {
      currentHashes[file.type] = file.sha256;
      return { kind: file.type, text: file.text, sha256: file.sha256 };
    });
    const currentWorldbookContext = { projectType: metadata.project_type as ProjectType, projectTitle: metadata.title };

    const canEvaluateBaseline =
      target.status === "checking" &&
      target.client_gate !== "missing" &&
      target.base_published_version_id !== null &&
      metadataReport.gate !== "block";

    let baselineExemption: BaselineExemptionResult | null = null;
    let baselineMeta: Awaited<ReturnType<typeof data.contentLoadBaselineMeta>> = null;
    let baselineFilesLoaded: ContentFileSnapshot[] | null = null;
    let baselineVariableUsageParsed: VariableUsageContract | null = null;

    const loadBaselineMetaOnce = async () => {
      if (baselineMeta !== null || !target.base_published_version_id) return baselineMeta;
      const loadedMeta = await data.contentLoadBaselineMeta(target.project_id, target.base_published_version_id);
      if (!loadedMeta) return null;
      try {
        baselineVariableUsageParsed =
          loadedMeta.variableUsage === null
            ? null
            : parseStoredReviewField(loadedMeta.variableUsage, storedVariableUsageSchema, {
                table: "project_versions",
                column: "variable_usage",
                rowId: target.base_published_version_id,
                versionId: target.base_published_version_id,
              });
      } catch (error) {
        logEvent("warn", "baseline_variable_usage_parse_failed", {
          submissionId,
          projectId: target.project_id,
          versionId: target.base_published_version_id,
          error,
        });
        baselineMeta = null;
        baselineVariableUsageParsed = null;
        return null;
      }
      baselineMeta = loadedMeta;
      return baselineMeta;
    };
    const loadBaselineFilesOnce = async (): Promise<ContentFileSnapshot[] | null> => {
      if (baselineFilesLoaded !== null) return baselineFilesLoaded;
      if (!target.base_published_version_id) return null;
      const loaded = await data.contentLoadVersion(target.base_published_version_id, target.project_id);
      if (loaded.length === 0 || loaded.some((item) => item.text === null)) return null;
      baselineFilesLoaded = loaded.map((item) => ({ kind: item.kind, text: item.text as string, sha256: item.sha256 }));
      return baselineFilesLoaded;
    };

    if (canEvaluateBaseline && (routeGate(report) === "block" || target.client_gate === "block")) {
      const meta = await loadBaselineMetaOnce();
      if (meta) {
        baselineExemption = await this.evaluateTier0Exemption({
          metadataGate: metadataReport.gate,
          currentSnapshots,
          currentHashes,
          currentWorldbookContext,
          parsedVariableUsage,
          report,
          baselineMeta: meta,
          baselineVariableUsage: baselineVariableUsageParsed,
          loadBaselineFiles: loadBaselineFilesOnce,
        });
      }
    }

    if (!baselineExemption?.eligible && hasCheckerLimitFinding(report)) {
      const remoteReport = await tryRemoteCheck(this.env, files, parsedVariableUsage, undefined, {
        projectId: target.project_id,
        versionId: target.version_id,
        submissionId,
      });
      if (remoteReport) report = remoteReport;
    }

    const contentRoute = routeGate(report);
    const route =
      contentRoute === "block" || metadataReport.gate === "block"
        ? "block"
        : contentRoute === "warn" || metadataReport.gate === "warn"
          ? "warn"
          : "pass";

    if (canEvaluateBaseline && !baselineExemption?.eligible && (route === "block" || target.client_gate === "block")) {
      const meta = await loadBaselineMetaOnce();
      const baselineFiles = meta ? await loadBaselineFilesOnce() : null;
      if (meta && baselineFiles) {
        const baselineReport = await this.resolveBaselineReportForTier1(
          meta,
          baselineFiles,
          baselineVariableUsageParsed,
          report,
          {
            projectId: target.project_id,
            versionId: target.base_published_version_id ?? target.version_id,
            submissionId,
          },
        );
        baselineExemption = evaluateBaselineBlockingExemption({
          hasBaseline: true,
          metadataGate: metadataReport.gate,
          currentFiles: currentSnapshots,
          baselineFiles,
          currentHashes,
          baselineHashes: meta.assetHashes,
          currentWorldbookContext,
          baselineWorldbookContext: { projectType: meta.projectType, projectTitle: meta.title },
          currentVariableUsage: parsedVariableUsage,
          baselineVariableUsage: baselineVariableUsageParsed,
          currentReport: report,
          baselineReport,
          extractionComplete: isVariableExtractionComplete(report),
        });
      }
    }

    const storedReport = buildStoredReviewReport(report, metadataReport, route, target, baselineExemption);
    const reportHash = await sha256(storedReport);
    const checkedAt = new Date().toISOString();
    const syncedVariableUsageJson = this.buildSyncedVariableUsageJson(report, parsedVariableUsage);
    if (
      !(await data.contentRecordRun(
        submissionId,
        leaseToken,
        route,
        storedReport,
        reportHash,
        Date.now() - startedAt,
        checkedAt,
        syncedVariableUsageJson,
      ))
    ) {
      return Response.json({ skipped: "lease_replaced" });
    }

    if (target.status === "pending") {
      await data.contentNeedsHuman(submissionId, "人工重检完成，等待审核决定。", leaseToken);
      return Response.json({ ok: true, routeGate: route, revision: REVIEW_CHECKER_VERSION, manual: true });
    }
    if (target.client_gate === "missing") {
      await data.contentNeedsHuman(submissionId, "客户端检查未通过或缺失，转人工审核。", leaseToken);
      return Response.json({ ok: true, routeGate: route, revision: REVIEW_CHECKER_VERSION, manual: true });
    }

    const canAutoPublish =
      metadataReport.gate !== "block" &&
      ((route !== "block" && target.client_gate !== "block") || Boolean(baselineExemption?.eligible));
    if (!canAutoPublish) {
      const reason = route === "block" ? "自动检查要求人工审核。" : "客户端检查未通过或缺失，转人工审核。";
      await data.contentNeedsHuman(submissionId, reason, leaseToken);
      return Response.json({
        ok: true,
        routeGate: route,
        revision: REVIEW_CHECKER_VERSION,
        ...(route !== "block" ? { manual: true } : {}),
      });
    }

    if (!(await data.contentAutoPublish(target, leaseToken))) {
      return Response.json({ skipped: "superseded" });
    }
    return Response.json({
      ok: true,
      routeGate: route,
      revision: REVIEW_CHECKER_VERSION,
      published: true,
      ...(baselineExemption?.eligible ? { baselineExemptionTier: baselineExemption.tier } : {}),
    });
  }

  private async validateVersion(validateVersion: string, validateProjectId: string): Promise<Response> {
    if (!validateProjectId) return Response.json({ error: "bad_request" }, { status: 400 });
    const data = this.state.exports.DataService;
    const files = await data.contentLoadVersion(validateVersion, validateProjectId);
    const presence: Record<ProjectEntryKind, boolean> = { worldbook: false, regex: false, start: false };
    const counts: Record<ProjectEntryKind, number> = { worldbook: 0, regex: 0, start: 0 };
    const hashes: Partial<Record<ProjectEntryKind, string>> = {};
    let worldbook: ReturnType<typeof summarizeWorldbookTokens> | undefined;
    let error: string | null = null;
    for (const file of files) {
      const kind = file.kind;
      if (file.text === null) {
        error = "项目文件缺失，请重新上传";
        break;
      }
      const text = file.text;
      const result = validateProjectContentText(text, kind);
      if (!result.valid) {
        error = result.error;
        break;
      }
      presence[kind] = true;
      counts[kind] = result.entryCount;
      hashes[kind] = await sha256(text);
      if (kind === "worldbook") {
        worldbook = summarizeWorldbookTokens(JSON.parse(text));
      }
    }
    if (!error) {
      const validation = validateProjectContentPresence(presence);
      if (!validation.valid) error = validation.error;
    }
    const index = error ? { entries: [] } : await buildEntryIndex(files);
    return Response.json({
      presence,
      counts,
      hashes,
      error,
      ...index,
      tokenEstimate: error ? null : (worldbook?.estimate ?? null),
      tokenEntries: error
        ? undefined
        : worldbook?.entries.map(({ entryKey, enabled, staticTokens, isPureDynamic }) => ({
            entryKey,
            enabled,
            staticTokens,
            isPureDynamic,
          })),
    });
  }
}
