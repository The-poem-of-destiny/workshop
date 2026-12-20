---
id: character-and-artwork
title: 角色 DLC 与立绘/画廊接入（char_info v2 完整模板）
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 角色 DLC 与立绘/画廊接入（`char_info` v2 完整模板）

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 动手前请先向作者确认目标版本是否为 v4.3.4。

## 1. 角色立绘与画廊接入机制

角色头像、立绘与画廊**不要写入 `stat_data` 游戏存档**，而是通过聊天作用域（`chat`）的官方白名单展示槽位注入：

- `char_info.profiles`（完整角色立绘资料、封面、配色、登场台词与画廊）
- `status.externalAvatars.partners`（状态栏/关系列表头像 URL）
- `status.externalGalleries.partners`（兼容旧版外部画廊槽位）
- `char_info_visuals` / `char_info.visual`

以上前缀已纳入工坊检查器白名单，按下方 `char-info-ejs-builder:start:v2` 托管块规范书写时**不会触发 `VAR1` 未声明变量写入阻断**，且无需在 `variableUsage` 里重复声明。

### 关键对齐规则
1. **`profile.characterName` 必须与 `stat_data.关系列表.<角色名>` 的键名完全一致**，否则状态栏与人物卡无法匹配到头像和画廊。
2. 所有 `avatarUrl` / `coverUrl` / `gallery[].sources[]` 必须使用工坊受信任静态图床直链（`https://files.catbox.moe/...`、`https://i.ibb.co/...` 或 `https://wsrv.nl/?url=files.catbox.moe/...`），否则会触发 `U2` 外链告警。
3. 保持托管块首尾标记 `<%# char-info-ejs-builder:start:v2 %>` 与 `<%# char-info-ejs-builder:end:v2 %>` 完整，且代码被 `{ ... }` 包裹（符合 `L1–L3`）。

---

## 2. 可直接照抄的 `char_info` v2 立绘/画廊托管块模板（零告警过检）

把以下模板放在角色世界书条目的正文最顶部（紧接 `---` 和角色设定 YAML 之前），只需替换 `profile` JSON 中的值即可：

```ejs
<%# char-info-ejs-builder:start:v2 %>
<%_
{
  const profile = {
    "characterName": "示例角色名",
    "avatarUrl": "https://i.ibb.co/example/avatar.png",
    "coverUrl": "https://i.ibb.co/example/cover.png",
    "raceColor": "#DC392E",
    "tierColor": "#F4A215",
    "entranceQuote": "初次见面，愿星光指引你的旅途。",
    "gallery": [
      {
        "title": "默认立绘",
        "sources": [
          "https://i.ibb.co/example/standing-default.png"
        ]
      },
      {
        "title": "战斗姿态",
        "sources": [
          "https://files.catbox.moe/example-battle.png"
        ],
        "viewerVisible": true
      }
    ],
    "metadata": {
      "race": "人类"
    }
  };

  const npcName = profile.characterName;

  setLocalVar(`char_info.profiles[${JSON.stringify(npcName)}]`, {
    schema_version: 2,
    ...(profile.coverUrl ? { cover_url: profile.coverUrl } : {}),
    ...(profile.raceColor ? { custom_racecolor: profile.raceColor } : {}),
    ...(profile.tierColor ? { custom_tiercolor: profile.tierColor } : {}),
    ...(profile.entranceQuote ? { "登场台词": profile.entranceQuote } : {}),
    gallery: profile.gallery.map(image => ({
      title: image.title,
      sources: image.sources,
      ...(image.viewerVisible === false ? { viewer_visible: false } : {}),
    })),
    metadata: profile.metadata,
  });

  if (profile.avatarUrl) {
    setLocalVar(
      `status.externalAvatars.partners[${JSON.stringify(npcName)}].url`,
      profile.avatarUrl,
    );
  }
}
_%>
<%# char-info-ejs-builder:end:v2 %>
---
示例角色名:
  基础信息:
    种族: 人类
    身份: 冒险者公会调查员
    生命层级: 第三层级_精英 (Lv.10)
    常驻地点: 东境-奥古斯提姆帝国-王都
  外貌与气质:
    外貌: 短黑发，琥珀色眼眸，左肩有旧伤疤。
    着装: 灰褐色旅行斗篷配轻型护甲。
    性格: 冷静务实，嘴硬心软。
  背景与互动:
    背景故事: 曾任边境斥候，因调查旧遗迹失踪案加入公会。
    初次邂逅引导: 当{{user}}在王都冒险者公会查看委托板时可能相遇。
```

### 纯立绘映射包（`美化与优化` 分类）
如果只给已有本体角色或他人角色补充立绘/画廊，而不修改角色设定正文：
- 项目主分类选 `美化与优化`；
- 世界书条目正文**只放上面的 `char-info-ejs-builder:start:v2` 托管块**（不附带角色设定 YAML，避免与原角色条目冲突）；
- `profile.characterName` 填目标角色的精确名称，条目设为绿灯（关键词填角色名）或蓝灯按需触发。

## 3. 角色条目推荐配置（世界书 JSON 片段）

- **插入位置**：`角色定义之后`（`position: 1`），顺序段 `600 ~ 700`；
- **激活方式**：绿灯（`constant: false`），主关键词填角色名、称呼与常见别名；
- **命名格式**：`[DLC][角色][角色名]核心设定(作者名)`（若附带个人支线事件条目，同用 `[DLC][角色][角色名]` 前缀归为同一组，方便玩家一键开关）。
