import {
  authorCollectionListResponseSchema,
  authorProjectListResponseSchema,
  authorSubmissionListResponseSchema,
  deleteExperienceNoteInputSchema,
  experienceNoteInputSchema,
  experienceNotesResponseSchema,
  meResponseSchema,
  meStateResponseSchema,
  myRecommendationsResponseSchema,
  NOTIFICATION_KINDS,
  type NotificationKind,
  notificationKindSchema,
  notificationsListResponseSchema,
  notificationsReadRequestSchema,
  notificationsReadResponseSchema,
  notificationsUnreadResponseSchema,
  policyAcceptanceInputSchema,
  policyAcceptanceResponseSchema,
  rotateSubmissionTokenInputSchema,
  rotateSubmissionTokenResponseSchema,
  submissionTokenStatusResponseSchema,
} from "@workshop/contracts";
import { Hono } from "hono";
import { dataClient } from "../../data-client.js";
import type { Env } from "../../env";
import { ACCOUNT_BANNED_MESSAGE, jsonError, sessionToken } from "../helpers.js";
import { SUBMISSION_TOKEN_SCOPE_MESSAGE } from "../submission-token.js";

const POLICY_REQUIRED_MESSAGE = "请先阅读并同意工坊使用政策并完成准入问答";

export const meRoutes = new Hono<{ Bindings: Env }>();

meRoutes.get("/", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), { kind: "me" });
  if (!result.ok) return jsonError(c, "unauthorized", "Login required");
  return c.json(meResponseSchema.parse(result.data));
});

meRoutes.post("/policy-acceptance", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return jsonError(c, "bad_request", "请求内容不是有效的 JSON");
  }
  const parsed = policyAcceptanceInputSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "bad_request", "请先勾选同意政策并完成全部题目", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "accept_policy",
    input: parsed.data,
  });
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "version_mismatch")
      return jsonError(c, "bad_request", "使用政策版本已更新，请刷新页面后重新阅读同意");
    if (result.error === "quiz_failed") {
      return jsonError(c, "bad_request", "部分题目回答不正确，请核对使用说明后重试", {
        incorrectQuestionIds: result.incorrectQuestionIds,
      });
    }
    return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  }
  return c.json(policyAcceptanceResponseSchema.parse(result.data));
});

meRoutes.get("/collections", async (c) => {
  const result = await dataClient(c.executionCtx).authorListCollections(c.req.header("authorization"));
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  return c.json(authorCollectionListResponseSchema.parse(result.data));
});

meRoutes.get("/submission-token", async (c) => {
  const result = await dataClient(c.executionCtx).identitySubmissionTokenGet(sessionToken(c));
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "submission_token_scope") {
      return jsonError(c, "forbidden", SUBMISSION_TOKEN_SCOPE_MESSAGE, { reason: "submission_token_scope" });
    }
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  }
  return c.json(submissionTokenStatusResponseSchema.parse(result.data));
});

meRoutes.put("/submission-token", async (c) => {
  let body: unknown = {};
  const rawText = await c.req.text();
  if (rawText.trim()) {
    try {
      body = JSON.parse(rawText);
    } catch {
      return jsonError(c, "bad_request", "请求内容不是有效的 JSON");
    }
  }
  const parsed = rotateSubmissionTokenInputSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, "bad_request", "有效期须为 1 至 90 天的整数", parsed.error.flatten());
  }
  const result = await dataClient(c.executionCtx).identitySubmissionTokenRotate(
    sessionToken(c),
    parsed.data.expiresInDays,
  );
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "submission_token_scope") {
      return jsonError(c, "forbidden", SUBMISSION_TOKEN_SCOPE_MESSAGE, { reason: "submission_token_scope" });
    }
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "author_guild_required") {
      return jsonError(c, "forbidden", "需要加入自有 Discord 社区服务器后才能生成投稿令牌。", {
        reason: "author_guild_required",
      });
    }
    return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  }
  return c.json(rotateSubmissionTokenResponseSchema.parse(result.data));
});

meRoutes.delete("/submission-token", async (c) => {
  const result = await dataClient(c.executionCtx).identitySubmissionTokenRevoke(sessionToken(c));
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "submission_token_scope") {
      return jsonError(c, "forbidden", SUBMISSION_TOKEN_SCOPE_MESSAGE, { reason: "submission_token_scope" });
    }
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  }
  return c.body(null, 204);
});

meRoutes.get("/projects", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), { kind: "projects" });
  if (!result.ok)
    return result.error === "policy_required"
      ? jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE)
      : jsonError(c, "unauthorized", "Login required");
  return c.json(authorProjectListResponseSchema.parse(result.data));
});

meRoutes.get("/projects/:id/submissions", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "submissions",
    projectId: c.req.param("id"),
  });
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    return jsonError(c, "not_found", "Project not found");
  }
  return c.json(authorSubmissionListResponseSchema.parse(result.data));
});

meRoutes.get("/subscriptions", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), { kind: "subscriptions" });
  if (!result.ok) {
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    return result.error === "policy_required"
      ? jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE)
      : jsonError(c, "unauthorized", "Login required");
  }
  return c.json(result.data);
});

meRoutes.get("/recommendations", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), { kind: "recommendations" });
  if (!result.ok) {
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    return result.error === "policy_required"
      ? jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE)
      : jsonError(c, "unauthorized", "Login required");
  }
  return c.json(myRecommendationsResponseSchema.parse(result.data));
});

meRoutes.get("/notifications", async (c) => {
  const rawLimit = c.req.query("limit");
  let limit = 20;
  if (rawLimit !== undefined && rawLimit !== "") {
    if (!/^\d+$/.test(rawLimit)) return jsonError(c, "bad_request", "Invalid limit");
    const parsedLimit = Number(rawLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
      return jsonError(c, "bad_request", "Limit must be between 1 and 50");
    }
    limit = parsedLimit;
  }
  const rawUnread = c.req.query("unreadOnly");
  const unreadOnly = rawUnread === "1" || rawUnread === "true";
  if (rawUnread !== undefined && rawUnread !== "" && !unreadOnly && rawUnread !== "0" && rawUnread !== "false") {
    return jsonError(c, "bad_request", "Invalid unreadOnly flag");
  }
  const rawKinds = c.req.query("kinds");
  let kinds: NotificationKind[] | undefined;
  if (rawKinds !== undefined && rawKinds !== "") {
    const parts = rawKinds
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0 || parts.length > NOTIFICATION_KINDS.length) {
      return jsonError(c, "bad_request", "Invalid kinds filter");
    }
    const parsedKinds: NotificationKind[] = [];
    for (const part of parts) {
      const parsedKind = notificationKindSchema.safeParse(part);
      if (!parsedKind.success) {
        return jsonError(c, "bad_request", "Invalid kinds filter");
      }
      parsedKinds.push(parsedKind.data);
    }
    kinds = [...new Set(parsedKinds)];
  }
  const cursor = c.req.query("cursor");
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "notifications",
    limit,
    cursor: cursor || undefined,
    unreadOnly,
    kinds,
  });
  if (!result.ok) {
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    if (result.error === "invalid_cursor") return jsonError(c, "bad_request", "Invalid cursor");
    return jsonError(c, "unauthorized", "Login required");
  }
  return c.json(notificationsListResponseSchema.parse(result.data));
});

meRoutes.get("/notifications/unread", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), { kind: "notifications_unread" });
  if (!result.ok) {
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    return result.error === "policy_required"
      ? jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE)
      : jsonError(c, "unauthorized", "Login required");
  }
  return c.json(notificationsUnreadResponseSchema.parse(result.data));
});

meRoutes.post("/notifications/read", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return jsonError(c, "bad_request", "Invalid JSON body");
  }
  const parsed = notificationsReadRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, "bad_request", "Invalid notification read request", parsed.error.flatten());
  }
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "notifications_read",
    input: parsed.data,
  });
  if (!result.ok) {
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    return result.error === "policy_required"
      ? jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE)
      : jsonError(c, "unauthorized", "Login required");
  }
  return c.json(notificationsReadResponseSchema.parse(result.data));
});

meRoutes.get("/state", async (c) => {
  const ids = (c.req.query("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), { kind: "state", ids });
  if (!result.ok) {
    if (result.error === "too_many_ids") return jsonError(c, "bad_request", "At most 50 project IDs are allowed");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    return jsonError(c, "unauthorized", "Login required");
  }
  return c.json(meStateResponseSchema.parse(result.data));
});

for (const [path, kind] of [
  ["likes", "like"],
  ["subscriptions", "subscription"],
] as const) {
  for (const [method, enabled] of [
    ["put", true],
    ["delete", false],
  ] as const) {
    meRoutes[method](`/${path}/:id`, async (c) => {
      const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
        kind,
        projectId: c.req.param("id"),
        enabled,
      });
      if (!result.ok) {
        if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
        if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
        if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
        return jsonError(c, "not_found", "Project not found");
      }
      return c.body(null, 204);
    });
  }
}

meRoutes.get("/experience-notes/:id", async (c) => {
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "experience_notes",
    projectId: c.req.param("id"),
  });
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    return jsonError(c, "not_found", "Project not found");
  }
  return c.json(experienceNotesResponseSchema.parse(result.data));
});

meRoutes.put("/experience-notes/:id/versions/:versionId", async (c) => {
  let body: unknown;
  let invalidJson = false;
  try {
    body = await c.req.json();
  } catch {
    invalidJson = true;
  }
  const parsed = experienceNoteInputSchema.safeParse(body);
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "experience_note",
    projectId: c.req.param("id"),
    projectVersionId: c.req.param("versionId"),
    input: invalidJson ? "invalid_json" : parsed.success ? parsed.data : "invalid_note",
  });
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    if (result.error === "invalid_json") return jsonError(c, "bad_request", "Invalid JSON body");
    if (result.error === "invalid_note" && !parsed.success) {
      const validation = parsed.error.flatten();
      return jsonError(
        c,
        "bad_request",
        "Invalid experience note",
        validation.fieldErrors.expectedNote ? undefined : validation,
      );
    }
    if (result.error === "precondition_failed") return jsonError(c, "precondition_failed", "Experience note changed");
    return jsonError(c, "not_found", "Project version not found");
  }
  return c.body(null, 204);
});

meRoutes.delete("/experience-notes/:id/versions/:versionId", async (c) => {
  let body: unknown = {};
  let invalidJson = false;
  try {
    const raw = await c.req.text();
    if (raw.length) body = JSON.parse(raw);
  } catch {
    invalidJson = true;
  }
  const parsed = deleteExperienceNoteInputSchema.safeParse(body);
  const result = await dataClient(c.executionCtx).identityMe(sessionToken(c), {
    kind: "experience_note",
    projectId: c.req.param("id"),
    projectVersionId: c.req.param("versionId"),
    input: invalidJson ? "invalid_json" : parsed.success ? null : "invalid_note",
    expectedDeleteNote: parsed.success ? parsed.data.expectedNote : undefined,
  });
  if (!result.ok) {
    if (result.error === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.error === "account_banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.error === "policy_required") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
    if (result.error === "invalid_json") return jsonError(c, "bad_request", "Invalid JSON body");
    if (result.error === "invalid_note") return jsonError(c, "bad_request", "Invalid experience note");
    if (result.error === "precondition_failed") return jsonError(c, "precondition_failed", "Experience note changed");
    return jsonError(c, "not_found", "Project version not found");
  }
  return c.body(null, 204);
});
