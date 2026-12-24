import {
  auditStatus,
  type CheckerFile,
  type CheckerFinding,
  type CheckerReport,
  type CheckerVariableUsage,
  certificationStatus,
  gateStatus,
  REMOTE_CHECKER_MAX_REQUEST_BYTES,
} from "@workshop/content";
import { REVIEW_CHECKER_VERSION } from "./content-checker";
import type { Env } from "./env";
import { logEvent } from "./observability";

export interface RemoteCheckLogContext {
  projectId?: string;
  versionId?: string;
  submissionId?: string;
}

export { REMOTE_CHECKER_MAX_REQUEST_BYTES };
export const REMOTE_CHECKER_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const REMOTE_CHECKER_TIMEOUT_MS = 12_000;

const VALID_GATES = new Set(["accept", "reject"]);
const VALID_AUDITS = new Set(["green", "yellow", "not_applicable"]);
const VALID_CERTIFICATIONS = new Set(["pass", "review", "fail"]);
const VALID_SEVERITIES = new Set<CheckerFinding["severity"]>(["high", "warn", "hint", "info"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasCheckerLimitFinding(report: CheckerReport): boolean {
  return report.findings.some((item) => item.ruleId === "CHECKER-LIMIT");
}

function resolveRemoteCheckerConfig(
  env: Pick<Env, "REMOTE_CHECKER_URL" | "REMOTE_CHECKER_TOKEN">,
): { endpoint: string; token: string } | null {
  const rawUrl = env.REMOTE_CHECKER_URL?.trim() ?? "";
  const token = env.REMOTE_CHECKER_TOKEN?.trim() ?? "";
  if (!rawUrl || !token) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    logEvent("warn", "remote_checker_skipped", { reason: "invalid_url" });
    return null;
  }

  const isHttps = parsed.protocol === "https:";
  const isLocalHttp =
    parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (!isHttps && !isLocalHttp) {
    logEvent("warn", "remote_checker_skipped", { reason: "disallowed_url_scheme_or_host" });
    return null;
  }

  const basePath = parsed.pathname.replace(/\/+$/, "");
  return { endpoint: `${parsed.origin}${basePath}/check`, token };
}

export function isRemoteCheckerConfigured(env: Pick<Env, "REMOTE_CHECKER_URL" | "REMOTE_CHECKER_TOKEN">): boolean {
  return resolveRemoteCheckerConfig(env) !== null;
}

function isValidCheckerReport(value: unknown): value is CheckerReport {
  if (!isRecord(value)) return false;
  if (typeof value.gate !== "string" || !VALID_GATES.has(value.gate)) return false;
  if (typeof value.audit !== "string" || !VALID_AUDITS.has(value.audit)) return false;
  if (typeof value.certification !== "string" || !VALID_CERTIFICATIONS.has(value.certification)) return false;
  if (!Array.isArray(value.files) || !Array.isArray(value.findings)) return false;

  for (const finding of value.findings) {
    if (!isRecord(finding)) return false;
    if (typeof finding.ruleId !== "string" || finding.ruleId.length === 0) return false;
    if (typeof finding.severity !== "string" || !VALID_SEVERITIES.has(finding.severity as CheckerFinding["severity"])) {
      return false;
    }
  }

  const findings = value.findings as CheckerFinding[];
  if (value.gate !== gateStatus(findings)) return false;
  if (value.audit !== auditStatus(findings)) return false;
  if (value.certification !== certificationStatus(findings)) return false;
  return true;
}

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const parsedLength = Number(declared);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) return null;
    return new TextDecoder().decode(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

export async function tryRemoteCheck(
  env: Pick<Env, "REMOTE_CHECKER_URL" | "REMOTE_CHECKER_TOKEN">,
  files: CheckerFile[],
  variableUsage: CheckerVariableUsage | null,
  fetcher: typeof fetch = fetch,
  context: RemoteCheckLogContext = {},
): Promise<CheckerReport | null> {
  const config = resolveRemoteCheckerConfig(env);
  if (!config) return null;

  const encoder = new TextEncoder();
  let totalBytes = 0;
  for (const file of files) {
    totalBytes += encoder.encode(file.text).byteLength;
    if (totalBytes > REMOTE_CHECKER_MAX_REQUEST_BYTES) {
      logEvent("warn", "remote_checker_skipped", {
        reason: "payload_exceeds_limit",
        maxBytes: REMOTE_CHECKER_MAX_REQUEST_BYTES,
        ...context,
      });
      return null;
    }
  }

  const formData = new FormData();
  formData.set(
    "meta",
    JSON.stringify({
      checkerVersion: REVIEW_CHECKER_VERSION,
      variableUsage,
      enforceVariableUsage: true,
    }),
  );
  for (const file of files) {
    formData.set(file.type, new Blob([file.text], { type: "application/json; charset=utf-8" }), file.fileName);
  }

  try {
    const response = await fetcher(config.endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.token}`,
      },
      body: formData,
      redirect: "error",
      signal: AbortSignal.timeout(REMOTE_CHECKER_TIMEOUT_MS),
    });

    if (!response.ok) {
      logEvent("warn", "remote_checker_degraded", {
        reason: "http_error",
        upstreamStatus: response.status,
        ...context,
      });
      await response.body?.cancel().catch(() => {});
      return null;
    }

    const rawText = await readBoundedResponseText(response, REMOTE_CHECKER_MAX_RESPONSE_BYTES);
    if (rawText === null) {
      logEvent("warn", "remote_checker_degraded", {
        reason: "response_exceeds_limit",
        maxBytes: REMOTE_CHECKER_MAX_RESPONSE_BYTES,
        ...context,
      });
      return null;
    }

    const parsed: unknown = JSON.parse(rawText);
    if (
      !isRecord(parsed) ||
      parsed.ok !== true ||
      parsed.checkerVersion !== REVIEW_CHECKER_VERSION ||
      !isValidCheckerReport(parsed.report)
    ) {
      logEvent("warn", "remote_checker_degraded", {
        reason: "invalid_payload",
        ...context,
      });
      return null;
    }

    return parsed.report;
  } catch (error) {
    logEvent("warn", "remote_checker_degraded", {
      reason: "request_failed",
      ...context,
      error,
    });
    return null;
  }
}
