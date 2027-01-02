---
name: workshop-author-submission
version: "2027-01-02.2"
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
description: 使用工坊「作者投稿专用令牌」查阅参考资料与 JSON Schema、打包/解包世界书与正则、运行官方检查器、管理本人项目、拉取并增量保存原稿、创建草稿、上传文件并送审。
---

# 命定之诗创意工坊 · 作者投稿 Skill

## 0. 每次调用前必须先检查更新

**每次执行投稿相关操作前，你必须先向以下公开地址发起 `GET` 请求（禁止携带 `Authorization` 头）：**

`<API_BASE_URL>/api/v1/agent/submission/manifest`

对比返回的清单：
1. 若 `skillVersion` 与你当前使用的版本（`2027-01-02.2`）不同，或任一文件的 `sha256` 与本地缓存不一致：
   - 立即按清单中的 `files.skill.url`、`files.script.url`（`submit.mjs`）、`files.pack.url`（`pack.mjs`）、`files.meta.url` 下载最新文件（**禁止携带 Token**）。
   - 执行本地内容检查时，`submit.mjs check` 会自动按 `files.checker.url` 下载并校验工坊官方 `browser-checker.js`（**同样禁止携带 Token**，不要自行修改检查器代码）。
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

## 3. 投稿脚本用法（`submit.mjs`）

需 Node.js 18+、零第三方依赖。元数据与内容结构以服务端校验及工坊官方 `browser-checker.js` 为准，`submit.mjs` 仅在本地做基础格式预检（JSON 语法、体积上限、图片魔数）并调用官方检查器。

```bash
export WORKSHOP_BASE_URL="<API_BASE_URL>"
export WORKSHOP_SUBMISSION_TOKEN="cw_sub_..."

# 1) 按需查阅参考文档与 JSON Schema（公开只读，无需 Token，自动校验 SHA-256）
node submit.mjs refs --type 角色
node submit.mjs ref workshop-rules
node submit.mjs ref character-and-artwork
node submit.mjs schemas
node submit.mjs schema project-metadata
node submit.mjs schema start-pack
node submit.mjs schema stat-data

# 2) 查看本人项目与草稿状态
node submit.mjs me
node submit.mjs projects          # 默认摘要；--full 返回原始列表
node submit.mjs draft <projectId>
node submit.mjs status <projectId>

# 3) 运行工坊官方检查器（普通变量写入由系统自动提取免手填；仅触发宽范围写入确认时传 --metadata）并生成送审体
node submit.mjs check --worldbook ./worldbook.json [--regex ./regex.json] [--start ./start.json] [--metadata ./payload.json] --out ./submit-body.json

# 4) 新建项目草稿（先生成并保存 UUID v4 幂等键，断网/超时重试同一意图时务必复用同一个键，避免建出无法删除的多余草稿）
IDEM_KEY=$(node -e "console.log(crypto.randomUUID())")
node submit.mjs create-project --idempotency-key "$IDEM_KEY" --file payload.json

# 5) 更新草稿、上传文件与画廊（所有变更命令必须显式传上次 draft 或写入回执返回的 --row-version，严禁跳过版本校验）
node submit.mjs patch-project <projectId> --row-version <rowVersion> --file patch.json
node submit.mjs create-version <projectId> --row-version <rowVersion> [--file patch.json]
node submit.mjs upload <projectId> <versionId> <kind> <filePath> --row-version <rowVersion>  # kind: worldbook|regex|start|cover
node submit.mjs delete-entry <projectId> <versionId> <kind> <entryKey> --row-version <rowVersion>
node submit.mjs upload-gallery <projectId> <slot> <imagePath> --row-version <rowVersion>    # slot: 0|1
node submit.mjs delete-gallery <projectId> <slot> --row-version <rowVersion>

# 6) 确认已在酒馆实测后，使用最后一次上传/核对对应的 rowVersion 提交送审或撤回
node submit.mjs submit <projectId> <versionId> --row-version <rowVersion> --file ./submit-body.json
node submit.mjs withdraw <projectId> <submissionId> --row-version <rowVersion>
```

> **图片上传提示**：封面（`cover`）与画廊（`upload-gallery`）仅支持 PNG / JPEG / WebP（不支持 GIF），硬性上限为 **≤ 1 MiB 且最长边 ≤ 4096 px**。网页端会用浏览器 Canvas 自动压缩，但零依赖的 `submit.mjs` **不做自动压缩**；若原图超限，请先用本地工具（如 `ffmpeg`、`sips`、Pillow 等）压缩或转为 WebP/JPEG 后再上传。

### 3.1 修改本人既有作品的推荐流程

```bash
node submit.mjs projects
node submit.mjs pull <projectId> --dir ./edit-project
# 可选：--only metadata,worldbook,regex,start,cover（按需列出，逗号分隔）
# 编辑目录内的 metadata.json、worldbook.json、regex.json、start.json、cover.png/jpg/webp
node submit.mjs diff --dir ./edit-project
node submit.mjs save-draft --dir ./edit-project
```

- `pull` 只拉取本人当前工作版本（包括未提交草稿、已发布或已冻结的工作版本）的原稿，不是公开下载接口。目标必须是新目录；缺少某种原稿会显示 null，若该种已选择，可新增对应文件。未选择的种类不会上传。保留原有基线文件 `.workshop-baseline.json`，其中含原稿与最新确认的版本，不含 Token；勿公开。
- `diff` 不联网、不需要 Token。报告元数据字段修改/新增/清空、条目新增/删除/修改及可唯一确认的名称变化；重复或缺失标识时不猜测对应关系。元数据清空使用明确的 null 或 []（按字段类型），不删字段；删本地整个文件不会删除服务器内容。
- `save-draft` 只保存本地变更，继续可编辑草稿，或在已发布、已拒绝/撤回的冻结版本基础上创建后继版本。审核中的工作版本不自动撤回，归档及隐藏发布作品不能自动改状态。保存不等于送审；每次写入使用上次确认的 rowVersion，收到回执才前移基线，网页同时编辑会停止。若请求失败但服务端 rowVersion 未变，可以重试；若不一致或上次结果未知，请 pull 到新目录核对，并手动合并尚未保存的本地修改后再保存。已确认的部分不会重复上传；同时修改世界书和手填 Token 标注时，先上传世界书再保存改动后的标注。工坊可能规范化条目名称、更新估算，原稿以重新拉取为准。
- 同一工作目录不要并行运行多个 save-draft；若进程被强行终止遗留 `.workshop-save.lock`，确认进程已停止后才移除此锁，再按上述失败恢复流程核对。完成全部编辑后仍按原送审步骤运行 check，确认酒馆实测后，用最新 rowVersion 送审。

## 4. 世界书与正则打包/解包（`pack.mjs`）

编写或修改世界书与正则时，推荐用 `pack.mjs`（同样只需 Node.js 18+、零依赖）将 JSON 与「文件夹 + Markdown（YAML frontmatter）」双向转换，避免手写长 JSON 转义出错：

```bash
# 世界书：解包为 <outDir>/entries/*.md，编辑后再打包回标准世界书 JSON
node pack.mjs unpack-worldbook ./worldbook.json ./wb-src [--force]
node pack.mjs pack-worldbook   ./wb-src ./worldbook.json

# 正则：解包为 <outDir>/*.md（正文即 replaceString），编辑后再打包回标准正则数组 JSON
node pack.mjs unpack-regex     ./regex.json ./rx-src [--force]
node pack.mjs pack-regex       ./rx-src ./regex.json
```

**使用注意**：
- 为防止旧文件残留混入下次打包，若目标解包目录已有 `.md` 文件，默认会拒绝覆盖；确认清空旧 `.md` 文件时传入 `--force`。
- `unpack-worldbook` 会保存 `worldbook.meta.json`（记录原容器是对象还是数组）并在 frontmatter 保留原 `entryKey`，回包时原样恢复，避免无修改往返导致工坊 diff 误判条目删增；新增条目留空 `entryKey` 即可自动分配不冲突的新键。
- Frontmatter 支持标量、字符串列表（`key:` 下缩进 `- item`）与单行 JSON 对象（如 `extra: {"k": 1}`），不支持嵌套或多行 YAML 块标量；`pack-worldbook` 会检查重复 `uid`/`entryKey`，`pack-regex` 会检查空或重复 `id`。
- 打包完成后直接将生成的 JSON 交给 `submit.mjs check` 与 `submit.mjs upload`。两者都会给旧版根数组世界书补上顶层 `entries`，不会改写原文件。

**条目元信息（`destined_meta` v1，可选）**：如需为单条世界书声明 `author`、条目介绍或依赖/互斥关系，可在条目的 `<%# ... %>` 注释块顶部写 `destined_meta:`（推荐省略开头 `---`，用单个零缩进 `---` 分隔 YAML 与 Markdown 正文，也兼容带开头 `---` 的写法，可选开头 `---` 须为首个非空行）：
- `author`：可选，非空字符串或非空字符串数组；
- `description` 与 `---` 正文**二选一**，不可同时填写（含 `---` 分隔符的注释块也不要混写 `workshop_entry` / `workshop_index`）；完整 `relations` 语法见 `node submit.mjs ref workshop-rules`。

## 5. 送审门禁、警告提醒与错误处理

1. **送审门禁、变量自动提取与分级提醒**：送审前务必运行 `node submit.mjs check`（普通变量读写由系统自动提取并放行，**无需手填 `variableUsage`**；共享容器/复合状态块/批量动态 `*` 路径/单个角色整对象/整新闻版块触发黄灯 `VAR1` 时，可在 `payload.json` 的 `variableUsage` 中添加 `source: "manual"` 的确认项并传入 `--metadata ./payload.json` 复检，其中清空主角核心容器的字面量 `[]`/`{}` 写入须精确路径单独确认且详情页会标注「清空容器」；直接覆写 `stat_data` 根（`*`）、6 个核心对象顶层域（`事件`/`主角`/`世界`/`任务列表`/`关系列表`/`新闻`，不含标量 `命运点数`）或 `主角.*` 属于红灯过宽写入，无法自行确认跳过，建议缩小到子路径或直接提交人工审核）：
   - 本地检查与网页自检使用相同的作品文件结构校验与分析预算。离线使用 `--checker-file` 时，请使用配套版本的检查器。本地通过不保证自动发布。服务端初检超限且远程复检不可用时，作品会转人工审核。
   - 若结果为 `gate: "block"`（阻断项），必须先修复并复检通过后再送审。
   - 若结果为 `gate: "warn"` 或检出警告/提示项（`warningCount > 0` / `findings` 非空），虽然不阻断送审，但**应在送审前或向作者汇报时简要列出主要警告项与对应条目**，提醒作者核对是否需要调整。
   - 未提供检查结果时服务端会记为 `gate: missing` 并转入人工队列。
2. 若返回 `412 precondition_failed`，说明草稿已被其他操作修改，必须重新执行 `draft` 核对当前变更内容（若内容有变动须重新运行 `check`），确认无误后再用新 `rowVersion` 重试，不要盲目覆盖或沿用旧检查结果送审。
3. 若返回 `403` 且 `details.reason === "author_guild_required"`，说明作者账号尚未加入工坊自有 Discord 社区服务器，请提示作者加入后再试。
4. 若返回 `403` 且 `details.reason === "submission_token_scope"`，说明调用了超出投稿权限的接口；请改用支持的操作或提醒作者在网页端手动完成。

## 6. 反馈与贡献

如对本 Skill、配套脚本或参考文档有想法、改进建议或发现问题，欢迎向开发组反馈，或直接到 [workshop 仓库](https://github.com/The-poem-of-destiny/workshop) 提交 PR。
