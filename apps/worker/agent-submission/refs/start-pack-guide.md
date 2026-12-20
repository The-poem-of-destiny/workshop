---
id: start-pack-guide
title: 开局设定包（destiny-start-content v1）结构与定价规范
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 开局设定包（`destiny-start-content` v1）结构与定价规范

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**。
> 请在创作前先与作者确认目标本体版本是否为 v4.3.4。

## 1. 顶层结构

开局设定包是单个 JSON 文件（上传 `kind` 为 `start`）。工坊保存时会自动把外层 `id` 规范化为 `cw:<projectId>`、外层 `name` 规范化为 `[工坊] <包名>`，内部条目原名保持不变。

**硬性禁止**：开局设定包任何文本字段内都**不允许**包含 EJS 模板标签（`<%`）或 HTML 标签。

```json
{
  "format": "destiny-start-content",
  "schemaVersion": 1,
  "id": "my-start-pack",
  "name": "边境旅者开局包",
  "officialContentVersion": "4.3.4",
  "contents": [
    {
      "id": "item-lantern",
      "category": "冒险补给",
      "content": {
        "source": "inline",
        "kind": "item",
        "data": {
          "name": "旧铜提灯",
          "type": "消耗品",
          "tag": ["照明", "旅途"],
          "rarity": "common",
          "effect": { "照明": "驱散低级迷雾" },
          "description": "提手上刻着商会旧徽的黄铜提灯。",
          "quantity": 1
        }
      }
    }
  ],
  "openings": [
    {
      "id": "opening-border-inn",
      "name": "北境驿站初雪",
      "text": {
        "value": "你在微雪纷飞的黄昏踏入北境驿站，炉火正旺……",
        "mode": "recommended"
      },
      "character": {
        "race": { "value": "人类", "mode": "recommended" },
        "identity": { "value": "见习冒险者", "mode": "recommended" },
        "startLocation": {
          "value": "北境-诺斯加德联盟-挽歌堡",
          "mode": "required",
          "match": "subtree"
        },
        "talentLevel": { "value": "普通", "mode": "recommended" },
        "level": { "value": 1, "mode": "required" },
        "basePoints.力量": { "value": 5, "mode": "recommended" }
      },
      "selections": [
        {
          "content": { "source": "official", "kind": "equipment", "name": "铁剑" },
          "placement": "equipped",
          "mode": "recommended"
        }
      ]
    }
  ]
}
```

## 2. `openings[].character` 允许的字段路径

仅接受以下受控路径（每项为 `{ value, mode: "required" | "recommended", match?: "exact" | "subtree" }`）：

- **字符串字段**：`gender`、`race`、`identity`、`startLocation`、`talentLevel`
  - 仅 `startLocation` 支持 `match`（`"exact"` 精确匹配该地点；`"subtree"` 匹配该地点及其下属区位）。
- **数值字段**：`age`、`level`、`money`、`destinyPoints`
- **基础属性点**：`basePoints.力量`、`basePoints.敏捷`、`basePoints.体质`、`basePoints.智力`、`basePoints.精神`
  - 单项基础属性点上限为 **6**。
- **额外分配属性点**：`attributePoints.力量`、`attributePoints.敏捷`、`attributePoints.体质`、`attributePoints.智力`、`attributePoints.精神`

### 天赋档位（`talentLevel`）与总基础属性点预算

| `talentLevel` | 可分配基础属性总点数 |
| --- | --- |
| `平庸` | 20 |
| `普通` | 22 |
| `出众` | 25 |
| `卓越` | 28 |
| `天纵奇才` | 30 |

## 3. 内容项类型与稀有度枚举

- **`kind`（五种内容类型）**：`equipment`（装备）、`item`（物品）、`asset`（资产）、`skill`（技能）、`partner`（伙伴）。
- **`source`（两种来源）**：
  - `"official"`：引用本体官方开局库中的已有项：`{ "source": "official", "kind": "...", "name": "官方名称" }`；
  - `"inline"`：自定义内联条目：`{ "source": "inline", "kind": "...", "data": { ... } }`。
- **`placement`**（`selections[]` 可选）：仅对 `equipment` / `item` 有意义，取值 `"equipped"`（穿戴中）或 `"inventory"`（放入背包）。
- **`rarity`（7 档稀有度）**：
  - `common`（普通）
  - `uncommon`（精良）
  - `rare`（稀有）
  - `epic`（史诗）
  - `legendary`（传说）
  - `mythic`（神话）
  - `only`（唯一）

## 4. 内联 `data` 核心字段速查

1. **`equipment` / `item` / `skill`（`StartOrdinaryData`）**：
   - 必填：`name`、`type`、`tag: string[]`、`rarity`、`effect: Record<string, string>`、`description`
   - 可选：`position`（装备部位）、`quantity`（物品数量，正整数）、`consume`（技能消耗）
2. **`asset`（`StartAssetData`）**：
   - 必填：`name`、`rarity`、`类型`、`标签: string[]`、`总空间`、`结算`、`描述`、`位置`、`内部资产: Record<string, StartInternalAssetData>`、`_隐藏: boolean`
3. **`partner`（`StartPartnerData`）**：
   - 必填：`name`、`lifeLevel`、`level`、`race`、`identity: string[]`、`career: string[]`、`personality`、`like`、`app`、`cloth`、`equip: StartOrdinaryData[]`、`attributes: { 力量/strength, 敏捷/dexterity, 体质/constitution, 智力/intelligence, 精神/mind }`（注意：开局包伙伴属性键名使用英文 `strength`、`dexterity`、`constitution`、`intelligence`、`mind`）、`stairway: { isOpen, elements, powers, laws, godlyRank, godKingdom: { name, description } }`、`isContract: boolean`、`affinity: number`、`comment`、`backgroundInfo`、`skills: StartOrdinaryData[]`。

## 5. 常见校验错误提醒

- 禁止使用原型污染保留键名（`__proto__`、`prototype`、`constructor`）。
- 若开局包同时需要“整局持续生效”的角色设定、地区世界书或玩法规则，请把它们单独作为 `worldbook` 上传，不要塞进开局正文 `openings[].text` 里。
