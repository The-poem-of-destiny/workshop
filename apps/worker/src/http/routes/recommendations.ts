import { adminRecommendationUpdateSchema } from "@workshop/contracts";
import { Hono } from "hono";
import { projectRecommendation } from "../../data/project-operations";
import type { DataEnv } from "../../env";
import { ACCOUNT_BANNED_MESSAGE, jsonError, sessionToken } from "../helpers.js";

export const recommendationRoutes = new Hono<{ Bindings: DataEnv }>();

for (const method of ["put", "delete"] as const) {
  recommendationRoutes[method]("/:projectId", async (c) => {
    const body = adminRecommendationUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return jsonError(c, "bad_request", "Invalid version recommendation");
    const result = await projectRecommendation(
      c.env,
      sessionToken(c),
      c.req.param("projectId"),
      body.data,
      method === "delete",
    );
    if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
    if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
    if (result.kind === "policy_required") return jsonError(c, "forbidden", "请先阅读并同意工坊使用政策并完成准入问答");
    if (result.kind === "comment_required")
      return jsonError(c, "bad_request", "请填写推荐语后再提交", { reason: "comment_required" });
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
