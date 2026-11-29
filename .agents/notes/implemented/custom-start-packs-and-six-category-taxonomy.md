# 自定义开局设定包（`destiny-start-content`）与六主分类（`开局设定`）受控槽位架构

- Status: implemented
- 确认日期：2026-11-29
- 决策负责人：项目所有者；实现负责人：当前维护者。
- 关联文档与代码归属：
  - 领域契约与标准化：[`packages/domain/src/start-pack.ts`](../../../packages/domain/src/start-pack.ts)、[`packages/domain/src/taxonomy.ts`](../../../packages/domain/src/taxonomy.ts)、[`packages/domain/src/project-content.ts`](../../../packages/domain/src/project-content.ts)
  - 安全检查与外链收集：[`packages/content/src/ejs-checker/`](../../../packages/content/src/ejs-checker/)、[`packages/content/src/external-links/`](../../../packages/content/src/external-links/)
  - 宿主受控槽位引擎：[`apps/tavern-client/src/pack-host.ts`](../../../apps/tavern-client/src/pack-host.ts)、[`apps/tavern-client/src/install-discovery.ts`](../../../apps/tavern-client/src/install-discovery.ts)、[`apps/tavern-client/src/install-preview.ts`](../../../apps/tavern-client/src/install-preview.ts)、[`apps/tavern-client/src/installation.ts`](../../../apps/tavern-client/src/installation.ts)
  - 参考文档：[`docs/reference/worker-api.md`](../../../docs/reference/worker-api.md)、[`docs/reference/host-protocol.md`](../../../docs/reference/host-protocol.md)、[`docs/guides/using-workshop.md`](../../../docs/guides/using-workshop.md)
  - 局部演进：将 [社区低调入口、政策问答准入、合集体系与界面体验精修](community-access-collections-and-ux-refinement.md) 中的五主分类扩充为六主分类（新增独立第 6 类 `开局设定`，并将预设词 `开局剧本` 从 `事件形式` 移入 `开局要素`）。

---

## 背景与问题

角色卡仓库（`Destined-Poem-Card` PR #32）引入了自定义开局系统：支持导出/导入结构化的 `ContentPack`（`format: "destiny-start-content"`, `schemaVersion: 1`，含 `openings` 开局剧本与 `contents` 初始装备、物品、资产、技能、伙伴），并在酒馆角色变量 `dp_content`（`{ user: PersonalContent | null, external: Record<string, ContentPack> }`）中持久化。

工坊需要支持创作者上传、预览、审核与分发此类自定义开局包，并支持玩家在 SillyTavern 内一键安装、更新与卸载，同时解决以下核心架构与安全边界问题：

1. **禁止开放任意角色/聊天变量写入**：若工坊客户端提供通用变量写入通道，模组即可篡改核心游戏脚本状态或越权污染其他系统变量；同时未来地图/地理等模块可能以同类受控 JSON 包扩展。
2. **分类语义清晰**：开局包并非世界中的随机剧情事件，留在「内容扩展 · 事件形式」会造成认知混淆。
3. **`[工坊]` 标签可见性与游戏内变量纯净性兼顾**：创作者上传预览、服务端保存及玩家详情预览都应直观看到 `[工坊]` 标签，但不能篡改包内具体装备/物品/开局剧本的 `name`（以免污染 MVU `stat_data` 键名与 AI 正文叙事），且不能向 `ContentPack` 根对象注入角色卡校验器禁止的额外字段。

---

## 决策

1. **受控类型槽位引擎（Managed Pack Slot，不开放任意变量写入）**：
   - 在 `@workshop/domain` 定义白名单槽位描述符 `PACK_SLOTS`，当前仅开放 `start` 槽位，固定映射到当前角色变量 `dp_content.external["cw:<projectId>"]`；未来同类扩展（如地理包）通过新增受控槽位接入同一套引擎，无需重新设计宿主协议。
   - `apps/tavern-client/src/pack-host.ts` 仅允许读写 `PACK_SLOTS` 白名单容器中的 `cw:<projectId>` 键，严格保留 `dp_content.user` 与非 `cw:` 外部包，并通过 JSON 归一化兼容 TavernHelper 跨窗口 `Object.prototype`。
   - 若玩家曾通过角色卡界面手动导入带 `cw:<projectId>` 的工坊下载包（无脚本侧 `cw_install_instances` 基线），客户端扫描将其识别为 `state: "baselineUnknown"`，支持直接通过工坊更新纳管或卸载；若 `dp_content` 结构损坏或 `cw:` 键与包内 `id` 不一致，则标记当前角色身份存疑并阻断角色级写入。
2. **独立第 6 主分类 `开局设定` 与 `开局要素` 预设标签组**：
   - `PROJECT_TYPES` 扩展为 `["系统核心", "角色", "内容扩展", "规则扩展", "体验优化", "开局设定"]`；`开局设定` 允许作为 `includedTypes`（“兼有类型”），便于带专属开局的角色或大型扩展复合标注。
   - 将 `开局剧本` 从 `内容扩展` 的 `事件形式` 移出，新建归属 `["开局设定"]` 的 `开局要素` 标签组：`["开局剧本", "初始伙伴", "初始装备与道具", "初始资产", "初始技能", "角色出身"]`。
   - 六种主分类均允许上传 `worldbook`、`regex`、`start` 的任意非空组合。
3. **上传预览与持久化时统一规范化（`cw:<projectId>` + `[工坊] <包名>`）**：
   - 与世界书条目命名策略保持一致：作者在本地选择开局包时预览即展示规范化结果，服务端 `PUT /files/start` 落盘时持久化规范化后的 JSON（宿主安装时再次幂等校验规范化）。
   - 仅规范化外层 `pack.id = "cw:" + projectId` 与幂等前缀 `pack.name = "[工坊] " + cleanName`；保持包内 `openings[*].name` 与 `contents[*].content.data.name` 原样不变。
   - 作者上传预览、玩家作品详情页「开局设定」预览及审核台差异对比统一以 `[工坊] <包名> · 开局：<名称>` / `[工坊] <包名> · <类型>：<名称>` 呈现，并在行为配置面板展示所属 `[工坊]` 设定包、归属分类、品质/等级与开局绑定摘要。
4. **服务端严格结构校验与外链/HTML/EJS 安全审计**：
   - `@workshop/domain` 实现与角色卡 PR #32 一致的 `parseStartContentPack` 严格字段白名单与点数/重复项校验（顶层 `equipment`/`item`/`skill` 要求非空 `effect`，伙伴内嵌 `equip`/`skills` 允许 `effect: {}`），上限 2000 项。
   - `@workshop/content` 对开局设定执行完整结构文本行级审计与外链白名单收集：纯文本安全开局包自动发布（`routeGate: "pass"`）；嵌入任何 `<% ... %>` EJS 模板代码或可执行 `<script>` / 事件属性 / `javascript:` 链接均在本地提交前检查与服务端门禁同时阻断自动发布（`L7` + `M1-M4` 转人工复核），审核台原文面板与检查报告行号逐行对齐。
   - 客户端版本号升级为 `0.3.0`，前端安装桥对未携带 `startCount` 的旧版 `0.2.0` 客户端实例扫描数据保持握手兼容，确保旧客户端清晰展示版本升级提示而非握手超时。

---

## 考虑过的替代方案

- **开放通用角色卡变量路径写入（如允许模组声明写入任意变量键）**：安全性不可接受，且难以在卸载/更新时精确隔离玩家个人数据与其他模组数据，已明确否决。
- **把开局包塞进世界书特殊注释条目中传输**：破坏角色卡原生 `dp_content.external` 读写链路，且无法在工坊提供结构化的开局剧本/装备/伙伴预览与单条目删除，已否决。
- **仅在玩家下载/安装时才动态改写 `[工坊]` 前缀，服务端保留原始 `id`/`name`**：会导致服务端存储与作者预览、玩家在线预览不一致，且玩家若通过 `/downloads` 下载原始文件手动导入角色卡将丢失 `cw:<projectId>` 归属键，无法被工坊客户端识别纳管；因此采用上传保存即规范化 + 客户端安装幂等兜底。

---

## 影响与风险

- **D1 基线变更**：`apps/worker/migrations/0001_initial.sql` 新增 `assets.kind = 'start'`、`project_versions.start_count` 及 `project_type = '开局设定'` 约束与触发器。对已初始化的 `staging` / `production` 数据库，不得直接重放 `0001_initial.sql`，须在部署切流时遵循 [`docs/operations/deployment-safety.md`](../../../docs/operations/deployment-safety.md) 进行候选库迁移或受控增量变更。
- **同角色单实例约束**：由于 `dp_content.external` 以 `cw:<projectId>` 为键，同一角色下同一项目的 `start` 设定包最多存在一份；客户端 `preparePlan` 已显式拦截同一角色下的重复新建安装并引导直接更新现有实例。

---

## 验证要求

1. `@workshop/domain` 单测覆盖 `parseStartContentPack`、`normalizeStartContentPack`（幂等 `[工坊]` 与 `cw:<projectId>`）、跨类型误传拦截与单条目移除。
2. `@workshop/content` 构建产物与单测覆盖 `start.json` 的安全门禁（纯文本放行、外链/脚本标签阻断）。
3. `@workshop/tavern-client` 单测覆盖 `pack-host.ts` 跨窗口 `Object.prototype` 兼容、`dp_content.user` 与第三方包隔离、本地修改检测、手动导入 `cw:` 包更新纳管及损坏 `dp_content` 阻断。
4. `tools/migrate/test-*.py` 全套离线迁移与分类校验测试通过。
5. 根目录 `pnpm check` 与真实 `workerd` + Chromium 的 `pnpm e2e:local`（含浏览器端创建 `开局设定` 项目、预览 `[工坊]` 标签、上传自动发布、详情页在线翻阅开局设定与下载核验）全部通过。
