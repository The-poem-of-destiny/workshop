---
id: stat-data-and-mvu
title: 变量树（stat_data）、MVU JSON Patch 与本体公共函数（destiny*）
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 变量树（`stat_data`）、MVU Patch 与本体公共函数

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 动手前请先向作者确认目标版本是否为 v4.3.4。

## 1. `stat_data` 七大顶层根键

```yaml
stat_data:
  事件: {}                 # 剧情事件与信号槽（对模型不可见，由 EJS 与自动化读写）
  世界:
    时间: ""               # 格式：复兴纪元488年-3月-15日-星期三-00:00
    地点: ""               # 4~8 层连字符路径：大陆+方位-势力/区域-子级势力-聚落-区位-详细位置
  任务列表: {}             # Record<任务名, Task>
  主角: {}                 # 玩家角色完整状态
  命运点数: 0              # 非负整数（FP）
  关系列表: {}             # Record<角色名, Partner>
  新闻:                    # 世界动态与留言板
    阿斯塔利亚快讯: { 势力要闻, 尊位行迹, 军事行动, 经济动脉, 灾害预警 }
    酒馆留言板: { 高额悬赏, 冒险发现, 怪物异动, 通缉要犯, 宝物传闻 }
    午后茶会: { 社交逸闻, 千里远望, 命运涟漪, 邂逅预兆 }
```

### 核心子结构速查

- **`stat_data.主角`**：`种族`、`身份`、`职业`、`生命层级`、`等级`（1–25）、`累计经验值`、`升级所需经验`（Lv.25 为 `"MAX"`）、`属性点`、`属性`（力量/敏捷/体质/智力/精神）、`生命值`/`法力值`/`体力值`（`{ 当前, 上限: { _基础, 额外 } }`）、`状态效果`、`金钱`、`背包`（数量 ≤ 0 自动移除）、`资产`、`装备`、`技能`、`登神长阶`。
- **`stat_data.关系列表.<角色名>`**：`在场`、`_隐藏`、`标签`、`种族`、`身份`、`职业`、`生命层级`、`性格`、`喜爱`、`外貌`、`着装`、`等级`、`生命值`/`法力值`/`体力值`、`属性`、`状态效果`、`背包`、`资产`、`装备`、`技能`、`登神长阶`、`命定契约`、`好感度`（-100..100）、`心里话`、`背景故事`。
- **`stat_data.任务列表.<任务名>`**：`{ 状态, 关注度: "低"|"中"|"高", 进展, 详情, 目标, 奖励 }`。
- **`状态效果.<效果名>`**：`{ 类型: "增益"|"减益"|"特殊", 效果, 层数, 剩余时间, 来源 }`。

## 2. MVU JSON Patch 模板与高频错路径避坑

`<UpdateVariable>` 中的 JSON Patch **路径相对 `stat_data` 起算**，不要多写 `/stat_data`：

| 常见错误写法 | 正确写法 |
| --- | --- |
| `"path": "/stat_data/主角/金钱"` | `"path": "/主角/金钱"` |
| `stat_data.角色` | `stat_data.关系列表` |
| `stat_data.背包` | `stat_data.主角.背包` |
| `stat_data.玩家` / `stat_data.个人信息` | `stat_data.主角` |
| 改 `生命值.上限._基础` | 改 `生命值.上限.额外`（`_基础` 只读） |
| 覆盖/删除 `/事件/信号` | 仅追加：`{ "op": "insert", "path": "/事件/信号/-", "value": "..." }` |

### 可直接照抄的 `<UpdateVariable>` Patch 模板

```json
[
  { "op": "delta", "path": "/主角/金钱", "value": -50 },
  {
    "op": "replace",
    "path": "/主角/状态效果/旅途祝福",
    "value": {
      "类型": "增益",
      "效果": "体力恢复速度小幅提升",
      "层数": 1,
      "剩余时间": "1天",
      "来源": "神殿祈祷"
    }
  },
  { "op": "delta", "path": "/关系列表/示例角色/好感度", "value": 5 }
]
```

## 3. 本体世界书公共函数（直接调用，勿复制实现）

世界历法固定 **1 年 = 12 月、1 月 = 30 天、无闰年（全年 360 天）**。`timestamp` 是所在纪元 `1年-1月-1日 00:00` 起算的**累计分钟数**（`1小时=60`、`1天=1440`、`1月=43200`、`1年=518400`），仅当 `era`（不含“纪元”二字，如 `'复兴'`）相同时可直接相减。

| 函数 | 用途与返回 |
| --- | --- |
| `destinyNow(options?)` | 读取 `stat_data.世界.时间`，返回 `{ timestamp, era } \| null`；默认容忍格式偏差并回退最近 20 层聊天；支持 `{ strict: true }`、`{ withMsg: { id: -3 } }`、`{ noCache: true }`。 |
| `destinyParseTimestamp(text, options?)` | 解析时间字符串为 `{ timestamp, era } \| null`。 |
| `destinyGetCalendarParts(timestamp)` | 拆解为 `{ year, month, dom, doy, di, weekday, hour, minute } \| null`（跨日天差直接用 `di` 相减；`weekday` 为 `0..6` 对应周一至周日）。 |
| `destinyFormatTimestamp(timestamp, era = '复兴')` | 格式化为 `${era}纪元Y年-M月-D日-星期X-HH:mm`。 |
| `destinyVisibleState(statData)` | 返回按本体规则裁剪后的可见状态深拷贝（省略 `事件`、`_隐藏: true` 等）。 |
| `destinyWiVar(name)` | 读取当前启用世界书通过 `setvar`/`setLocalVar` 写入的共享配置（关闭即失效，不留聊天残留；无则返回 `''`）。 |
| `destinyImmersiveMode()` | 是否启用 `null核心` 沉浸模式（`boolean`）。 |
| `destinyAppearanceMode()` | 返回 `{ tier: '详细'\|'标准'\|'简略', sexual: boolean, bodyPool: boolean }`。 |

### 可直接照抄的 30 天历法推算 EJS 模板

```ejs
<%_ {
  const now = destinyNow();
  if (now) {
    const parts = destinyGetCalendarParts(now.timestamp);
    // 推算 3 天后 14:00 的标准时间文本
    const dueTimestamp = (parts.di + 3) * 1440 + 14 * 60;
    const dueText = destinyFormatTimestamp(dueTimestamp, now.era);
    // 计算距离某个截止时间还剩几天
    const saved = destinyParseTimestamp(getMessageVar('stat_data.事件.示例模组.截止时间', { defaults: '' }));
    const daysLeft = saved && saved.era === now.era
      ? destinyGetCalendarParts(saved.timestamp).di - parts.di
      : null;
  }
} _%>
```
