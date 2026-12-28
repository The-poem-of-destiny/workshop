# Web 交互决策示例

先读 [Web 维护规则](../../../../apps/worker/web/AGENTS.md)。能删掉多余步骤就先简化交互。弹窗开关等单一状态可以留在组件。搜索结果、可提交性和按钮禁用条件从当前输入计算，避免用 Effect 复制到另一份状态。

## 按复杂度选择实现

- 组合筛选可参考 [taxonomyFilters](../../../../apps/worker/web/src/features/catalogue/taxonomyFilters.ts) 和[作者列表规则](../../../../apps/worker/web/src/features/projects/projectList.ts)。状态标签和筛选共享判断。
- 多文件选择参考[正则文件规则](../../../../apps/worker/web/src/features/projects/authoring/regexSelection.ts)。筛选后保留原始下标，解析结果通过会话或选择代次检查后再合并。
- 有外部操作的队列可参考 [runBatchQueue](../../../../apps/worker/web/src/features/installed/batchQueue.ts)。把执行与取消交给显式依赖。纯转换只计算下一状态，避免在 reducer 里请求、启动定时器或访问 DOM。
- 用户点击触发写入，订阅、定时器、浏览器事件和生命周期同步可用 Effect，提供清理与过期结果保护。只在当前流程确实需要时引入新 Hook。

## 合集保存与刷新

沿 [useCollectionManager](../../../../apps/worker/web/src/features/collections/useCollectionManager.ts) 的 `saveCollection`，经 [MyProjects](../../../../apps/worker/web/src/features/projects/MyProjects.tsx) 的 `onReload` 追到 [useProjectList](../../../../apps/worker/web/src/features/projects/useProjectList.ts) 的 `refresh`。下表是设计与审查用的预期行为，不能当作当前实现已满足的证明。

| 输入或事件 | 应保持的事实 | 下一步 |
| --- | --- | --- |
| 保存请求仍在进行 | 当前提交只有一个 | 阻止重复提交 |
| 写入明确失败 | 用户输入仍在 | 展示原因，允许修正 |
| 版本冲突 | 本地输入与最新版本可区分 | 取得最新版本后由用户确认 |
| 写入成功，列表仍在加载 | 编辑已经完成 | 清除未保存提示，防止编辑陈旧条目 |
| 写入成功，列表刷新失败 | 已保存，当前列表可能过期 | 提示只重试读取，避免重放写入 |
| 旧读取迟到 | 旧响应不能覆盖新会话或较新结果 | 忽略旧读取的结果、错误和结束回调 |

如果同一刷新函数还用于初次加载，需要明确哪些子请求允许部分失败。用户刚修改的资源应能单独报告刷新失败。把请求代次与会话标识放在异步边界，保持视图只消费当前可见状态。

## 迟到的写入和回执

沿一次真实操作分别追踪写入、界面和后续动作。请求发出后试着切页、换账号或重开同一作品，检查最终数据、页面提示、可用操作和重试发出的请求。

- **写入是否完成？** 区分确定失败、结果未知和已完成。比如[批量操作](../../../../apps/worker/web/src/features/installed/batchTask.ts)发出取消信号后，还要等队列报告哪些项已写入、哪些待核对、哪些未执行。
- **谁能接收结果？** [封面回执](../../../../apps/worker/web/src/features/projects/authoring/useCoverWrites.ts)由工作区按项目核对，已关闭的编辑器不能再改新输入。[宿主操作](../../../../apps/worker/web/src/features/installed/useHostMutations.ts)在同一连接下确认的实际变更可更新扫描结果。账号变化时，原会话的私有数据、提示和操作授权都要隔离。
- **核对后可以继续写吗？** 看[草稿回执](../../../../apps/worker/web/src/features/projects/authoring/draftWrite.ts)。多个资源共用版本号时，核对一个字段要比较写入前后的实际内容。若内容原本就相同，另一个窗口也可能导致版本增加。没有证据时保留输入、停止后续写入，避免误覆盖或送审。
