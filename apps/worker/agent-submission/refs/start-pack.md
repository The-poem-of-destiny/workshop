---
id: start-pack
title: 开局设定包（destiny-start-content v1）完整模板与定价规范
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 开局设定包（`destiny-start-content` v1）完整模板

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**。
> 动手前请先向作者确认目标版本是否为 v4.3.4。
> 上传 `kind` 为 `start`；工坊会自动把外层 `id` 规范化为 `cw:<projectId>`、`name` 规范化为 `[工坊] <包名>`。**所有文本严禁包含 EJS（`<%`）或 HTML 标签**（`submit.mjs` 会在本地直接拦截）。

## 1. 受控字段、天赋预算与稀有度速查

- **`openings[].character` 允许路径**（每项 `{ value, mode: "required"|"recommended", match?: "exact"|"subtree" }`）：
  - 字符串：`gender`、`race`、`identity`、`startLocation`（唯一支持 `match`）、`talentLevel`
  - 数值：`age`、`level`、`money`、`destinyPoints`
  - 基础属性点（单项上限 **6**）：`basePoints.力量` / `敏捷` / `体质` / `智力` / `精神`
  - 额外属性点：`attributePoints.力量` / `敏捷` / `体质` / `智力` / `精神`
- **天赋档位（`talentLevel`）总基础点数**：`平庸: 20`、`普通: 22`、`出众: 25`、`卓越: 28`、`天纵奇才: 30`。
- **7 档稀有度（`rarity`）**：`common`（普通）、`uncommon`（精良）、`rare`（稀有）、`epic`（史诗）、`legendary`（传说）、`mythic`（神话）、`only`（唯一）。
- **5 种内容类型（`kind`）**：`equipment`、`item`、`asset`、`skill`、`partner`；`source` 可选 `"official"`（引用官方库名称）或 `"inline"`（自定义内联）。

---

## 2. 可直接照抄的完整模板（覆盖 5 种内联结构 + 官方引用 + 开局剧本）

```json
{
  "format": "destiny-start-content",
  "schemaVersion": 1,
  "id": "border-traveler-pack",
  "name": "北境旅者开局包",
  "officialContentVersion": "4.3.4",
  "contents": [
    {
      "id": "eq-frost-blade",
      "category": "初始装备",
      "content": {
        "source": "inline",
        "kind": "equipment",
        "data": {
          "name": "寒铁短剑",
          "type": "单手剑",
          "position": "主手",
          "tag": ["近战", "北境"],
          "rarity": "uncommon",
          "effect": { "寒锋": "斩击附带微弱霜寒伤害" },
          "description": "诺斯加德边境铁匠锻造的实用短剑。"
        }
      }
    },
    {
      "id": "item-lantern",
      "category": "冒险补给",
      "content": {
        "source": "inline",
        "kind": "item",
        "data": {
          "name": "旧铜提灯",
          "type": "道具",
          "quantity": 1,
          "tag": ["照明", "旅途"],
          "rarity": "common",
          "effect": { "照明": "驱散普通夜雾" },
          "description": "提手上刻着商会旧徽的黄铜提灯。"
        }
      }
    },
    {
      "id": "skill-snow-step",
      "category": "初始技能",
      "content": {
        "source": "inline",
        "kind": "skill",
        "data": {
          "name": "雪地轻步",
          "type": "身法",
          "consume": "少量体力",
          "tag": ["移动", "潜行"],
          "rarity": "uncommon",
          "effect": { "踏雪": "在积雪与泥泞地形保持正常移速并减弱脚步声" },
          "description": "北境猎手代代相传的行军技巧。"
        }
      }
    },
    {
      "id": "asset-cabin",
      "category": "初始资产",
      "content": {
        "source": "inline",
        "kind": "asset",
        "data": {
          "name": "山脚木屋",
          "rarity": "rare",
          "类型": "房产",
          "标签": ["居所", "北境"],
          "总空间": "中",
          "结算": "无固定收益，可免费休整",
          "描述": "位于雾松镇外缘的简朴木屋，带有地下储藏室。",
          "位置": "北境-诺斯加德联盟-雾松镇",
          "内部资产": {
            "备用柴火": {
              "品质": "普通",
              "标签": ["生活"],
              "数量": 10,
              "效果": { "取暖": "可供壁炉燃烧十夜" },
              "描述": "码放整齐的干燥松木。",
              "总占用空间": "小"
            }
          },
          "_隐藏": false
        }
      }
    },
    {
      "id": "partner-scout",
      "category": "初始伙伴",
      "content": {
        "source": "inline",
        "kind": "partner",
        "data": {
          "name": "蕾娜",
          "lifeLevel": "第一层级_普通",
          "level": 3,
          "race": "人类",
          "identity": ["见习斥候"],
          "career": ["游侠"],
          "personality": "直爽警觉，重视约定。",
          "like": "热松子茶、晴朗的清晨",
          "app": "栗色短发，绿眸，左颊贴着防冻布条。",
          "cloth": "深灰厚毛呢斗篷与绑腿皮靴。",
          "equip": [],
          "attributes": {
            "strength": 4,
            "dexterity": 6,
            "constitution": 4,
            "intelligence": 4,
            "mind": 4
          },
          "stairway": {
            "isOpen": false,
            "elements": {},
            "powers": {},
            "laws": {},
            "godlyRank": "",
            "godKingdom": { "name": "", "description": "" }
          },
          "isContract": false,
          "affinity": 20,
          "comment": "总觉得这趟北境商路没那么太平……",
          "backgroundInfo": "在雾松镇长大的年轻斥候，正寻找同行的冒险者结伴南下。",
          "skills": []
        }
      }
    }
  ],
  "openings": [
    {
      "id": "opening-border-inn",
      "name": "北境驿站初雪",
      "text": {
        "value": "你在微雪纷飞的黄昏踏入北境驿站，壁炉的松木香气扑面而来，桌角坐着正擦拭短弓的蕾娜。",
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
