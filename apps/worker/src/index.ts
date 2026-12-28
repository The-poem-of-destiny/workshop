import { parseWorkshopPagePath } from "@workshop/domain";
import { app, applicationRequestSettled } from "./app";
import { canonicalPublicRequest, isClientChannelRouteSuffix } from "./cache/public-cache";
import { fetchPublic } from "./data-client";
import type { Env } from "./env";
import { isReadOnlyRequest, shouldSampleRequest } from "./http/helpers";
import { publicResponse } from "./http/public-response";
import {
  bindRequestId,
  extractCfRay,
  generateRequestId,
  getVersionId,
  logEvent,
  REQUEST_ID_HEADER,
} from "./observability";
import { isStorageQuotaError, quotaErrorDetail, quotaExceededMessage } from "./quota-error";
import { runScheduled } from "./scheduler";
import {
  barrierControl,
  isMaintenanceUnavailableError,
  maintenanceUnavailable,
  withWriteBarrier,
} from "./write-barrier";

interface RequestTelemetry {
  requestId: string;
  cfRay?: string;
  versionId?: string;
  started: number;
}

function attachRequestIdHeader(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function attachErrorBodyRequestId(response: Response, requestId: string, method: string): Promise<Response> {
  if (method === "HEAD" || response.status < 400) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;
  let parsed: unknown;
  try {
    parsed = await response.clone().json();
  } catch {
    return response;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("error" in parsed) ||
    typeof parsed.error !== "object" ||
    parsed.error === null ||
    "requestId" in parsed.error
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  void response.body?.cancel();
  return new Response(
    JSON.stringify({
      ...parsed,
      error: { ...parsed.error, requestId },
    }),
    { status: response.status, statusText: response.statusText, headers },
  );
}

function logPublicRequest(env: Env, method: string, path: string, status: number, telemetry: RequestTelemetry): void {
  const rate = Number(env.LOG_SAMPLE_RATE ?? "0.1");
  if (!shouldSampleRequest(status, rate, Math.random())) return;
  logEvent(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "request", {
    requestId: telemetry.requestId,
    cfRay: telemetry.cfRay,
    versionId: telemetry.versionId,
    method,
    path,
    status,
    durationMs: Date.now() - telemetry.started,
    sampled: status < 400,
    gateway: "public",
  });
}

export { ContentService } from "./content-service";
export { CachedReads } from "./data/cached-reads";
export { DataService } from "./data/service";
export { WriteBarrier } from "./write-barrier";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const started = Date.now();
    const requestId = bindRequestId(request, generateRequestId());
    const cfRay = extractCfRay(request.headers);
    const versionId = getVersionId(env);
    const telemetry: RequestTelemetry = { requestId, cfRay, versionId, started };
    const incoming = new URL(request.url);
    const pathname = incoming.pathname;
    // A narrow assets-host Workers Route ends in * to match query strings.
    // Any extra pathname suffix remains an ordinary request to that route's original R2 origin.
    if (incoming.origin === env.PUBLIC_ASSETS_BASE_URL?.replace(/\/$/, "") && isClientChannelRouteSuffix(pathname)) {
      return fetch(request, { redirect: "manual" });
    }
    if (pathname === "/api/v1/maintenance") {
      return attachRequestIdHeader(await barrierControl(request, env, requestId), requestId);
    }
    // Build assets are served exclusively by the static binding, never by R2.
    if (pathname.startsWith("/assets/") && (request.method === "GET" || request.method === "HEAD")) {
      if (!env.ASSETS) return new Response("Not found", { status: 404 });
      const response = await env.ASSETS.fetch(request);
      if (!response.ok) return response;
      const headers = new Headers(response.headers);
      headers.set("cache-control", "public, max-age=31536000, immutable");
      headers.set("x-content-type-options", "nosniff");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    const gatewayRead = handleGatewayRead(request, incoming, env, ctx, telemetry);
    if (gatewayRead) return gatewayRead;
    if (isReadOnlyRequest(request.method, pathname)) return app.fetch(request, env, ctx);
    const pending: Promise<{ error?: unknown }>[] = [];
    const guardedContext = new Proxy(ctx, {
      get(target, property) {
        if (property === "waitUntil")
          return (promise: Promise<unknown>) => {
            pending.push(
              Promise.resolve(promise).then(
                () => ({}),
                (error: unknown) => ({ error }),
              ),
            );
            target.waitUntil(promise);
          };
        return Reflect.get(target, property, target);
      },
    });
    let respond!: (response: Response) => void;
    const responseReady = new Promise<Response>((resolve) => {
      respond = resolve;
    });
    const work = withWriteBarrier(
      env,
      "request",
      async () => {
        respond(await app.fetch(request, env, guardedContext));
        for (let offset = 0; offset < pending.length; ) {
          const batch = pending.slice(offset);
          offset += batch.length;
          const outcomes = await Promise.all(batch);
          const failure = outcomes.find((outcome) => "error" in outcome);
          if (failure) throw failure.error;
        }
      },
      () => applicationRequestSettled(request),
    ).then(
      (result) => {
        if (!result.admitted) respond(maintenanceUnavailable(requestId));
      },
      (error: unknown) => {
        logEvent("error", "write_barrier_request_failed", {
          requestId,
          cfRay,
          versionId,
          method: request.method,
          path: pathname,
          error,
        });
        respond(maintenanceUnavailable(requestId));
      },
    );
    ctx.waitUntil(work);
    return responseReady;
  },
  scheduled(event, env, ctx) {
    const versionId = getVersionId(env);
    ctx.waitUntil(
      withWriteBarrier(env, "scheduled", async () => {
        try {
          await runScheduled(env, ctx.exports, event.scheduledTime);
        } catch (error) {
          if (isMaintenanceUnavailableError(error)) {
            logEvent("warn", "scheduled_stopped_by_maintenance_barrier", {
              scheduledTime: event.scheduledTime,
              versionId,
            });
            return;
          }
          throw error;
        }
      }).then((result) => {
        if (!result.admitted) {
          logEvent("warn", "scheduled_blocked_by_maintenance_barrier", {
            scheduledTime: event.scheduledTime,
            versionId,
          });
        }
      }),
    );
  },
} satisfies ExportedHandler<Env>;

function handleGatewayRead(
  request: Request,
  incoming: URL,
  env: Env,
  ctx: ExecutionContext,
  telemetry: RequestTelemetry,
) {
  const { pathname } = incoming;
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (pathname === "/" ||
      pathname === "/index.html" ||
      pathname === "/robots.txt" ||
      pathname === "/favicon.svg" ||
      pathname === "/brand-icon.svg" ||
      pathname === "/discord.svg")
  ) {
    if (!env.ASSETS) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  }
  // Only standalone document navigations may enter the SPA. Never rewrite
  // arbitrary assets, API requests or client distribution paths to HTML.
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    parseWorkshopPagePath(pathname) &&
    request.headers
      .get("accept")
      ?.split(",")
      .some((type) => /^\s*text\/html\s*(?:;|$)/i.test(type) && !/;\s*q\s*=\s*0(?:\.0*)?\s*(?:;|$)/i.test(type)) &&
    (!request.headers.has("sec-fetch-dest") || request.headers.get("sec-fetch-dest") === "document") &&
    env.ASSETS
  ) {
    return env.ASSETS.fetch(new Request(new URL("/", incoming), request));
  }
  const publicRequest = canonicalPublicRequest(request.method, incoming);
  if (publicRequest.kind === "invalid") {
    logPublicRequest(env, request.method, pathname, 400, telemetry);
    return Response.json(
      { error: { code: "bad_request", message: "Invalid public query", requestId: telemetry.requestId } },
      {
        status: 400,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-expose-headers": REQUEST_ID_HEADER,
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
          [REQUEST_ID_HEADER]: telemetry.requestId,
        },
      },
    );
  }
  if (publicRequest.kind === "public")
    return fetchGatewayPublic(request, incoming, env, publicRequest.read, ctx, telemetry);
}

async function fetchGatewayPublic(
  request: Request,
  incoming: URL,
  env: Env,
  read: Extract<ReturnType<typeof canonicalPublicRequest>, { kind: "public" }>["read"],
  ctx: ExecutionContext,
  telemetry: RequestTelemetry,
): Promise<Response> {
  try {
    const upstream = await fetchPublic(ctx, request.method, read, telemetry.requestId);
    const wrapped = publicResponse(upstream, read.category, request.headers, telemetry.requestId);
    const response = await attachErrorBodyRequestId(wrapped, telemetry.requestId, request.method);
    logPublicRequest(env, request.method, incoming.pathname, response.status, telemetry);
    return response;
  } catch (error) {
    const quota = isStorageQuotaError(error);
    logEvent("error", quota ? "storage_quota_exceeded" : "unhandled_error", {
      requestId: telemetry.requestId,
      cfRay: telemetry.cfRay,
      versionId: telemetry.versionId,
      method: request.method,
      path: incoming.pathname,
      gateway: "public",
      ...(quota ? { quotaDetail: quotaErrorDetail(error) } : {}),
      error,
    });
    const status = quota ? 503 : 500;
    const response = publicResponse(
      Response.json(
        {
          error: {
            code: quota ? "quota_exceeded" : "internal",
            message: quota ? quotaExceededMessage() : "Internal server error",
            requestId: telemetry.requestId,
          },
        },
        { status },
      ),
      read.category,
      request.headers,
      telemetry.requestId,
    );
    logPublicRequest(env, request.method, incoming.pathname, status, telemetry);
    return response;
  }
}
