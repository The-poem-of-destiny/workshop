<div align="center">

<a href="https://workshop.poem-of-destiny.3378469.xyz/">
  <img src="apps/worker/web/public/brand-icon.svg" alt="命定创意工坊" width="96" height="96" />
</a>

# 《命定之诗与黄昏之歌》官方创意工坊

命定创意工坊用于浏览和管理社区模组，支持在 SillyTavern 中安装、更新和卸载。

**[官方工坊](https://workshop.poem-of-destiny.3378469.xyz/)**　·　[使用指南](docs/guides/using-workshop.md)　·　[版本记录](https://github.com/The-poem-of-destiny/workshop/releases)

</div>

## 核对工坊地址

- 工坊域名：[workshop.poem-of-destiny.3378469.xyz](https://workshop.poem-of-destiny.3378469.xyz/)
- GitHub 仓库：[The-poem-of-destiny/workshop](https://github.com/The-poem-of-destiny/workshop)

---

## 开发与贡献

<p>
  <a href="https://github.com/The-poem-of-destiny/workshop/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/The-poem-of-destiny/workshop/ci.yml?branch=main&label=CI&style=flat-square" alt="CI" /></a>
  <a href="https://github.com/The-poem-of-destiny/workshop/releases"><img src="https://img.shields.io/github/v/tag/The-poem-of-destiny/workshop?label=Release&style=flat-square&color=cfa96e" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/The-poem-of-destiny/workshop?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20R2-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
  <img src="https://img.shields.io/badge/React%20%2B%20Vite-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
</p>

[本地开发](#本地开发) · [API 参考](docs/reference/worker-api.md) · [参与贡献](CONTRIBUTING.md)

## 组成

- **Cloudflare Worker 后端**（`apps/worker/src/`）：Hono + D1 + R2，负责项目读取、作者写路径、审核流转、互动与版本化文件分发，同时通过 Static Assets 同源托管前端产物。
- **Web 站点**（`apps/worker/web/`）：React + Vite + Tailwind CSS v4，提供公开目录、详情、创作者工作台与审核台，`/api/v1` 请求同源回落至上述 Worker。
- **酒馆客户端**（`apps/tavern-client/`）：运行于 SillyTavern 内的宿主桥接脚本，负责多世界书扫描、预览确认式安装／更新／迁移／卸载、本地 Token 估算与异常项修复。

## 仓库结构

```text
workshop/
├─ apps/worker/              # 唯一后端：Hono + D1 + R2 + Static Assets
│  ├─ migrations/            # D1 迁移序列
│  ├─ src/                   # API、缓存、数据与存储层
│  └─ web/                   # 前端（React + Vite）
├─ apps/tavern-client/       # SillyTavern 客户端 bundle 与宿主桥接
├─ packages/contracts/       # 共享 Zod 契约与类型
├─ packages/domain/          # 分类、策略、限额、Token 估算等纯函数
├─ packages/content/         # EJS checker 与内容审计
├─ tools/                    # workspace/schema 校验、迁移、备份校验与本地 E2E
├─ docs/                     # 教程、运维手册、API/协议参考与归档
└─ .agents/                  # 项目级 Agent 规则、notes 与 skills
```

目录导航：[`apps/README.md`](apps/README.md)、[`packages/README.md`](packages/README.md)、[`tools/README.md`](tools/README.md)（维护规则见 [`docs/AGENTS.md`](docs/AGENTS.md#directory-readmes)）。

## 本地开发

根目录使用 `pnpm`，Node 版本见 [`.nvmrc`](.nvmrc)（Node 26，最低 `26.0.0`）：

```bash
pnpm install
pnpm exec playwright install chromium   # 本地 E2E 浏览器（可选）
pnpm build                              # 构建 apps/worker/web 静态资源
pnpm dev                                # 本地 Worker
pnpm test:fast                          # 同 pnpm test:web，在 Node 中验证 Web 规则、会话和批量操作
pnpm check                              # lint、类型、单测、schema、构建与体积预算
pnpm e2e:local                          # workerd + 本地 D1/R2 + Chromium E2E
```

- 零密钥本地全角色预览：`PREVIEW_HOST=127.0.0.1 pnpm preview:debug`（详见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`.env.example`](.env.example)）。
- 本体前端联调：见[联调配置](docs/reference/runtime-configuration.md#本体前端联调)。

## 文档索引

- 教程与运维：[玩家、作者与审核操作](docs/guides/using-workshop.md) · [部署与恢复](docs/operations/deployment-safety.md) · [存量与旧站数据迁移](docs/operations/legacy-data-migration.md)
- 技术参考：[Worker API 参考](docs/reference/worker-api.md) · [API 缓存设计](docs/reference/cache-design.md) · [运行配置](docs/reference/runtime-configuration.md) · [宿主协议](docs/reference/host-protocol.md)
- 仓库规范：[`AGENTS.md`](AGENTS.md) · [`docs/AGENTS.md`](docs/AGENTS.md) · `.agents/notes/` · `.agents/skills/`（机器本地配置：`AGENTS.local.md`，不提交）

<details>
<summary>后端与客户端能力明细</summary>

唯一 Worker 位于 [`apps/worker/src/index.ts`](apps/worker/src/index.ts)，接口以 `/api/v1` 为前缀：

- **公开读取**：首页、项目列表/详情、合集与作者主页、推荐、站点信息；
- **登录后读取**：发布清单、文件下载；
- **作者**：创建、编辑、上传；资料、封面和正文统一冻结送审，撤回保留历史，不直接改动公开版本；
- **审核**：独立任务层、云检查与人工审核、发布指针切换、成员角色、审计；
- **互动**：点赞、订阅、当前订阅用户的版本公开推荐、按用户/项目/日幂等的下载计数，以及仅本人可见的个人版本体验备忘（`/api/v1/me/state` 仅返回点赞、订阅与推荐状态，个人评分与体验备忘独立由 `/api/v1/me/experience-notes/:id` 管理，见 [Worker API 参考](docs/reference/worker-api.md#当前用户与互动)）；
- **客户端**：版本化分发、按安装位置扫描多实例，安装／更新／迁移／卸载先预览差异再确认；登记配套脚本的精确版本与下载地址，不代管脚本数据；
- **缓存**：匿名公开投影按分类 TTL 使用 Cache API；私有资格与计数始终实时，获准后的不可变文件字节可在内部复用（见[运行配置](docs/reference/runtime-configuration.md)）。

</details>

<details>
<summary>质量门禁与本地 D1 初始化</summary>

门禁脚本串联与参数以 [`package.json`](package.json) 为准：

- **Workspace 与链接校验**（[`tools/check-workspace.mjs`](tools/check-workspace.mjs)）：校验 [`pnpm-workspace.yaml`](pnpm-workspace.yaml) 下全部包的 `typecheck`/`test`、`tools/` 测试接入与文档相对链接。
- **架构与数据访问边界**（[`apps/worker/tools/check-architecture.mjs`](apps/worker/tools/check-architecture.mjs) 与 `check:data-boundary`）：校验依赖方向、Web 与 Worker 隔离、`storage`/`data` 边界，阻断网关/DO 直接访问 D1/R2。
- **死代码与循环依赖**（[`knip.jsonc`](knip.jsonc)）：`pnpm check:unused` 与 `pnpm check:cycles`。
- **静态检查与复杂度**（[`biome.json`](biome.json)）：`pnpm check` 以 `--error-on-warnings` 运行 Biome（测试准入见 [test-maintenance](.agents/skills/test-maintenance/SKILL.md)）。
- **产物体积预算**（[`tools/check-bundle-size.mjs`](tools/check-bundle-size.mjs)）：校验 `apps/worker/web/dist/` 全部 JS/CSS 的 gzip 上限。
- **供应链与密钥扫描**（[`pnpm-workspace.yaml`](pnpm-workspace.yaml)、[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：pnpm `minimumReleaseAge` 与最小构建白名单，CI `secrets` 使用固定版本 Gitleaks 扫描历史。

仅初始化可丢弃的空本地 D1（不用于升级既有数据库）：

```bash
cd apps/worker
pnpm exec wrangler d1 migrations apply DB --local --config wrangler.jsonc
```

数据库基线与迁移规则见 [`tools/migrate/README.md`](tools/migrate/README.md)、[迁移手册](docs/operations/legacy-data-migration.md) 与 [部署安全规则](docs/operations/deployment-safety.md#schema-evolution-and-production-cutover)。

</details>

<details>
<summary>CI 与部署流程</summary>

部署由 GitHub Actions 执行；本地仅做检查与 dry-run 验证：

- **CI**（`.github/workflows/ci.yml`）：`pnpm check`、`pnpm e2e:local`、`secrets`。
- **Staging**（`.github/workflows/deploy-staging.yml`）：`main` 上 `ci` 成功后，仅在存在应用变更时构建、校验远端 D1 schema、部署 staging Worker、发布客户端并执行冒烟验收。
- **Production**（`.github/workflows/deploy-production.yml`）：`v*` tag 触发（需人工审批），直接晋升已在 staging 验收的同一份构建与客户端 artifact，变更前记录 D1 Time Travel `bookmark` 与恢复信息。
- **备份验证**（`.github/workflows/verify-production-backup.yml`）：手动只读校验 R2 长期 SQL 备份完整性。
- 密钥通过 GitHub Actions secrets 或 `wrangler secret put` 写入；完整规则见 [`docs/operations/deployment-safety.md`](docs/operations/deployment-safety.md)。

</details>

## 参与贡献

采用 **[MIT License](LICENSE)**：

- 贡献指南与本地零密钥启动：[`CONTRIBUTING.md`](CONTRIBUTING.md)
- 待认领任务：[Issues（`help wanted`）](https://github.com/The-poem-of-destiny/workshop/issues?q=is%3Aopen+label%3A%22help+wanted%22)
- Bug 反馈与安全报告：使用仓库 Issue 模板；安全漏洞见 [`SECURITY.md`](SECURITY.md)

## Contributors

<a href="https://github.com/The-poem-of-destiny/workshop/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=The-poem-of-destiny/workshop" alt="Contributors" />
</a>
