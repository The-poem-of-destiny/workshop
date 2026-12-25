---
name: pr-delivery
description: >-
  Use for routine single-PR or small-batch feature, bugfix, and PR-remediation
  delivery in workshop. Owns PR workflow details: worktree setup, option
  alignment, flash implementation, UI screenshot evidence, stronger-model
  independent review, diff bloat auditing, and merge-queue handoff.
---

# PR 标准交付与独立审阅流程

本 skill 是日常单 PR / 小批 PR 交付细则（含 UI 截图证据、独立审阅、Diff 体检与 merge queue 交接）的唯一权威文档，替代每次口述 subagent 调度与审阅要求。大型多切片重写仍由 [autonomous-refactor](../autonomous-refactor/SKILL.md) 负责。

## 1. 范围与方案对齐

1. 核对当前任务是否与仓库内打开的 PR 存在重叠边界（`gh pr list --state open`），避免多会话并行撞车。
2. 将相关的代码、测试、配置与文档合入同一个 PR；纯文档、注释或小配置改动默认并入下次业务变更，不单独开 PR（用户明确要求时除外）。
3. 若存在产品或架构取舍（含新增拦截规则、兼容层、跨边界状态或预计净增 >150 行代码），先给 **≤2 个方案**（核心代价 + 推荐项），等用户拍板后再写代码；真正的无取舍小修可直接推进。
4. 从最新 `origin/main` 建独立任务 worktree（`worktrees/<task>/`），按仓库 [AGENTS.md](../../../AGENTS.md) 校验本地 Git 身份与边界。

完成条件：无未解决的 PR 边界冲突、取舍已获确认、独立任务 worktree 已就绪。

## 2. 分层执行与本地验证

1. 将明确、边界清晰的实现或批量截图任务派给 `flash` 子代理在任务 worktree 内执行；需要架构判断或复杂排障的环节留在主模型。
2. 派发前向子代理明确：允许修改范围、必读的目录 `README.md`、以及相关 skill（架构变更必读 [ai-native-architecture](../ai-native-architecture/SKILL.md)，测试变更必读 [test-maintenance](../test-maintenance/SKILL.md)）。
3. 开 PR 前必须运行本地门禁：
   - 必跑 `pnpm check`；
   - 触及 `tools/migrate/`、`apps/worker/migrations/` 或 `packages/domain/` 时必跑 `pnpm check:migrate`（CI 也会在改动这些路径时自动触发）；
   - 本地 `pnpm e2e:local` 为可选（可用 `--only <suite>` 定向调试或 `--concurrency <N>` 分片运行）；CI `e2e` 始终作为 PR 必需检查全量运行。
4. **前端 UI 截图证据（改动 `apps/worker/web/` 时必做）**：
   - 在 PR 描述中附带受影响的桌面端与移动端状态截图，截图须避开 toast 等浮层遮挡。
   - 已有视图的每个状态与视口：将改前（左）与改后（右）合并为一张带标注的对比图并直接嵌入 PR 描述；全新视图直接附结果图。
   - 在 CLI / 自动化流程无法网页拖拽上传时，将截图存入唯一孤儿分支 `evidence` 的 `pr-<number>/` 目录下——**禁止**创建按 PR 命名的 `evidence/*` 分支。

完成条件：实现已提交至任务分支，适用本地门禁全绿，涉及 UI 改动时已备齐合规截图证据。

## 3. 强模型独立审阅与 Diff 体检

1. 派一个**非 `flash`（`inherit` / `pro`）独立 subagent** 审阅真实 `git diff origin/main...HEAD`，不要只信任实现者自报。
2. 审阅者必须逐项核对：
   - **架构边界**：对照 [ai-native-architecture](../ai-native-architecture/SKILL.md)，检查是否引入碎片补丁、重复状态或不必要的微文件。
   - **测试水分**：对照 [test-maintenance](../test-maintenance/SKILL.md)，检查新增测试是否锁定实现细节或重复覆盖已有纯规则。
   - **Diff 净增量**：检查 `git diff --stat`。若净增超过 150 行或与任务复杂度不成比例，逐文件说明构成并删减水分。
3. 发现阻断问题则回到实现分支修正并复核，直到独立审阅零阻断。

完成条件：强模型独立审阅通过，且无未解释的 diff 膨胀或水分测试。

## 4. PR 收尾、入队与清理

1. 创建或更新 PR 描述（写明根因、方案、验证命令与结果、UI 截图链接），移除 `WIP` / Draft 状态。
2. 逐条处理并 **resolve** 所有已修复的 review conversation。
3. 获得用户明确授权后，将已审阅的 PR head 排入 [protected main queue](../../../docs/operations/deployment-safety.md#main-merge-queue)（包括 Dependabot）——**严禁绕过队列或退回直接合并**：
   - 彼此独立的 PR 可直接排队堆叠，无需等待前一个合完或重新 rebase 到 `main`。
   - 对于已审阅、head 已冻结、独立的单人 PR，可启用 GitHub `Merge when ready`（锁定 `expectedHeadOid`）；若需再推新提交必须先关闭；Dependabot、多人共写或有顺序依赖的 PR 保持关闭。
   - 主对话仍有待议事项时，将等待 CI 与入队收尾交给后台子代理跟踪，不阻塞主对话。
4. 合并后删除任务分支（并按需清理任务 worktree）。
5. 按低认知负担格式汇报：分支、commit SHA、PR 链接、净增行数、实测命令与未覆盖项。

完成条件：PR 描述完整、conversation 已 resolve、已通过 merge queue 推进或合入、队列状态与实测证据已如实汇报。
