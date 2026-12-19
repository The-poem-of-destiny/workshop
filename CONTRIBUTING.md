# 参与贡献（Contributing Guide）

欢迎参与「命定创意工坊」的开发与改进！本项目采用 **MIT 协议**，无需 Cloudflare 账号或 Discord 密钥即可在本地完整运行与验证。

## 1. 本地启动（零密钥）

需要 Node.js（版本见 `.nvmrc`）与 `pnpm`：

```bash
pnpm install
PREVIEW_HOST=127.0.0.1 pnpm preview:debug
```

`pnpm preview:debug` 会启动本地 Worker + React Web 界面并预置测试数据（必须显式提供 `PREVIEW_HOST`，也可写入本地 `.env`，参见 `.env.example`），内置**游客 / 成员 / 作者 / 审核员 / 管理员**角色切换，无需任何外部密钥或真实数据库。

## 2. 找事做 & 认领

- 可以直接去 [GitHub Issues（`help wanted`）](https://github.com/The-poem-of-destiny/workshop/issues?q=is%3Aopen+label%3A%22help+wanted%22) 挑一个感兴趣的任务，在下面留言说一声避免撞车。
- 也欢迎直接提交你想做的随机 PR——只要你不介意维护者可能会按项目方向做取舍或拒绝；改动较大的话建议先开个 Issue 聊两句，免得白做。

## 3. 目录分工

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

## 4. 提 PR 与质量门禁

1. Fork 仓库并从最新 `main` 切出分支（`fix/*`、`feature/*`、`chore/*`），不要直接向 `main` 提交。
2. 改动 Web 纯逻辑时先运行 `pnpm test:fast`，用例命名和环境选择见 [Worker 测试说明](apps/worker/README.md#verification)。迭代过程中可用 `pnpm check:static` 快速检查；提 PR 前请跑完完整门禁：
   ```bash
   pnpm check
   ```
   涉及页面交互的改动建议再跑一次 `pnpm e2e:local`（CI `e2e` 也会自动跑全量测试）。
3. 提 PR 时写清**改了什么、为什么改、跑过哪些验证命令**（关联 Issue 可写 `Closes #<编号>`）。
4. **前端界面改动必须附截图**：凡涉及前端界面、样式或可见交互的 PR，必须在 PR 描述中附上实际渲染截图（修改已有界面时请附**改前 / 改后**对比，覆盖受影响的桌面端或移动端关键状态）。
5. 仓库启用了 GitHub Merge Queue，通过 `check`、`e2e`、`secrets` 并经审阅后合并。

## 5. 其他约定

- 欢迎使用 AI 编程工具辅助开发（工程约束见 [`AGENTS.md`](AGENTS.md)），但请确保理解自己的改动并跑过验证。
- 面向玩家与创作者的界面文案使用**自然易懂的日常中文**，不要在 UI 中暴露内部字段名或实现术语。
- 发现安全漏洞请勿在公开 Issue 披露，详见 [`SECURITY.md`](SECURITY.md)。
