# 可复现的验证路径

先读 [test-maintenance](../../test-maintenance/SKILL.md) 决定验证成本与长期用例取舍。命令在仓库根目录执行，以 [根脚本](../../../../package.json) 和 [Worker 脚本](../../../../apps/worker/package.json) 为准。

| 改动风险 | 优先验证 |
| --- | --- |
| 纯规则或状态转换 | Web 状态先跑 `pnpm test:fast`。按 [Worker 验证说明](../../../../apps/worker/README.md#verification) 选择 Node 或 Cloudflare 用例 |
| Web 与 Worker 类型 | `pnpm --filter @workshop/worker typecheck` |
| 包依赖、Web 隔离、存储方向 | `pnpm check:architecture` 的[规则](../../../../apps/worker/tools/check-architecture.mjs)检查直接依赖。需要综合静态检查时用 `pnpm check:static`。回执与运行时授权另做行为验证 |
| Worker 查询、约束或迁移 | 通过现有本地 D1 测试走真实查询路径。涉及表结构时运行 `pnpm check:schema` |
| 页面与 API 联动 | `pnpm e2e:local`，优先通过角色、可访问名称与可观察结果核对流程。宿主模拟无法证明真实 SillyTavern 行为 |

已有 [Worker 测试配置](../../../../apps/worker/vitest.config.ts) 会启动 Cloudflare 环境。过滤测试文件只缩小执行范围，报告耗时时区分环境启动和纯逻辑执行。跨环境比较性能时使用同一批用例，单独报告命令总耗时。

提交 PR 前遵循[根目录验证要求](../../../../AGENTS.md)。保留检查与断言的有效性，不能为通过检查而跳过失败用例、放宽边界或针对测试输入硬编码。报告实际命令、结果和未覆盖的运行时。
