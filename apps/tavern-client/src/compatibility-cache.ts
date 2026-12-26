import { logProblem } from "./diagnostics.js";

export const COMPATIBILITY_CACHE_TTL_MS = 5 * 60_000;

export type InstallCompatibilityResult = {
  state: "compatible" | "version_mismatch" | "client_unverified" | "channel_unavailable" | "unverified";
  required?: string;
  publishedAt?: string;
  diagnostic?: string;
};

export interface CompatibilityCacheOptions {
  ttlMs?: number;
  now?: () => number;
}

export interface CompatibilityCache {
  get: (origin: string, loader: () => Promise<InstallCompatibilityResult>) => Promise<InstallCompatibilityResult>;
  invalidate: () => void;
}

function sanitizeCompatDiagnosticToken(value: unknown, maxLength = 80): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().slice(0, maxLength);
  return !trimmed || /[\u0000-\u0020\u007f]/.test(trimmed) ? "" : trimmed;
}

function parseCompatSuccess(result: unknown, channel: string, clientVersion: string): InstallCompatibilityResult {
  if (!result || typeof result !== "object") return { state: "unverified" };
  const record = result as Record<string, unknown>;
  if (record.channel !== channel) return { state: "unverified" };
  const publishedAt =
    typeof record.publishedAt === "string" && record.publishedAt.trim() ? record.publishedAt.trim() : undefined;
  if (record.compatible === true && record.required === clientVersion) {
    return { state: "compatible", ...(publishedAt ? { publishedAt } : {}) };
  }
  if (record.compatible === false && record.reason === "channel_unavailable") {
    return { state: "channel_unavailable" };
  }
  if (record.compatible === false && record.reason === "client_unverified") {
    return { state: "client_unverified", ...(publishedAt ? { publishedAt } : {}) };
  }
  if (record.compatible === false && record.reason === "version_mismatch" && typeof record.required === "string") {
    return { state: "version_mismatch", required: record.required, ...(publishedAt ? { publishedAt } : {}) };
  }
  return { state: "unverified" };
}

async function readCompatErrorDiagnostic(response: Response): Promise<string | undefined> {
  const status = typeof response.status === "number" && response.status > 0 ? response.status : 0;
  let bodyCode = "";
  let bodyRequestId = "";
  try {
    const body: unknown = await response.json();
    const errObj =
      body && typeof body === "object" && !Array.isArray(body) ? (body as { error?: unknown }).error : null;
    if (errObj && typeof errObj === "object" && !Array.isArray(errObj)) {
      bodyCode = sanitizeCompatDiagnosticToken((errObj as { code?: unknown }).code, 64);
      bodyRequestId = sanitizeCompatDiagnosticToken((errObj as { requestId?: unknown }).requestId, 128);
    }
  } catch {
    // Non-JSON error response (e.g. proxy 502 HTML).
  }
  const headerRequestId = sanitizeCompatDiagnosticToken(
    response.headers?.get?.("x-request-id") || response.headers?.get?.("cf-ray"),
    128,
  );
  const requestId = bodyRequestId || headerRequestId;
  const head = [status > 0 ? `HTTP ${status}` : "", bodyCode ? `(${bodyCode})` : ""].filter(Boolean).join(" ");
  if (requestId) return head ? `${head} · ${requestId}` : requestId;
  return head || undefined;
}

export async function probeInstallCompatibility(params: {
  origin: string;
  version: string;
  channel: string;
  buildToken: string;
  signal?: AbortSignal;
}): Promise<InstallCompatibilityResult> {
  const url = new URL("/api/v1/client/compatibility", params.origin);
  url.searchParams.set("version", params.version);
  url.searchParams.set("channel", params.channel);
  url.searchParams.set("token", params.buildToken);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      ...(params.signal ? { signal: params.signal } : {}),
    });
    if (response.ok) return parseCompatSuccess(await response.json(), params.channel, params.version);
    const diagnostic = await readCompatErrorDiagnostic(response);
    logProblem(
      "CW-VERIFY",
      "宿主通信",
      "无法核实安装权限，服务端返回异常，仍可浏览和扫描",
      new Error(diagnostic || `HTTP ${response.status}`),
      "warn",
    );
    return { state: "unverified", ...(diagnostic ? { diagnostic } : {}) };
  } catch (error) {
    logProblem("CW-VERIFY", "宿主通信", "无法核实安装权限，仍可浏览和扫描", error, "warn");
  }
  return { state: "unverified" };
}

/**
 * In-memory positive cache and in-flight coalescer for client compatibility probes.
 * Only caches `compatible` results for `ttlMs`, keyed by workshop origin.
 * A monotonic generation counter prevents stale in-flight responses from refilling
 * the cache after an invalidation or origin change.
 */
export function createCompatibilityCache(options?: CompatibilityCacheOptions): CompatibilityCache {
  const ttlMs = options && typeof options.ttlMs === "number" ? options.ttlMs : COMPATIBILITY_CACHE_TTL_MS;
  const now = options && typeof options.now === "function" ? options.now : () => Date.now();
  let generation = 0;
  let activeOrigin: string | null = null;
  let cached: { origin: string; value: InstallCompatibilityResult; expiresAt: number } | null = null;
  let inFlight: { origin: string; generation: number; promise: Promise<InstallCompatibilityResult> } | null = null;

  function invalidate(): void {
    generation += 1;
    activeOrigin = null;
    cached = null;
    inFlight = null;
  }

  function get(origin: string, loader: () => Promise<InstallCompatibilityResult>): Promise<InstallCompatibilityResult> {
    if (activeOrigin !== null && activeOrigin !== origin) {
      invalidate();
    }
    activeOrigin = origin;
    const ts = now();
    if (cached && cached.origin === origin && cached.expiresAt > ts) {
      return Promise.resolve(cached.value);
    }
    if (inFlight && inFlight.origin === origin && inFlight.generation === generation) {
      return inFlight.promise;
    }
    const callGeneration = generation;
    let rawPromise: Promise<InstallCompatibilityResult>;
    try {
      rawPromise = Promise.resolve(loader());
    } catch (error) {
      return Promise.reject(error);
    }
    const promise = rawPromise
      .then((result) => {
        if (generation === callGeneration && activeOrigin === origin && result.state === "compatible") {
          cached = { origin, value: result, expiresAt: now() + ttlMs };
        }
        return result;
      })
      .finally(() => {
        if (inFlight && inFlight.promise === promise) {
          inFlight = null;
        }
      });
    inFlight = { origin, generation: callGeneration, promise };
    return promise;
  }

  return { get, invalidate };
}
