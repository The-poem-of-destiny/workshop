import { createCollectionSchema, patchCollectionSchema } from "@workshop/contracts";
import type { Context } from "hono";
import { Hono } from "hono";
import { dataClient } from "../../data-client.js";
import type { Env } from "../../env.js";
import { ACCOUNT_BANNED_MESSAGE, jsonError } from "../helpers.js";
import { authorGuildRequired, POLICY_REQUIRED_MESSAGE, sessionOrError } from "./authoring.js";

async function bodyJson(c: Context<{ Bindings: Env }>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

export const collectionsRoutes = new Hono<{ Bindings: Env }>();

collectionsRoutes.post("/", async (c) => {
  const auth = await sessionOrError(c);
  if (!auth.session) return auth.response;
  const parsed = createCollectionSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "合集信息无效", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorCreateCollection(c.req.header("authorization"), parsed.data);
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "forbidden_project") return jsonError(c, "forbidden", "只能将自己的作品加入合集");
  if (result.kind === "invalid") return jsonError(c, "bad_request", result.message);
  return c.json(result.data, 201);
});

collectionsRoutes.patch("/:id", async (c) => {
  const auth = await sessionOrError(c);
  if (!auth.session) return auth.response;
  const parsed = patchCollectionSchema.safeParse(await bodyJson(c));
  if (!parsed.success) return jsonError(c, "bad_request", "合集信息无效", parsed.error.flatten());
  const result = await dataClient(c.executionCtx).authorPatchCollection(
    c.req.header("authorization"),
    c.req.param("id"),
    parsed.data,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "author_guild_required") return authorGuildRequired(c);
  if (result.kind === "not_found") return jsonError(c, "not_found", "合集不存在");
  if (result.kind === "stale") return jsonError(c, "precondition_failed", "合集已更新，请重新载入后再保存。");
  if (result.kind === "forbidden_project") return jsonError(c, "forbidden", "只能将自己的作品加入合集");
  if (result.kind === "invalid") return jsonError(c, "bad_request", result.message);
  return c.json(result.data);
});

collectionsRoutes.delete("/:id", async (c) => {
  const auth = await sessionOrError(c, { allowBanned: true });
  if (!auth.session) return auth.response;
  const result = await dataClient(c.executionCtx).authorDeleteCollection(
    c.req.header("authorization"),
    c.req.param("id"),
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE);
  if (result.kind === "not_found") return jsonError(c, "not_found", "合集不存在");
  return c.body(null, 204);
});
