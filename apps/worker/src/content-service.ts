import { type ProjectEntryIndex, requirementsSchema, variableUsageSchema } from "@workshop/contracts";
import {
  estimateWorldbookTokens,
  extractProjectEntries,
  inspectProjectMetadata,
  type ProjectEntryKind,
  serializeRegexBehavior,
  syncExtractedVariableUsage,
  validateProjectContentPresence,
  validateProjectContentText,
  type WorldbookTokenEstimate,
} from "@workshop/domain";
import { analyzeFiles, REVIEW_CHECKER_VERSION, routeGate } from "./content-checker";
import type { RunTarget } from "./data/contracts";
import type { Env } from "./env";
import { hasCheckerLimitFinding, tryRemoteCheck } from "./remote-checker";
import { validateContentStream } from "./streaming-content";
import { isMaintenanceUnavailableError, maintenanceUnavailable, withWriteBarrier } from "./write-barrier";

const MAX_ATTEMPTS = 3;

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function buildEntryIndex(files: ReadonlyArray<{ kind: ProjectEntryKind; text: string | null }>) {
  const entries: ProjectEntryIndex["entries"] = [];
  const regexBehaviorHashes: string[] = [];
  for (const file of files) {
    if (file.text === null) throw new Error(`Content index asset is missing: ${file.kind}`);
    let raw: unknown;
    try {
      raw = JSON.parse(file.text);
    } catch {
      throw new Error(`Content index asset is not valid JSON: ${file.kind}`);
    }
    for (const ref of extractProjectEntries(raw, file.kind)) {
      if (file.kind === "regex") regexBehaviorHashes.push(await sha256(serializeRegexBehavior(ref.entry)));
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
        contentHash: await sha256(content),
        contentLength: Array.from(content).length,
      });
    }
  }
  return { entries, regexBehaviorHashes };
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
      console.error("Maintenance barrier content work failed", error);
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
      if (attempts >= MAX_ATTEMPTS) {
        await data.contentNeedsHuman(submissionId, message, leaseToken);
      } else {
        await data.contentRequeue(submissionId, message, leaseToken);
      }
      return Response.json({ ok: false, error: message, attempts }, { status: 500 });
    }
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
      return { fileName: `${file.kind}.json`, type: file.kind, text: file.text };
    });
    if (!metadata) throw new Error("冻结资料缺失");
    const parsedVariableUsage =
      metadata.variable_usage === null ? null : variableUsageSchema.parse(JSON.parse(metadata.variable_usage));
    let report = analyzeFiles(files, {
      variableUsage: parsedVariableUsage,
      enforceVariableUsage: true,
    });
    if (hasCheckerLimitFinding(report)) {
      const remoteReport = await tryRemoteCheck(this.env, files, parsedVariableUsage);
      if (remoteReport) {
        report = remoteReport;
      }
    }
    const metadataReport = inspectProjectMetadata({
      title: metadata.title,
      summary: metadata.summary,
      changelog: metadata.changelog,
      description: metadata.description,
      requirements: metadata.requirements === null ? null : requirementsSchema.parse(JSON.parse(metadata.requirements)),
      variableUsage: parsedVariableUsage,
      versionLabel: metadata.version_label,
      tags: JSON.parse(metadata.tags),
      coverPositionX: metadata.cover_position_x,
      coverPositionY: metadata.cover_position_y,
      coverZoom: metadata.cover_zoom,
    });
    const contentRoute = routeGate(report);
    const route =
      contentRoute === "block" || metadataReport.gate === "block"
        ? "block"
        : contentRoute === "warn" || metadataReport.gate === "warn"
          ? "warn"
          : "pass";
    const storedReport = JSON.stringify({
      ...report,
      metadata: metadataReport,
      routeGate: route,
      checkerVersion: REVIEW_CHECKER_VERSION,
    });
    const reportHash = await sha256(storedReport);
    const checkedAt = new Date().toISOString();
    const extractionComplete =
      Array.isArray(report.extractedVariables?.entries) &&
      !hasCheckerLimitFinding(report) &&
      !report.findings.some(
        (item) =>
          item.ruleId === "FILE" ||
          item.ruleId === "CHECKER-INTERNAL" ||
          item.ruleId === "EJS-PARSE" ||
          item.ruleId === "JS-PARSE",
      );
    let syncedVariableUsageJson: string | null | undefined;
    if (extractionComplete && report.extractedVariables) {
      const synced = syncExtractedVariableUsage(parsedVariableUsage, report.extractedVariables.entries);
      if (synced === null) {
        syncedVariableUsageJson = null;
      } else {
        const validated = variableUsageSchema.safeParse(synced);
        if (validated.success) syncedVariableUsageJson = JSON.stringify(validated.data);
      }
    }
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

    if (route === "block") {
      await data.contentNeedsHuman(submissionId, "自动检查要求人工审核。", leaseToken);
      return Response.json({ ok: true, routeGate: route, revision: REVIEW_CHECKER_VERSION });
    }
    if (target.status === "pending" || target.client_gate === "block" || target.client_gate === "missing") {
      await data.contentNeedsHuman(
        submissionId,
        target.status === "pending" ? "人工重检完成，等待审核决定。" : "客户端检查未通过或缺失，转人工审核。",
        leaseToken,
      );
      return Response.json({ ok: true, routeGate: route, revision: REVIEW_CHECKER_VERSION, manual: true });
    }

    if (!(await data.contentAutoPublish(target, leaseToken))) {
      return Response.json({ skipped: "superseded" });
    }
    return Response.json({ ok: true, routeGate: route, revision: REVIEW_CHECKER_VERSION, published: true });
  }

  private async validateVersion(validateVersion: string, validateProjectId: string): Promise<Response> {
    if (!validateProjectId) return Response.json({ error: "bad_request" }, { status: 400 });
    const data = this.state.exports.DataService;
    const files = await data.contentLoadVersion(validateVersion, validateProjectId);
    const presence: Record<ProjectEntryKind, boolean> = { worldbook: false, regex: false, start: false };
    const counts: Record<ProjectEntryKind, number> = { worldbook: 0, regex: 0, start: 0 };
    const hashes: Partial<Record<ProjectEntryKind, string>> = {};
    let tokenEstimate: WorldbookTokenEstimate | null = null;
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
        tokenEstimate = estimateWorldbookTokens(JSON.parse(text));
      }
    }
    if (!error) {
      const validation = validateProjectContentPresence(presence);
      if (!validation.valid) error = validation.error;
    }
    const index = error ? { entries: [] } : await buildEntryIndex(files);
    return Response.json({ presence, counts, hashes, error, ...index, tokenEstimate: error ? null : tokenEstimate });
  }
}
