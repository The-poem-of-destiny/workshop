---
id: events
title: 剧情事件状态设计：事件.信号 与 stat_data.事件 自定义路径
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 剧情事件状态设计（`事件.信号` 与 `stat_data.事件` 自定义路径）

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 动手前请先向作者确认目标版本是否为 v4.3.4。

## 1. 两种状态管理方式（推荐使用 `事件.信号`）

> **前提认知**：`stat_data.事件` 整块对大模型默认不可见（状态输出会省略 `事件`）。模型只能按本轮 `<event>` 提示写入 `<UpdateVariable>`，因此务必在提示中注明“事件下属变量已完成初始化，即便不可见也不允许重新初始化”。

| 方式 | 状态位置 | 适用场景与特点 |
| --- | --- | --- |
| **`stat_data.事件.信号`（推荐）** | `stat_data.事件.信号` 字符串数组 | 通过往数组追加唯一信号字符串标记触发、分支与里程碑；多个事件天然并行互不冲突；模型只需执行单条 `insert /事件/信号/-`，稳定可靠。 |
| **`stat_data.事件.<自定义路径>`** | `stat_data.事件.<专属命名空间>.*` | 适合需要结构化细粒度状态（如房间号、计数器、多维进度对象、赛程表）或由 EJS 自行读写的复杂事件；常与 `事件.信号` 配合使用。 |

## 2. 编写要点与完成后清理建议

1. **命名唯一性**：无论使用信号还是自定义路径，都必须带**全卡唯一的事件专属前缀**（例如 `某模组_` + 语义 + 短随机后缀），防止不同 DLC 之间撞名或被模型猜测编造。
2. **事件完成后务必清理多余状态**：
   - 使用 `事件.信号` 时：注意模型侧受命令保护只能追加信号，但事件结束后**建议在 EJS 脚本中清理掉本事件产生的多余中间过程信号**（只保留必要的最终完结/结局标记，避免存档信号数组无限膨胀）。
   - 使用 `stat_data.事件.<自定义路径>` 时：**同样建议在事件完成后清理掉多余的中间字段或临时状态对象**，仅保留必要的完成标记。
3. **声明变量写入**：凡在 EJS 中直接调用 `setMessageVar` 写入 `stat_data.事件.信号` 或 `stat_data.事件.<自定义路径>`，都应在项目元数据 `variableUsage` 中如实声明，避免触发 `VAR1`。
4. **不要使用旧的全局单槽位写法**：不推荐依赖全局独占槽位来管理新 DLC 事件，以免与其他事件互相阻塞。

## 3. 可参考的本体事件（请在本体世界书中直接查阅）

写复杂事件或信号事件链前，强烈建议直接翻看本体世界书中的以下既有事件作为范例：

- **信号与分支事件链**：`斯芬克斯猜猜迷`、`神选者`、`春日探索团`、`幽影`
- **长线多幕与混合状态事件**：`瓷化密室`、`冰之歌`、`厨王争霸赛`、`雾人的新女王`
- **无状态按世界历流转事件**：`巡回马戏团`

## 4. 信号事件最小 EJS 骨架

蓝灯条目放 `指定深度`（`depth: 1`、`role: 0`、`order: 114514`），用 `{ ... }` 包裹：

```ejs
<%_ {
  const rawSignals = getMessageVar('stat_data.事件.信号', { defaults: [] });
  const signals = Array.isArray(rawSignals) ? rawSignals : [];
  if (!Array.isArray(rawSignals)) {
    setMessageVar('stat_data.事件.信号', []);
  }
  const PREFIX = '示例事件_';
  const SIG_STARTED = `${PREFIX}st82`;
  const SIG_DONE = `${PREFIX}dn47`;
  if (signals.includes(SIG_DONE)) {
    // 完结后清理本事件多余的中间过程信号，仅保留完结标记
    const cleaned = signals.filter((s) => !String(s).startsWith(PREFIX) || s === SIG_DONE);
    if (cleaned.length !== signals.length) {
      setMessageVar('stat_data.事件.信号', cleaned);
    }
  } else if (!signals.includes(SIG_STARTED)) { _%>
<event>
触发条件与开端引导（禁止强行代替{{user}}做决定）。
<!-- SYSTEM_COMMAND_START -->
后处理: 确认进入事件时，必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_STARTED %>" }
注意: 事件下属所有变量已完成初始化，即便不可见，也不允许重新初始化
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } else { _%>
<event>
事件推进与结算要求。
<!-- SYSTEM_COMMAND_START -->
完成后处理: 事件完结时，必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_DONE %>" }
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } } _%>
```

> **配套元数据声明**：上述骨架写入 `stat_data.事件.信号`，请在 `variableUsage` 中声明 `{ "scope": "stat_data", "path": "事件.信号", "access": "write", "purpose": "初始化、记录与清理本事件信号" }`。
