---
id: events
title: 剧情事件开发指南：信号事件与主线事件完整模板
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 剧情事件开发指南（信号事件 / 主线事件）

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 动手前请先向作者确认目标版本是否为 v4.3.4。

## 1. 三种事件写法选型

| 写法 | 状态存储位置 | 能否并行 | 适用场景 |
| --- | --- | --- | --- |
| **信号事件（DLC 首选）** | `stat_data.事件.信号` 数组（只追加不删除） | **能** | 支线、角色个人剧情、分阶段奖励、可与主线并存的剧情 |
| **主线事件** | 全局槽位 `事件.开启 / 结束 / 标题 / 阶段 / 已完成事件` | 否（全卡同时仅 1 个） | 多章节、需要独占叙事的长线大剧情 |
| **世界事件** | `stat_data.事件.<专属命名空间>.*` | **能** | 按等级或世界时间推进的后台大事件 |

> **关键须知**：`stat_data.事件` 整块对模型不可见。模型只能根据本轮 `<event>` 中的指令写入 `<UpdateVariable>`，因此务必在提示中注明“事件下属所有变量已完成初始化，即便不可见，也不允许重新初始化”。

---

## 2. 可直接照抄的「信号事件」模板（DLC 支线推荐）

- 蓝灯条目（`constant: true`），指定深度 `depth: 1`、`role: 0`（系统）、`order: 114514`。
- 信号名使用 **全卡唯一前缀 + 语义 + 随机短后缀**（如 `雾松支线_st82`），避免模型猜测编造。
- `/事件/信号` 受命令保护：**只允许 `insert` 到 `/事件/信号/-`**，删除或覆盖会被丢弃；状态推进一律追加新信号。

```ejs
<%_ {
  if (!Array.isArray(getMessageVar('stat_data.事件.信号'))) {
    setMessageVar('stat_data.事件.信号', []);
  }
  const signals = getMessageVar('stat_data.事件.信号', { defaults: [] });
  const location = getMessageVar('stat_data.世界.地点', { defaults: '' });
  const PREFIX = '示例支线_';
  const SIG_STARTED = `${PREFIX}st82`;
  const SIG_DONE = `${PREFIX}dn47`;
  if (!signals.includes(SIG_DONE)) {
    if (!signals.includes(SIG_STARTED) && location.includes('雾松镇')) { _%>
<event>
触发条件: 当{{user}}身处雾松镇且尚未接下失踪矿工委托时，安排酒馆掌柜主动求助（允许{{user}}拒绝，禁止强行代做决定）。
<!-- SYSTEM_COMMAND_START -->
后处理: 一旦{{user}}答应调查，必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_STARTED %>" }
后处理: 一旦{{user}}答应调查，必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_STARTED %>" }
注意: 事件下属所有变量已完成初始化，即便不可见，也不允许重新初始化
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } else if (signals.includes(SIG_STARTED)) { _%>
<event>
当前进度: {{user}}正在调查雾松镇失踪矿工线索，引导查明矿坑异动并收尾结算。
<!-- SYSTEM_COMMAND_START -->
完成后处理: 调查完结时，必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_DONE %>" }
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } } } _%>
```

> **配套元数据声明（避免触发 `VAR1` 阻断）**：因模板调用了 `setMessageVar('stat_data.事件.信号', [])`，请在项目元数据 `variableUsage` 中声明 `{ "scope": "stat_data", "path": "事件.信号", "access": "write", "purpose": "初始化并读取支线事件信号" }`。

---

## 3. 可直接照抄的「主线事件」双条目模板（独占全局槽位）

主线事件拆成 **入口（绿灯，场景关键词）** + **本体（绿灯，关键词 `当前事件为<标题>`）** 两条，均放在 `depth: 1`、`role: 0`、`order: 114514`。

### 条目 1：入口（绿灯，场景关键词）

```ejs
<%_ {
  const title = '示例主线标题';
  const completed = getMessageVar('stat_data.事件.已完成事件', { defaults: [] });
  const busy = getMessageVar('stat_data.事件.开启', { defaults: false }) === true;
  const location = getMessageVar('stat_data.世界.地点', { defaults: '' });
  if (!completed.includes(`已完成事件${title}`) && !busy && location.includes('示例地点')) { _%>
<event>
当{{user}}在示例地点活动时，安排事件开端与邀约（提供可拒绝的出口）。
<!-- SYSTEM_COMMAND_START -->
事件开始后，必须在<UpdateVariable>的JSON Patch中包含:
  { "op": "replace", "path": "/事件/开启", "value": true }
  { "op": "replace", "path": "/事件/标题", "value": "<%= title %>" }
  { "op": "replace", "path": "/事件/阶段", "value": "第一章" }
注意: 事件下属所有变量已完成初始化，即便不可见，也不允许重新初始化
<!-- SYSTEM_COMMAND_END -->
若{{user}}明确拒绝，必须在<UpdateVariable>的JSON Patch中包含:
  { "op": "replace", "path": "/事件/结束", "value": true }
</event>
<%_ } } _%>
```

### 条目 2：本体（绿灯，关键词 `当前事件为示例主线标题`）

```ejs
<%_ {
  if (getMessageVar('stat_data.事件.标题') === '示例主线标题') {
    const stage = getMessageVar('stat_data.事件.阶段');
    if (stage === '第一章') { _%>
<event>
第一章剧情推进要点。
**当……完成时，本章节结束。**
<!-- SYSTEM_COMMAND_START -->
本章节结束时，必须在<UpdateVariable>的JSON Patch中包含:
  { "op": "replace", "path": "/事件/阶段", "value": "第二章" }
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } else if (stage === '第二章') { _%>
<event>
终章剧情与奖励结算。
<!-- SYSTEM_COMMAND_START -->
事件结束时，必须在<UpdateVariable>的JSON Patch中包含:
  { "op": "replace", "path": "/事件/结束", "value": true }
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } } } _%>
```

- 标题必须全卡唯一；完结时只需写入 `/事件/结束: true`，自动化会自动将 `已完成事件<标题>` 追加进 `已完成事件` 并清空槽位。
