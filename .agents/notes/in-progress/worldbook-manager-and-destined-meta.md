# 世界书与正则管理 + `destined_meta` 统一元信息规范

- **Status**: `in-progress`
- **Scope**:
  - `workshop` 仓（单一 Draft PR，分支 `feature/worldbook-manager-and-destined-meta`）：`destined_meta` 纯规则与 `workshop_entry` 共存加固 + 独立协议 `workshop-wb-manager-v1` + 合并在「已安装」内的三子标签页（工坊模组 / 世界书条目 / 角色正则）+ 安装/更新冲突检测与一键关闭 + 检查器/Skill 校验。
  - `Destined-Poem-Card` 主仓（单一 Draft PR，分支 `feat/destined-meta-relations`）：首页 `DLCManagement` 优先读取 `destined_meta`（回退兼容旧 `[!]`/`[>]`/`[<]`）+ 迁移本体 6 条旧标记条目 + `card check` 校验与文档。

## 1. `destined_meta` 规范（v1）

- **100% 可选**：普通条目不写 `destined_meta`，无任何影响。
- **统一 `<%# ... %>` 容器（支持纯 YAML 与 Frontmatter + Markdown 正文）**：与 `workshop_index`、`workshop_entry` 保持一致，**不使用额外的头尾魔法标记**；版本统一写在 YAML 字段 `version: 1` 中（读取时省略 `version` 默认按 `1` 宽容解析，工具生成时显式写 `version: 1`）。同时兼容 `<%# ... %>` 与 `<%# ... -%>` 闭合符。
  - **纯 YAML 形态**：`destined_meta` 内可直接声明 `version`、`author`、`description`、`relations`。
  - **Frontmatter + 零缩进 Markdown 正文形态**：允许可选首行 `---`，随后在顶格（0 缩进）`---` 之后直接写零缩进 Markdown 说明正文（内部允许空行与 `---` 水平分割线）；YAML `|-` 块标量内缩进的 `---` 不会被误切分。若同一块同时声明非空 YAML `description` 与非空 Frontmatter 正文，解析器报错 `destined_meta.description` 并以 Frontmatter 正文兜底。
- **共存规则**：`destined_meta` 与 `workshop_entry` 作为平级顶层 YAML 命名空间共存（可同块、可分块）。工坊写入 `workshop_entry` 时原样保留 `destined_meta`；剥离/基线比对/格式迁移只移除 `workshop_entry`，保留 `destined_meta`。
- **两级极速定位**：
  1. 条目级预判：`!content.includes(namespace)` 直接返回 `null`；
  2. 注释块级预判：遍历 `/<%#([\s\S]*?)-?%>/g` 时 `!raw.includes(namespace)` 直接跳过，先按顶格 `---` 拆分 Frontmatter，再仅对 `yamlPart` 执行顶层键预检，不解析无关人类注释；
  3. 仅校验命中块在 YAML 根映射上的顶层键。
- **去工坊化**：`destined_meta` 面向本体、离线扩展与工坊共用，只认 `worldbook`（默认）和 `regex`，**不包含工坊 `projectId`**（站内作品级依赖/冲突继续由工坊 `requirements` 承担）。
- **宽松扩展（不锁死）**：只校验已知字段（`version`、`author`、`description`、`relations`）；未知字段与平级顶层命名空间一律原样保留，不报错、不拦截。`author` 支持非空字符串或非空字符串数组（按序去重并以 `、` 拼接）。

```yaml
<%#
destined_meta:
  version: 1
  author: 大白兔泡芙
  relations:
    dependencies:
      - kind: worldbook        # worldbook | regex，省略默认 worldbook
        target: "[种族-东方龙裔]"
        match: tag             # exact | prefix | tag | id，省略自动推断
        reason: "可选说明"
    conflicts:
      - mode: conflict         # conflict（互斥）| override（覆盖替代）
        kind: worldbook        # worldbook | regex，省略默认 worldbook
        target: "[DLC][玩法机制][命运抽卡阿比核心]"
        match: prefix          # 可选
        reason: "可选说明"
---
**龙裔**，游历大陆的古老种族说明（可选 Frontmatter 正文）。
%>
```

- **默认 `match` 推断规则**：
  - `kind: "worldbook"`：若 `target` 形如单个 `[标签]`（如 `[命运抽卡]`、`[种族-东方龙裔]`）默认 `tag`（兼容旧 `[!xxx]`/`[>xxx]`/`[<xxx]` 语义，匹配条目名包含 `[xxx]`）；若包含多个 `[...]` 段落前缀（如 `[DLC][玩法机制][命运抽卡]`）且以 `]` 结尾默认 `prefix`（也匹配 `exact`）；否则默认 `exact`。
  - `kind: "regex"`：默认 `exact`（匹配 `id === target` 或 `script_name === target`）。
- **双轨回退**：统一解析器优先读取 `destined_meta.relations`，未声明时回退解析条目名中的 `[!xxx]`（`conflict`）、`[>xxx]`（`override`）、`[<xxx]`（`dependencies`），两者共存时按 `(relationType, mode, kind, target)` 合并去重且 `destined_meta` 的 `reason` 优先。
- **纯正则不写 Meta**：不污染正则 `replace_string`；工坊纯正则作品使用现有 `requirements.conflicts`（`kind: "original-entry"`, `entryKind: "regex"`），离线纯正则在查看器靠启发式冲突预警兜底。

## 2. 独立协议契约：`WORLDBOOK_MANAGER_PROTOCOL = "workshop-wb-manager-v1"`

与 `INSTALL_WRITE_PROTOCOL`（`workshop-release-v1`）完全独立：
- `cw:context` 新增可选字段：
  - `worldbookManagerProtocol?: "workshop-wb-manager-v1"`
  - `worldbooks.global?: string[]`（来自 `getGlobalWorldbookNames()`，旧助手缺失时省略或返回空数组）
- 新增消息（请求均携带 `requestId` 与 `worldbookManagerProtocol`）：
  - `cw:wb-snapshot`：`{ worldbooks?: string[] }` → 返回所选多本世界书轻量目录（**不含长正文 `content`**，含 `uid`, `name`, `enabled`, `strategyType`, `keys`, `secondaryKeys`, `secondaryLogic`, `positionType`, `role`, `depth`, `order`, `probability`, `sticky`, `cooldown`, `delay`, `tokenEstimate`, `workshopProjectId`, `workshopVersionId`, `destinedMeta`, `destinedMetaError`, `isInternal`, `indentLevel`）。
  - `cw:wb-read-entry`：`{ bookName: string, uid: number }` → 按需返回单条完整只读详情（含 `content`、`recursion`、完整字段）。
  - `cw:wb-toggle`：`{ changes: Array<{ bookName: string, uid: number, expectedName: string, enabled: boolean }> }` → 在 `withInstallLock` 内校验 `expectedName` 后，优先经 `SillyTavern.getContext().loadWorldInfo` 直接翻转 `entries[uid].disable` 并 `saveWorldInfo(..., true)` + `verifyWorldbookSave`（无损保留所有未知字段；缺少原生接口时回退 `updateWorldbookWith` + `flushWorldbookSave`）。
  - `cw:regex-snapshot`：`{}` → 返回 `{ character: string | null, characterRegexEnabled: boolean | null, characterRegexes: RegexSummary[], globalRegexes: RegexSummary[], rewriteWarning: string | null }`。
  - `cw:regex-toggle`：`{ expectedCharacter: string, changes: Array<{ id: string, expectedName: string, enabled: boolean }> }` → 在 `withInstallLock` 内通过 `characterRegexHost` 安全更新当前角色正则开关（绝不修改全局正则）。

## 3. 解耦与红线

- **四层单向依赖**：`packages/domain`（零第三方依赖） ← `packages/contracts` ← `apps/tavern-client` / `apps/worker/web`。
- **Worker 后端与 D1 零改动**（除 `agent-submission` Skill 文档与版本常量同步）。
- **共用底层原语**：仅共用 `withInstallLock`、`flushWorldbookSave`/`verifyWorldbookSave`、`characterRegexHost`；不触碰安装状态机 `install.ts`/`installation.ts`/`install-registry.ts`。
- **红线**：
  1. 只做查看与开关，不做全字段编辑；
  2. 不自动改写角色卡世界书绑定；
  3. 不自动修改全局正则（仅只读展示与预警）；
  4. 安装冲突只禁用不删除，卸载仅轻提示不持久化恢复记录；
  5. 本地世界书与正则内容绝不上传工坊服务端；
  6. 遵守 Chromium 83+ / Safari 14+ 兼容（`check-compat.mjs`）与 Tailwind v4（不追加全局 CSS）。
