---
name: workshop-author-submission
version: "2026-12-20.2"
description: 使用工坊「作者投稿专用令牌」创建草稿、本地预检、上传文件、直接送审与撤回提交。
---

# 命定之诗创意工坊 · 作者投稿 Skill

## 0. 每次调用前必须先检查更新

**每次执行投稿相关操作前，你必须先向以下公开地址发起 `GET` 请求（禁止携带 `Authorization` 头）：**

`<API_BASE_URL>/api/v1/agent/submission/manifest`

对比返回的清单：
1. 若 `skillVersion` 与你当前使用的版本（`2026-12-20.2`）不同，或任一文件的 `sha256` 与本地缓存不一致：
   - 立即按清单中的 `files.skill.url`、`files.script.url`、`files.meta.url` 下载最新文件（**禁止携带 Token**）。
   - 执行本地内容预检时，脚本会自动按 `files.checker.url` 下载并校验 `browser-checker.js`（**同样禁止携带 Token**，不要自行修改检查器代码）。
   - 每个下载的文件必须先计算 SHA-256 并与清单中的 `sha256` 比对，校验一致后再使用。
   - 改用最新版本的 Skill 说明继续本次任务。

## 1. 令牌与安全边界

- 仅接受作者在工坊网站「头像菜单 → 投稿令牌」中生成的投稿专用令牌（前缀 `cw_sub_`）。
- **每个账号同时仅允许一个有效令牌**；在网站上刷新令牌后旧令牌会立即失效；默认 30 天过期（最长 90 天）。
- **Token 只允许通过 `Authorization: Bearer <token>` 发送给工坊的投稿 API 接口**；严禁将 Token 发送给 `manifest`、`skill.md`、`submit.mjs`、`meta.json`、`checker` 或任何第三方域名。
- **权限范围（仅限本人作品的投稿操作）**：
  - 允许：查看账号信息与本人项目列表、查看草稿与投稿历史、新建项目、新建后继版本、编辑草稿元数据、上传世界书/正则/开局设定/封面/画廊、删除草稿条目、**直接提交送审**、撤回待审提交。
  - 禁止：访问或修改他人作品（即使账号本身是管理员）、删除项目、修改公开/私有可见性、下载他人作品、合集管理、点赞/订阅/推荐、管理令牌自身、任何审核或管理操作。
- 绝对不要把完整 Token 写入仓库文件、日志、聊天回复或提交记录。建议通过环境变量 `WORKSHOP_SUBMISSION_TOKEN` 传入。

## 2. 推荐用法（使用配套零依赖 `submit.mjs`）

将清单中的 `submit.mjs`（校验 SHA-256 后）保存到临时目录（需要 Node.js 18+，无需安装任何 npm 依赖）：

```bash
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
```

## 3. 请求体字段说明（严格校验，不接受未知字段）

`create-project` 最小合法 `payload.json` 示例：

```json
{
  "title": "作品标题",
  "projectType": "角色",
  "includedTypes": [],
  "summary": "一句话简介",
  "description": "详细介绍（支持 Markdown）",
  "versionLabel": "v1.0.0",
  "tags": ["人类", "温柔"]
}
```

- **必填字段**（`create-project`）：`title`（1–200 字符）、`projectType`（必须为 `meta.json` 中 `projectTypes` 之一）。
- **常用可选字段**（`create-project` / `patch-project` 均适用，未知键会返回 400）：
  `summary`、`description`、`changelog`、`includedTypes`（不得包含主分类或「系统核心」）、`tags`（最多 20 个）、`versionLabel`、`schemaVersion`、`discordThreadUrl`、`requirements`、`variableUsage`、`authorTokenEstimate`、`coverPositionX`、`coverPositionY`、`coverZoom`。
- **`submit` 请求体**：`{ "gate": "pass" | "warn" | "block" | "missing", "checkerVersion": "...", "warningCount": 0, "acknowledged": true }`，推荐直接由 `node submit.mjs check --out submit-body.json` 生成。

## 4. 投稿前必查要点

1. 先拉取 `meta.json` 了解最新主分类（`projectTypes`）、预设标签组（`presetTagGroups`）与文件大小限制（`limits`）。
2. `worldbook` / `regex` / `start` 上限为 10 MiB（`application/json` 或 `text/plain`）；`cover` / `gallery` 上限为 1 MiB（PNG / JPEG / WebP，最高 4096×4096）。
3. **送审门禁与警告提醒**：请先运行 `node submit.mjs check`：
   - 若结果为 `gate: "block"`（存在阻断项），必须先修复问题并复检通过后再送审。
   - 若结果为 `gate: "warn"` 或检出警告/提示项（`warningCount > 0` / `findings` 非空），虽然不阻断送审，但**应在送审前或向作者汇报时简要列出主要警告项与对应条目**，提醒作者核对是否需要调整。
   - 未提供检查结果时服务端会记为 `gate: missing` 并转入人工队列。
4. 若返回 `412 precondition_failed`，说明草稿已被其他操作修改，必须重新执行 `draft` 获取最新 `rowVersion`，不要盲目覆盖。
5. 若返回 `403` 且 `details.reason === "author_guild_required"`，说明作者账号尚未加入工坊自有 Discord 社区服务器，请提示作者加入后再试。
6. 若返回 `403` 且 `details.reason === "submission_token_scope"`，说明调用了超出投稿权限的接口；请改用支持的操作或提醒作者在网页端手动完成。
