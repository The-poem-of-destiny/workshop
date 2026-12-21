import { ArrowLeftRight, Bot } from "lucide-react";
import type { ComponentType } from "react";

export interface OfficialToolDefinition {
  id: string;
  title: string;
  summary: string;
  tags: readonly string[];
  badge: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
}

export const OFFICIAL_TOOLS: readonly OfficialToolDefinition[] = [
  {
    id: "agent-skill",
    title: "AI 创作与投稿助手（Skill）",
    summary:
      "获取公开的工坊 Skill、Manifest 清单与本地打包/自检脚本，直接配合 AI 工具编写世界书与正则，按需搭配投稿令牌一键送审。",
    tags: ["Skill", "本地创作", "免登录可用"],
    badge: "官方维护",
    icon: Bot,
  },
  {
    id: "format-migrator",
    title: "新旧格式双向迁移",
    summary:
      "在浏览器本地将世界书或正则 JSON 在工坊新版与旧版兼容格式之间互转，自动清理残留身份块与内部注册表，方便 Discord 分发或回退旧版。",
    tags: ["世界书", "正则", "纯本地处理"],
    badge: "官方维护",
    icon: ArrowLeftRight,
  },
];
