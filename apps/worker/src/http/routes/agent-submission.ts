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
import refCharacterAndArtwork from "../../../agent-submission/refs/character-and-artwork.md";
import refEvents from "../../../agent-submission/refs/events.md";
import refLoreAndWorldbookTree from "../../../agent-submission/refs/lore-and-worldbook-tree.md";
import refRegexDisplay from "../../../agent-submission/refs/regex-display.md";
import refStartPack from "../../../agent-submission/refs/start-pack.md";
import refStatDataAndMvu from "../../../agent-submission/refs/stat-data-and-mvu.md";
import refSystemCore from "../../../agent-submission/refs/system-core.md";
import refWorkshopRules from "../../../agent-submission/refs/workshop-rules.md";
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
    id: "workshop-rules",
    title: "工坊投稿与过检手册：分类边界、世界书命名、外链白名单与最小模板",
    layer: "workshop-spec",
    projectTypes: ["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"],
    topics: ["taxonomy", "worldbook-naming", "ejs-check", "external-links"],
    whenToRead: "首次投稿或核对分类边界、世界书命名、过检红线与图床白名单时阅读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refWorkshopRules,
  },
  {
    id: "stat-data-and-mvu",
    title: "变量树（stat_data）、MVU JSON Patch 与本体公共函数（destiny*）",
    layer: "card-authoring",
    projectTypes: ["系统核心", "角色", "世界与事件", "玩法机制"],
    topics: ["stat-data", "mvu", "json-patch", "shared-functions", "calendar"],
    whenToRead: "编写读取/修改 stat_data 的 EJS、MVU Patch 或调用 destiny* 公共函数前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refStatDataAndMvu,
  },
  {
    id: "lore-and-worldbook-tree",
    title: "世界观锚点（7阶生命层级/势力/组织/历法）与地点树挂靠模板",
    layer: "card-authoring",
    projectTypes: ["系统核心", "角色", "世界与事件", "开局设定"],
    topics: ["lore", "life-tiers", "factions", "organizations", "worldbook-tree"],
    whenToRead: "编写涉及世界观势力/组织/生命层级，或新增地区/区位世界书条目前必读。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refLoreAndWorldbookTree,
  },
  {
    id: "character-and-artwork",
    title: "角色 DLC 与立绘/画廊接入（char_info v2 完整模板）",
    layer: "card-authoring",
    projectTypes: ["角色", "美化与优化"],
    topics: ["character", "char-info", "artwork", "gallery"],
    whenToRead: "制作角色 DLC 或接入 char_info v2 立绘/画廊托管块前必读（含完整可复制模板）。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refCharacterAndArtwork,
  },
  {
    id: "events",
    title: "剧情事件开发指南：信号事件与主线事件完整模板",
    layer: "card-authoring",
    projectTypes: ["角色", "世界与事件", "玩法机制"],
    topics: ["events", "event-chain", "event-signals"],
    whenToRead: "编写支线信号事件或主线多章节事件前必读（含完整可复制模板）。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refEvents,
  },
  {
    id: "start-pack",
    title: "开局设定包（destiny-start-content v1）完整模板与定价规范",
    layer: "workshop-spec",
    projectTypes: ["开局设定"],
    topics: ["start-pack", "json-schema", "talent-points", "rarity"],
    whenToRead: "编写或修改开局设定包（kind=start）前必读（含 5 种内联结构完整模板）。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refStartPack,
  },
  {
    id: "regex-display",
    title: "显示正则编写规范与 SillyTavern 正则 JSON 模板",
    layer: "card-authoring",
    projectTypes: ["美化与优化", "系统核心", "玩法机制"],
    topics: ["regex", "display", "html-css"],
    whenToRead: "编写静态显示正则（kind=regex）前必读（含完整可复制 JSON 模板）。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refRegexDisplay,
  },
  {
    id: "system-core",
    title: "「系统核心」（[命定系统]）架构规范与 EJS 骨架模板",
    layer: "card-authoring",
    projectTypes: ["系统核心"],
    topics: ["system-core", "ejs", "prompt-style"],
    whenToRead: "制作或改写「系统核心」（[命定系统]）模组前必读（含完整 EJS 骨架模板）。",
    targetCardVersion: TARGET_CARD_VERSION_LABEL,
    updatedAt: "2026-12-20",
    content: refSystemCore,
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
