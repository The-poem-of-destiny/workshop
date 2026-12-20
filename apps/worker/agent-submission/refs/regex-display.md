---
id: regex-display
title: 显示正则编写规范与 SillyTavern 正则 JSON 模板
targetCardVersion: "命定之诗与黄昏之歌 v4.3.4"
hostBaseline: "SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9"
updatedAt: "2026-12-20"
---

# 显示正则编写规范与模板

> 适用本体卡版本：**《命定之诗与黄昏之歌》v4.3.4**（宿主基线：SillyTavern 1.19.0 / 酒馆助手 4.11.3 / EJS 1.17.9）。
> 上传 `kind` 为 `regex`。

## 1. 编写硬规范

1. **纯静态 HTML + CSS**：只做显示美化，严禁夹带 `<script>`、内联事件处理器（`onclick` 等）或动态外链脚本。
2. **类名隔离**：酒馆会自动为类名加 `custom-` 前缀；仍建议所有类名带项目专属前缀（如 `mycard-banner`），避免与本体状态栏冲突。
3. **防止被酒馆宏二次替换**：替换模板里不要出现 `$数字` 以外的 `$`、裸双花括号或尖括号占位符。
4. **控制执行顺序与防循环匹配**：酒馆按数组顺序依次执行规则，后续规则会扫描前一条的输出——确保前一条的替换产物不会被后一条误匹配。
5. **严防灾难性回溯**：禁止嵌套量词（如 `(.+)+`、`([^<]*)*`），匹配边界使用明确标签或分隔符，并用一条缺失闭合标签的超长文本测试不会卡死。
6. **`maxDepth` 陷阱**：`maxDepth: null` 在部分宿主下会被当成 10；纯静态历史楼层显示规则请显式设 `maxDepth: 999`。

## 2. 可直接照抄的显示正则 JSON 模板

上传时可直接作为正则数组（或单条对象）保存为 `.json` 并用 `upload ... regex` 上传：

```json
[
  {
    "id": "a1b2c3d4-0000-4000-8000-000000000001",
    "scriptName": "[美化]示例提示卡片",
    "disabled": false,
    "runOnEdit": true,
    "findRegex": "/<example-notice\\s+title=\"([^\"\\r\\n]{1,60})\">([\\s\\S]{1,1200}?)<\\/example-notice>/gi",
    "trimStrings": [],
    "replaceString": "<style>.mycard-notice{margin:8px 0;padding:10px 14px;border:1px solid rgba(212,175,112,.45);border-radius:8px;background:rgba(24,22,20,.72)}.mycard-notice-title{font-weight:600;color:#e6c88a;margin-bottom:4px}</style><div class=\"mycard-notice\"><div class=\"mycard-notice-title\">$1</div><div class=\"mycard-notice-body\">$2</div></div>",
    "placement": [2],
    "substituteRegex": 0,
    "minDepth": null,
    "maxDepth": 999,
    "markdownOnly": true,
    "promptOnly": false
  }
]
```

- `placement: [2]` 表示仅作用于 AI 输出显示；`markdownOnly: true`、`promptOnly: false` 确保不污染发给模型的上下文。
- 每条规则务必配唯一 `id`（UUID v4）和清晰 `scriptName`。
