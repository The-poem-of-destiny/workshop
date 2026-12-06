import { Hono } from "hono";
import { dataClient } from "../../data-client";
import type { Env } from "../../env";
import { jsonError } from "../helpers.js";

export const clientRoutes = new Hono<{ Bindings: Env }>();
clientRoutes.get("/*", (c) => dataClient(c.executionCtx).fetch(c.req.raw));

export const clientApiRoutes = new Hono<{ Bindings: Env }>();

clientApiRoutes.use("*", async (c, next) => {
  await next();
  c.header("access-control-allow-origin", "*");
  if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
});

clientApiRoutes.get("/version", async (c) => {
  const channel = c.req.query("channel") ?? "stable";
  if (channel !== "stable" && channel !== "staging") {
    return jsonError(c, "not_found", "Client channel not found");
  }
  const current = await dataClient(c.executionCtx).distributionClientChannel(channel);
  if (!current) return jsonError(c, "not_found", "Client channel not found");
  c.header("cache-control", "public, max-age=5, stale-if-error=0");
  return c.json({ channel, ...current });
});

clientApiRoutes.get("/compatibility", async (c) => {
  const channel = c.req.query("channel") ?? "stable";
  if (channel !== "stable" && channel !== "staging") {
    return jsonError(c, "not_found", "Client channel not found");
  }
  const result = await dataClient(c.executionCtx).distributionClientCompatibility(
    channel,
    c.req.query("version")?.trim() || undefined,
    c.req.query("token")?.trim() || undefined,
  );
  if (!result.bootstrap) {
    c.header("cache-control", "public, max-age=5, stale-if-error=0");
  }
  return c.json(result);
});
