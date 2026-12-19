# Web 交互决策示例

先读 [Web 维护规则](../../../../apps/worker/web/AGENTS.md)。能删掉多余步骤就先简化交互。弹窗开关等单一状态可以留在组件。搜索结果、可提交性和按钮禁用条件从当前输入计算，避免用 Effect 复制到另一份状态。

## 按复杂度选择实现

- 组合筛选可参考 [taxonomyFilters](../../../../apps/worker/web/src/features/catalogue/taxonomyFilters.ts) 和[作者列表规则](../../../../apps/worker/web/src/features/projects/projectList.ts)。状态标签和筛选共享判断。
- 多文件选择参考[正则文件规则](../../../../apps/worker/web/src/features/projects/authoring/regexSelection.ts)。筛选后保留原始下标，解析结果通过会话或选择代次检查后再合并。
- 有外部操作的队列可参考 [runBatchQueue](../../../../apps/worker/web/src/features/installed/batchQueue.ts)。把执行与取消交给显式依赖。纯转换只计算下一状态，避免在 reducer 里请求、启动定时器或访问 DOM。
- 用户点击触发写入，订阅、定时器、浏览器事件和生命周期同步可用 Effect，提供清理与过期结果保护。只在当前流程确实需要时引入新 Hook。

## 合集保存与刷新

沿 [CollectionsManager](../../../../apps/worker/web/src/features/projects/CollectionsManager.tsx) 的保存入口追到 [MyProjects](../../../../apps/worker/web/src/features/projects/MyProjects.tsx) 的刷新回调。下表是设计与审查用的预期行为，不能当作当前实现已满足的证明。

| 输入或事件 | 应保持的事实 | 下一步 |
| --- | --- | --- |
| 保存请求仍在进行 | 当前提交只有一个 | 阻止重复提交 |
| 写入明确失败 | 用户输入仍在 | 展示原因，允许修正 |
| 版本冲突 | 本地输入与最新版本可区分 | 取得最新版本后由用户确认 |
| 写入成功，列表仍在加载 | 编辑已经完成 | 清除未保存提示，防止编辑陈旧条目 |
| 写入成功，列表刷新失败 | 已保存，当前列表可能过期 | 提示只重试读取，避免重放写入 |
| 切换账号或旧请求迟到 | 旧响应不能覆盖新会话或较新结果 | 丢弃旧结果，包括其错误和结束回调 |

如果同一刷新函数还用于初次加载，需要明确哪些子请求允许部分失败。用户刚修改的资源应能单独报告刷新失败。把请求代次与会话标识放在异步边界，保持视图只消费当前可见状态。

复核时从失败分支反推用户能看到的提示、仍可操作的按钮和重试产生的网络请求。尤其要区分请求超时且写入结果未知与服务端明确拒绝。

批量操作中，页面各自管理目标选择，共享[任务状态](../../../../apps/worker/web/src/features/installed/batchTask.ts)。停止只发送取消信号，收到队列回执后才能判断哪些写入已完成或仍需核对。
