import bundleManifest from "@workshop/content/bundle-manifest";
import {
  MAX_CUSTOM_TAGS,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  SUBMISSION_TOKEN_DEFAULT_DAYS,
  SUBMISSION_TOKEN_MAX_DAYS,
  SUBMISSION_TOKEN_PREFIX,
  WORKSHOP_LIMITS,
} from "@workshop/domain";

export const AGENT_SUBMISSION_SKILL_VERSION = "2026-12-20.1";
export const AGENT_SUBMISSION_UPDATED_AT = "2026-12-20T11:30:00.000Z";

export const AGENT_SUBMISSION_SKILL_MD = `---
name: workshop-author-submission
version: "${AGENT_SUBMISSION_SKILL_VERSION}"
description: 使用工坊「作者投稿专用令牌」创建草稿、校验内容、上传文件、直接送审与撤回提交。
---

# 命定之诗创意工坊 · 作者投稿 Skill

## 0. 每次调用前必须先检查更新

**每次执行投稿相关操作前，你必须先向以下公开地址发起 \`GET\` 请求（禁止携带 \`Authorization\` 头）：**

\`<API_BASE_URL>/api/v1/agent/submission/manifest\`

对比返回的清单：
1. 若 \`skillVersion\` 与你当前使用的版本（\`${AGENT_SUBMISSION_SKILL_VERSION}\`）不同，或任一文件的 \`sha256\` 与本地缓存不一致：
   - 立即按清单中的 \`files.skill.url\`、\`files.script.url\`、\`files.meta.url\` 下载最新文件（**禁止携带 Token**）。
   - 若你需要执行本地内容预检，可按 \`files.checker.url\` 下载最新的 \`upload-checker.mjs\`（**同样禁止携带 Token**，不要自行修改检查器代码）。
   - 每个下载的文件必须先计算 SHA-256 并与清单中的 \`sha256\` 比对，校验一致后再使用。
   - 改用最新版本的 Skill 说明继续本次任务。

## 1. 令牌与安全边界

- 仅接受作者在工坊网站「头像菜单 → 投稿令牌」中生成的投稿专用令牌（前缀 \`${SUBMISSION_TOKEN_PREFIX}\`）。
- **每个账号同时仅允许一个有效令牌**；在网站上刷新令牌后旧令牌会立即失效；默认 ${SUBMISSION_TOKEN_DEFAULT_DAYS} 天过期（最长 ${SUBMISSION_TOKEN_MAX_DAYS} 天）。
- **Token 只允许通过 \`Authorization: Bearer <token>\` 发送给工坊的投稿 API 接口**；严禁将 Token 发送给 \`manifest\`、\`skill.md\`、\`submit.mjs\`、\`meta.json\`、\`checker\` 或任何第三方域名。
- **权限范围（仅限投稿）**：
  - 允许：查看账号信息与本人项目列表、查看草稿与投稿历史、新建项目、新建后继版本、编辑草稿元数据、上传世界书/正则/开局设定/封面/画廊、删除草稿条目、**直接提交送审**、撤回待审提交。
  - 禁止：删除项目、修改公开/私有可见性、下载他人作品、合集管理、点赞/订阅/推荐、管理令牌自身、任何审核或管理操作。
- 绝对不要把完整 Token 写入仓库文件、日志、聊天回复或提交记录。建议通过环境变量 \`WORKSHOP_SUBMISSION_TOKEN\` 传入。

## 2. 推荐用法（使用配套零依赖 \`submit.mjs\`）

将清单中的 \`submit.mjs\`（校验 SHA-256 后）保存到临时目录（需要 Node.js 18+，无需安装任何 npm 依赖）：

\`\`\`bash
export WORKSHOP_BASE_URL="<API_BASE_URL>"
export WORKSHOP_SUBMISSION_TOKEN="cw_sub_..."

# 查看当前令牌对应作者信息、本人项目与草稿状态
node submit.mjs me
node submit.mjs projects
node submit.mjs draft <projectId>
node submit.mjs status <projectId>

# 新建项目草稿（payload.json 符合 meta.json 中的分类、标签与长度限制）
node submit.mjs create-project --file payload.json

# 更新草稿元数据（脚本自动携带 If-Match rowVersion）
node submit.mjs patch-project <projectId> --file patch.json

# 已发布项目如需改版，先创建后继工作版本
node submit.mjs create-version <projectId> [--file patch.json]

# 上传文件（kind: worldbook | regex | start | cover）
node submit.mjs upload <projectId> <versionId> <kind> <filePath>

# 上传/删除画廊图（slot: 0 | 1）
node submit.mjs upload-gallery <projectId> <slot> <imagePath>
node submit.mjs delete-gallery <projectId> <slot>

# 直接提交送审（推荐通过 --file 传入客户端检查结果，避免退回人工队列）
# submit-body.json 示例：{ "gate": "pass", "checkerVersion": "<checker.revision>", "warningCount": 0, "acknowledged": true }
node submit.mjs submit <projectId> <versionId> [--file submit-body.json]

# 撤回待审提交
node submit.mjs withdraw <projectId> <submissionId> --row-version <rowVersion>
\`\`\`

## 3. 投稿前必查要点

1. 先拉取 \`meta.json\` 了解最新主分类（\`projectTypes\`）、预设标签组（\`presetTagGroups\`）与文件大小限制（\`limits\`）。
2. \`worldbook\` / \`regex\` / \`start\` 上限为 10 MiB（\`application/json\` 或 \`text/plain\`）；\`cover\` / \`gallery\` 上限为 1 MiB（PNG / JPEG / WebP，最高 4096×4096）。
3. **送审门禁**：如果提交时未附带客户端检查报告，服务端会将投稿标记为 \`gate: missing\` 并转入人工审核队列；建议先拉取 \`files.checker.url\` 执行检查确认无阻断项后再送审。
4. 若返回 \`412 precondition_failed\`，说明草稿已被其他操作修改，必须重新执行 \`draft\` 获取最新 \`rowVersion\`，不要盲目覆盖。
5. 若返回 \`403\` 且 \`details.reason === "author_guild_required"\`，说明作者账号尚未加入工坊自有 Discord 社区服务器，请提示作者加入后再试。
6. 若返回 \`403\` 且 \`details.reason === "submission_token_scope"\`，说明调用了超出投稿权限的接口；请改用支持的操作或提醒作者在网页端手动完成。
`;

export const AGENT_SUBMISSION_SCRIPT_MJS = `#!/usr/bin/env node
/**
 * 命定之诗创意工坊 · 零依赖作者投稿辅助脚本
 * 环境变量：
 *   WORKSHOP_BASE_URL          工坊站点地址（不含末尾斜杠）
 *   WORKSHOP_SUBMISSION_TOKEN  投稿专用令牌（cw_sub_...）
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const baseUrl = (process.env.WORKSHOP_BASE_URL || "").replace(/\\/+$/, "");
const token = (process.env.WORKSHOP_SUBMISSION_TOKEN || "").trim();

function fail(message, details) {
  console.error(JSON.stringify({ ok: false, error: message, ...(details ? { details } : {}) }, null, 2));
  process.exit(1);
}

if (!baseUrl) fail("缺少环境变量 WORKSHOP_BASE_URL");
let parsedBaseUrl;
try {
  parsedBaseUrl = new URL(baseUrl);
} catch {
  fail("WORKSHOP_BASE_URL 不是合法的 URL");
}
const isLocalHost = parsedBaseUrl.hostname === "localhost" || parsedBaseUrl.hostname === "127.0.0.1";
if (parsedBaseUrl.protocol !== "https:" && !(parsedBaseUrl.protocol === "http:" && isLocalHost)) {
  fail("WORKSHOP_BASE_URL 必须使用 https://（仅本地 localhost/127.0.0.1 允许 http://）");
}
if (!token) fail("缺少环境变量 WORKSHOP_SUBMISSION_TOKEN");
if (!token.startsWith("${SUBMISSION_TOKEN_PREFIX}")) {
  fail("WORKSHOP_SUBMISSION_TOKEN 必须是投稿专用令牌（前缀 ${SUBMISSION_TOKEN_PREFIX}）");
}

function parseFlag(args, name) {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  const value = args[idx + 1];
  if (value === undefined) fail(\`参数 \${name} 缺少值\`);
  args.splice(idx, 2);
  return value;
}

function guessContentType(kind, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (kind === "cover" || kind === "gallery") {
    if (ext === ".png") return "image/png";
    if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
    if (ext === ".webp") return "image/webp";
    fail(\`不支持的图片扩展名：\${ext || "(无)"}，仅支持 .png / .jpg / .webp\`);
  }
  if (ext === ".json") return "application/json";
  return "text/plain; charset=utf-8";
}

async function request(method, pathname, { body, headers = {}, raw = false } = {}) {
  const url = \`\${baseUrl}\${pathname}\`;
  const reqHeaders = {
    Authorization: \`Bearer \${token}\`,
    ...headers,
  };
  const res = await fetch(url, {
    method,
    headers: reqHeaders,
    body,
    redirect: "error",
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    fail(\`HTTP \${res.status} \${method} \${pathname}\`, json ?? text);
  }
  return raw ? text : json;
}

async function readJsonFile(filePath) {
  const text = await readFile(filePath, "utf8");
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(\`JSON 文件解析失败: \${filePath}\`, String(err));
  }
}

async function getDraft(projectId) {
  return request("GET", \`/api/v1/projects/\${encodeURIComponent(projectId)}/draft\`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log([
      "用法: node submit.mjs <command> [args]",
      "命令:",
      "  me                                        查看当前令牌对应作者信息",
      "  projects                                  查看本人项目列表",
      "  draft <projectId>                         查看项目草稿与最新 rowVersion",
      "  status <projectId>                        查看项目投稿历史",
      "  create-project --file <payload.json>      新建项目草稿",
      "  patch-project <projectId> --file <p.json> 修改草稿元数据（自动携带 If-Match）",
      "  create-version <projectId> [--file <p>]   基于已发布项目新建工作版本",
      "  upload <projectId> <versionId> <kind> <file>  上传 worldbook|regex|start|cover",
      "  upload-gallery <projectId> <slot> <image> 上传画廊图（slot: 0|1）",
      "  delete-gallery <projectId> <slot>         删除画廊图（slot: 0|1）",
      "  submit <projectId> <versionId> [--file <body.json>] 直接提交送审",
      "  withdraw <projectId> <submissionId> [--row-version <n>] 撤回待审提交",
    ].join("\\n"));
    return;
  }

  let result;
  switch (cmd) {
    case "me":
      result = await request("GET", "/api/v1/me");
      break;
    case "projects":
      result = await request("GET", "/api/v1/me/projects");
      break;
    case "draft": {
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      result = await getDraft(projectId);
      break;
    }
    case "status": {
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      result = await request("GET", \`/api/v1/me/projects/\${encodeURIComponent(projectId)}/submissions\`);
      break;
    }
    case "create-project": {
      const filePath = parseFlag(args, "--file");
      if (!filePath) fail("缺少 --file <payload.json>");
      const payload = await readJsonFile(filePath);
      result = await request("POST", "/api/v1/projects", {
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify(payload),
      });
      break;
    }
    case "patch-project": {
      const filePath = parseFlag(args, "--file");
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId] = args;
      if (!projectId || !filePath) fail("用法: patch-project <projectId> --file <patch.json>");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const payload = await readJsonFile(filePath);
      result = await request("PATCH", \`/api/v1/projects/\${encodeURIComponent(projectId)}\`, {
        headers: {
          "Content-Type": "application/json",
          "If-Match": rowVersion,
        },
        body: JSON.stringify(payload),
      });
      break;
    }
    case "create-version": {
      const filePath = parseFlag(args, "--file");
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const payload = filePath ? await readJsonFile(filePath) : {};
      result = await request("POST", \`/api/v1/projects/\${encodeURIComponent(projectId)}/versions\`, {
        headers: {
          "Content-Type": "application/json",
          "If-Match": rowVersion,
        },
        body: JSON.stringify(payload),
      });
      break;
    }
    case "upload": {
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId, kind, filePath] = args;
      if (!projectId || !versionId || !kind || !filePath) {
        fail("用法: upload <projectId> <versionId> <kind> <filePath>");
      }
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const bytes = await readFile(filePath);
      const contentType = guessContentType(kind, filePath);
      result = await request(
        "PUT",
        \`/api/v1/projects/\${encodeURIComponent(projectId)}/versions/\${encodeURIComponent(versionId)}/files/\${encodeURIComponent(kind)}\`,
        {
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(bytes.byteLength),
            "If-Match": rowVersion,
          },
          body: bytes,
        },
      );
      break;
    }
    case "upload-gallery": {
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, slot, filePath] = args;
      if (!projectId || !slot || !filePath) fail("用法: upload-gallery <projectId> <slot> <imagePath>");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const bytes = await readFile(filePath);
      const contentType = guessContentType("gallery", filePath);
      result = await request(
        "PUT",
        \`/api/v1/projects/\${encodeURIComponent(projectId)}/gallery/\${encodeURIComponent(slot)}\`,
        {
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(bytes.byteLength),
            "If-Match": rowVersion,
          },
          body: bytes,
        },
      );
      break;
    }
    case "delete-gallery": {
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, slot] = args;
      if (!projectId || !slot) fail("用法: delete-gallery <projectId> <slot>");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      result = await request(
        "DELETE",
        \`/api/v1/projects/\${encodeURIComponent(projectId)}/gallery/\${encodeURIComponent(slot)}\`,
        { headers: { "If-Match": rowVersion } },
      );
      break;
    }
    case "submit": {
      const filePath = parseFlag(args, "--file");
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId] = args;
      if (!projectId || !versionId) fail("用法: submit <projectId> <versionId> [--file <body.json>]");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const payload = filePath ? await readJsonFile(filePath) : {};
      result = await request(
        "POST",
        \`/api/v1/projects/\${encodeURIComponent(projectId)}/versions/\${encodeURIComponent(versionId)}/submit\`,
        {
          headers: {
            "Content-Type": "application/json",
            "If-Match": rowVersion,
          },
          body: JSON.stringify(payload),
        },
      );
      break;
    }
    case "withdraw": {
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, submissionId] = args;
      if (!projectId || !submissionId) fail("用法: withdraw <projectId> <submissionId>");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      result = await request(
        "POST",
        \`/api/v1/projects/\${encodeURIComponent(projectId)}/submissions/\${encodeURIComponent(submissionId)}/withdraw\`,
        { headers: { "If-Match": rowVersion } },
      );
      break;
    }
    default:
      fail(\`未知命令：\${cmd}，运行 --help 查看帮助\`);
  }
  console.log(JSON.stringify({ ok: true, data: result }, null, 2));
}

main().catch((err) => fail("执行失败", String(err)));
`;

export function buildAgentSubmissionMetaJson(): string {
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
        gallerySlots: [0, 1],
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
        path: `/client/checker/v/${bundleManifest.revision}/upload-checker.mjs`,
        sha256: bundleManifest.files["upload-checker.mjs"],
      },
    },
    null,
    2,
  );
}

const textEncoder = new TextEncoder();

export async function sha256Text(value: string): Promise<{ sha256: string; bytes: number }> {
  const encoded = textEncoder.encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { sha256, bytes: encoded.byteLength };
}
