import bundleManifest from "@workshop/content/bundle-manifest";
import { agentSubmissionManifestSchema } from "@workshop/contracts";
import { SUBMISSION_TOKEN_DEFAULT_DAYS, SUBMISSION_TOKEN_MAX_DAYS, SUBMISSION_TOKEN_PREFIX } from "@workshop/domain";
import { Hono } from "hono";
import {
  AGENT_SUBMISSION_SCRIPT_MJS,
  AGENT_SUBMISSION_SKILL_MD,
  AGENT_SUBMISSION_SKILL_VERSION,
  AGENT_SUBMISSION_UPDATED_AT,
  buildAgentSubmissionMetaJson,
  sha256Text,
} from "../../agent-submission-assets.js";
import type { Env } from "../../env";

export const agentSubmissionRoutes = new Hono<{ Bindings: Env }>();

function resolvePublicOrigin(env: Env, requestUrl: string): string {
  const configured = env.PUBLIC_ORIGIN?.trim();
  const base = configured || new URL(requestUrl).origin;
  return base.replace(/\/+$/, "");
}

agentSubmissionRoutes.get("/manifest", async (c) => {
  const origin = resolvePublicOrigin(c.env, c.req.url);
  const metaJson = buildAgentSubmissionMetaJson();
  const [skillHash, scriptHash, metaHash] = await Promise.all([
    sha256Text(AGENT_SUBMISSION_SKILL_MD),
    sha256Text(AGENT_SUBMISSION_SCRIPT_MJS),
    sha256Text(metaJson),
  ]);
  const checkerRevision = bundleManifest.revision;
  const checkerSha256 = bundleManifest.files["browser-checker.js"];

  const manifest = agentSubmissionManifestSchema.parse({
    skillVersion: AGENT_SUBMISSION_SKILL_VERSION,
    updatedAt: AGENT_SUBMISSION_UPDATED_AT,
    apiBaseUrl: origin,
    tokenPolicy: {
      prefix: SUBMISSION_TOKEN_PREFIX,
      defaultDays: SUBMISSION_TOKEN_DEFAULT_DAYS,
      maxDays: SUBMISSION_TOKEN_MAX_DAYS,
      scope: "author:submit",
    },
    files: {
      skill: {
        url: `${origin}/api/v1/agent/submission/skill.md`,
        sha256: skillHash.sha256,
        contentType: "text/markdown; charset=utf-8",
        bytes: skillHash.bytes,
      },
      script: {
        url: `${origin}/api/v1/agent/submission/submit.mjs`,
        sha256: scriptHash.sha256,
        contentType: "text/javascript; charset=utf-8",
        bytes: scriptHash.bytes,
      },
      meta: {
        url: `${origin}/api/v1/agent/submission/meta.json`,
        sha256: metaHash.sha256,
        contentType: "application/json; charset=utf-8",
        bytes: metaHash.bytes,
      },
      checker: {
        revision: checkerRevision,
        url: `${origin}/client/checker/v/${checkerRevision}/browser-checker.js`,
        sha256: checkerSha256,
        contentType: "text/javascript; charset=utf-8",
      },
    },
  });

  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.json(manifest);
});

agentSubmissionRoutes.get("/skill.md", (c) => {
  c.header("content-type", "text/markdown; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(AGENT_SUBMISSION_SKILL_MD, 200);
});

agentSubmissionRoutes.get("/submit.mjs", (c) => {
  c.header("content-type", "text/javascript; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(AGENT_SUBMISSION_SCRIPT_MJS, 200);
});

agentSubmissionRoutes.get("/meta.json", (c) => {
  c.header("content-type", "application/json; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(buildAgentSubmissionMetaJson(), 200);
});
