import { healthResponseSchema } from "@workshop/contracts";
import { Hono } from "hono";
import { dataClient, forwardDataRequest } from "./data-client";
import type { Env } from "./env";
import { getContextRequestId, jsonError, sessionToken, shouldSampleRequest } from "./http/helpers";
import { adminRoutes } from "./http/routes/admin";
import { agentSubmissionRoutes } from "./http/routes/agent-submission";
import { authRoutes, sessionRoutes } from "./http/routes/auth";
import { authoringRoutes } from "./http/routes/authoring";
import { clientApiRoutes, clientRoutes, companionRoutes, siteRoutes } from "./http/routes/client-api";
import { collectionsRoutes } from "./http/routes/collections";
import { meRoutes } from "./http/routes/me";
import { downloadRoutes, projectsRoutes } from "./http/routes/projects";
import { recommendationRoutes } from "./http/routes/recommendations";
import {
  isSubmissionToken,
  isSubmissionTokenRouteAllowed,
  SUBMISSION_TOKEN_SCOPE_MESSAGE,
} from "./http/submission-token";
import { turnstilePublicConfig } from "./http/turnstile";
import { extractCfRay, getOrCreateRequestId, getVersionId, logEvent, REQUEST_ID_HEADER } from "./observability";
import { isStorageQuotaError, quotaErrorDetail, quotaExceededMessage } from "./quota-error";
import {
  hasMaintenanceBearer,
  hasUncertainWrite,
  isMaintenanceUnavailableError,
  maintenanceUnavailable,
} from "./write-barrier";

type AppVariables = {
  requestId: string;
  cfRay?: string;
};

export const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const uncertainRequests = new WeakSet<Request>();

export function applicationRequestSettled(request: Request): boolean {
  return !uncertainRequests.delete(request);
}

// Register before routes: Hono wildcard middleware only runs for handlers
// registered after it.
app.use("*", async (c, next) => {
  const started = Date.now();
  const requestId = getOrCreateRequestId(c.req.raw);
  const cfRay = extractCfRay(c.req.raw.headers);
  c.set("requestId", requestId);
  c.set("cfRay", cfRay);
  await next();
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set(REQUEST_ID_HEADER, requestId);
  c.res.headers.set("x-content-type-options", "nosniff");
  if (!c.res.headers.has("referrer-policy")) {
    c.res.headers.set("referrer-policy", "same-origin");
  }
  if (!c.res.headers.has("cache-control")) {
    c.res.headers.set("cache-control", "private, no-store");
  }
  const rate = Number(c.env.LOG_SAMPLE_RATE ?? "0.1");
  const status = c.res.status;
  if (shouldSampleRequest(status, rate, Math.random())) {
    logEvent(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "request", {
      requestId,
      cfRay,
      versionId: getVersionId(c.env),
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status,
      durationMs: Date.now() - started,
      sampled: status < 400,
    });
  }
});

app.use("/api/*", async (c, next) => {
  const origin = c.req.header("origin");
  const allowed = (c.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const allowedOrigin = origin && allowed.includes(origin) ? origin : null;
  if (c.req.method === "OPTIONS") {
    if (!allowedOrigin) return c.body(null, 403);
    return c.body(null, 204, {
      "access-control-allow-origin": allowedOrigin,
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers":
        "authorization,content-type,if-match,idempotency-key,x-client-version,x-client-channel,x-client-build-token,x-oauth-binding,x-turnstile-token",
      "access-control-expose-headers": REQUEST_ID_HEADER,
      "access-control-max-age": "600",
      vary: "Origin",
    });
  }
  await next();
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set("access-control-expose-headers", REQUEST_ID_HEADER);
  if (allowedOrigin) {
    c.res.headers.set("access-control-allow-origin", allowedOrigin);
    c.res.headers.set("vary", "Origin");
  }
});

app.use("/api/*", async (c, next) => {
  const token = sessionToken(c);
  if (token && isSubmissionToken(token)) {
    const pathname = new URL(c.req.url).pathname;
    if (!isSubmissionTokenRouteAllowed(c.req.method, pathname)) {
      return jsonError(c, "forbidden", SUBMISSION_TOKEN_SCOPE_MESSAGE, { reason: "submission_token_scope" });
    }
  }
  await next();
});

app.route("/client", clientRoutes);
app.route("/api/v1/client", clientApiRoutes);
app.route("/api/v1/agent/submission", agentSubmissionRoutes);
app.route("/api/v1/auth", authRoutes);
app.route("/api/v1/sessions", sessionRoutes);
app.post("/api/v1/maintenance/public-images", async (c) => {
  if (!(await hasMaintenanceBearer(c.req.raw, c.env))) return c.body(null, 401);
  const input: unknown = await c.req.json().catch(() => null);
  if (typeof input !== "object" || input === null || !("target" in input)) return c.body(null, 400);
  const target = input.target;
  if (target !== "project") return c.body(null, 400);
  const projectId = "projectId" in input ? input.projectId : undefined;
  if (typeof projectId !== "string" || !projectId || projectId.length > 128) {
    return c.body(null, 400);
  }
  const result = await dataClient(c.executionCtx).backfillPublicImages(projectId);
  return result ? c.json(result) : c.body(null, 503);
});
app.route("/api/v1/me", meRoutes);
app.route("/api/v1/admin", adminRoutes);
app.route("/api/v1/projects", authoringRoutes);
app.route("/api/v1/projects", projectsRoutes);
app.route("/api/v1/collections", collectionsRoutes);
app.route("/api/v1/downloads", downloadRoutes);
// Only path aliases matched by Hono but not the public gateway reach these GETs.
for (const path of [
  "/api/v1/home",
  "/api/v1/recommendations",
  "/api/v1/site",
  "/api/v1/projects",
  "/api/v1/projects/:id",
  "/api/v1/projects/:id/entries",
  "/api/v1/collections/:id",
  "/api/v1/authors/:id",
]) {
  app.get(path, (c) => jsonError(c, "bad_request", "Invalid public query"));
}
app.route("/api/v1/recommendations", recommendationRoutes);
app.route("/api/v1/site", siteRoutes);
app.route("/api/v1/companion-scripts", companionRoutes);

app.get("/api/v1/public-assets/*", (c) => forwardDataRequest(c.executionCtx, c.req.raw, getContextRequestId(c)));
app.get("/api/v1/assets/*", (c) => forwardDataRequest(c.executionCtx, c.req.raw, getContextRequestId(c)));

app.get("/api/v1/turnstile/config", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(turnstilePublicConfig(c.env));
});

app.get("/api/v1/health", async (c) => {
  const body = healthResponseSchema.parse({
    ok: true,
    service: "workshop",
    version: c.env.APP_VERSION ?? "dev",
    bindings: {
      ...(await dataClient(c.executionCtx).healthBindings()),
      assets: Boolean(c.env.ASSETS),
    },
  });
  return c.json(body);
});

// Registered before the API catch-all so an unknown /api path is JSON, not the
// text 404 that non-API routes use.
app.all("/api/*", (c) => jsonError(c, "not_found", "Not found"));

app.notFound((c) => c.text("Not found", 404));

app.onError((error, c) => {
  const requestId = c.get("requestId") ?? getOrCreateRequestId(c.req.raw);
  const cfRay = c.get("cfRay") ?? extractCfRay(c.req.raw.headers);
  const versionId = getVersionId(c.env);
  const path = new URL(c.req.url).pathname;
  if (isMaintenanceUnavailableError(error)) {
    logEvent("warn", "maintenance_unavailable", {
      requestId,
      cfRay,
      versionId,
      method: c.req.method,
      path,
      error,
    });
    return maintenanceUnavailable(requestId);
  }
  const quota = isStorageQuotaError(error);
  if (!quota || hasUncertainWrite(error)) {
    // Hono may replace the error response (e.g. HEAD); track the request instead.
    uncertainRequests.add(c.req.raw);
  }
  logEvent("error", quota ? "storage_quota_exceeded" : "unhandled_error", {
    requestId,
    cfRay,
    versionId,
    method: c.req.method,
    path,
    ...(quota ? { quotaDetail: quotaErrorDetail(error) } : {}),
    error,
  });
  if (quota) {
    return jsonError(c, "quota_exceeded", quotaExceededMessage());
  }
  return jsonError(c, "internal", "Internal server error");
});
