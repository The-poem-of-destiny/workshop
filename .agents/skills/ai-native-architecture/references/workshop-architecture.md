# 从一次操作定位代码

路径从仓库根目录起算。先选一条路径，按实际调用关系确认，示例文件只提供定位线索。

## 共享规则与契约

- [共享包导航](../../../../packages/README.md)列出包的职责。对多个运行时需要一致的内容准入规则，先看 [project-content.ts](../../../../packages/domain/src/project-content.ts)。只依赖输入值的规则留在领域层，数据库、React、宿主和环境变量留在外层。
- 交换的数据形状在 `packages/contracts`，内容分析与检查器在 `packages/content`。仅供一个页面使用的显示状态留在该功能。避免为共享一个小函数扩大包的依赖范围。
- 例如新增一个安装结果字段，先查 [install.ts](../../../../packages/contracts/src/install.ts) 的定义与所有消费者，再决定旧客户端缺失字段时的行为。区分缺失、未知和明确否定。

## Worker 请求

从 [Worker 导航](../../../../apps/worker/README.md) 找到路由。用 HTTP 方法与路径定位注册点，沿 handler 追到数据服务、缓存和存储。简单查询复用既有链路，避免为单个接口增设一组空转接口或在路由直接访问存储。

涉及写入时逐项核对调用者身份、资源归属、维护状态、预期版本和完成后的缓存可见性。把“能否修改”与“怎样原子地提交”分别放到规则和持久化边界。数据库最终写入仍需执行并发约束。

## Web 与 Tavern

从 [应用导航](../../../../apps/README.md) 选择运行时。Web 通过 [API 入口](../../../../apps/worker/web/src/api.ts) 访问 Worker，遵守 contracts 仅类型导入的约束。使用轻量边界校验处理不可信数据，评估新增运行时代码对包体积的影响。

安装操作从 [Web 桥接](../../../../apps/worker/web/src/lib/install-bridge.ts) 跟踪到 [Tavern 入口](../../../../apps/tavern-client/src/index.ts)。核对消息来源、类型、请求关联和响应形状。确认请求发出后断连时，先核对宿主实际状态再决定是否重试，防止重复安装。
