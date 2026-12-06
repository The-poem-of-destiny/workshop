import { Hono } from "hono";
import { dataClient } from "../../data-client";
import type { Env } from "../../env";
import { ACCOUNT_BANNED_MESSAGE, jsonError } from "../helpers.js";

export const siteRoutes = new Hono<{ Bindings: Env }>();
siteRoutes.post("/banner", (c) => dataClient(c.executionCtx).fetch(c.req.raw));
siteRoutes.put("/", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json<unknown>();
  } catch {
    body = undefined;
  }
  const result = await dataClient(c.executionCtx).distributionUpdateSite(c.req.header("authorization"), body);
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
  if (result.kind === "conflict") return jsonError(c, "conflict", result.message);
  return new Response(JSON.stringify(result.data), { headers: { "content-type": "application/json; charset=UTF-8" } });
});
