import { useCallback, useState } from "react";

export type SiteChangelogItemKind = "feature" | "fix" | "improve";

export interface SiteChangelogItem {
  kind: SiteChangelogItemKind;
  title: string;
  detail: string;
}

export interface SiteChangelogEntry {
  id: string;
  version: string;
  date: string;
  items: readonly SiteChangelogItem[];
}

export const SITE_CHANGELOG_KIND_LABELS: Record<SiteChangelogItemKind, string> = {
  feature: "新功能",
  fix: "修复",
  improve: "优化",
};

/**
 * 面向玩家与创作者的工坊线上更新日志（按时间倒序，仅记录已上线的用户可见变化）。
 */
export const SITE_CHANGELOG: readonly SiteChangelogEntry[] = [
  {
    id: "v1.0.0-rc.16",
    version: "v1.0.0-rc.16",
    date: "2026-12-18",
    items: [
      {
        kind: "feature",
        title: "已安装扫描新增本地上下文占用估算、占比条与筛选排序",
        detail:
          "在「已安装模组」中按扫描范围本地估算常驻、按需触发与已关闭条目的 token 占用，并对比工坊模组与基础世界书构成；单个模组新增占用占比条，列表支持按状态筛选与按占用从高到低排序。",
      },
      {
        kind: "fix",
        title: "修复目录订阅状态同步与合集搜索翻页问题",
        detail:
          "修复目录页迟到响应覆盖订阅状态及读取失败时的误操作，同时修复合集目录切换搜索条件后无法正常翻页或重试的问题。",
      },
      {
        kind: "fix",
        title: "修复作品发布、归档与审核流转中的状态异常",
        detail:
          "保留作品首次发布时间并修正创作、归档与审核流转中的边界问题；审核台单列正则脚本执行顺序变化，便于核对改动。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.15",
    version: "v1.0.0-rc.15",
    date: "2026-12-18",
    items: [
      {
        kind: "improve",
        title: "客户端更新提示展示最新脚本更新时间",
        detail:
          "在未验证酒馆客户端脚本的提醒中补充显示线上最新客户端版本的更新时间，方便判断本地脚本是否需要重装更新。",
      },
      {
        kind: "improve",
        title: "优化周期热度排行与目录数据库读取效率",
        detail: "对最近 7/15/30/90 天下载与点赞排行改用预计算索引并保留实时增量更新，显著降低高峰期数据库读取开销。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.14",
    version: "v1.0.0-rc.14",
    date: "2026-12-18",
    items: [
      {
        kind: "feature",
        title: "新增「官方工具」专区与本地新旧格式双向迁移工具",
        detail:
          "侧栏新增无需登录即可使用的「官方工具」卡片专区，首批提供纯浏览器本地的世界书/正则 JSON 新旧格式双向迁移与清理工具，方便多渠道分发与随时回退旧版，不读写酒馆数据。",
      },
      {
        kind: "fix",
        title: "修复旧站世界书条目误报「正文身份块损坏」导致无法转换与更新",
        detail:
          "兼容旧版工坊正文标记中的 Windows 换行符与标记行空白，解决导出/编辑后整本世界书误报损坏并锁死旧格式转换和模组更新的问题。",
      },
      {
        kind: "fix",
        title: "修复旧站已安装模组全量误报「有新版本可更新」",
        detail:
          "比对线上版本时同步兼容旧站版本号标签，未发布新版本的旧站模组不再全部标红待更新，作者真正发布新版本后仍会正常提醒。",
      },
      {
        kind: "improve",
        title: "已安装页新增醒目「一键迁移旧站格式」提示条与确认弹窗",
        detail:
          "扫描发现旧站格式模组时顶部直接给出醒目迁移入口与备份提示弹窗；迁移指定世界书后自动保持原有完整扫描范围，不再刷丢其他世界书记录。",
      },
      {
        kind: "fix",
        title: "同步 v4.3 兼容频道客户端并加固 TauriTavern 登录打开方式",
        detail: "修复兼容频道更新同步问题，并优化 TauriTavern 客户端内的登录窗口打开稳定性。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.10",
    version: "v1.0.0-rc.10",
    date: "2026-12-18",
    items: [
      {
        kind: "fix",
        title: "修复关闭页面后容易掉登录的问题",
        detail:
          "登录状态现在会持久保存在本地，关闭标签页、新开窗口或重开酒馆无需反复重新登录，并支持多标签页自动同步登录与退出状态。",
      },
      {
        kind: "improve",
        title: "大型作品预检上限放宽与检查提速",
        detail:
          "创作者本地预检处理上限大幅提高，长脚本检查速度明显加快；动态变量名写入调整为温和提示不再直接阻断发布，同时修正了超限提示文案。",
      },
      {
        kind: "feature",
        title: "审核台新增本地完整复核与快捷批准",
        detail:
          "遇到超出自动检查上限的提交时，审核员可直接在页面内运行完整复核；确认无风险项后支持一键预填说明快捷批准。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.9",
    version: "v1.0.0-rc.9",
    date: "2026-12-16",
    items: [
      {
        kind: "feature",
        title: "订阅作品更新提醒",
        detail:
          "订阅的作品发布新版本后，导航栏「我的订阅」会显示更新数量提示，列表内标注「有更新」，点开作品或点击「全部标为已读」即可消除。",
      },
      {
        kind: "feature",
        title: "帮助弹窗新增站内更新日志",
        detail: "点击顶部「帮助」即可切换到「更新日志」，随时查看工坊近期的功能新增与问题修复。",
      },
      {
        kind: "improve",
        title: "创作台上传与草稿保存体验优化",
        detail: "文件上传行改为清晰的分项状态展示，统一保存草稿流程，精简检查器文件列表，并修复上传异常时的覆盖问题。",
      },
      {
        kind: "improve",
        title: "发现页排版与换站指南完善",
        detail:
          "首页推荐简介现在会保留作者原有的换行与列表格式；换站指南补充了 AI 分类核对、变量声明与 Token 估算说明。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.8",
    version: "v1.0.0-rc.8",
    date: "2026-12-16",
    items: [
      {
        kind: "feature",
        title: "创作者工作台全新改版",
        detail:
          "新建和编辑作品改为整页分区操作，支持 Markdown 快捷工具栏、实时预览和分栏对照；更新日志字数上限提升到 5 万字。",
      },
      {
        kind: "fix",
        title: "修复 TauriTavern 无法打开登录窗口",
        detail: "在桌面和手机端 TauriTavern 中现在可以直接唤起系统浏览器完成登录，并提供了复制登录链接的备用按钮。",
      },
      {
        kind: "improve",
        title: "全站封面图加载提速",
        detail: "现有封面图统一转换为高清 WebP，观感几乎不变，加载体积减少近 90%。",
      },
      {
        kind: "feature",
        title: "创作效率与防误操作升级",
        detail:
          "支持在项目列表直接删除未送审的纯草稿；变量提示旁可一键补齐声明；网络卡顿时会自动先核对状态，避免重复创建或重复送审。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.7",
    version: "v1.0.0-rc.7",
    date: "2026-12-15",
    items: [
      {
        kind: "feature",
        title: "上线「换站指南」与新建页封面裁切",
        detail: "顶栏新增换站与 v4.3 兼容过渡指南；新建作品时可以直接拖动调整 16:9 封面的焦点位置和缩放比例。",
      },
      {
        kind: "fix",
        title: "隐藏作品状态保护",
        detail: "已隐藏的作品不再触发异常更新提示，审核工作台同步显示作品当前的公开/隐藏状态。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.6",
    version: "v1.0.0-rc.6",
    date: "2026-12-15",
    items: [
      {
        kind: "feature",
        title: "支持 v4.3 角色卡兼容安装",
        detail: "新增面向旧版角色卡的兼容客户端通道，尚未升级到 v4.4 的玩家也能正常安装工坊作品。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.5",
    version: "v1.0.0-rc.5",
    date: "2026-12-15",
    items: [
      {
        kind: "improve",
        title: "清理旧版残留与页面瘦身",
        detail: "移除已停用的旧版入口与无效请求，让页面加载和日常操作更轻快。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.4",
    version: "v1.0.0-rc.4",
    date: "2026-12-15",
    items: [
      {
        kind: "feature",
        title: "世界书 Token 估算与项目归档",
        detail: "自动估算世界书的常态与最高 Token 占用，创作者可按条目补充实测范围；新增作品归档状态。",
      },
      {
        kind: "fix",
        title: "改善酒馆内嵌登录与模组安装体验",
        detail:
          "修复酒馆内嵌登录弹出空白页的问题，兼容局域网 HTTP 地址；安装与批量更新时更好地保留本地修改与正则开关。",
      },
      {
        kind: "improve",
        title: "全站交互与防覆盖保护",
        detail:
          "修复封面构图丢失以及合集、评分、可见性并发覆盖问题；退出登录收进头像菜单，离开未保存页面时提示更稳妥。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.3",
    version: "v1.0.0-rc.3",
    date: "2026-12-13",
    items: [
      {
        kind: "improve",
        title: "六大作品分类正式定名",
        detail: "主分类统一为「系统核心、角色、世界与事件、玩法机制、美化与优化、开局设定」，找作品更清晰。",
      },
      {
        kind: "improve",
        title: "搜索与广场加载提速",
        detail: "支持输入作品编号精确查找，搜索改为回车或点击按钮触发，并优化了首页与列表的响应速度。",
      },
      {
        kind: "fix",
        title: "酒馆脚本按钮集成",
        detail: "去掉遮挡画面的悬浮按钮，改由酒馆脚本助手原生按钮唤起创意工坊。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.2",
    version: "v1.0.0-rc.2",
    date: "2026-12-12",
    items: [
      {
        kind: "fix",
        title: "公测首轮问题集中修复",
        detail: "集中修复了酒馆安装流程、页面显示细节以及数据同步中的一批问题。",
      },
    ],
  },
  {
    id: "v1.0.0-rc.1",
    version: "v1.0.0-rc.1",
    date: "2026-12-12",
    items: [
      {
        kind: "feature",
        title: "新版创意工坊首个候选版上线",
        detail:
          "全新浏览广场、列表与卡片视图、标签筛选、桌面与手机端自适应布局，以及完整的新版投稿、审核与酒馆安装流程。",
      },
    ],
  },
];

const SITE_CHANGELOG_STORAGE_KEY = "workshop:site-changelog:seen";
export const LATEST_SITE_CHANGELOG_ID = SITE_CHANGELOG[0]?.id ?? "";

export function readHasUnreadChangelog(): boolean {
  if (!LATEST_SITE_CHANGELOG_ID || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SITE_CHANGELOG_STORAGE_KEY) !== LATEST_SITE_CHANGELOG_ID;
  } catch {
    return false;
  }
}

export function markChangelogAsRead(): void {
  if (!LATEST_SITE_CHANGELOG_ID || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SITE_CHANGELOG_STORAGE_KEY, LATEST_SITE_CHANGELOG_ID);
  } catch {
    // Ignore restricted storage environments (private browsing / embedded WebViews).
  }
}

export function useSiteChangelogUnread(): { hasUnread: boolean; markRead: () => void } {
  const [hasUnread, setHasUnread] = useState(() => readHasUnreadChangelog());
  const markRead = useCallback(() => {
    markChangelogAsRead();
    setHasUnread(false);
  }, []);
  return { hasUnread, markRead };
}
