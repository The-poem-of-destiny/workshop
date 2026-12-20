---
name: workshop-author-submission
version: "2026-12-20.4"
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
description: 使用工坊「作者投稿专用令牌」查阅参考资料与 JSON Schema、打包/解包世界书与正则、执行本地预检、创建草稿、上传文件并送审。
---

# 命定之诗创意工坊 · 作者投稿 Skill

## 0. 每次调用前必须先检查更新

**每次执行投稿相关操作前，你必须先向以下公开地址发起 `GET` 请求（禁止携带 `Authorization` 头）：**

`<API_BASE_URL>/api/v1/agent/submission/manifest`

对比返回的清单：
1. 若 `skillVersion` 与你当前使用的版本（`2026-12-20.4`）不同，或任一文件的 `sha256` 与本地缓存不一致：
   - 立即按清单中的 `files.skill.url`、`files.script.url`（`submit.mjs`）、`files.pack.url`（`pack.mjs`）、`files.meta.url` 下载最新文件（**禁止携带 Token**）。
   - 执行本地内容预检时，`submit.mjs check` 会自动按 `files.checker.url` 下载并校验 `browser-checker.js`（**同样禁止携带 Token**，不要自行修改检查器代码）。
   - 每个下载的文件必须先计算 SHA-256 并与清单中的 `sha256` 比对，校验一致后再使用。
   - 改用最新版本的 Skill 说明继续本次任务。

## 1. 两项强制人工确认（不可跳过）

1. **创作/修改内容前确认本体卡版本**：
   - 当前参考资料与 JSON Schema 对应 **《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern `1.19.0` / 酒馆助手 `4.11.3` / EJS `1.17.9`，以 `/manifest` 中 `cardCompatibility` 为准）。
   - 在编写涉及本体变量、公共函数、事件、开局设定、世界观、立绘、正则或系统核心的内容前，**必须先告知作者该版本并确认目标适配版本是否一致**；若适配更新或不同版本，应以作者提供的最新设定为准，并核对当前本体世界书的「公共函数」与地点条目。
2. **提交送审前确认已在酒馆中实测**：
   - 在执行 `submit.mjs submit` 送审之前，**必须向作者确认该作品已在 SillyTavern（酒馆）中实际导入并测试过**（确认触发关键词、显示效果、变量读写与剧情表现正常）；不要跳过酒馆实测直接替作者送审。

## 2. 令牌与安全边界

- 仅接受作者在工坊网站「头像菜单 → 投稿令牌」中生成的投稿专用令牌（前缀 `cw_sub_`）。
- **每个账号同时仅允许一个有效令牌**；刷新后旧令牌立即失效；默认 30 天过期（最长 90 天）。
- **Token 只允许通过 `Authorization: Bearer <token>` 发送给工坊投稿 API**；严禁将 Token 发送给 `manifest`、`skill.md`、`submit.mjs`、`pack.mjs`、`meta.json`、`refs/*`、`schemas/*`、`checker` 或任何第三方域名。
- **权限范围（仅限本人作品的投稿操作）**：
  - 允许：查看本人项目/草稿/投稿状态、新建项目/后继版本、修改草稿元数据、上传世界书/正则/开局设定/封面/画廊、删除草稿条目、**直接提交送审**、撤回待审提交。
  - 禁止：访问或修改他人作品（即使账号是管理员）、删除项目、改公开/私有、下载他人作品、合集/互动/审核/管理接口、管理令牌自身。
- 严禁把完整 Token 写入仓库文件、日志、聊天回复或提交记录；统一通过环境变量 `WORKSHOP_SUBMISSION_TOKEN` 传入。

## 3. 配套零依赖脚本（`submit.mjs` 与 `pack.mjs`）

两份脚本均只需 Node.js 18+、零第三方依赖。固定的机械校验（元数据 `.strict()` 字段、分类互斥、字数/标签上限、图片魔数与体积、开局包结构与禁 EJS/HTML、官方代码/外链检查器）已内建在代码中。

```bash
export WORKSHOP_BASE_URL="<API_BASE_URL>"
export WORKSHOP_SUBMISSION_TOKEN="cw_sub_..."

# 1) 按需查阅参考文档与 JSON Schema（公开只读，无需 Token，自动校验 SHA-256）
node submit.mjs refs --type 角色
node submit.mjs ref workshop-rules
node submit.mjs ref character-and-artwork
node submit.mjs schemas
node submit.mjs schema start-pack
node submit.mjs schema stat-data
node submit.mjs schema project-metadata

# 2) 用文件夹 + Markdown 维护世界书与正则（解包编辑 / 重新打包为标准 JSON）
node pack.mjs unpack-worldbook ./worldbook.json ./wb-src
node pack.mjs pack-worldbook   ./wb-src ./worldbook.json
node pack.mjs unpack-regex     ./regex.json ./rx-src
node pack.mjs pack-regex       ./rx-src ./regex.json

# 3) 查看本人项目与草稿状态
node submit.mjs me
node submit.mjs projects
node submit.mjs draft <projectId>
node submit.mjs status <projectId>

# 4) 离线预检元数据与内容（check 自动拉取校验 browser-checker.js 并生成 submit-body.json）
node submit.mjs validate-metadata --mode create --file payload.json
node submit.mjs check --worldbook ./worldbook.json [--regex ./regex.json] [--start ./start.json] --out ./submit-body.json

# 5) 创建/更新草稿、上传文件与画廊（自动执行本地预检并带 Idempotency-Key / If-Match）
node submit.mjs create-project --file payload.json
node submit.mjs patch-project <projectId> --file patch.json
node submit.mjs create-version <projectId> [--file patch.json]
node submit.mjs upload <projectId> <versionId> <kind> <filePath>
node submit.mjs delete-entry <projectId> <versionId> <kind> <entryKey>
node submit.mjs upload-gallery <projectId> <slot> <imagePath>
node submit.mjs delete-gallery <projectId> <slot>

# 6) 确认已在酒馆实测后，直接提交送审或撤回
node submit.mjs submit <projectId> <versionId> --file ./submit-body.json
node submit.mjs withdraw <projectId> <submissionId> [--row-version <rowVersion>]
```

## 4. 送审门禁、警告提醒与错误处理

1. **送审门禁与警告提醒**：送审前务必运行 `node submit.mjs check`：
   - 若结果为 `gate: "block"`（阻断项），必须先修复并复检通过后再送审。
   - 若结果为 `gate: "warn"` 或检出警告/提示项（`warningCount > 0` / `findings` 非空），虽然不阻断送审，但**应在送审前或向作者汇报时简要列出主要警告项与对应条目**，提醒作者核对是否需要调整。
   - 未提供检查结果时服务端会记为 `gate: missing` 并转入人工队列。
2. 若返回 `412 precondition_failed`，说明草稿已被其他操作修改，必须重新执行 `draft` 获取最新 `rowVersion`，不要盲目覆盖。
3. 若返回 `403` 且 `details.reason === "author_guild_required"`，说明作者账号尚未加入工坊自有 Discord 社区服务器，请提示作者加入后再试。
4. 若返回 `403` 且 `details.reason === "submission_token_scope"`，说明调用了超出投稿权限的接口；请改用支持的操作或提醒作者在网页端手动完成。
