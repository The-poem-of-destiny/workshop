import type { NotificationItem } from "../../api";
import type { EditorTabId } from "../projects/authoring/editorState";

export type NotificationFilter = "all" | "unread";
export type NotificationTone = "success" | "warning" | "accent" | "neutral";

export type NotificationAction =
  | { kind: "author_project"; projectId: string; tab: EditorTabId }
  | { kind: "author_projects" }
  | { kind: "published_project"; projectId: string }
  | { kind: "review_workbench" };

export interface NotificationPresentation {
  badge: string;
  title: string;
  body: string;
  tone: NotificationTone;
  action: NotificationAction | null;
  actionLabel: string | null;
}

export const DISCOVERY_POOL_LABELS = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  underexposed: "小众发掘",
} as const;

const RECOMMENDATION_TIER_LABELS = {
  editorial: "编辑推荐",
  creator: "精选创作者推荐",
  player: "玩家推荐",
} as const;

const ROLE_LABELS = {
  member: "普通成员",
  reviewer: "审核员",
  owner: "管理员",
} as const;

export function formatUnreadBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count >= 100 ? "99+" : String(Math.floor(count));
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatNotificationTime(iso: string, nowMs: number = Date.now()): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "";
  const diffMs = nowMs - timestamp;
  if (diffMs < 60_000) return "刚刚";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(diffMs / 86_400_000);
  if (days < 7) return `${days} 天前`;
  const date = new Date(timestamp);
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDisplayWindow(startIso: string, endIso: string): string | null {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  const start = new Date(startMs);
  const end = new Date(endMs);
  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();
  const startText = `${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} ${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
  const endText = sameDay
    ? `${pad2(end.getHours())}:${pad2(end.getMinutes())}`
    : `${pad2(end.getMonth() + 1)}-${pad2(end.getDate())} ${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
  return `${startText} ~ ${endText}`;
}

function versionSuffix(versionNo: number, versionLabel: string | null): string {
  const label = versionLabel?.trim();
  return label ? `${label}（v${versionNo}）` : `v${versionNo}`;
}

export function presentNotification(
  item: NotificationItem,
  options: { isReviewer: boolean },
): NotificationPresentation {
  switch (item.kind) {
    case "submission_approved": {
      const { projectId, projectTitle, versionNo, versionLabel, mode } = item.payload;
      const version = versionSuffix(versionNo, versionLabel);
      return {
        badge: mode === "auto" ? "自动过审" : "审核通过",
        title: `《${projectTitle}》${version}已审核通过`,
        body:
          mode === "auto"
            ? "系统检查通过并已发布，前往「我的项目」可查看公开状态。"
            : "人工审核已通过并发布，前往「我的项目」可查看详情。",
        tone: "success",
        action: { kind: "author_project", projectId, tab: "release" },
        actionLabel: "前往我的项目",
      };
    }
    case "submission_rejected": {
      const { projectId, projectTitle, versionNo, versionLabel, reason } = item.payload;
      const version = versionSuffix(versionNo, versionLabel);
      return {
        badge: "审核退回",
        title: `《${projectTitle}》${version}审核未通过`,
        body: reason ? `退回说明：${reason}` : "请前往「我的项目」查看审核说明并修改后重新提交。",
        tone: "warning",
        action: { kind: "author_project", projectId, tab: "release" },
        actionLabel: "去修改提交",
      };
    }
    case "discovery_featured": {
      const { projectId, projectTitle, pool, displayStartAt, displayEndAt } = item.payload;
      const poolLabel = DISCOVERY_POOL_LABELS[pool];
      const windowText = formatDisplayWindow(displayStartAt, displayEndAt);
      return {
        badge: poolLabel,
        title: `《${projectTitle}》入选发现页「${poolLabel}」`,
        body: windowText ? `本轮展示时段：${windowText}` : "你的作品已入选本轮发现页推荐。",
        tone: "accent",
        action: { kind: "published_project", projectId },
        actionLabel: "查看作品",
      };
    }
    case "project_recommended": {
      const { projectId, projectTitle, tier, curatorName, commentPreview, expiresAt } = item.payload;
      const tierLabel = RECOMMENDATION_TIER_LABELS[tier];
      const expiryHint = tier === "editorial" && expiresAt ? `（有效期至 ${expiresAt.slice(0, 10)}）` : "";
      return {
        badge: tierLabel,
        title: `《${projectTitle}》收到${curatorName}的${tierLabel}`,
        body: `“${commentPreview}”${expiryHint}`,
        tone: "accent",
        action: { kind: "published_project", projectId },
        actionLabel: "查看作品",
      };
    }
    case "project_admin_action": {
      const { projectId, projectTitle, action, visibility } = item.payload;
      if (action === "deleted") {
        return {
          badge: "管理通知",
          title: `管理员已删除《${projectTitle}》`,
          body: "该项目已被移出公开列表，如有疑问请联系工坊管理员。",
          tone: "warning",
          action: { kind: "author_projects" },
          actionLabel: "查看我的项目",
        };
      }
      if (action === "restored") {
        return {
          badge: "管理通知",
          title: `管理员已恢复《${projectTitle}》`,
          body: "项目已恢复为私有状态，可前往「我的项目」管理页确认后重新公开。",
          tone: "neutral",
          action: { kind: "author_project", projectId, tab: "manage" },
          actionLabel: "查看项目管理",
        };
      }
      if (action === "visibility_changed") {
        const label = visibility === "public" ? "公开" : "私有";
        return {
          badge: "管理通知",
          title: `管理员已将《${projectTitle}》设为${label}`,
          body: `项目当前可见性已调整为「${label}」，可在「我的项目」管理页查看。`,
          tone: visibility === "private" ? "warning" : "neutral",
          action: { kind: "author_project", projectId, tab: "manage" },
          actionLabel: "查看项目管理",
        };
      }
      const archived = action === "archived";
      return {
        badge: "管理通知",
        title: archived ? `管理员已将《${projectTitle}》归档` : `管理员已取消《${projectTitle}》的归档`,
        body: archived
          ? "归档后的作品将暂停新推荐与编辑，可在「我的项目」管理页查看。"
          : "作品已恢复正常维护状态，可在「我的项目」管理页查看。",
        tone: archived ? "warning" : "neutral",
        action: { kind: "author_project", projectId, tab: "manage" },
        actionLabel: "查看项目管理",
      };
    }
    case "member_role_changed": {
      const { fromRole, toRole } = item.payload;
      const canReviewNow = options.isReviewer && (toRole === "reviewer" || toRole === "owner");
      return {
        badge: "账号权限",
        title: `账号身份已变更为「${ROLE_LABELS[toRole]}」`,
        body: `原身份：${ROLE_LABELS[fromRole]}。${canReviewNow ? "你现在可以进入审核面板处理待审提交。" : "相关权限已生效。"}`,
        tone: "neutral",
        action: canReviewNow ? { kind: "review_workbench" } : null,
        actionLabel: canReviewNow ? "前往审核面板" : null,
      };
    }
    case "member_unbanned":
      return {
        badge: "账号状态",
        title: "账号封禁已解除",
        body: "你的工坊账号已恢复正常使用，感谢遵守社区规范。",
        tone: "success",
        action: null,
        actionLabel: null,
      };
  }
}

export function mergeNotificationPages(
  current: readonly NotificationItem[],
  incoming: readonly NotificationItem[],
): NotificationItem[] {
  if (current.length === 0) return [...incoming];
  const seen = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function applyOptimisticRead(
  items: readonly NotificationItem[],
  unreadCount: number,
  targetId: string,
  filter: NotificationFilter,
  readAtIso: string,
): { items: NotificationItem[]; unreadCount: number; changed: boolean } {
  const target = items.find((item) => item.id === targetId);
  if (!target || target.readAt !== null) {
    return { items: [...items], unreadCount, changed: false };
  }
  const nextItems =
    filter === "unread"
      ? items.filter((item) => item.id !== targetId)
      : items.map((item) => (item.id === targetId ? { ...item, readAt: readAtIso } : item));
  return {
    items: nextItems,
    unreadCount: Math.max(0, unreadCount - 1),
    changed: true,
  };
}

export function applyOptimisticReadAll(
  items: readonly NotificationItem[],
  filter: NotificationFilter,
  readAtIso: string,
): { items: NotificationItem[]; unreadCount: number } {
  return {
    items:
      filter === "unread" ? [] : items.map((item) => (item.readAt === null ? { ...item, readAt: readAtIso } : item)),
    unreadCount: 0,
  };
}
