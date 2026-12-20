---
id: card-runtime-and-events
title: 本体公共函数（时间/状态/配置）与事件链、事件信号开发指南
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 本体公共函数与事件链、事件信号开发指南

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 动手前请先向作者确认目标版本是否为 v4.3.4。

## 1. 本体世界书公共函数（直接调用，勿复制实现）

本体前置条目已通过 `define()` 注册以下 `destiny*` 全局函数，DLC 的 EJS 条目直接调用即可：

### 世界时间与 30 天历法
世界历法固定 **1 年 = 12 月、1 月 = 30 天、无闰年（全年 360 天）**。`timestamp` 是从所在纪元 `1年-1月-1日 00:00` 起算的**累计分钟数**（非 JS 毫秒）：
- 常用跨度：`1 小时 = 60`、`1 天 = 1440`、`1 月 = 43200`、`1 年 = 518400`。
- 只有 `era`（不含“纪元”二字，如 `'复兴'`）相同时，两个 `timestamp` 才能相减求时间差。

| 函数 | 作用与返回 |
| --- | --- |
| `destinyNow(options?)` | 唯一推荐的当前时间入口；读取 `stat_data.世界.时间`，返回 `{ timestamp, era } \| null`。默认 `strict: false` 会容忍轻微格式偏差并自动在最近 20 层聊天中回退查找合法时间；支持 `{ strict: true }`、`{ withMsg: { id: -3 } }`、`{ noCache: true }`。 |
| `destinyParseTimestamp(text, options?)` | 解析时间字符串为 `{ timestamp, era } \| null`。 |
| `destinyGetCalendarParts(timestamp)` | 拆解为 `{ year, month, dom, doy, di, weekday, hour, minute } \| null`（跨日天差直接用 `di` 相减；`weekday` 为 `0..6` 对应周一至周日）。 |
| `destinyFormatTimestamp(timestamp, era = '复兴')` | 格式化为 `${era}纪元Y年-M月-D日-星期X-HH:mm`。 |

```ejs
<%_ {
  const now = destinyNow();
  if (now) {
    const parts = destinyGetCalendarParts(now.timestamp);
    const dueText = destinyFormatTimestamp((parts.di + 3) * 1440 + 14 * 60, now.era);
  }
} _%>
```

### 状态与配置读取
- `destinyVisibleState(statData)`：返回按本体可见性规则裁剪后的深拷贝（省略 `事件`、`_隐藏: true` 项与离场非契约伙伴细节）。
- `destinyWiVar(name)`：读取当前启用世界书条目通过 `setvar` / `setLocalVar` 设置的共享配置（条目关闭后立即失效，不留聊天残留；找不到返回 `''`）。
- `destinyImmersiveMode()`：当前是否处于 `null核心` 沉浸模式（`boolean`）。
- `destinyAppearanceMode()`：返回 `{ tier: '详细' | '标准' | '简略', sexual: boolean, bodyPool: boolean }`。

**宏替换禁忌**：EJS 条目执行前会经过酒馆宏替换，代码中不要裸写双花括号或尖括号占位符破坏语法。

---

## 2. 剧情事件的三种写法选型

| 写法 | 状态存储位置 | 能否并行 | 适用场景 |
| --- | --- | --- | --- |
| **主线事件** | 全局槽位 `事件.开启 / 结束 / 标题 / 阶段 / 已完成事件` | 否（同时仅 1 个） | 多章节、需要接管叙事的长线剧情 |
| **信号事件** | `事件.信号` 字符串数组（只追加不删除） | **能** | 支线、分阶段奖励、可与主线并存的剧情（DLC **最推荐**） |
| **世界事件** | `事件.<专属命名空间>.*` | **能** | 按等级或时间推进的后台世界变化 |

> **关键认知**：`stat_data.事件` 对模型不可见。模型只能根据本轮输出的 `<event>` 提示去写 `<UpdateVariable>`，因此务必在提示里注明“事件下属变量已完成初始化，即使不可见也不要重建 `事件`”。

## 3. 信号事件标准模板（DLC 支线首选）

- 信号名使用 **全卡唯一前缀 + 语义 + 随机短后缀**（如 `某DLC_st82`），避免模型猜测编造。
- `/事件/信号` 受命令保护：**只允许 `insert` 到 `/事件/信号/-`**，任何覆盖/删除/修改旧信号的 Patch 都会被自动丢弃；需要“撤销/进入下一态”时追加新信号即可。
- 蓝灯条目放在指定深度 1、角色系统；用 `{ ... }` 包裹避免 `L1–L3` 顶层声明报错。

```ejs
<%_ {
  if (!Array.isArray(getMessageVar('stat_data.事件.信号'))) {
    setMessageVar('stat_data.事件.信号', []);
  }
  const signals = getMessageVar('stat_data.事件.信号', { defaults: [] });
  const PREFIX = '示例支线_';
  const SIG_STARTED = `${PREFIX}st82`;
  const SIG_DONE = `${PREFIX}dn47`;
  if (!signals.includes(SIG_DONE)) {
    if (!signals.includes(SIG_STARTED)) { _%>
<event>
触发条件与剧情引导（禁止强行代替玩家做决定）。
<!-- SYSTEM_COMMAND_START -->
后处理: 必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_STARTED %>" }
后处理: 必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_STARTED %>" }
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } else { _%>
<event>
后续阶段与收尾要求。
<!-- SYSTEM_COMMAND_START -->
完成后处理: 必须在<UpdateVariable>的JSON Patch中包含: { "op": "insert", "path": "/事件/信号/-", "value": "<%= SIG_DONE %>" }
<!-- SYSTEM_COMMAND_END -->
</event>
<%_ } } } _%>
```

## 4. 主线事件要点（独占全局槽位）

- **入口条目**（绿灯）：检查 `!completed.includes('已完成事件' + title) && !busy`，引导邀约并在 `<UpdateVariable>` 写入 `/事件/开启: true`、`/事件/标题`、`/事件/阶段`。
- **本体条目**（绿灯，关键词 `当前事件为<标题>`）：按 `stat_data.事件.阶段` 逐章展开；完结时仅需写 `{ "op": "replace", "path": "/事件/结束", "value": true }`，自动化会自动记录 `已完成事件<标题>` 并清空槽位。
- 标题必须全卡唯一，且各章节的阶段名逐字一致。
