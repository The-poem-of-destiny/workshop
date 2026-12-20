# 真实酒馆宿主与边缘联调沉淀：世界书落盘、频道垫片、边缘 CSP 与隔离验证

- Status: implemented
- 确认日期：2026-12-02（随 `fix/tavern-worldbook-flush-and-compat` 分支落地）
- 决策负责人：项目所有者；实现与维护负责人：Tavern Client 与 Worker 维护者。
- 关联代码与文档：
  - [`worldbook-host.ts`](../../../apps/tavern-client/src/worldbook-host.ts) — 世界书写入后立即落盘适配器
  - `character-variables-host.ts`（已退役） — 角色变量与脚本变量串行直写落盘适配器
  - [`index.ts`](../../../apps/tavern-client/src/index.ts) — 酒馆客户端宿主桥接入口
  - [`lib.ts`](../../../apps/tavern-client/src/lib.ts) — 客户端运行时频道与来源推断
  - [`install-preview.ts`](../../../apps/tavern-client/src/install-preview.ts) / [`installation.ts`](../../../apps/tavern-client/src/installation.ts) — 旧版角色正则禁用清单清理
  - [`app.ts`](../../../apps/worker/src/app.ts) — 旧导入路径垫片频道路由

---

> 本文记录当时的实现。决策 2 已停用，整卡保存可能重置提示词。现由 [opening-host.ts](../../../apps/tavern-client/src/opening-host.ts) 局部保存开局，[origin-settings.ts](../../../apps/tavern-client/src/origin-settings.ts) 处理账号设置，见[设置回归测试](../../../apps/tavern-client/test/origin-settings.test.mjs)。

## 背景与问题

本地单测与 `workerd` E2E 使用内存桩与本地运行时，无法暴露真实 SillyTavern + JS-Slash-Runner（TavernHelper）宿主以及真实 Cloudflare 边缘环境中的五类隐蔽故障：

1. **跨世界书连续写入静默丢数**：TavernHelper 的 `updateWorldbookWith` 内部调用 SillyTavern `saveWorldInfo(name, data)`（默认 `immediately = false`），后者在所有世界书之间共享**单一全局防抖定时器**（约 2 秒）。在内存缓存更新后立即返回，未等待 `POST /api/worldinfo/edit` 完成。当旧版转换、跨书迁移或连续卸载在短时间内依次写入多本世界书时，后一本写入会取消前一本的防抖定时器，导致重载后前一本世界书的改动静默丢失。
2. **边缘自动注入脚本与 CSP 冲突**：Cloudflare 边缘可能向 HTML 响应自动注入第三方脚本（如 Cloudflare Web Analytics beacon）。本地 `workerd` 不会触发边缘注入，若仅靠本地测试，生产/预发环境可能出现静默 CSP 报错或被拦截行为。
3. **脚本 URL 路径与频道推断耦合**：`apps/tavern-client/src/lib.ts` 通过当前加载脚本 URL 的 `/client/(staging|stable)/index.js` 路径推断运行时 `channel` 与 `defaultOrigin`。若旧路径垫片（如 `/test-dist/CreativeWorkshop/index.js`）或重定向硬编码 `/client/stable/index.js`，在 `staging` 上不仅可能 404，还会导致客户端错误回退为 `stable` 频道。
4. **宿主页加载器与隔离实测缺口**：直接复用开发者的真实 SillyTavern 数据目录存在污染风险，且仅测工坊自带静态入口容易漏掉角色卡内固定 CDN 加载器脚本的真实行为。
5. **角色变量与脚本变量未等待落盘导致撕裂写（torn write）**：TavernHelper 的 `updateVariablesWith` 在 `{ type: "character" }`（如 `dp_content`）与 `{ type: "script" }`（如 `cw_install_instances`）场景下仅同步修改 Pinia/Vue ref 并立即返回，真正的 `POST /api/characters/edit` 落盘由 `src/store/settings/character.ts` 中未 `await` 的 Vue deep watcher 异步触发。安装/卸载开局设定连续执行 `persistPending` → `updatePack` → `persistComplete` 时，多个未等待的编辑请求在后台竞态，0ms 刷新页面即出现 `dp_content` 缺失、`cw_install_instances` 停留在 `pending: true` 或卸载残留幽灵记录。此外，SillyTavern 内置 `writeExtensionField` 走 `/api/characters/merge-attributes`（服务端 `deepMerge` 不会删除旧键），不能直接用于含删除语义的 `tavern_helper` 整包落盘。

---

## 决策

1. **每次世界书写入后显式立即落盘**：在 [`worldbook-host.ts`](../../../apps/tavern-client/src/worldbook-host.ts) 中包装 `updateWorldbookWith`，每次写入完成后通过 `SillyTavern.getContext()` 读取刚写入缓存的世界书数据并调用 `saveWorldInfo(name, data, true)`，取消全局防抖并等待 `POST /api/worldinfo/edit` 完成；宿主上下文缺少该接口时安全降级跳过。
2. **角色变量与脚本变量通过 `replaceCharacter` 串行整包落盘**：在 `character-variables-host.ts`（已退役） 中通过内存队列串行化角色卡 `tavern_helper` 写入，优先使用 TavernHelper 原生 `getCharacter("current")` + `replaceCharacter("current", { extensions: { tavern_helper } }, { render: "none" })` 直接等待 `POST /api/characters/edit`、`getOneCharacter` 与 `store.forceReload()`（后者在 `ignoreUpdates` 内刷新内存 store，不触发后台未等待的 Vue watcher，且整包替换能正确删除卸载键）。读取最新内存变量合并写入以避免覆盖其他脚本尚未落盘的修改；非角色脚本或缺少该接口的宿主/单测环境自动回退 `updateVariablesWith`。
3. **旧路径垫片按环境来源匹配频道**：[`app.ts`](../../../apps/worker/src/app.ts) 中 `GET /test-dist/CreativeWorkshop/index.js` 根据 `PUBLIC_ORIGIN`（缺省为请求来源）解析 `staging` / `stable` 频道并指向对应 `${origin}/client/${channel}/index.js`，保证垫片转发与客户端频道/来源推断一致。
4. **边缘发布后必须做真实边缘 CSP 与脚本加载核验**：对 `staging` 或生产环境的改动，除本地 `workerd` 外，需在真实边缘域名上检查响应头 CSP、控制台报错及是否存在边缘自动注入脚本冲突。
5. **使用独立 `--dataRoot` 跑真实 SillyTavern + TavernHelper 集成验证**：在临时目录启动隔离 SillyTavern 实例（`--dataRoot <tmp>`），在切流前使用真实浏览器加载角色卡内固定 CDN 加载器脚本，验证无人工等待下的跨世界书与角色/脚本变量持久化及重载一致性。

---

## 考虑过的替代方案

1. **在多世界书写入之间插入固定 `sleep` 等待防抖结束**：拒绝。防抖时长属宿主内部实现细节且受网络延迟影响，既拖慢用户体验又无法保证在慢网络或快速重载下不丢数据；直接调用 SillyTavern 原生 `saveWorldInfo(name, data, true)` 是确定性的。
2. **为旧路径垫片新增独立环境变量硬配频道**：拒绝。`PUBLIC_ORIGIN` 已是各环境的单一事实来源，按来源主机名推导 `staging`/`stable` 可避免新增配置漂移。
3. **继续仅依赖本地 `workerd` 与内存桩做发布前回归**：拒绝。上述跨书防抖丢数与边缘注入脚本问题均只存在于真实宿主或真实 Cloudflare 边缘。

---

## 影响与风险

- 每次世界书写入会同步等待一次 `POST /api/worldinfo/edit` 请求完成；单次安装/卸载涉及的世界书数量很少（通常 1–2 本），延迟可接受，换取确定性落盘与无静默丢数。
- 若未来 SillyTavern 改变 `getContext().loadWorldInfo` / `saveWorldInfo` 签名，需同步更新 [`worldbook-host.ts`](../../../apps/tavern-client/src/worldbook-host.ts) 并在隔离真实宿主中复验。
- 旧路径垫片依赖 `PUBLIC_ORIGIN` 主机名包含 `-staging.`（含 `workshop-staging.`）区分预发环境；若未来引入不同命名规则的预发域名，需同步调整 `legacyShimChannel`。

---

## 验收与验证要求

- 单元测试：[`worldbook-host.test.mjs`](../../../apps/tavern-client/test/worldbook-host.test.mjs) 模拟 SillyTavern 单一全局防抖槽，验证连续跨书写入在无等待重载下全部落盘；旧测试 `character-variables-host.test.mjs` 验证角色变量与脚本变量串行直写落盘、新旧版本 TavernHelper 目标兼容、无角色回退与错误传播；[`client-assets.test.ts`](../../../apps/worker/test/client-assets.test.ts) 验证 `stable` 与 `staging` 来源的垫片均指向匹配频道。
- 真实宿主验证：在独立 `--dataRoot` 的 SillyTavern + TavernHelper 实例中，构建最新 `apps/tavern-client` bundle，对两本世界书执行连续 `cw:convert-legacy` 与跨书卸载且**不加任何人为等待**，刷新页面后确认两本世界书 100% 落盘且无复活条目。
- 边缘验证：在真实 `staging` 域名核验 `/test-dist/CreativeWorkshop/index.js`、CSP 及控制台无未预期拦截。
