import bundleManifest from "@workshop/content/bundle-manifest";
import { agentSubmissionManifestSchema } from "@workshop/contracts";
import {
  MAX_CUSTOM_TAGS,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  SUBMISSION_TOKEN_DEFAULT_DAYS,
  SUBMISSION_TOKEN_MAX_DAYS,
  SUBMISSION_TOKEN_PREFIX,
  WORKSHOP_LIMITS,
} from "@workshop/domain";
import { Hono } from "hono";
import skillMarkdown from "../../../agent-submission/SKILL.md";
import submitScriptSource from "../../../agent-submission/submit.mjs";
import type { Env } from "../../env";

export const AGENT_SUBMISSION_SKILL_VERSION = "2026-12-20.2";
const AGENT_SUBMISSION_UPDATED_AT = "2026-12-20T12:00:00.000Z";

const textEncoder = new TextEncoder();

export async function sha256Text(value: string): Promise<{ sha256: string; bytes: number }> {
  const encoded = textEncoder.encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { sha256, bytes: encoded.byteLength };
}

function buildAgentSubmissionMetaJson(): string {
  return JSON.stringify(
    {
      skillVersion: AGENT_SUBMISSION_SKILL_VERSION,
      updatedAt: AGENT_SUBMISSION_UPDATED_AT,
      projectTypes: PROJECT_TYPES,
      maxCustomTags: MAX_CUSTOM_TAGS,
      presetTagGroups: PRESET_TAG_GROUPS,
      limits: {
        projectTitleMaxLength: WORKSHOP_LIMITS.projectTitleMaxLength,
        projectUploadBytes: WORKSHOP_LIMITS.projectUploadBytes,
        projectUploadLabel: WORKSHOP_LIMITS.projectUploadLabel,
        projectImageUploadBytes: WORKSHOP_LIMITS.projectImageUploadBytes,
        projectImageUploadLabel: WORKSHOP_LIMITS.projectImageUploadLabel,
        coverMaxDimension: WORKSHOP_LIMITS.coverMaxDimension,
      },
      fileKinds: {
        versionFiles: ["worldbook", "regex", "start", "cover"],
        entryKinds: ["worldbook", "regex", "start"],
        gallerySlots: [0, 1],
      },
      schemas: {
        createProject: {
          strict: true,
          required: ["title", "projectType"],
          optional: [
            "includedTypes",
            "summary",
            "description",
            "changelog",
            "tags",
            "versionLabel",
            "schemaVersion",
            "discordThreadUrl",
            "requirements",
            "variableUsage",
            "authorTokenEstimate",
            "coverPositionX",
            "coverPositionY",
            "coverZoom",
          ],
          example: {
            title: "作品标题",
            projectType: "角色",
            includedTypes: [],
            summary: "一句话简介",
            description: "详细介绍",
            versionLabel: "v1.0.0",
            tags: ["人类", "温柔"],
          },
        },
        patchProject: {
          strict: true,
          optional: [
            "title",
            "projectType",
            "includedTypes",
            "summary",
            "description",
            "changelog",
            "tags",
            "versionLabel",
            "schemaVersion",
            "discordThreadUrl",
            "requirements",
            "variableUsage",
            "authorTokenEstimate",
            "coverPositionX",
            "coverPositionY",
            "coverZoom",
          ],
        },
        submit: {
          optional: ["gate", "checkerVersion", "warningCount", "acknowledged"],
          gateValues: ["pass", "warn", "block", "missing"],
        },
      },
      tokenPolicy: {
        prefix: SUBMISSION_TOKEN_PREFIX,
        defaultDays: SUBMISSION_TOKEN_DEFAULT_DAYS,
        maxDays: SUBMISSION_TOKEN_MAX_DAYS,
        maxActivePerAccount: 1,
        scope: "author:submit",
      },
      checker: {
        revision: bundleManifest.revision,
        file: "browser-checker.js",
        path: `/client/checker/v/${bundleManifest.revision}/browser-checker.js`,
        sha256: bundleManifest.files["browser-checker.js"],
      },
    },
    null,
    2,
  );
}

function resolvePublicOrigin(env: Env, requestUrl: string): string {
  const configured = env.PUBLIC_ORIGIN?.trim();
  const base = configured || new URL(requestUrl).origin;
  return base.replace(/\/+$/, "");
}

function renderSkillMarkdown(origin: string): string {
  return skillMarkdown.replaceAll("<API_BASE_URL>", origin);
}

export const agentSubmissionRoutes = new Hono<{ Bindings: Env }>();

agentSubmissionRoutes.get("/manifest", async (c) => {
  const origin = resolvePublicOrigin(c.env, c.req.url);
  const renderedSkill = renderSkillMarkdown(origin);
  const metaJson = buildAgentSubmissionMetaJson();
  const [skillHash, scriptHash, metaHash] = await Promise.all([
    sha256Text(renderedSkill),
    sha256Text(submitScriptSource),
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
  const origin = resolvePublicOrigin(c.env, c.req.url);
  c.header("content-type", "text/markdown; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(renderSkillMarkdown(origin), 200);
});

agentSubmissionRoutes.get("/submit.mjs", (c) => {
  c.header("content-type", "text/javascript; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(submitScriptSource, 200);
});

agentSubmissionRoutes.get("/meta.json", (c) => {
  c.header("content-type", "application/json; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(buildAgentSubmissionMetaJson(), 200);
});
