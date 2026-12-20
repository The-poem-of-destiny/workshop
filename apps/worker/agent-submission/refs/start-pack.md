---
id: start-pack
title: 开局设定包（destiny-start-content v1）规则说明
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 开局设定包（`destiny-start-content` v1）规则说明

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**。
> 完整字段与类型定义请直接拉取 JSON Schema：`node submit.mjs schema start-pack`（对应 `start-pack.schema.json`）。

## 核心规则

1. **上传与自动规范化**：上传 `kind` 为 `start`；工坊保存时会自动将外层 `id` 规范化为 `cw:<projectId>`、外层 `name` 规范化为 `[工坊] <包名>`，保留内部条目原名。
2. **禁止脚本与标记**：所有文本字段严禁包含 EJS（`<%`）或 HTML 标签（`submit.mjs` 会在本地直接拦截）；禁止使用 `__proto__`、`prototype`、`constructor` 等保留键名。
3. **角色受控路径（`openings[].character`）**：
   - 仅允许 schema 中定义的 19 个路径（`gender`、`race`、`identity`、`startLocation`、`talentLevel`、`age`、`level`、`money`、`destinyPoints`、`basePoints.*`、`attributePoints.*`）；
   - 仅 `startLocation` 支持 `match: "exact" | "subtree"`；
   - `basePoints.*` 单项上限为 **6**。
4. **天赋档位（`talentLevel`）总基础点数预算**：
   - `平庸`: 20｜`普通`: 22｜`出众`: 25｜`卓越`: 28｜`天纵奇才`: 30。
5. **稀有度（`rarity`）7 档枚举**：`common`（普通）、`uncommon`（精良）、`rare`（稀有）、`epic`（史诗）、`legendary`（传说）、`mythic`（神话）、`only`（唯一）。
6. **来源与放置**：
   - `source: "official"` 引用本体官方库已有项（须核对本体实际名称）；`source: "inline"` 自定义内联项（`partner.attributes` 使用英文键 `strength`/`dexterity`/`constitution`/`intelligence`/`mind`）；
   - `selections[].placement` 仅对 `equipment`/`item` 生效（`"equipped"` 或 `"inventory"`）。
7. **与世界书的职责边界**：需要整局持续生效的角色设定、地区世界书或玩法规则请作为 `worldbook` 上传，不要塞进开局剧本 `openings[].text`。
