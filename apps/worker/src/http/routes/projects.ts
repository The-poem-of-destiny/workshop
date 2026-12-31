import { projectPreviewKindSchema, projectPreviewSchema, projectVariablePreviewSchema } from "@workshop/contracts";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { fetchProjectPreview } from "../../data/cached-reads";
import { download } from "../../data/distribution-streams";
import { identitySession } from "../../data/identity-operations";
import { projectAcquisition, projectPreviewTarget } from "../../data/project-operations";
import type { DataEnv } from "../../env";
import { logEvent } from "../../observability.js";
import { ACCOUNT_BANNED_MESSAGE, getContextRequestId, jsonError, sessionToken } from "../helpers.js";
import { TURNSTILE_REQUIRED_MESSAGE, turnstilePublicConfig, verifyTurnstileRequest } from "../turnstile.js";

const POLICY_REQUIRED_MESSAGE = "请先阅读并同意工坊使用政策并完成准入问答";

async function requireProtectedProjectAccess(
  c: Context<{ Bindings: DataEnv }>,
): Promise<{ ok: true; token: string } | { ok: false; response: Response }> {
  const token = sessionToken(c);
  if (!token) return { ok: false, response: jsonError(c, "unauthorized", "Login required") };
  if (turnstilePublicConfig(c.env).enabled) {
    const session = await identitySession(c.env, token, { allowRenew: false });
    if (!session) return { ok: false, response: jsonError(c, "unauthorized", "Login required") };
    if (session.banned) return { ok: false, response: jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE) };
    if (!session.policyAccepted) {
      return { ok: false, response: jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE) };
    }
    const verified = await verifyTurnstileRequest(c, token);
    if (!verified.ok) {
      if (verified.reason === "unavailable") {
        return { ok: false, response: jsonError(c, "turnstile_unavailable", "安全验证服务暂不可用，请稍后重试。") };
      }
      return { ok: false, response: jsonError(c, "turnstile_required", TURNSTILE_REQUIRED_MESSAGE) };
    }
  }
  return { ok: true, token };
}

export const projectsRoutes = new Hono<{ Bindings: DataEnv }>();

projectsRoutes.get("/:id/preview/:kind", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const access = await requireProtectedProjectAccess(c);
  if (!access.ok) return access.response;
  const kind = projectPreviewKindSchema.or(z.literal("variables")).safeParse(c.req.param("kind"));
  // Authentication takes precedence over kind validation, as in the original route.
  const result = await projectPreviewTarget(c.env, access.token, c.req.param("id"), kind.success ? kind.data : null);
  if (!result.ok && result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (!result.ok && result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (!result.ok && result.error === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (!kind.success) return jsonError(c, "bad_request", "Unknown preview kind");
  if (!result.ok) return jsonError(c, "not_found", "Project preview not found");
  if (result.variables) return c.json(projectVariablePreviewSchema.parse(result.variables));
  if (!result.target.r2Key)
    return c.json(
      projectPreviewSchema.parse({ versionId: result.target.versionId, kind: result.target.kind, entries: [] }),
    );
  const requestId = getContextRequestId(c);
  const response = await fetchProjectPreview(c.env, c.executionCtx, result.target, requestId);
  if (response.status === 404) return jsonError(c, "not_found", "Project preview not found");
  if (!response.ok) {
    logEvent("error", "project_preview_upstream_failed", {
      requestId,
      projectId: c.req.param("id"),
      versionId: result.target.versionId,
      kind: result.target.kind,
      upstreamStatus: response.status,
    });
    return jsonError(c, "internal", "Project preview unavailable");
  }
  return c.json(projectPreviewSchema.parse(await response.json()));
});

projectsRoutes.post("/:id/acquisitions", async (c) => {
  const access = await requireProtectedProjectAccess(c);
  if (!access.ok) return access.response;
  const result = await projectAcquisition(
    c.env,
    access.token,
    c.req.param("id"),
    c.req.header("x-client-version")?.trim(),
    c.req.header("x-client-channel")?.trim(),
    c.req.header("x-client-build-token")?.trim(),
    c.req.header("Idempotency-Key") ?? "",
    c.req.query("versionId"),
  );
  if (!result.ok) {
    if (result.error === "bad_request") return jsonError(c, "bad_request", "Idempotency-Key must be a UUID v4");
    if (result.error === "rate_limited") return jsonError(c, "rate_limited", "Daily acquisition limit reached");
    if (result.error === "conflict")
      return jsonError(c, "conflict", "Original release unavailable; refresh and start a new acquisition");
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    if (result.error === "upgrade_required") return jsonError(c, "upgrade_required", result.message, result.details);
    return jsonError(c, "not_found", "Release not found");
  }
  return c.json(result.data, 201);
});

export const downloadRoutes = new Hono<{ Bindings: DataEnv }>();

downloadRoutes.get("/:projectId/:versionId/:kind", async (c) => {
  const access = await requireProtectedProjectAccess(c);
  if (!access.ok) return access.response;
  return download(c.req.raw, c.env, c.executionCtx);
});
