import {
  adminAuditEventListQuerySchema,
  adminAuditListSchema,
  adminBanRequestSchema,
  adminListQuerySchema,
  adminMemberListSchema,
  adminProjectListSchema,
  adminRecommendationUpdateSchema,
  adminReviewRequestSchema,
  adminRoleRequestSchema,
  adminSubmissionDetailSchema,
  adminSubmissionListQuerySchema,
  submissionDiffSchema,
} from "@workshop/contracts";
import { ifMatchVersion } from "@workshop/domain";
import { Hono } from "hono";
import { dataClient, forwardDataRequest } from "../../data-client.js";
import type { Env } from "../../env.js";
import { logEvent } from "../../observability.js";
import { enqueueSubmission } from "../../scheduler.js";
import { ACCOUNT_BANNED_MESSAGE, getContextRequestId, jsonError, requireSession, versionConflict } from "../helpers.js";

export const adminRoutes = new Hono<{ Bindings: Env }>();

async function requireReviewer(c: Parameters<typeof requireSession>[0]) {
  const session = await requireSession(c);
  if (!session) return { kind: "unauthorized" as const };
  if (session.banned) return { kind: "banned" as const };
  if (!session.policyAccepted) return { kind: "forbidden" as const };
  if (session.role !== "reviewer" && session.role !== "owner") return { kind: "forbidden" as const };
  return { kind: "ok" as const, session };
}

function authError(
  c: Parameters<typeof requireSession>[0],
  kind: "unauthorized" | "banned" | "forbidden",
  forbiddenMessage = "Reviewer role required",
) {
  if (kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  return jsonError(c, "forbidden", forbiddenMessage);
}

async function readJson(c: Parameters<typeof requireSession>[0]): Promise<unknown> {
  try {
    return await c.req.json<unknown>();
  } catch {
    return undefined;
  }
}

adminRoutes.get("/submissions", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminSubmissionListQuerySchema.safeParse({
    status: c.req.query("status"),
    limit: c.req.query("limit"),
    cursor: c.req.query("cursor"),
  });
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid query", parsed.error.flatten());
  const response = await dataClient(c.executionCtx).authorAdminListSubmissions(
    c.req.header("authorization"),
    parsed.data,
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  return c.json(response.data);
});

adminRoutes.get("/submissions/:id", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const response = await dataClient(c.executionCtx).authorAdminGetSubmission(
    c.req.header("authorization"),
    c.req.param("id"),
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const submission = response.data;
  if (!submission) return jsonError(c, "not_found", "Submission not found");
  return c.json(adminSubmissionDetailSchema.parse(submission));
});

adminRoutes.get("/submissions/:id/files/:kind", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind, "Reviewer access required");
  const kind = c.req.param("kind");
  if (kind !== "worldbook" && kind !== "regex" && kind !== "start" && kind !== "cover") {
    return jsonError(c, "bad_request", "Unsupported file kind");
  }
  return forwardDataRequest(c.executionCtx, c.req.raw, getContextRequestId(c));
});

adminRoutes.get("/submissions/:id/diff", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const response = await dataClient(c.executionCtx).authorAdminGetDiff(
    c.req.header("authorization"),
    c.req.param("id"),
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const diff = response.data;
  if (!diff) return jsonError(c, "not_found", "Submission not found");
  return c.json(submissionDiffSchema.parse(diff));
});

adminRoutes.post("/submissions/:id/recheck", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const result = await dataClient(c.executionCtx).authorAdminRecheck(c.req.header("authorization"), c.req.param("id"));
  if (result.kind === "unauthorized" || result.kind === "banned" || result.kind === "forbidden") {
    return authError(c, result.kind);
  }
  if (result.kind === "not_found") return jsonError(c, "not_found", "Submission not found");
  if (result.kind === "resolved") return jsonError(c, "conflict", "Submission is already resolved");
  if (result.kind === "running") return jsonError(c, "conflict", "Checker is already running");
  const requestId = getContextRequestId(c);
  const submissionId = c.req.param("id");
  try {
    c.executionCtx.waitUntil(
      enqueueSubmission(c.env, submissionId)
        .then((res) => {
          if (!res.ok) {
            logEvent("warn", "content_service_recheck_rejected", {
              requestId,
              submissionId,
              upstreamStatus: res.status,
            });
          }
        })
        .catch((error) => {
          logEvent("error", "content_service_recheck_failed", {
            requestId,
            submissionId,
            error,
          });
        }),
    );
  } catch {
    // Direct route tests have no ExecutionContext.
  }
  return c.json({ ok: true, status: "queued" }, 202);
});

adminRoutes.post("/submissions/:id/review", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminReviewRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid review", parsed.error.flatten());

  const response = await dataClient(c.executionCtx).authorAdminReview(
    c.req.header("authorization"),
    c.req.param("id"),
    parsed.data,
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const result = response.data;
  if (result.kind === "not_found") return jsonError(c, "not_found", "Submission not found");
  if (result.kind === "invalid_reason") return jsonError(c, "bad_request", "拒绝时必须填写理由");
  if (result.kind === "conflict") return jsonError(c, "conflict", "Submission has already been reviewed");
  return c.json({ id: result.id, status: result.status }, 201);
});

adminRoutes.get("/projects", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminListQuerySchema.safeParse({
    limit: c.req.query("limit"),
    cursor: c.req.query("cursor"),
    search: c.req.query("search"),
    projectType: c.req.query("projectType"),
    includeDeleted: c.req.query("includeDeleted") === "true",
  });
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid query", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorAdminListProjects(
    c.req.header("authorization"),
    parsed.data.limit,
    parsed.data.cursor,
    {
      search: parsed.data.search,
      projectType: parsed.data.projectType,
      includeDeleted: parsed.data.includeDeleted,
    },
  );
  if (result.kind !== "ok") return authError(c, result.kind);
  return c.json(adminProjectListSchema.parse(result.data));
});

adminRoutes.post("/projects/:id/restore", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  if (expectedVersion === null) return jsonError(c, "precondition_failed", "If-Match is required");
  const response = await dataClient(c.executionCtx).authorAdminRestoreProject(
    c.req.header("authorization"),
    c.req.param("id"),
    expectedVersion,
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const result = response.data;
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "not_deleted") return jsonError(c, "conflict", "项目未处于已删除状态");
  if (result.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  return c.json({ ok: true, rowVersion: result.rowVersion, visibility: result.visibility });
});

adminRoutes.get("/members", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminListQuerySchema.safeParse({
    limit: c.req.query("limit"),
    cursor: c.req.query("cursor"),
  });
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid query", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorAdminListMembers(
    c.req.header("authorization"),
    parsed.data.limit,
    parsed.data.cursor,
  );
  if (result.kind !== "ok") return authError(c, result.kind);
  return c.json(adminMemberListSchema.parse(result.data));
});

adminRoutes.put("/members/:id/role", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  if (auth.session.role !== "owner") return jsonError(c, "forbidden", "Owner role required");
  const parsed = adminRoleRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid role", parsed.error.flatten());

  const response = await dataClient(c.executionCtx).authorAdminChangeMemberRole(
    c.req.header("authorization"),
    c.req.param("id"),
    parsed.data.role,
  );
  if (response.kind !== "ok") return authError(c, response.kind, "Owner role required");
  const result = response.data;
  if (result.kind === "not_found") return jsonError(c, "not_found", "Member not found");
  if (result.kind === "last_owner") return jsonError(c, "conflict", "Cannot demote the last owner");
  return c.json({ ok: true });
});

adminRoutes.put("/members/:id/ban", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminBanRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "封禁参数无效", parsed.error.flatten());

  const response = await dataClient(c.executionCtx).authorAdminSetMemberBan(
    c.req.header("authorization"),
    c.req.param("id"),
    parsed.data,
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const result = response.data;
  if (result.kind === "not_found") return jsonError(c, "not_found", "Member not found");
  if (result.kind === "cannot_ban_self") return jsonError(c, "forbidden", "不能封禁自己");
  if (result.kind === "forbidden_target") return jsonError(c, "forbidden", "无权封禁或解封该成员");
  return c.json({ ok: true, bannedAt: result.bannedAt, banReason: result.banReason });
});

adminRoutes.get("/audit-events", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminAuditEventListQuerySchema.safeParse({
    limit: c.req.query("limit"),
    cursor: c.req.query("cursor"),
    action: c.req.query("action"),
  });
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid query", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorAdminListAuditEvents(
    c.req.header("authorization"),
    parsed.data.limit,
    parsed.data.cursor,
    parsed.data.action,
  );
  if (result.kind !== "ok") return authError(c, result.kind);
  return c.json(adminAuditListSchema.parse(result.data));
});

adminRoutes.put("/recommendations/:projectId", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const parsed = adminRecommendationUpdateSchema.safeParse(await readJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid recommendation", parsed.error.flatten());
  const response = await dataClient(c.executionCtx).authorAdminUpdateRecommendation(
    c.req.header("authorization"),
    c.req.param("projectId"),
    parsed.data,
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const result = response.data;
  if (result.kind === "comment_required")
    return jsonError(c, "bad_request", "编辑推荐必须填写推荐语", { reason: "comment_required" });
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "self_recommendation")
    return jsonError(c, "forbidden", "不能推荐自己的项目", { reason: "self_recommendation" });
  if (result.kind === "quota_exceeded")
    return jsonError(c, "conflict", "已达到编辑推荐上限（5 个有效项目）", {
      reason: "recommendation_quota_exceeded",
    });
  if (result.kind === "forbidden") return jsonError(c, "forbidden", "Recommendation not allowed");
  return c.json({
    id: result.id,
    comment: result.comment,
    projectVersionId: result.projectVersionId,
    expiresAt: result.expiresAt,
  });
});

adminRoutes.delete("/recommendations/:projectId", async (c) => {
  const auth = await requireReviewer(c);
  if (auth.kind !== "ok") return authError(c, auth.kind);
  const rawId = c.req.query("id");
  const recommendationId = rawId !== undefined ? rawId.trim() : undefined;
  if (recommendationId !== undefined && (!recommendationId || recommendationId.length > 200)) {
    return jsonError(c, "bad_request", "Invalid recommendation id");
  }
  const response = await dataClient(c.executionCtx).authorAdminDeleteRecommendation(
    c.req.header("authorization"),
    c.req.param("projectId"),
    recommendationId,
  );
  if (response.kind !== "ok") return authError(c, response.kind);
  const result = response.data;
  if (result.kind === "not_found") return jsonError(c, "not_found", "Recommendation not found");
  return c.body(null, 204);
});
