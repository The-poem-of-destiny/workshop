import { ERROR_STATUS, type ErrorCode } from "@workshop/contracts";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { dataClient } from "../data-client";
import { getOrCreateRequestId } from "../observability";

export const ACCOUNT_BANNED_MESSAGE = "您的账号已被封禁，仅可查看并删除自己已创建的项目或退出登录。";

export function getContextRequestId(c: Context): string {
  const fromContext = c.get("requestId") as unknown;
  if (typeof fromContext === "string" && fromContext.length > 0) return fromContext;
  return getOrCreateRequestId(c.req.raw);
}

export function jsonError(c: Context, code: ErrorCode, message: string, details?: unknown) {
  const requestId = getContextRequestId(c);
  return c.json(
    {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        requestId,
      },
    },
    ERROR_STATUS[code] as ContentfulStatusCode,
  );
}

export function versionConflict(c: Context, resource: string, expectedVersion: number | null, currentVersion: number) {
  return jsonError(c, "precondition_failed", "Resource version does not match", {
    resource,
    expectedVersion,
    currentVersion,
  });
}

export function sessionToken(c: Context): string {
  const header = c.req.header("authorization");
  return header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

export async function requireSession(c: Context, options?: { allowSubmissionToken?: boolean }) {
  const token = sessionToken(c);
  if (!token) return null;
  return dataClient(c.executionCtx).identitySession(token, options);
}

export function shouldSampleRequest(status: number, rate: number, random: number): boolean {
  if (status >= 400) return true;
  if (!Number.isFinite(rate) || rate <= 0) return false;
  return random < Math.min(1, rate);
}

// The gateway handles canonical public requests and static assets separately.
// Match canonical Hono read routes here, not aliases or whole route families:
// session lookup can renew a session and polling OAuth can expire a flow.
export function isReadOnlyRequest(method: string, pathname: string): boolean {
  if (method === "OPTIONS" && pathname.startsWith("/api/")) return true;
  // Hono dispatches HEAD through the corresponding GET handler.
  if (method !== "GET" && method !== "HEAD") return false;

  switch (pathname) {
    case "/api/v1/health":
    case "/api/v1/turnstile/config":
    case "/api/v1/client/version":
    case "/api/v1/client/compatibility":
    case "/api/v1/me/state":
    case "/api/v1/me/subscriptions":
    case "/api/v1/me/projects":
    case "/api/v1/me/collections":
    case "/api/v1/me/recommendations":
    case "/api/v1/me/notifications":
    case "/api/v1/me/notifications/unread":
    case "/api/v1/me/submission-token":
    case "/api/v1/agent/submission/manifest":
    case "/api/v1/agent/submission/skill.md":
    case "/api/v1/agent/submission/submit.mjs":
    case "/api/v1/agent/submission/pack.mjs":
    case "/api/v1/agent/submission/meta.json":
    case "/client/stable/index.js":
    case "/client/staging/index.js":
    case "/client/compatibility/index.js":
      return true;
  }

  // Pure read-only public asset & config reads (session/turnstile routes stay barrier-guarded).
  if (/^\/api\/v1\/public-assets\/.+$/.test(pathname)) return true;

  // Read-only authenticated /me sub-resources (session renewal disabled on these paths).
  if (/^\/api\/v1\/me\/projects\/[^/%]+\/submissions$/.test(pathname)) return true;
  if (/^\/api\/v1\/me\/experience-notes\/[^/%]+$/.test(pathname)) return true;

  // Companion metadata validates its segments and only reads site settings.
  if (/^\/api\/v1\/companion-scripts\/[^/%]+(?:\/versions\/[^/%]+)?$/.test(pathname)) return true;

  // Agent submission reference docs and JSON schemas are pure in-memory static payloads.
  if (/^\/api\/v1\/agent\/submission\/refs\/[a-z0-9-]+(?:\.md)?$/.test(pathname)) return true;
  if (/^\/api\/v1\/agent\/submission\/schemas\/[a-z0-9-]+(?:\.schema\.json|\.json)?$/.test(pathname)) return true;

  return false;
}
