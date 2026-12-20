---
id: stat-data-and-mvu
title: 变量树（stat_data）、MVU Patch 规则与本体公共函数版本说明
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 变量树（`stat_data`）、MVU Patch 与本体公共函数

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 完整 `stat_data` 结构定义请直接拉取 JSON Schema：`node submit.mjs schema stat-data`（对应 `stat-data.schema.json`）。

## 1. MVU JSON Patch 避坑规则

`<UpdateVariable>` 中的 JSON Patch **路径相对 `stat_data` 起算**，不要多写 `/stat_data` 前缀：

| 常见错误写法 | 正确写法 |
| --- | --- |
| `/stat_data/主角/金钱` | `/主角/金钱` |
| `stat_data.角色` | `stat_data.关系列表` |
| `stat_data.背包` | `stat_data.主角.背包` |
| `stat_data.玩家` / `stat_data.个人信息` | `stat_data.主角` |
| 修改 `生命值.上限._基础` | 修改 `生命值.上限.额外`（`_基础` 只读） |
| 覆盖/删除 `/事件/信号` | 仅追加 `/事件/信号/-`（事件结束后由 EJS 清理多余中间信号） |

- `stat_data.事件` 对模型默认不可见；`背包` 数量 ≤ 0 会自动移除；`主角.升级所需经验` 在 Lv.25 为 `"MAX"`。
- 在 EJS 中通过 `setMessageVar` 写入 `stat_data.*` 时，需在项目元数据 `variableUsage` 中如实声明。

## 2. 本体世界书公共函数（注意 4.3.4 与 4.4+ 版本差异！）

> **强制核对要求**：调用任何 `destiny*` 公共函数前，**必须先检查当前目标版本本体世界书的「公共函数」条目确认实际注册了哪些函数**，不要假设所有函数在旧版本都存在。

### v4.3.4 已提供的公共函数

| 函数 | 作用 |
| --- | --- |
| `destinyParseTime(text)` | 校验并解析世界时间字符串，返回纪元与分钟时间或错误信息 |
| `destinyVisibleState(statData)` | 返回按本体可见性规则裁剪后的深拷贝（省略 `事件`、`_隐藏: true` 等） |
| `destinyWiVar(name)` | 读取当前启用世界书条目写入的共享配置（关闭即失效，不留聊天残留；无则返回 `''`） |
| `destinyImmersiveMode()` | 判断当前是否启用 `null核心` 沉浸模式（`boolean`） |
| `destinyAppearanceMode()` | 返回 `{ tier: '详细'\|'标准'\|'简略', sexual: boolean, bodyPool: boolean }` |

### v4.4+ 新增的公共函数（v4.3.4 中 **不存在**！）

以下 30 天历法新时间函数**仅在本体 v4.4 及以上版本提供**，面向 v4.3.4 的作品请勿直接调用（或在调用前做 `typeof destinyNow === 'function'` 能力检测）：

- `destinyNow(options?)`（读取当前世界时间 `{ timestamp, era } | null`，支持历史楼层回退）
- `destinyParseTimestamp(text, options?)`（解析时间字符串为 `{ timestamp, era } | null`）
- `destinyGetCalendarParts(timestamp)`（拆解为 `{ year, month, dom, doy, di, weekday, hour, minute } | null`）
- `destinyFormatTimestamp(timestamp, era = '复兴')`（格式化为标准时间文本）
