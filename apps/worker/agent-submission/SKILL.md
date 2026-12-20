---
name: workshop-author-submission
version: "2026-12-20.3"
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
description: 使用工坊「作者投稿专用令牌」查阅对应版本的创作参考资料、执行本地预检、创建草稿、上传文件、直接送审与撤回提交。
---

# 命定之诗创意工坊 · 作者投稿 Skill

## 0. 每次调用前必须先检查更新

**每次执行投稿相关操作前，你必须先向以下公开地址发起 `GET` 请求（禁止携带 `Authorization` 头）：**

`<API_BASE_URL>/api/v1/agent/submission/manifest`

对比返回的清单：
1. 若 `skillVersion` 与你当前使用的版本（`2026-12-20.3`）不同，或任一文件的 `sha256` 与本地缓存不一致：
   - 立即按清单中的 `files.skill.url`、`files.script.url`、`files.meta.url` 下载最新文件（**禁止携带 Token**）。
   - 执行本地内容预检时，`submit.mjs check` 会自动按 `files.checker.url` 下载并校验 `browser-checker.js`（**同样禁止携带 Token**，不要自行修改检查器代码）。
   - 每个下载的文件必须先计算 SHA-256 并与清单中的 `sha256` 比对，校验一致后再使用。
   - 改用最新版本的 Skill 说明继续本次任务。

## 1. 本体版本确认（涉及创作/修改内容前必须执行）

当前工坊提供的创作参考资料对应以下明确版本（完整字段以 `/manifest` 中 `cardCompatibility` 为准）：
- **本体角色卡**：**《命定之诗与黄昏之歌》v4.3.4**
- **宿主运行基线**：SillyTavern `1.19.0` / 酒馆助手 `4.11.3` / EJS `1.17.9`

**强制确认要求**：
- 在编写或修改涉及本体变量（`stat_data` / MVU）、公共函数、事件链/信号、开局设定包、世界观设定、立绘槽位、显示正则或「系统核心」的内容之前，**必须先明确告知作者上述参考资料对应的版本，并向作者确认本次作品目标适配的本体版本是否一致**。
- 若作者针对更新版本或不同版本进行适配，**不要盲目套用旧版本字段或数值**，应先提醒可能存在的版本差异，并请作者提供变更说明或以作者提供的最新设定为准。

## 2. 令牌与安全边界

- 仅接受作者在工坊网站「头像菜单 → 投稿令牌」中生成的投稿专用令牌（前缀 `cw_sub_`）。
- **每个账号同时仅允许一个有效令牌**；刷新令牌后旧令牌立即失效；默认 30 天过期（最长 90 天）。
- **Token 只允许通过 `Authorization: Bearer <token>` 发送给工坊的投稿 API 接口**；严禁将 Token 发送给 `manifest`、`skill.md`、`submit.mjs`、`meta.json`、`refs/*`、`checker` 或任何第三方域名。
- **权限范围（仅限本人作品的投稿操作）**：
  - 允许：查看账号信息与本人项目列表、查看草稿与投稿历史、新建项目、新建后继版本、编辑草稿元数据、上传世界书/正则/开局设定/封面/画廊、删除草稿条目、**直接提交送审**、撤回待审提交。
  - 禁止：访问或修改他人作品（即使账号本身是管理员）、删除项目、修改公开/私有可见性、下载他人作品、合集管理、点赞/订阅/推荐、管理令牌自身、任何审核或管理操作。
- 绝对不要把完整 Token 写入仓库文件、日志、聊天回复或提交记录。建议通过环境变量 `WORKSHOP_SUBMISSION_TOKEN` 传入。

## 3. 按需拉取参考资料与零依赖脚本（`submit.mjs`）

将清单中的 `submit.mjs`（校验 SHA-256 后）保存到临时目录（需要 Node.js 18+，无需安装任何 npm 依赖）。固定的机械校验（元数据 `.strict()` 字段、分类互斥、字数/标签上限、图片魔数与大小、开局包结构与禁用 EJS/HTML、官方代码/外链检查器）已内建在 `submit.mjs` 中，**无需人工复述规则，直接运行脚本校验即可**。

```bash
export WORKSHOP_BASE_URL="<API_BASE_URL>"
export WORKSHOP_SUBMISSION_TOKEN="cw_sub_..."

# 1) 按作品主分类按需查看并拉取参考文档（公开只读，无需 Token，自动校验 SHA-256）
node submit.mjs refs --type 角色
node submit.mjs ref workshop-authoring-essentials
node submit.mjs ref card-stat-data-and-mvu

# 2) 查看当前令牌对应作者信息、本人项目与草稿状态
node submit.mjs me
node submit.mjs projects
node submit.mjs draft <projectId>
node submit.mjs status <projectId>

# 3) 离线校验元数据与内容（check 会自动拉取并校验官方 browser-checker.js，输出 submit-body.json）
node submit.mjs validate-metadata --mode create --file payload.json
node submit.mjs check --worldbook ./worldbook.json [--regex ./regex.json] [--start ./start.json] --out ./submit-body.json

# 4) 创建/更新草稿与版本（自动执行本地预检并携带 Idempotency-Key / If-Match）
node submit.mjs create-project --file payload.json
node submit.mjs patch-project <projectId> --file patch.json
node submit.mjs create-version <projectId> [--file patch.json]

# 5) 上传文件与画廊（自动预检 JSON 结构 / 图片魔数与大小）
node submit.mjs upload <projectId> <versionId> <kind> <filePath>
node submit.mjs delete-entry <projectId> <versionId> <kind> <entryKey>
node submit.mjs upload-gallery <projectId> <slot> <imagePath>
node submit.mjs delete-gallery <projectId> <slot>

# 6) 直接提交送审与撤回
node submit.mjs submit <projectId> <versionId> --file ./submit-body.json
node submit.mjs withdraw <projectId> <submissionId> [--row-version <rowVersion>]
```

> 参考文档采用按需懒加载：先运行 `node submit.mjs refs [--type <主分类>]`，仅按 `whenToRead` 拉取本次任务需要的 1–3 篇，避免一次性加载无关文档。

## 4. 送审门禁、警告提醒与错误处理

1. **送审门禁与警告提醒**：送审前务必运行 `node submit.mjs check`：
   - 若结果为 `gate: "block"`（存在阻断项），必须先修复问题并复检通过后再送审。
   - 若结果为 `gate: "warn"` 或检出警告/提示项（`warningCount > 0` / `findings` 非空），虽然不阻断送审，但**应在送审前或向作者汇报时简要列出主要警告项与对应条目**，提醒作者核对是否需要调整。
   - 未提供检查结果时服务端会记为 `gate: missing` 并转入人工队列。
2. **`create-project` 最小合法 `payload.json` 示例**（完整字段列表与标签词表见 `meta.json`）：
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
3. 若返回 `412 precondition_failed`，说明草稿已被其他操作修改，必须重新执行 `draft` 获取最新 `rowVersion`，不要盲目覆盖。
4. 若返回 `403` 且 `details.reason === "author_guild_required"`，说明作者账号尚未加入工坊自有 Discord 社区服务器，请提示作者加入后再试。
5. 若返回 `403` 且 `details.reason === "submission_token_scope"`，说明调用了超出投稿权限的接口；请改用支持的操作或提醒作者在网页端手动完成。
