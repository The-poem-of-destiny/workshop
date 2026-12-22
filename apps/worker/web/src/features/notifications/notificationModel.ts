import type { NotificationItem, NotificationKind, UnreadNotificationsByKind } from "../../api";
import type { EditorTabId } from "../projects/authoring/editorState";

export type NotificationFilter = "all" | "unread";
export type NotificationTone = "success" | "warning" | "accent" | "neutral";
export type NotificationCategoryId = "review" | "discovery" | "recommendation" | "account";
export type NotificationCategoryFilter = "all" | NotificationCategoryId;

interface NotificationCategoryDefinition {
  id: NotificationCategoryId;
  label: string;
  description: string;
  kinds: readonly NotificationKind[];
}

export const NOTIFICATION_CATEGORIES: readonly NotificationCategoryDefinition[] = [
  {
    id: "review",
    label: "审核结果",
    description: "作品自动过审、人工审核与退回说明",
    kinds: ["submission_approved", "submission_rejected"],
  },
  {
    id: "discovery",
    label: "发现页推荐",
    description: "作品入选发现页推荐榜单的展示通知",
    kinds: ["discovery_featured"],
  },
  {
    id: "recommendation",
    label: "收到推荐语",
    description: "编辑、精选创作者或玩家留下的推荐语",
    kinds: ["project_recommended"],
  },
  {
    id: "account",
    label: "管理与账号",
    description: "项目状态调整、身份变更及账号解封",
    kinds: ["project_admin_action", "member_role_changed", "member_unbanned"],
  },
] as const;

const CATEGORY_IDS = new Set<string>(NOTIFICATION_CATEGORIES.map((category) => category.id));
const CATEGORY_BY_ID = new Map<NotificationCategoryId, NotificationCategoryDefinition>(
  NOTIFICATION_CATEGORIES.map((category) => [category.id, category]),
);

const MUTED_DOT_STORAGE_PREFIX = "workshop:notifications:muted-dot:v1:";
const LONG_BODY_CHAR_THRESHOLD = 56;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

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

type DiscoveryFeaturedNotification = Extract<NotificationItem, { kind: "discovery_featured" }>;
type DiscoveryPool = DiscoveryFeaturedNotification["payload"]["pool"];

export type InboxDisplayEntry =
  | {
      type: "single";
      key: string;
      item: NotificationItem;
    }
  | {
      type: "discovery_group";
      key: string;
      items: DiscoveryFeaturedNotification[];
      unreadIds: string[];
      unreadCount: number;
      latestCreatedAt: string;
      distinctProjectTitles: string[];
      distinctPools: DiscoveryPool[];
      title: string;
      summary: string;
    };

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

export function getCategoryKinds(category: NotificationCategoryFilter): readonly NotificationKind[] | undefined {
  if (category === "all") return undefined;
  return CATEGORY_BY_ID.get(category)?.kinds;
}

function sumUnreadByKind(unreadByKind: UnreadNotificationsByKind | undefined): number {
  if (!unreadByKind) return 0;
  let total = 0;
  for (const value of Object.values(unreadByKind)) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      total += Math.floor(value);
    }
  }
  return total;
}

export function countUnreadForCategory(
  unreadByKind: UnreadNotificationsByKind | undefined,
  category: NotificationCategoryFilter,
  fallbackTotal = 0,
): number {
  if (category === "all") {
    const byKindTotal = sumUnreadByKind(unreadByKind);
    return byKindTotal > 0 ? byKindTotal : Math.max(0, Math.floor(fallbackTotal));
  }
  const kinds = CATEGORY_BY_ID.get(category)?.kinds;
  if (!kinds || !unreadByKind) return 0;
  let total = 0;
  for (const kind of kinds) {
    const count = unreadByKind[kind];
    if (typeof count === "number" && Number.isFinite(count) && count > 0) {
      total += Math.floor(count);
    }
  }
  return total;
}

export function computeBadgeUnreadCount(
  unreadCount: number,
  unreadByKind: UnreadNotificationsByKind | undefined,
  mutedCategories: readonly NotificationCategoryId[],
): number {
  const safeTotal = Number.isFinite(unreadCount) ? Math.max(0, Math.floor(unreadCount)) : 0;
  if (safeTotal <= 0) return 0;
  if (mutedCategories.length === 0) return safeTotal;
  const byKindTotal = sumUnreadByKind(unreadByKind);
  // Fall back safely to total unreadCount if per-kind breakdown is unavailable.
  if (!unreadByKind || byKindTotal <= 0) return safeTotal;

  const muted = new Set<NotificationCategoryId>(mutedCategories);
  let visibleCount = 0;
  for (const category of NOTIFICATION_CATEGORIES) {
    if (muted.has(category.id)) continue;
    visibleCount += countUnreadForCategory(unreadByKind, category.id);
  }
  return Math.min(safeTotal, visibleCount);
}

export function mutedDotStorageKey(userId: string): string {
  return `${MUTED_DOT_STORAGE_PREFIX}${userId}`;
}

function resolveBrowserStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function normalizeMutedDotCategories(input: unknown): NotificationCategoryId[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<NotificationCategoryId>();
  for (const value of input) {
    if (typeof value === "string" && CATEGORY_IDS.has(value)) {
      seen.add(value as NotificationCategoryId);
    }
  }
  return NOTIFICATION_CATEGORIES.map((category) => category.id).filter((id) => seen.has(id));
}

export function readMutedDotCategories(userId: string, storage?: StorageLike | null): NotificationCategoryId[] {
  if (!userId) return [];
  const target = resolveBrowserStorage(storage);
  if (!target) return [];
  try {
    const raw = target.getItem(mutedDotStorageKey(userId));
    if (!raw) return [];
    return normalizeMutedDotCategories(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function writeMutedDotCategories(
  userId: string,
  categories: readonly NotificationCategoryId[],
  storage?: StorageLike | null,
): NotificationCategoryId[] {
  const normalized = normalizeMutedDotCategories(categories);
  if (!userId) return normalized;
  const target = resolveBrowserStorage(storage);
  if (!target) return normalized;
  try {
    const key = mutedDotStorageKey(userId);
    if (normalized.length === 0 && target.removeItem) {
      target.removeItem(key);
    } else {
      target.setItem(key, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
  return normalized;
}

export function toggleMutedDotCategory(
  current: readonly NotificationCategoryId[],
  category: NotificationCategoryId,
): NotificationCategoryId[] {
  const has = current.includes(category);
  const next = has ? current.filter((item) => item !== category) : [...current, category];
  return normalizeMutedDotCategories(next);
}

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

export function shouldFoldNotificationBody(body: string): boolean {
  if (!body) return false;
  return body.includes("\n") || Array.from(body).length > LONG_BODY_CHAR_THRESHOLD;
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

function buildDiscoveryGroup(
  run: DiscoveryFeaturedNotification[],
): Extract<InboxDisplayEntry, { type: "discovery_group" }> {
  const first = run[0]!;
  const distinctProjectTitles: string[] = [];
  const seenTitles = new Set<string>();
  const distinctPools: DiscoveryPool[] = [];
  const seenPools = new Set<DiscoveryPool>();
  const unreadIds: string[] = [];

  for (const item of run) {
    if (item.readAt === null) unreadIds.push(item.id);
    const title = item.payload.projectTitle.trim();
    if (title && !seenTitles.has(title)) {
      seenTitles.add(title);
      distinctProjectTitles.push(title);
    }
    if (!seenPools.has(item.payload.pool)) {
      seenPools.add(item.payload.pool);
      distinctPools.push(item.payload.pool);
    }
  }

  let title: string;
  if (distinctProjectTitles.length === 1) {
    title = `《${distinctProjectTitles[0]}》近期入选发现页推荐 ${run.length} 次`;
  } else if (distinctProjectTitles.length === 2) {
    title = `《${distinctProjectTitles[0]}》《${distinctProjectTitles[1]}》入选发现页推荐（共 ${run.length} 次）`;
  } else if (distinctProjectTitles.length > 2) {
    title = `《${distinctProjectTitles[0]}》《${distinctProjectTitles[1]}》等 ${distinctProjectTitles.length} 部作品入选发现页推荐（共 ${run.length} 次）`;
  } else {
    title = `发现页推荐 · 近期入选 ${run.length} 次`;
  }

  const poolNames = distinctPools.map((pool) => `「${DISCOVERY_POOL_LABELS[pool]}」`).join("、");
  const summary = poolNames ? `涵盖 ${poolNames}` : `共 ${run.length} 条推荐记录`;

  return {
    type: "discovery_group",
    key: `discovery-group:${first.id}`,
    items: run,
    unreadIds,
    unreadCount: unreadIds.length,
    latestCreatedAt: first.createdAt,
    distinctProjectTitles,
    distinctPools,
    title,
    summary,
  };
}

export function groupInboxEntries(items: readonly NotificationItem[]): InboxDisplayEntry[] {
  const entries: InboxDisplayEntry[] = [];
  let run: DiscoveryFeaturedNotification[] = [];

  const flushRun = () => {
    if (run.length === 0) return;
    if (run.length === 1) {
      const single = run[0]!;
      entries.push({ type: "single", key: single.id, item: single });
    } else {
      entries.push(buildDiscoveryGroup(run));
    }
    run = [];
  };

  for (const item of items) {
    if (item.kind === "discovery_featured") {
      run.push(item);
    } else {
      flushRun();
      entries.push({ type: "single", key: item.id, item });
    }
  }
  flushRun();
  return entries;
}

export function partitionNotificationsByReadState(items: readonly NotificationItem[]): {
  unread: NotificationItem[];
  read: NotificationItem[];
} {
  const unread: NotificationItem[] = [];
  const read: NotificationItem[] = [];
  for (const item of items) {
    if (item.readAt === null) unread.push(item);
    else read.push(item);
  }
  return { unread, read };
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

export function applyOptimisticReadIds(
  items: readonly NotificationItem[],
  unreadCount: number,
  unreadByKind: UnreadNotificationsByKind | undefined,
  targetIds: readonly string[],
  filter: NotificationFilter,
  readAtIso: string,
): {
  items: NotificationItem[];
  unreadCount: number;
  unreadByKind: UnreadNotificationsByKind | undefined;
  changedIds: string[];
} {
  const targetSet = new Set(targetIds);
  const changedItems = items.filter((item) => targetSet.has(item.id) && item.readAt === null);
  if (changedItems.length === 0) {
    return {
      items: [...items],
      unreadCount,
      unreadByKind: unreadByKind ? { ...unreadByKind } : undefined,
      changedIds: [],
    };
  }
  const changedIdSet = new Set(changedItems.map((item) => item.id));
  const nextItems =
    filter === "unread"
      ? items.filter((item) => !changedIdSet.has(item.id))
      : items.map((item) => (changedIdSet.has(item.id) ? { ...item, readAt: readAtIso } : item));

  let nextByKind: UnreadNotificationsByKind | undefined;
  if (unreadByKind) {
    nextByKind = { ...unreadByKind };
    for (const item of changedItems) {
      const prev = nextByKind[item.kind] ?? 0;
      if (prev <= 1) delete nextByKind[item.kind];
      else nextByKind[item.kind] = prev - 1;
    }
  }

  return {
    items: nextItems,
    unreadCount: Math.max(0, unreadCount - changedItems.length),
    unreadByKind: nextByKind,
    changedIds: changedItems.map((item) => item.id),
  };
}

export function applyOptimisticRead(
  items: readonly NotificationItem[],
  unreadCount: number,
  targetId: string,
  filter: NotificationFilter,
  readAtIso: string,
): { items: NotificationItem[]; unreadCount: number; changed: boolean } {
  const result = applyOptimisticReadIds(items, unreadCount, undefined, [targetId], filter, readAtIso);
  return {
    items: result.items,
    unreadCount: result.unreadCount,
    changed: result.changedIds.length > 0,
  };
}

export function applyOptimisticReadAll(
  items: readonly NotificationItem[],
  filter: NotificationFilter,
  readAtIso: string,
  options?: {
    unreadCount?: number;
    unreadByKind?: UnreadNotificationsByKind;
    kinds?: readonly NotificationKind[];
  },
): {
  items: NotificationItem[];
  unreadCount: number;
  unreadByKind: UnreadNotificationsByKind | undefined;
} {
  const kinds = options?.kinds;
  if (!kinds || kinds.length === 0) {
    return {
      items:
        filter === "unread" ? [] : items.map((item) => (item.readAt === null ? { ...item, readAt: readAtIso } : item)),
      unreadCount: 0,
      unreadByKind: options?.unreadByKind ? {} : undefined,
    };
  }

  const kindSet = new Set<NotificationKind>(kinds);
  const nextItems =
    filter === "unread"
      ? items.filter((item) => !kindSet.has(item.kind))
      : items.map((item) => (item.readAt === null && kindSet.has(item.kind) ? { ...item, readAt: readAtIso } : item));

  let nextByKind: UnreadNotificationsByKind | undefined;
  let removedFromByKind = 0;
  if (options?.unreadByKind) {
    nextByKind = { ...options.unreadByKind };
    for (const kind of kindSet) {
      removedFromByKind += nextByKind[kind] ?? 0;
      delete nextByKind[kind];
    }
  }

  const nextUnreadCount = options?.unreadByKind
    ? Math.max(0, (options.unreadCount ?? sumUnreadByKind(options.unreadByKind)) - removedFromByKind)
    : 0;

  return {
    items: nextItems,
    unreadCount: nextUnreadCount,
    unreadByKind: nextByKind,
  };
}
