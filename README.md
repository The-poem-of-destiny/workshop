<div align="center">

<a href="https://workshop.poem-of-destiny.3378469.xyz">
  <img src="apps/worker/web/public/favicon.svg" alt="命定创意工坊" width="96" height="96" />
</a>

# 命定创意工坊

**「命定之诗与黄昏之歌」官方创意工坊独立仓库**

集模组发现、创作投稿、人工审核、安全分发与 SillyTavern 宿主桥接于一体的全栈工坊平台。

<p>
  <a href="https://github.com/The-poem-of-destiny/workshop/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/The-poem-of-destiny/workshop/ci.yml?branch=main&label=CI&style=flat-square" alt="CI" /></a>
  <a href="https://github.com/The-poem-of-destiny/workshop/releases"><img src="https://img.shields.io/github/v/tag/The-poem-of-destiny/workshop?label=Release&style=flat-square&color=cfa96e" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/The-poem-of-destiny/workshop?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20R2-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
  <img src="https://img.shields.io/badge/React%20%2B%20Vite-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
</p>

<p>
  <a href="https://workshop.poem-of-destiny.3378469.xyz">线上工坊</a> ·
  <a href="docs/guides/using-workshop.md">使用指南</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a> ·
  <a href="https://github.com/The-poem-of-destiny/workshop/issues">问题反馈</a>
</p>

</div>

---

## 核心特性

| 模块 | 能力一览 |
| --- | --- |
| **浏览与发现** | 多维分类筛选、简约/卡片视图切换、合集与作者主页、编辑/创作者/玩家推荐流、点赞/订阅与私密体验备忘 |
| **创作者与审核** | 冻结版本送审与懒分叉编辑、EJS 静态规则与变量读写审计、人工审核台差异比对、独立版本化分发 |
| **酒馆客户端桥接** | SillyTavern 内嵌连接、多世界书/多实例扫描、预览确认式安装／更新／迁移／卸载、作者/系统 Token 估算对比、异常项人可读诊断与一键修复 |
| **全栈同源架构** | 单一 Cloudflare Worker（Hono + D1 + R2 + Static Assets）同时承载 `/api/v1` API 与 React 前端，无跨源分离部署成本 |

## 仓库结构

```text
workshop/
├─ apps/worker/              # 唯一后端：Hono + D1 + R2 + Static Assets
│  ├─ migrations/            # D1 结构演进（唯一迁移序列）
│  ├─ src/                   # API 与存储层
│  └─ web/                   # 公开站点与作者/审核界面（React + Vite）
├─ apps/tavern-client/       # 酒馆客户端 bundle 与宿主安装桥接
├─ packages/contracts/       # 共享 Zod 契约与类型
├─ packages/domain/          # 分类、内容策略、限额、版本等纯函数
├─ packages/content/         # EJS checker、内容审计与 bundle 产物
├─ tools/                    # workspace/schema 校验、迁移、备份校验与本地 E2E
├─ docs/                     # 教程、操作手册、参考文档、计划与历史归档
└─ .agents/                  # 项目级 Agent 规则、notes、skills 与共享规范
```

源码导航：[`apps/README.md`](apps/README.md)、[`packages/README.md`](packages/README.md)、[`tools/README.md`](tools/README.md)（维护规则见 [`docs/AGENTS.md`](docs/AGENTS.md#directory-readmes)）。

## 快速开始

根目录使用 `pnpm`，Node 版本见 [`.nvmrc`](.nvmrc)（Node 22，最低 `22.12.0`）：

```bash
pnpm install
pnpm exec playwright install chromium   # 本地 E2E 浏览器（可选）
pnpm build                              # 构建 apps/worker/web 静态资源
pnpm dev                                # 启动本地 Worker
pnpm check                              # 全套静态检查、类型、单测、schema、构建与体积预算
pnpm e2e:local                          # 真实 workerd + 本地 D1/R2 + Chromium E2E
```

- **零密钥本地全角色预览**：设置 `PREVIEW_HOST` 后运行 `PREVIEW_HOST=127.0.0.1 pnpm preview:debug`（详见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`.env.example`](.env.example)）。
- **本体前端联调**：按[联调配置](docs/reference/runtime-configuration.md#本体前端联调)将本体开发版接入 Workshop staging。

## 文档导航

- **使用与操作**：[玩家、作者与审核指南](docs/guides/using-workshop.md) · [部署与恢复手册](docs/operations/deployment-safety.md) · [存量与旧站数据迁移](docs/operations/legacy-data-migration.md)
- **技术参考**：[Worker API 参考](docs/reference/worker-api.md) · [API 缓存设计](docs/reference/cache-design.md) · [运行配置](docs/reference/runtime-configuration.md) · [宿主协议](docs/reference/host-protocol.md)
- **协作规范**：[`AGENTS.md`](AGENTS.md) · [`docs/AGENTS.md`](docs/AGENTS.md) · `.agents/notes/` · `.agents/skills/`（机器本地配置放未跟踪的 `AGENTS.local.md`）

<details>
<summary><strong>架构与后端细节</strong></summary>

唯一 Worker 位于 [`apps/worker/src/index.ts`](apps/worker/src/index.ts)，技术栈为 Cloudflare Workers + Hono，数据存储为 D1，文件存储为 R2，静态站点通过 Static Assets 提供：

- **公开读取**：首页、项目列表/详情、合集与作者主页、推荐、站点信息；
- **登录后读取**：发布清单、文件下载；
- **作者**：创建、编辑、上传；资料、封面和正文统一冻结送审，撤回保留历史，不直接改动公开版本；
- **审核**：独立任务层、云检查与人工审核、发布指针切换、成员角色、审计；
- **互动**：点赞、订阅、当前订阅用户的版本公开推荐、按用户/项目/日幂等的下载计数，以及仅本人可见的个人版本体验备忘（`/api/v1/me/state` 仅返回点赞、订阅与推荐状态，个人评分与体验备忘独立由 `/api/v1/me/experience-notes/:id` 管理，接口细节见 [Worker API 参考](docs/reference/worker-api.md#当前用户与互动)）；
- **客户端**：版本化分发、按安装位置扫描多实例，安装／更新／迁移／卸载先预览差异再确认；登记配套脚本的精确版本与下载地址，不代管脚本数据；
- **缓存**：匿名公开投影按分类 TTL 使用 Cache API；私有资格与计数始终实时，获准后的不可变文件字节可在内部复用。环境配置、陈旧与撤回限制见[运行配置](docs/reference/runtime-configuration.md)。

接口以 `/api/v1` 为前缀，共享契约在 `packages/contracts`，领域规则在 `packages/domain`，checker 与内容审计在 `packages/content`。

</details>

<details>
<summary><strong>程序性质量门禁与本地数据库初始化</strong></summary>

门禁脚本串联与精确参数以 [`package.json`](package.json) 为准：

- **Workspace 覆盖与链接校验**（[`tools/check-workspace.mjs`](tools/check-workspace.mjs)）：从 [`pnpm-workspace.yaml`](pnpm-workspace.yaml) 发现全部包，校验每包 `typecheck`/`test`、`tools/` 测试接入以及文档相对链接有效性。
- **架构与数据访问边界**（[`apps/worker/tools/check-architecture.mjs`](apps/worker/tools/check-architecture.mjs) 与 `@workshop/worker` `check:data-boundary`）：校验依赖方向、Web 与 Worker 隔离、`storage` 与 `data` 边界，阻断网关/DO 直接访问 D1/R2。
- **死代码、依赖与循环检测**（[`knip.jsonc`](knip.jsonc)）：`pnpm check:unused` 与 `pnpm check:cycles` 阻断未用文件/导出/依赖与运行时循环引用。
- **静态检查、格式化与复杂度**（[`biome.json`](biome.json)）：`pnpm check` 以 `--error-on-warnings` 运行 Biome，校验认知复杂度、函数与文件行数上限（测试准入见 [test-maintenance](.agents/skills/test-maintenance/SKILL.md)）。
- **前端构建产物预算**（[`tools/check-bundle-size.mjs`](tools/check-bundle-size.mjs)）：汇总 `apps/worker/web/dist/` 中全部 JS/CSS 各自 gzip 体积并校验显式上限。
- **供应链与密钥扫描**（[`pnpm-workspace.yaml`](pnpm-workspace.yaml)、[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：pnpm 配置依赖发布冷静期 `minimumReleaseAge` 与最小构建白名单，CI `secrets` 使用固定版本 Gitleaks 扫描 Git 历史。

仅初始化可丢弃的空本地 D1（不用于升级既有数据库）：

```bash
cd apps/worker
pnpm exec wrangler d1 migrations apply DB --local --config wrangler.jsonc
```

客户端构建与发布脚本在 `apps/tavern-client/package.json`；checker 构建与发布脚本在 `packages/content/package.json`。数据库基线与迁移规则见 [`tools/migrate/README.md`](tools/migrate/README.md)、[迁移手册](docs/operations/legacy-data-migration.md) 与 [部署安全规则](docs/operations/deployment-safety.md#schema-evolution-and-production-cutover)。

</details>

<details>
<summary><strong>部署与恢复流程</strong></summary>

部署由 GitHub Actions 执行；本地使用检查与 dry-run 验证，不把 `wrangler deploy` 当作无副作用的验证命令：

- **CI**：`.github/workflows/ci.yml` 在相关路径 push/PR 时运行 `pnpm check`、`pnpm e2e:local` 与 `secrets`。
- **Staging**：`ci` 在 `main` 成功后，`.github/workflows/deploy-staging.yml` 仅在存在应用变更（或手动触发）时构建、校验远端 D1 schema、部署 staging Worker、发布客户端并执行冒烟验收。
- **Production**：`v*` tag 触发 `.github/workflows/deploy-production.yml`（需人工审批），直接晋升已在 staging 通过验收的同一份构建与客户端 artifact，变更前记录 D1 Time Travel `bookmark` 与恢复信息到 `production-recovery-<attempt>`。
- **备份验证**：长期 SQL 备份的完整性通过 `.github/workflows/verify-production-backup.yml` 手动校验。
- 密钥通过 GitHub Actions secrets 或 `wrangler secret put` 写入，不进入仓库；完整流程与回滚边界见 [`docs/operations/deployment-safety.md`](docs/operations/deployment-safety.md)。

</details>

## 参与贡献

本项目采用 **[MIT License](LICENSE)**，欢迎社区开发者参与共建：

- **贡献指南与本地零密钥启动**：见 [`CONTRIBUTING.md`](CONTRIBUTING.md)（`PREVIEW_HOST=127.0.0.1 pnpm preview:debug` 即可启动带全角色切换的本地调试环境）。
- **领取任务或直接提 PR**：可浏览 [待认领 Issues（`help wanted`）](https://github.com/The-poem-of-destiny/workshop/issues?q=is%3Aopen+label%3A%22help+wanted%22) 留言认领，也欢迎直接提交 PR。
- **报告 Bug / 提建议**：使用仓库内置的 Issue 模板提交；安全漏洞请勿发公开 Issue，详见 [`SECURITY.md`](SECURITY.md)。

## Contributors

感谢所有为命定创意工坊贡献代码、设计与想法的开发者：

<a href="https://github.com/The-poem-of-destiny/workshop/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=The-poem-of-destiny/workshop" alt="Contributors" />
</a>
