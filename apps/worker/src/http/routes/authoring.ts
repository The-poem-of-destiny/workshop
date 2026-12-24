import {
  archiveUpdateSchema,
  createProjectSchema,
  patchProjectSchema,
  projectCollectionsUpdateSchema,
  submitProjectSchema,
  visibilityUpdateSchema,
} from "@workshop/contracts";
import { ifMatchVersion, inspectProjectMetadata, normalizeDiscordThreadUrl } from "@workshop/domain";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import type { PrevalidatedContent } from "../../data/contracts.js";
import { dataClient, forwardDataRequest } from "../../data-client.js";
import type { Env } from "../../env";
import { logEvent } from "../../observability.js";
import { isRemoteCheckerConfigured } from "../../remote-checker.js";
import { enqueueSubmission } from "../../scheduler.js";
import { ACCOUNT_BANNED_MESSAGE, getContextRequestId, jsonError, requireSession, versionConflict } from "../helpers.js";

export const POLICY_REQUIRED_MESSAGE = "请先阅读并同意工坊使用政策并完成准入问答";
const AUTHOR_GUILD_REQUIRED_MESSAGE =
  "需要加入自有 Discord 社区服务器后才能创建或编辑作品；已有旧作仍可查看、撤回审核或删除。";

export function authorGuildRequired(c: Context<{ Bindings: Env }>) {
  return jsonError(c, "forbidden", AUTHOR_GUILD_REQUIRED_MESSAGE, { reason: "author_guild_required" });
}

export async function sessionOrError(
  c: Context<{ Bindings: Env }>,
  options?: { allowBanned?: boolean; allowSubmissionToken?: boolean },
) {
  const session = await requireSession(c, { allowSubmissionToken: options?.allowSubmissionToken === true });
  if (!session) return { response: jsonError(c, "unauthorized", "Login required") };
  if (session.banned) {
    if (!options?.allowBanned) {
      return { response: jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE) };
    }
    return { session };
  }
  if (!session.policyAccepted) {
    return { response: jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE) };
  }
  return { session };
}

export const authoringRoutes = new Hono<{ Bindings: Env }>();

authoringRoutes.get("/:id/versions/:versionId/change-evidence", async (c) => {
  const result = await dataClient(c.executionCtx).authorAdminChangeEvidence(
    c.req.header("authorization"),
    c.req.param("id"),
    c.req.param("versionId"),
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Change evidence unavailable");
  return c.json(result.data);
});

async function bodyJson(c: Context<{ Bindings: Env }>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

async function validateVersionViaDo(env: Env, projectId: string, versionId: string): Promise<PrevalidatedContent> {
  const id = env.CONTENT_SERVICE.idFromName(`content-validator:${projectId}`);
  const response = await env.CONTENT_SERVICE.get(id).fetch("https://content-service/validate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ validateVersion: versionId, projectId }),
  });
  if (!response.ok) {
    const error = new Error(`Content validation service unavailable (HTTP ${response.status})`) as Error & {
      upstreamStatus?: number;
    };
    error.upstreamStatus = response.status;
    throw error;
  }
  return response.json() as Promise<PrevalidatedContent>;
}

function allowedThreadGuildIds(c: Context<{ Bindings: Env }>): string[] {
  const authorGuildId = (c.env.DISCORD_AUTHOR_GUILD_ID ?? "").trim();
  if (authorGuildId) return [authorGuildId];
  return (c.env.DISCORD_ALLOWED_GUILD_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeThreadUrl(
  c: Context<{ Bindings: Env }>,
  value: string | null | undefined,
): { ok: true; value: string | null } | { ok: false; reason: string } {
  return normalizeDiscordThreadUrl(value, allowedThreadGuildIds(c));
}

authoringRoutes.post("/", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const key = c.req.header("Idempotency-Key")?.toLowerCase();
  if (key !== undefined && !z.uuidv4().safeParse(key).success)
    return jsonError(c, "bad_request", "Idempotency-Key must be a UUID v4");
  const parsed = createProjectSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid project metadata", parsed.error.flatten());
  const discord = normalizeThreadUrl(c, parsed.data.discordThreadUrl);
  if (!discord.ok) return jsonError(c, "bad_request", `Discord 线程地址无效：${discord.reason}`);
  parsed.data.discordThreadUrl = discord.value;
  const metadata = inspectProjectMetadata(parsed.data);
  if (metadata.gate === "block") {
    return jsonError(c, "bad_request", "Project metadata failed validation", metadata.findings);
  }
  const result = await dataClient(c.executionCtx).authorAdminCreateProject(
    c.req.header("authorization"),
    parsed.data,
    key,
  );
  if (result.kind === "intent_conflict")
    return jsonError(
      c,
      "conflict",
      "上次创建的草稿与本次资料不一致或已变更。请回到「我的项目」核对，没有新建或覆盖草稿。",
    );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "invalid_metadata")
    return jsonError(c, "bad_request", "Project metadata failed validation", result.findings);
  return c.json(result.data, 201);
});

authoringRoutes.get("/:id/draft", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const result = await dataClient(c.executionCtx).authorAdminGetDraft(c.req.header("authorization"), c.req.param("id"));
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  return c.json({
    ...result.data,
    remoteCheckerEnabled: isRemoteCheckerConfigured(c.env),
  });
});

authoringRoutes.put("/:id/collections", async (c) => {
  const auth = await sessionOrError(c);
  if (!auth.session) return auth.response;
  const parsed = projectCollectionsUpdateSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "合集列表格式无效", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorSetProjectCollections(
    c.req.header("authorization"),
    c.req.param("id"),
    parsed.data.collectionIds,
    parsed.data.expectedCollectionIds,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "stale") return jsonError(c, "precondition_failed", "项目的合集归属已更新，请重新读取后再保存。");
  if (result.kind === "forbidden_collection") return jsonError(c, "forbidden", "只能选择自己创建的合集");
  if (result.kind === "invalid") return jsonError(c, "bad_request", result.message);
  return c.json({ collectionIds: result.collectionIds });
});

authoringRoutes.patch("/:id", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  const parsed = patchProjectSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid project metadata", parsed.error.flatten());
  if (parsed.data.discordThreadUrl !== undefined) {
    const discord = normalizeThreadUrl(c, parsed.data.discordThreadUrl);
    if (!discord.ok) return jsonError(c, "bad_request", `Discord 线程地址无效：${discord.reason}`);
    parsed.data.discordThreadUrl = discord.value;
  }
  const result = await dataClient(c.executionCtx).authorAdminPatchProject(
    c.req.header("authorization"),
    c.req.param("id"),
    expectedVersion,
    parsed.data,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "cas_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "frozen")
    return jsonError(c, "conflict", "Submitted metadata is frozen; create a new revision to edit it");
  if (result.kind === "archived") return jsonError(c, "conflict", "作品已归档，创建新版本前请先取消归档");
  if (result.kind === "hidden") return jsonError(c, "conflict", "作品已设为私有，更新内容前请先公开展示");
  if (result.kind === "rate_limited")
    return jsonError(c, "rate_limited", "Too many metadata updates; retry in a minute");
  if (result.kind === "invalid_metadata")
    return jsonError(c, "bad_request", "Project metadata failed validation", result.findings);
  return c.json(result.data);
});
authoringRoutes.get("/:id/gallery", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const response = await dataClient(c.executionCtx).authorAdminGetGallery(
    c.req.header("authorization"),
    c.req.param("id"),
  );
  if (response.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (response.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (response.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  const gallery = response.data;
  if (!gallery) return jsonError(c, "not_found", "Project not found");
  return c.json(gallery);
});

authoringRoutes.put("/:id/gallery/:slot", (c) => forwardDataRequest(c.executionCtx, c.req.raw, getContextRequestId(c)));

authoringRoutes.delete("/:id/gallery/:slot", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  const response = await dataClient(c.executionCtx).authorAdminDeleteGallery(
    c.req.header("authorization"),
    c.req.param("id"),
    Number(c.req.param("slot")),
    expectedVersion,
  );
  if (response.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (response.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (response.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (response.kind === "author_guild_required") return authorGuildRequired(c);
  if (response.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (response.kind === "archived") return jsonError(c, "conflict", "作品已归档，编辑画廊前请先取消归档");
  if (response.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, response.actual);
  const result = response.data;
  if (result.kind === "invalid") return jsonError(c, "bad_request", result.message);
  if (result.kind === "withdrawal_pending") return jsonError(c, "conflict", "Public gallery withdrawal pending; retry");
  return c.json(result);
});

authoringRoutes.delete("/:id/versions/:versionId/entries/:kind/:entryKey", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const kind = c.req.param("kind");
  if (kind !== "worldbook" && kind !== "regex" && kind !== "start")
    return jsonError(c, "bad_request", "Unknown file kind");
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  if (expectedVersion === null) return jsonError(c, "precondition_failed", "If-Match is required");
  // Hono already decoded the path parameter. A literal "%20" is part of the entry identity.
  const entryKey = c.req.param("entryKey");
  const response = await dataClient(c.executionCtx).authorAdminDeleteEntry(
    c.req.header("authorization"),
    c.req.param("id"),
    c.req.param("versionId"),
    kind,
    entryKey,
    expectedVersion,
  );
  if (response.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (response.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (response.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (response.kind === "author_guild_required") return authorGuildRequired(c);
  const result = response.data;
  if (!result.ok) {
    const messages = {
      cannot_empty: "这是当前版本仅剩的最后一条内容，不能直接删空；如需替换，请先在上方上传新文件。",
      ambiguous_key: "文件中存在多个相同标识的条目，无法安全单独删除；请修改原文件后重新上传替换。",
      not_found: "未找到对应条目，当前草稿内容可能已变化，请刷新当前内容后再试。",
      frozen: "当前版本已冻结或已锁定，无法删除条目；如需修改请先新建版本或解除锁定。",
      version_conflict: "草稿版本已在其他地方更新，请刷新当前内容后再试。",
    } as const;
    return jsonError(c, "conflict", messages[result.reason], { reason: result.reason });
  }
  return c.json(result.data);
});

authoringRoutes.delete("/:id/drafts/:workingVersionId", async (c) => {
  const auth = await sessionOrError(c);
  if (!auth.session) return auth.response;
  const rawVersion = c.req.header("if-match");
  // This destructive shortcut accepts only a complete decimal version, with optional paired double quotes.
  const syntax = rawVersion?.match(/^(?:[1-9][0-9]*|"[1-9][0-9]*")$/);
  const expectedVersion = syntax && syntax[0] === rawVersion ? ifMatchVersion(rawVersion) : null;
  if (expectedVersion === null) return jsonError(c, "precondition_failed", "If-Match is required");
  const result = await dataClient(c.executionCtx).authorDeleteUnsubmittedDraft(
    c.req.header("authorization"),
    c.req.param("id"),
    c.req.param("workingVersionId"),
    expectedVersion,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Draft not found");
  if (result.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "not_unsubmitted_draft")
    return jsonError(c, "conflict", "这份草稿不能快捷删除，请刷新并检查项目状态。");
  return c.body(null, 204);
});

authoringRoutes.delete("/:id", async (c) => {
  const auth = await sessionOrError(c, { allowBanned: true });
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  const result = await dataClient(c.executionCtx).authorAdminDeleteProject(
    c.req.header("authorization"),
    c.req.param("id"),
    expectedVersion,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "withdrawal_pending") return jsonError(c, "conflict", "Public image withdrawal pending; retry");
  return c.body(null, 204);
});

authoringRoutes.patch("/:id/visibility", async (c) => {
  const auth = await sessionOrError(c);
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  const parsed = visibilityUpdateSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid visibility", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorAdminUpdateVisibility(
    c.req.header("authorization"),
    c.req.param("id"),
    expectedVersion,
    parsed.data,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "withdrawal_pending") return jsonError(c, "conflict", "Public image withdrawal pending; retry");
  return c.json({ rowVersion: result.rowVersion });
});

authoringRoutes.patch("/:id/archive", async (c) => {
  const auth = await sessionOrError(c);
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  const parsed = archiveUpdateSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid archive state", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorAdminUpdateArchive(
    c.req.header("authorization"),
    c.req.param("id"),
    expectedVersion,
    parsed.data,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "not_published") return jsonError(c, "conflict", "仅已发布的作品可以归档");
  if (result.kind === "submission_pending")
    return jsonError(c, "conflict", "当前有审核中的版本，请先撤回或等待审核完成后再归档");
  return c.json({ rowVersion: result.rowVersion, archivedAt: result.archivedAt });
});

authoringRoutes.post("/:id/versions", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  const parsed = patchProjectSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid revision metadata", parsed.error.flatten());
  if (parsed.data.discordThreadUrl !== undefined) {
    const discord = normalizeThreadUrl(c, parsed.data.discordThreadUrl);
    if (!discord.ok) return jsonError(c, "bad_request", `Discord 线程地址无效：${discord.reason}`);
    parsed.data.discordThreadUrl = discord.value;
  }
  const result = await dataClient(c.executionCtx).authorAdminCreateVersion(
    c.req.header("authorization"),
    c.req.param("id"),
    expectedVersion,
    parsed.data,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (result.kind === "version_conflict") return jsonError(c, "precondition_failed", "Project version does not match");
  if (result.kind === "cas_conflict") return versionConflict(c, "project", expectedVersion, result.actual);
  if (result.kind === "frozen")
    return jsonError(c, "conflict", "Submitted metadata is frozen; create a new revision to edit it");
  if (result.kind === "archived") return jsonError(c, "conflict", "作品已归档，创建新版本前请先取消归档");
  if (result.kind === "hidden") return jsonError(c, "conflict", "作品已设为私有，创建新版本前请先公开展示");
  if (result.kind === "rate_limited")
    return jsonError(c, "rate_limited", "Too many metadata updates; retry in a minute");
  if (result.kind === "invalid_metadata")
    return jsonError(c, "bad_request", "Project metadata failed validation", result.findings);
  return c.json(result.data, 201);
});

authoringRoutes.get("/:id/versions/:versionId/files/:kind", (c) =>
  forwardDataRequest(c.executionCtx, c.req.raw, getContextRequestId(c)),
);

authoringRoutes.put("/:id/versions/:versionId/files/:kind", (c) =>
  forwardDataRequest(c.executionCtx, c.req.raw, getContextRequestId(c)),
);

authoringRoutes.post("/:id/versions/:versionId/submit", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  if (expectedVersion === null) return jsonError(c, "precondition_failed", "If-Match is required");
  const prepared = await dataClient(c.executionCtx).authorAdminPrepareSubmission(
    c.req.header("authorization"),
    c.req.param("id"),
    c.req.param("versionId"),
    expectedVersion,
  );
  if (prepared.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (prepared.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (prepared.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (prepared.kind === "author_guild_required") return authorGuildRequired(c);
  if (prepared.kind === "not_found") return jsonError(c, "not_found", prepared.message);
  if (prepared.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, prepared.actual);
  if (prepared.kind === "conflict") return jsonError(c, "conflict", prepared.message);
  const parsed = submitProjectSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "Invalid submission", parsed.error.flatten());
  let prevalidated: PrevalidatedContent;
  try {
    prevalidated = await validateVersionViaDo(c.env, c.req.param("id"), c.req.param("versionId"));
  } catch (error) {
    const upstreamStatus =
      error instanceof Error && "upstreamStatus" in error && typeof error.upstreamStatus === "number"
        ? error.upstreamStatus
        : undefined;
    logEvent("error", "submission_prevalidation_failed", {
      requestId: getContextRequestId(c),
      projectId: c.req.param("id"),
      versionId: c.req.param("versionId"),
      upstreamStatus,
      error,
    });
    return jsonError(c, "internal", "Content validation service unavailable");
  }
  const response = await dataClient(c.executionCtx).authorAdminSubmit(
    c.req.header("authorization"),
    c.req.param("id"),
    c.req.param("versionId"),
    expectedVersion,
    parsed.data,
    prevalidated,
  );
  if (response.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (response.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (response.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (response.kind === "author_guild_required") return authorGuildRequired(c);
  if (response.kind === "not_found") return jsonError(c, "not_found", response.message);
  if (response.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, response.actual);
  if (response.kind === "conflict") return jsonError(c, "conflict", response.message);
  if (response.kind === "error") {
    if (response.code === "not_found") return jsonError(c, "not_found", response.message);
    if (response.code === "conflict") return jsonError(c, "conflict", response.message);
    return jsonError(c, "bad_request", response.message);
  }
  const result = response.data;
  if (result.checkStatus === "queued") {
    const requestId = getContextRequestId(c);
    const projectId = c.req.param("id");
    const versionId = c.req.param("versionId");
    try {
      c.executionCtx.waitUntil(
        enqueueSubmission(c.env, result.submissionId)
          .then((res) => {
            if (!res.ok) {
              logEvent("warn", "content_service_enqueue_rejected", {
                requestId,
                projectId,
                versionId,
                submissionId: result.submissionId,
                upstreamStatus: res.status,
              });
            }
          })
          .catch((error) => {
            logEvent("error", "content_service_enqueue_failed", {
              requestId,
              projectId,
              versionId,
              submissionId: result.submissionId,
              error,
            });
          }),
      );
    } catch (error) {
      // Direct route tests have no ExecutionContext; production always does.
      logEvent("error", "content_service_enqueue_failed", {
        requestId,
        projectId,
        versionId,
        submissionId: result.submissionId,
        error,
      });
    }
  }
  return c.json(
    {
      submissionId: result.submissionId,
      status: result.status,
      checkStatus: result.checkStatus,
      rowVersion: result.rowVersion,
    },
    201,
  );
});

authoringRoutes.post("/:id/submissions/:submissionId/withdraw", async (c) => {
  const auth = await sessionOrError(c, { allowSubmissionToken: true });
  if (!auth.session) return auth.response;
  const expectedVersion = ifMatchVersion(c.req.header("if-match"));
  if (expectedVersion === null) return jsonError(c, "precondition_failed", "If-Match is required");
  const response = await dataClient(c.executionCtx).authorAdminWithdraw(
    c.req.header("authorization"),
    c.req.param("id"),
    c.req.param("submissionId"),
    expectedVersion,
  );
  if (response.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (response.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (response.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (response.kind === "not_found") return jsonError(c, "not_found", "Project not found");
  if (response.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, response.actual);
  const result = response.data;
  if (!result) return jsonError(c, "conflict", "提交已处理或项目已发生变化，请刷新后重试");
  return c.json(result);
});
