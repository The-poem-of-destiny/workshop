import { ifMatchVersion } from "@workshop/domain";
import type { Hono } from "hono";
import { dataClient } from "../../data-client.js";
import type { Env } from "../../env.js";
import { ACCOUNT_BANNED_MESSAGE, jsonError, versionConflict } from "../helpers.js";
import { authorGuildRequired, POLICY_REQUIRED_MESSAGE, sessionOrError } from "./authoring-request.js";

export function registerAuthoringGalleryRoutes(authoringRoutes: Hono<{ Bindings: Env }>) {
  authoringRoutes.get("/:id/gallery", async (c) => {
    const auth = await sessionOrError(c);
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

  authoringRoutes.put("/:id/gallery/:slot", (c) => dataClient(c.executionCtx).fetch(c.req.raw));

  authoringRoutes.delete("/:id/gallery/:slot", async (c) => {
    const auth = await sessionOrError(c);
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
    if (response.kind === "version_conflict") return versionConflict(c, "project", expectedVersion, response.actual);
    const result = response.data;
    if (result.kind === "invalid") return jsonError(c, "bad_request", result.message);
    if (result.kind === "withdrawal_pending")
      return jsonError(c, "conflict", "Public gallery withdrawal pending; retry");
    return c.json(result);
  });
}
