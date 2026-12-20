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

export const AGENT_SUBMISSION_SKILL_VERSION = "2026-12-20.2";
export const AGENT_SUBMISSION_UPDATED_AT = "2026-12-20T12:00:00.000Z";

export const AGENT_SUBMISSION_SKILL_MD = `---
name: workshop-author-submission
version: "${AGENT_SUBMISSION_SKILL_VERSION}"
description: 使用工坊「作者投稿专用令牌」创建草稿、本地预检、上传文件、直接送审与撤回提交。
---

# 命定之诗创意工坊 · 作者投稿 Skill

## 0. 每次调用前必须先检查更新

**每次执行投稿相关操作前，你必须先向以下公开地址发起 \`GET\` 请求（禁止携带 \`Authorization\` 头）：**

\`<API_BASE_URL>/api/v1/agent/submission/manifest\`

对比返回的清单：
1. 若 \`skillVersion\` 与你当前使用的版本（\`${AGENT_SUBMISSION_SKILL_VERSION}\`）不同，或任一文件的 \`sha256\` 与本地缓存不一致：
   - 立即按清单中的 \`files.skill.url\`、\`files.script.url\`、\`files.meta.url\` 下载最新文件（**禁止携带 Token**）。
   - 执行本地内容预检时，脚本会自动按 \`files.checker.url\` 下载并校验 \`browser-checker.js\`（**同样禁止携带 Token**，不要自行修改检查器代码）。
   - 每个下载的文件必须先计算 SHA-256 并与清单中的 \`sha256\` 比对，校验一致后再使用。
   - 改用最新版本的 Skill 说明继续本次任务。

## 1. 令牌与安全边界

- 仅接受作者在工坊网站「头像菜单 → 投稿令牌」中生成的投稿专用令牌（前缀 \`${SUBMISSION_TOKEN_PREFIX}\`）。
- **每个账号同时仅允许一个有效令牌**；在网站上刷新令牌后旧令牌会立即失效；默认 ${SUBMISSION_TOKEN_DEFAULT_DAYS} 天过期（最长 ${SUBMISSION_TOKEN_MAX_DAYS} 天）。
- **Token 只允许通过 \`Authorization: Bearer <token>\` 发送给工坊的投稿 API 接口**；严禁将 Token 发送给 \`manifest\`、\`skill.md\`、\`submit.mjs\`、\`meta.json\`、\`checker\` 或任何第三方域名。
- **权限范围（仅限本人作品的投稿操作）**：
  - 允许：查看账号信息与本人项目列表、查看草稿与投稿历史、新建项目、新建后继版本、编辑草稿元数据、上传世界书/正则/开局设定/封面/画廊、删除草稿条目、**直接提交送审**、撤回待审提交。
  - 禁止：访问或修改他人作品（即使账号本身是管理员）、删除项目、修改公开/私有可见性、下载他人作品、合集管理、点赞/订阅/推荐、管理令牌自身、任何审核或管理操作。
- 绝对不要把完整 Token 写入仓库文件、日志、聊天回复或提交记录。建议通过环境变量 \`WORKSHOP_SUBMISSION_TOKEN\` 传入。

## 2. 推荐用法（使用配套零依赖 \`submit.mjs\`）

将清单中的 \`submit.mjs\`（校验 SHA-256 后）保存到临时目录（需要 Node.js 18+，无需安装任何 npm 依赖）：

\`\`\`bash
export WORKSHOP_BASE_URL="<API_BASE_URL>"
export WORKSHOP_SUBMISSION_TOKEN="cw_sub_..."

# 1) 查看当前令牌对应作者信息、本人项目与草稿状态
node submit.mjs me
node submit.mjs projects
node submit.mjs draft <projectId>
node submit.mjs status <projectId>

# 2) 本地运行官方检查器并生成 submit-body.json（自动拉取并校验 browser-checker.js）
node submit.mjs check --worldbook ./worldbook.json [--regex ./regex.json] [--start ./start.json] --out ./submit-body.json

# 3) 新建项目草稿（payload.json 字段须严格符合下方 schema 与 meta.json）
node submit.mjs create-project --file payload.json

# 4) 更新草稿元数据（脚本自动携带 If-Match rowVersion）
node submit.mjs patch-project <projectId> --file patch.json

# 5) 已发布项目如需改版，先创建后继工作版本
node submit.mjs create-version <projectId> [--file patch.json]

# 6) 上传文件（kind: worldbook | regex | start | cover）与画廊（slot: 0 | 1）
node submit.mjs upload <projectId> <versionId> <kind> <filePath>
node submit.mjs delete-entry <projectId> <versionId> <kind> <entryKey>
node submit.mjs upload-gallery <projectId> <slot> <imagePath>
node submit.mjs delete-gallery <projectId> <slot>

# 7) 直接提交送审（传入第 2 步生成的 submit-body.json）
node submit.mjs submit <projectId> <versionId> --file ./submit-body.json

# 8) 撤回待审提交
node submit.mjs withdraw <projectId> <submissionId> [--row-version <rowVersion>]
\`\`\`

## 3. 请求体字段说明（严格校验，不接受未知字段）

\`create-project\` 最小合法 \`payload.json\` 示例：

\`\`\`json
{
  "title": "作品标题",
  "projectType": "角色",
  "includedTypes": [],
  "summary": "一句话简介",
  "description": "详细介绍（支持 Markdown）",
  "versionLabel": "v1.0.0",
  "tags": ["人类", "温柔"]
}
\`\`\`

- **必填字段**（\`create-project\`）：\`title\`（1–200 字符）、\`projectType\`（必须为 \`meta.json\` 中 \`projectTypes\` 之一）。
- **常用可选字段**（\`create-project\` / \`patch-project\` 均适用，未知键会返回 400）：
  \`summary\`、\`description\`、\`changelog\`、\`includedTypes\`（不得包含主分类或「系统核心」）、\`tags\`（最多 20 个）、\`versionLabel\`、\`schemaVersion\`、\`discordThreadUrl\`、\`requirements\`、\`variableUsage\`、\`authorTokenEstimate\`、\`coverPositionX\`、\`coverPositionY\`、\`coverZoom\`。
- **\`submit\` 请求体**：\`{ "gate": "pass" | "warn" | "block" | "missing", "checkerVersion": "...", "warningCount": 0, "acknowledged": true }\`，推荐直接由 \`node submit.mjs check --out submit-body.json\` 生成。

## 4. 投稿前必查要点

1. 先拉取 \`meta.json\` 了解最新主分类（\`projectTypes\`）、预设标签组（\`presetTagGroups\`）与文件大小限制（\`limits\`）。
2. \`worldbook\` / \`regex\` / \`start\` 上限为 10 MiB（\`application/json\` 或 \`text/plain\`）；\`cover\` / \`gallery\` 上限为 1 MiB（PNG / JPEG / WebP，最高 4096×4096）。
3. **送审门禁**：请先运行 \`node submit.mjs check\`，确认无阻断项（\`gate !== "block"\`）再送审；未提供检查结果时服务端会记为 \`gate: missing\` 并转入人工队列。
4. 若返回 \`412 precondition_failed\`，说明草稿已被其他操作修改，必须重新执行 \`draft\` 获取最新 \`rowVersion\`，不要盲目覆盖。
5. 若返回 \`403\` 且 \`details.reason === "author_guild_required"\`，说明作者账号尚未加入工坊自有 Discord 社区服务器，请提示作者加入后再试。
6. 若返回 \`403\` 且 \`details.reason === "submission_token_scope"\`，说明调用了超出投稿权限的接口；请改用支持的操作或提醒作者在网页端手动完成。
`;

export const AGENT_SUBMISSION_SCRIPT_MJS = `#!/usr/bin/env node
/**
 * 命定之诗创意工坊 · 零依赖作者投稿辅助脚本
 * 环境变量：
 *   WORKSHOP_BASE_URL          工坊站点地址（不含末尾斜杠，非本地须 https://）
 *   WORKSHOP_SUBMISSION_TOKEN  投稿专用令牌（cw_sub_...；仅 check 命令可省略）
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const baseUrl = (process.env.WORKSHOP_BASE_URL || "").replace(/\\/+$/, "");
const token = (process.env.WORKSHOP_SUBMISSION_TOKEN || "").trim();

function fail(message, details) {
  console.error(JSON.stringify({ ok: false, error: message, ...(details ? { details } : {}) }, null, 2));
  process.exit(1);
}

function requireBaseUrl() {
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
  return baseUrl;
}

function requireToken() {
  if (!token) fail("缺少环境变量 WORKSHOP_SUBMISSION_TOKEN");
  if (!token.startsWith("${SUBMISSION_TOKEN_PREFIX}")) {
    fail("WORKSHOP_SUBMISSION_TOKEN 必须是投稿专用令牌（前缀 ${SUBMISSION_TOKEN_PREFIX}）");
  }
  return token;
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

function sha256Hex(textOrBuffer) {
  return createHash("sha256").update(textOrBuffer).digest("hex");
}

async function fetchPublicText(url) {
  const res = await fetch(url, { method: "GET", redirect: "error" });
  const text = await res.text();
  if (!res.ok) fail(\`公开资源请求失败 HTTP \${res.status}: \${url}\`, text);
  return text;
}

async function request(method, pathname, { body, headers = {}, raw = false } = {}) {
  const root = requireBaseUrl();
  const bearer = requireToken();
  const url = \`\${root}\${pathname}\`;
  const reqHeaders = {
    Authorization: \`Bearer \${bearer}\`,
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

function computeRouteGate(report) {
  if (report.gate === "reject") return "block";
  const findings = Array.isArray(report.findings) ? report.findings : [];
  if (
    findings.some(
      (f) =>
        /^M[1-4]$/.test(f.ruleId) ||
        f.ruleId === "FILE" ||
        f.ruleId === "CHECKER-LIMIT" ||
        f.ruleId === "CHECKER-INTERNAL",
    )
  ) {
    return "block";
  }
  if (report.certification === "fail" || report.certification === "review") return "warn";
  if (report.audit === "yellow") return "warn";
  return "pass";
}

async function runLocalCheck(args) {
  const worldbookPath = parseFlag(args, "--worldbook");
  const regexPath = parseFlag(args, "--regex");
  const startPath = parseFlag(args, "--start");
  const outPath = parseFlag(args, "--out");
  const localCheckerPath = parseFlag(args, "--checker-file");

  const files = [];
  if (worldbookPath) {
    files.push({ fileName: path.basename(worldbookPath), type: "worldbook", text: await readFile(worldbookPath, "utf8") });
  }
  if (regexPath) {
    files.push({ fileName: path.basename(regexPath), type: "regex", text: await readFile(regexPath, "utf8") });
  }
  if (startPath) {
    files.push({ fileName: path.basename(startPath), type: "start", text: await readFile(startPath, "utf8") });
  }
  if (files.length === 0) {
    fail("check 命令至少需要指定 --worldbook、--regex 或 --start 之一");
  }

  let checkerCode;
  let checkerRevision = "local";
  if (localCheckerPath) {
    checkerCode = await readFile(localCheckerPath, "utf8");
  } else {
    const root = requireBaseUrl();
    const manifestText = await fetchPublicText(\`\${root}/api/v1/agent/submission/manifest\`);
    const manifest = JSON.parse(manifestText);
    const checker = manifest?.files?.checker;
    if (!checker?.url || !checker?.sha256) fail("manifest 缺少 checker 信息");
    checkerRevision = checker.revision || "unknown";
    checkerCode = await fetchPublicText(checker.url);
    const actualSha = sha256Hex(Buffer.from(checkerCode, "utf8"));
    if (actualSha !== checker.sha256) {
      fail("检查器 SHA-256 校验失败，已中止执行", { expected: checker.sha256, actual: actualSha });
    }
  }

  const sandbox = { URL, TextEncoder, TextDecoder, console };
  vm.runInNewContext(checkerCode, sandbox);
  if (typeof sandbox.PoemEjsChecker?.analyzeProjectCode !== "function") {
    fail("检查器缺少 PoemEjsChecker.analyzeProjectCode 入口");
  }

  const report = sandbox.PoemEjsChecker.analyzeProjectCode(files);
  const gate = computeRouteGate(report);
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const warningCount = findings.filter((f) => f.severity === "warn" || f.severity === "high").length;
  const checkerVersion =
    report.engine && report.policyVersion ? \`\${report.engine}/\${report.policyVersion}\` : checkerRevision;
  const submitBody = {
    gate,
    checkerVersion,
    warningCount,
    acknowledged: gate !== "block",
  };

  if (outPath) {
    await writeFile(outPath, JSON.stringify(submitBody, null, 2) + "\\n", "utf8");
  }
  return {
    gate,
    checkerVersion,
    checkerRevision,
    warningCount,
    findingCount: findings.length,
    findings: findings.slice(0, 50),
    submitBody,
    ...(outPath ? { writtenTo: outPath } : {}),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log([
      "用法: node submit.mjs <command> [args]",
      "命令:",
      "  me                                                  查看当前令牌对应作者信息",
      "  projects                                            查看本人项目列表",
      "  draft <projectId>                                   查看项目草稿与最新 rowVersion",
      "  status <projectId>                                  查看项目投稿历史",
      "  check [--worldbook f] [--regex f] [--start f] [--out submit-body.json]",
      "                                                      拉取官方检查器执行本地预检",
      "  create-project --file <payload.json>                新建项目草稿",
      "  patch-project <projectId> --file <patch.json>       修改草稿元数据（自动携带 If-Match）",
      "  create-version <projectId> [--file <patch.json>]    基于已发布项目新建工作版本",
      "  upload <projectId> <versionId> <kind> <file>        上传 worldbook|regex|start|cover",
      "  delete-entry <projectId> <versionId> <kind> <key>   删除草稿中的单条内容条目",
      "  upload-gallery <projectId> <slot> <image>           上传画廊图（slot: 0|1）",
      "  delete-gallery <projectId> <slot>                   删除画廊图（slot: 0|1）",
      "  submit <projectId> <versionId> [--file <body.json>] 直接提交送审",
      "  withdraw <projectId> <submissionId> [--row-version <n>] 撤回待审提交",
    ].join("\\n"));
    return;
  }

  let result;
  switch (cmd) {
    case "check":
      result = await runLocalCheck(args);
      break;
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
    case "delete-entry": {
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId, kind, entryKey] = args;
      if (!projectId || !versionId || !kind || !entryKey) {
        fail("用法: delete-entry <projectId> <versionId> <kind> <entryKey>");
      }
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      result = await request(
        "DELETE",
        \`/api/v1/projects/\${encodeURIComponent(projectId)}/versions/\${encodeURIComponent(versionId)}/entries/\${encodeURIComponent(kind)}/\${encodeURIComponent(entryKey)}\`,
        { headers: { "If-Match": rowVersion } },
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

const textEncoder = new TextEncoder();

export async function sha256Text(value: string): Promise<{ sha256: string; bytes: number }> {
  const encoded = textEncoder.encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { sha256, bytes: encoded.byteLength };
}
