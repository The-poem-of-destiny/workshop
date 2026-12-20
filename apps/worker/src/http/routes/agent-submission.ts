import bundleManifest from "@workshop/content/bundle-manifest";
import { agentSubmissionManifestSchema } from "@workshop/contracts";
import {
  MAX_CUSTOM_TAGS,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  type ProjectType,
  SUBMISSION_TOKEN_DEFAULT_DAYS,
  SUBMISSION_TOKEN_MAX_DAYS,
  SUBMISSION_TOKEN_PREFIX,
  WORKSHOP_LIMITS,
} from "@workshop/domain";
import { Hono } from "hono";
import refCardCharacterArtworkAndUi from "../../../agent-submission/refs/card-character-artwork-and-ui.md";
import refCardRuntimeAndEvents from "../../../agent-submission/refs/card-runtime-and-events.md";
import refCardStatDataAndMvu from "../../../agent-submission/refs/card-stat-data-and-mvu.md";
import refCardWorldbookAndLoreAnchors from "../../../agent-submission/refs/card-worldbook-and-lore-anchors.md";
import refStartPackGuide from "../../../agent-submission/refs/start-pack-guide.md";
import refWorkshopAuthoringEssentials from "../../../agent-submission/refs/workshop-authoring-essentials.md";
import skillMarkdown from "../../../agent-submission/SKILL.md";
import submitScriptSource from "../../../agent-submission/submit.mjs";
import type { Env } from "../../env";
import { jsonError } from "../helpers.js";

export const AGENT_SUBMISSION_SKILL_VERSION = "2026-12-20.3";
const AGENT_SUBMISSION_UPDATED_AT = "2026-12-20T13:15:00.000Z";

const CARD_COMPATIBILITY = {
  cardName: "命定之诗与黄昏之歌",
  version: "4.3.4",
  hostBaseline: {
    sillyTavern: "1.19.0",
    tavernHelper: "4.11.3",
    ejs: "1.17.9",
  },
} as const;

const TARGET_CARD_VERSION_LABEL = `${CARD_COMPATIBILITY.cardName} v${CARD_COMPATIBILITY.version}`;

interface AgentReferenceDefinition {
  readonly id: string;
  readonly title: string;
  readonly layer: "workshop-spec" | "card-authoring";
  readonly projectTypes: readonly ProjectType[];
  readonly topics: readonly string[];
  readonly whenToRead: string;
  readonly targetCardVersion: string;
  readonly updatedAt: string;
  readonly content: string;
}

const AGENT_REFERENCES: readonly AgentReferenceDefinition[] = [
  {
    id: "workshop-authoring-essentials",
    title: "工坊创作规范：世界书命名、分类边界、外链白名单与过检要点",
    layer: "workshop-spec",
    projectTypes: ["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"],
    topics: ["taxonomy", "worldbook-naming", "ejs-check", "external-links"],
    whenToRead: "首次投稿或涉及世界书命名、外链图床、EJS/变量声明过检前阅读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refWorkshopAuthoringEssentials,
  },
  {
    id: "start-pack-guide",
    title: "开局设定包（destiny-start-content v1）结构与定价规范",
    layer: "workshop-spec",
    projectTypes: ["开局设定"],
    topics: ["start-pack", "json-schema", "talent-points", "rarity"],
    whenToRead: "编写或修改开局设定包（kind=start 的 destiny-start-content JSON）前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refStartPackGuide,
  },
  {
    id: "card-stat-data-and-mvu",
    title: "本体变量树（stat_data）与 MVU JSON Patch 编写规范",
    layer: "card-authoring",
    projectTypes: ["系统核心", "角色", "世界与事件", "玩法机制"],
    topics: ["stat-data", "mvu", "json-patch", "variables"],
    whenToRead: "编写读取或修改游戏存档状态（stat_data）的 EJS 或 MVU 指令前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refCardStatDataAndMvu,
  },
  {
    id: "card-runtime-and-events",
    title: "本体公共函数（时间/状态/配置）与事件链、事件信号开发指南",
    layer: "card-authoring",
    projectTypes: ["角色", "世界与事件", "玩法机制"],
    topics: ["shared-functions", "calendar", "event-chain", "event-signals"],
    whenToRead: "调用 destiny* 公共时间/状态函数，或编写主线/支线信号事件前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refCardRuntimeAndEvents,
  },
  {
    id: "card-worldbook-and-lore-anchors",
    title: "世界书树状挂靠规则与核心世界观速查（生命层级、势力、组织、地点路径）",
    layer: "card-authoring",
    projectTypes: ["系统核心", "角色", "世界与事件", "开局设定"],
    topics: ["worldbook-tree", "lore", "life-tiers", "factions", "organizations"],
    whenToRead: "编写涉及世界观势力/组织/生命层级，或新增地区/区位世界书条目前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refCardWorldbookAndLoreAnchors,
  },
  {
    id: "card-character-artwork-and-ui",
    title: "角色立绘接入（char_info v2）、显示正则与「系统核心」要点",
    layer: "card-authoring",
    projectTypes: ["系统核心", "角色", "美化与优化"],
    topics: ["char-info", "artwork", "regex", "system-core"],
    whenToRead: "编写角色立绘/画廊托管块、显示正则或「系统核心」模组前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refCardCharacterArtworkAndUi,
  },
];

const AGENT_REFERENCE_BY_ID = new Map(AGENT_REFERENCES.map((item) => [item.id, item]));

const textEncoder = new TextEncoder();

export async function sha256Text(value: string): Promise<{ sha256: string; bytes: number }> {
  const encoded = textEncoder.encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { sha256, bytes: encoded.byteLength };
}

let cachedReferenceDigests: Promise<Map<string, { sha256: string; bytes: number }>> | null = null;

function getReferenceDigests(): Promise<Map<string, { sha256: string; bytes: number }>> {
  if (!cachedReferenceDigests) {
    cachedReferenceDigests = Promise.all(
      AGENT_REFERENCES.map(async (item) => [item.id, await sha256Text(item.content)] as const),
    ).then((entries) => new Map(entries));
  }
  return cachedReferenceDigests;
}

function buildAgentSubmissionMetaJson(): string {
  return JSON.stringify(
    {
      skillVersion: AGENT_SUBMISSION_SKILL_VERSION,
      updatedAt: AGENT_SUBMISSION_UPDATED_AT,
      cardCompatibility: CARD_COMPATIBILITY,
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
  const [skillHash, scriptHash, metaHash, refDigests] = await Promise.all([
    sha256Text(renderedSkill),
    sha256Text(submitScriptSource),
    sha256Text(metaJson),
    getReferenceDigests(),
  ]);
  const checkerRevision = bundleManifest.revision;
  const checkerSha256 = bundleManifest.files["browser-checker.js"];

  const manifest = agentSubmissionManifestSchema.parse({
    skillVersion: AGENT_SUBMISSION_SKILL_VERSION,
    updatedAt: AGENT_SUBMISSION_UPDATED_AT,
    apiBaseUrl: origin,
    cardCompatibility: CARD_COMPATIBILITY,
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
    references: AGENT_REFERENCES.map((ref) => {
      const digest = refDigests.get(ref.id)!;
      return {
        id: ref.id,
        title: ref.title,
        layer: ref.layer,
        projectTypes: [...ref.projectTypes],
        topics: [...ref.topics],
        whenToRead: ref.whenToRead,
        targetCardVersion: ref.targetCardVersion,
        updatedAt: ref.updatedAt,
        url: `${origin}/api/v1/agent/submission/refs/${ref.id}.md`,
        sha256: digest.sha256,
        contentType: "text/markdown; charset=utf-8" as const,
        bytes: digest.bytes,
      };
    }),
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

agentSubmissionRoutes.get("/refs/:id", (c) => {
  const rawId = c.req.param("id");
  const id = rawId.endsWith(".md") ? rawId.slice(0, -3) : rawId;
  const ref = AGENT_REFERENCE_BY_ID.get(id);
  if (!ref) return jsonError(c, "not_found", "Reference document not found");
  c.header("content-type", "text/markdown; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  return c.body(ref.content, 200);
});
