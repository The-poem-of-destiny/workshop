import {
  companionScriptIdSchema,
  companionVersionSchema,
  STARTUP_BLOCK_MAX_BODY_BYTES,
  startupBlockedRequestSchema,
} from "@workshop/contracts";
import { Hono } from "hono";
import {
  distributionClientChannel,
  distributionClientCompatibility,
  distributionCompanion,
  distributionPublishCompanion,
  distributionRecordStartupBlock,
  distributionUpdateSite,
} from "../../data/distribution-operations";
import { distributionClientAsset } from "../../data/distribution-streams";
import type { DataEnv } from "../../env";
import { ACCOUNT_BANNED_MESSAGE, jsonError } from "../helpers.js";

export const clientRoutes = new Hono<{ Bindings: DataEnv }>();
clientRoutes.get("/*", (c) => distributionClientAsset(c.req.raw, c.env));

export const clientApiRoutes = new Hono<{ Bindings: DataEnv }>();

clientApiRoutes.use("*", async (c, next) => {
  await next();
  c.header("access-control-allow-origin", "*");
  if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
});

clientApiRoutes.get("/version", async (c) => {
  const channel = c.req.query("channel") ?? "stable";
  if (channel !== "stable" && channel !== "staging" && channel !== "compatibility") {
    return jsonError(c, "not_found", "Client channel not found");
  }
  const current = await distributionClientChannel(c.env, channel);
  if (!current) return jsonError(c, "not_found", "Client channel not found");
  c.header("cache-control", "public, max-age=5, stale-if-error=0");
  return c.json({ channel, ...current });
});

clientApiRoutes.get("/compatibility", async (c) => {
  const channel = c.req.query("channel") ?? "stable";
  if (channel !== "stable" && channel !== "staging" && channel !== "compatibility") {
    return jsonError(c, "not_found", "Client channel not found");
  }
  const result = await distributionClientCompatibility(
    c.env,
    channel,
    c.req.query("version")?.trim() || undefined,
    c.req.query("token")?.trim() || undefined,
  );
  if (!result.bootstrap) {
    c.header("cache-control", "public, max-age=5, stale-if-error=0");
  }
  return c.json(result);
});

clientApiRoutes.post("/startup-blocked", async (c) => {
  const contentLength = c.req.header("content-length");
  if (contentLength !== undefined) {
    const declaredBytes = Number(contentLength);
    if (!Number.isInteger(declaredBytes) || declaredBytes < 0 || declaredBytes > STARTUP_BLOCK_MAX_BODY_BYTES) {
      return jsonError(c, "bad_request", "Invalid startup block report");
    }
  }
  const rawBody = await c.req.text().catch(() => null);
  if (rawBody === null || new TextEncoder().encode(rawBody).byteLength > STARTUP_BLOCK_MAX_BODY_BYTES) {
    return jsonError(c, "bad_request", "Invalid startup block report");
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonError(c, "bad_request", "Invalid startup block report");
  }
  const parsed = startupBlockedRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, "bad_request", "Invalid startup block report");
  }
  await distributionRecordStartupBlock(c.env, parsed.data.source, c.req.header("user-agent"));
  return c.body(null, 204);
});

export const siteRoutes = new Hono<{ Bindings: DataEnv }>();
siteRoutes.put("/", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json<unknown>();
  } catch {
    body = undefined;
  }
  const result = await distributionUpdateSite(c.env, c.req.header("authorization"), body);
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", "Reviewer role required");
  if (result.kind === "invalid") {
    const fieldErrors: Record<string, string[]> = {};
    for (const { field, messages } of result.fieldErrors) {
      const values: string[] = [];
      for (const message of messages) values.push(message);
      fieldErrors[field] = values;
    }
    const formErrors: string[] = result.formErrors.map((message) => message);
    return jsonError(c, "bad_request", "Invalid site settings", { formErrors, fieldErrors });
  }
  if (result.kind === "empty") return jsonError(c, "bad_request", "No site settings provided");
  return new Response(JSON.stringify(result.data), { headers: { "content-type": "application/json; charset=UTF-8" } });
});

export const companionRoutes = new Hono<{ Bindings: DataEnv }>();

companionRoutes.use("*", async (c, next) => {
  c.header("cache-control", "private, no-store");
  await next();
});

companionRoutes.get("/:scriptId", async (c) => {
  const id = companionScriptIdSchema.safeParse(c.req.param("scriptId"));
  if (!id.success) return jsonError(c, "bad_request", "Invalid companion script identifier");
  const record = await distributionCompanion(c.env, id.data);
  return record ? c.json(record) : jsonError(c, "not_found", "Companion script not found");
});

companionRoutes.get("/:scriptId/versions/:version", async (c) => {
  const id = companionScriptIdSchema.safeParse(c.req.param("scriptId"));
  const version = companionVersionSchema.safeParse(c.req.param("version"));
  if (!id.success || !version.success) return jsonError(c, "bad_request", "Invalid companion version identifier");
  const record = await distributionCompanion(c.env, id.data, version.data);
  return record ? c.json(record) : jsonError(c, "not_found", "Companion version not found");
});

companionRoutes.put("/:scriptId/versions/:version", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json<unknown>();
  } catch {
    body = undefined;
  }
  const result = await distributionPublishCompanion(
    c.env,
    c.req.header("authorization"),
    c.req.param("scriptId"),
    c.req.param("version"),
    body,
  );
  if (result.kind === "unauthorized") return jsonError(c, "unauthorized", "Login required");
  if (result.kind === "banned") return jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (result.kind === "forbidden") return jsonError(c, "forbidden", "Owner role required");
  if (result.kind === "invalid") return jsonError(c, "bad_request", "Invalid companion version registration");
  if (result.data.status === "conflict") return jsonError(c, "conflict", "Companion version is immutable");
  return c.json(result.data.record, result.data.status === "created" ? 201 : 200);
});
