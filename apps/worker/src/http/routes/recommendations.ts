import { adminRecommendationUpdateSchema } from "@workshop/contracts";
import { Hono } from "hono";
import { z } from "zod";
import { dataClient } from "../../data-client.js";
import type { Env } from "../../env";
import { ACCOUNT_BANNED_MESSAGE, jsonError } from "../errors.js";
import { sessionToken } from "../session.js";

export const recommendationRoutes = new Hono<{ Bindings: Env }>();

const changeSchema = z
  .object({
    projectId: z.string().min(1).max(200),
    projectVersionId: z.string().min(1).max(200),
    previousVersionId: z.string().min(1).max(200),
    previousManifestHash: z.string().regex(/^[a-f0-9]{64}$/),
    currentManifestHash: z.string().regex(/^[a-f0-9]{64}$/),
    changedEntries: z.number().int().min(1).max(20000),
    totalEntries: z.number().int().min(1).max(20000),
  })
  .strict()
  .refine((v) => v.changedEntries <= v.totalEntries);
recommendationRoutes.post("/changes", async (c) => {
  const input = changeSchema.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return jsonError(c, "bad_request", "Invalid content change signal");
  const result = await dataClient(c.executionCtx).projectChangeSignal(sessionToken(c), input.data);
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "policy_required") return jsonError(c, "forbidden", "请先阅读并同意工坊使用政策并完成准入问答");
  if (result.kind === "not_found") return jsonError(c, "not_found", "Content change evidence unavailable");
  return c.json(result);
});

for (const method of ["put", "delete"] as const) {
  recommendationRoutes[method]("/:projectId", async (c) => {
    const body = adminRecommendationUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return jsonError(c, "bad_request", "Invalid version recommendation");
    const result = await dataClient(c.executionCtx).projectRecommendation(
      sessionToken(c),
      c.req.param("projectId"),
      body.data,
      method === "delete",
    );
    if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.kind === "policy_required") return jsonError(c, "forbidden", "请先阅读并同意工坊使用政策并完成准入问答");
    if (result.kind === "comment_required")
      return jsonError(c, "bad_request", "编辑推荐必须填写推荐语", { reason: "comment_required" });
    if (result.kind === "not_found") return jsonError(c, "not_found", "Published version not found");
    if (result.kind === "self_recommendation")
      return jsonError(c, "forbidden", "不能推荐自己的项目", { reason: "self_recommendation" });
    if (result.kind === "quota_exceeded")
      return jsonError(c, "conflict", "已达到编辑推荐上限（5 个有效项目），请先撤回旧推荐或等待到期。", {
        reason: "recommendation_quota_exceeded",
      });
    if (result.kind === "forbidden")
      return jsonError(c, "forbidden", "请先订阅此项目，再推荐当前版本；取消订阅后不可新增或编辑，仍可撤回已有推荐。", {
        reason: "subscription_required",
      });
    return c.json(result);
  });
}
