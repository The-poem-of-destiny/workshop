---
id: character-and-artwork
title: 角色 DLC 激活策略与立绘/画廊接入（char_info v2 模板）
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 角色 DLC 激活策略与立绘/画廊接入

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 动手前请先向作者确认目标版本是否为 v4.3.4。

## 1. 推荐的角色激活方式（地点 + 场景 + 角色名双键绿灯）

角色条目推荐采用本体角色广泛验证的 **绿灯双键激活策略**，而不是蓝灯常驻或只写单个角色名：

- **激活类型**：绿灯（`constant: false`，不占常驻 Token）
- **插入位置**：`角色定义之后`（`position: 1`），顺序 `601`（600–700 角色段）
- **递归设置**：`excludeRecursion: true`、`preventRecursion: true`（双向禁递归）
- **主关键词（`key`）**：填写 **角色名 / 称号 / 别名** + **角色常出没的场所或事件词**（例如：`酒馆`、`冒险者公会`、`学院`、`档案馆`、`茶铺`、`特定店铺名`）
- **次关键词（`keysecondary`，逻辑选 `与任意` / `selectiveLogic: 0`）**：填写 **角色名本身** + **常驻城市或区域名**（请核对本体世界书里的准确地名，如 `艾瑟嘉德`、`银帆城`、`白曜城`、`雾晶学院`、`诺斯加德`）

**为什么这样最可靠**：
1. **初次邂逅**：本体自动化会自动把 `stat_data.世界.地点` 注入扫描文本。玩家到达该城市/区域（命中次关键词）并前往对应场所（命中主关键词）时，角色自然触发登场；在其他城市进酒馆不会误亮。
2. **认识同行后**：因为角色名同时写在主关键词和次关键词中，离开原城市后只要对话提到角色名依然会稳定触发。
3. **简介写清遭遇方式**：**强烈建议在工坊作品简介（`summary` / `description`）中明确写清“去哪个城市/地点、什么场景可以遇到该角色”**，方便玩家安装后顺利触发邂逅。

## 2. 角色立绘与画廊接入（`char_info` v2 白名单）

角色头像、立绘与画廊**不要写入 `stat_data` 存档**，而是写入聊天作用域（`chat`）的官方白名单展示槽位：
- `char_info.profiles`、`status.externalAvatars.partners`、`status.externalGalleries.partners`、`char_info_visuals`、`char_info.visual`

按下方 `char-info-ejs-builder:start:v2` 托管块规范书写时：
- **免触发 `VAR1` 阻断**（无需在 `variableUsage` 重复声明）；
- **`profile.characterName` 必须与 `stat_data.关系列表.<角色名>` 的键名完全一致**；
- 所有图片链接务必使用工坊受信任图床直链（`https://files.catbox.moe/...`、`https://i.ibb.co/...` 或 `https://wsrv.nl/?url=files.catbox.moe/...`）。

### 可直接照抄的 `char_info` v2 立绘/画廊托管块模板（零告警过检）

将本段放在角色世界书条目正文最顶部（若制作纯立绘包归类为 `美化与优化`，正文只放本段即可，不要夹带角色设定正文）：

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
```

> 建议使用 `pack.mjs` 将角色条目按「文件夹 + Markdown」方式维护再打包成世界书 JSON，命名遵循 `[DLC][角色][角色名]核心设定(作者名)`。
