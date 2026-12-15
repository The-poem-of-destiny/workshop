# 参与贡献（Contributing Guide）

欢迎参与「命定创意工坊」的开发与改进！本项目采用 **MIT 协议**，无需 Cloudflare 账号或 Discord 密钥即可在本地完整运行与验证。

## 1. 5 分钟本地启动（零密钥）

需要 Node.js（版本见 `.nvmrc`）与 `pnpm`：

```bash
pnpm install
PREVIEW_HOST=127.0.0.1 pnpm preview:debug
```

`pnpm preview:debug` 会启动本地 Worker + React Web 界面并预置测试数据（必须显式提供 `PREVIEW_HOST`，也可写入本地 `.env`，参见 `.env.example`），内置**游客 / 成员 / 作者 / 审核员 / 管理员**角色切换，无需配置任何外部密钥或真实数据库。

## 1.5 完整参与方式（4 步）

1. **找任务并认领**：前往 [待认领 Issues（`help wanted`）](https://github.com/The-poem-of-destiny/workshop/issues?q=is%3Aopen+label%3A%22help+wanted%22) 选择一个任务，在评论区留言「我来认领」（如有方案设想可顺便简述）；维护者确认后会加上 `in-progress` 标签避免撞车。
2. **Fork 并在本地验证**：Fork 仓库到自己账号下，切出功能分支，用 `PREVIEW_HOST=127.0.0.1 pnpm preview:debug` 本地调试。
3. **跑通质量门禁**：提交前在本地跑完 `pnpm check`（涉及页面交互改动建议再跑 `pnpm e2e:local`）。
4. **提 PR 并关联 Issue**：向主仓库提 Pull Request，在描述中写上 `Closes #<Issue编号>` 与验证结果（UI 改动附前后截图）。CI 全绿并经审阅后通过 Merge Queue 合并。

## 2. 目录分工

| 目录 | 负责内容 |
| --- | --- |
| `apps/worker/web/` | 公开站点、作者工作台、审核台与管理后台（React + Vite） |
| `apps/worker/src/` | Cloudflare Worker API、D1 存储层、R2 资产读写与缓存 |
| `apps/tavern-client/` | SillyTavern 内嵌客户端脚本（扫描、预览、安装/更新/卸载） |
| `packages/contracts/` | 前后端共享 Zod 契约与类型 |
| `packages/domain/` | 分类、限额、Token 估算、世界书规范化等纯函数规则 |
| `packages/content/` | EJS checker 与内容审计 |
| `tools/` | 静态检查、Schema 校验、数据迁移与本地 E2E |

> 涉及数据库结构（`apps/worker/migrations/`）、部署工作流（`.github/workflows/`）或客户端发布脚本的改动，请先开 Issue 讨论方案，避免与线上状态冲突。

## 3. 如何挑选任务

- 前往 GitHub Issues 查看带 **`help wanted`** 或 **`good first issue`** 标签的任务。
- 在 AI 辅助开发时代，一个适合外部贡献的 Issue 不一定“只改三行”，而是具备三个特征：**验收标准明确、影响范围独立（不牵扯敏感基础设施/迁移）、可在本地 `pnpm preview:debug` 与 `pnpm check` 下完整自测**。
- 动手前请在对应 Issue 下留言认领，避免多人重复劳动。

## 4. 提 PR 流程与质量门禁

1. 从最新 `main` 切出短生命周期分支（`fix/*`、`feature/*`、`chore/*`），不要直接向 `main` 提交。
2. 迭代过程中可用 `pnpm check:static` 快速检查；提 PR 前请跑完完整门禁：
   ```bash
   pnpm check
   ```
   若改动涉及页面交互或端到端流程，建议本地再跑一次 `pnpm e2e:local`（CI `e2e` 也会自动跑全量测试）。
3. 填写 PR 模板，写清**改了什么、为什么改、跑过哪些验证命令**。
4. 仓库启用了 GitHub Merge Queue，通过 `check`、`e2e`、`secrets` 并经审阅后由维护者推进队列合并。

## 5. 关于 AI 辅助贡献

欢迎使用 AI 编程工具参与开发（仓库根目录的 [`AGENTS.md`](AGENTS.md) 提供了完整的工程边界与约束）。请确保你**理解自己提交的每一处改动**、亲自验证过交互与测试结果，避免提交未经验证或范围发散的大块生成代码。

## 6. 行为与文案约定

- 所有面向玩家与创作者的界面文案使用**自然易懂的日常中文**，避免在 UI 中暴露内部字段名或实现术语。
- 发现安全漏洞请勿在公开 Issue 披露，请查看 [`SECURITY.md`](SECURITY.md)。
