import { clsx } from "clsx";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  RefreshCcw,
  Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { NotificationItem, UnreadNotificationsByKind, UserFacingError } from "../../api";
import { Button } from "../../components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { InlineErrorBanner, LoadErrorPanel } from "../../components/ui/error-state";
import {
  countUnreadForCategory,
  DISCOVERY_POOL_LABELS,
  formatNotificationTime,
  formatUnreadBadge,
  groupInboxEntries,
  type InboxDisplayEntry,
  NOTIFICATION_CATEGORIES,
  type NotificationAction,
  type NotificationCategoryFilter,
  type NotificationCategoryId,
  type NotificationFilter,
  type NotificationTone,
  partitionNotificationsByReadState,
  presentNotification,
  shouldFoldNotificationBody,
} from "./notificationModel";

const TONE_BADGE_CLASSES: Record<NotificationTone, string> = {
  success: "border-[#a5ddc4]/35 bg-[#a5ddc4]/12 text-[#a5ddc4]",
  warning: "border-warning/40 bg-warning/12 text-warning",
  accent: "border-accent/45 bg-accent/14 text-accent-strong",
  neutral: "border-border-strong bg-white/5 text-muted",
};

function NotificationCard({
  item,
  isReviewer,
  compactMode,
  expanded,
  nested = false,
  onToggleExpand,
  onMarkRead,
  onNavigate,
}: {
  item: NotificationItem;
  isReviewer: boolean;
  compactMode: boolean;
  expanded: boolean;
  nested?: boolean;
  onToggleExpand: (id: string) => void;
  onMarkRead: (id: string) => void;
  onNavigate: (action: NotificationAction) => void;
}) {
  const unread = item.readAt === null;
  const info = presentNotification(item, { isReviewer });
  const timeText = formatNotificationTime(item.createdAt);
  const foldableBody = shouldFoldNotificationBody(info.body);
  const isCompactCollapsed = compactMode && !expanded;

  const handleActivate = () => {
    if (unread) onMarkRead(item.id);
    if (info.action) onNavigate(info.action);
  };

  if (isCompactCollapsed) {
    return (
      <li
        className={clsx(
          "flex items-center gap-2 rounded-lg border px-3 py-2 transition-colors",
          nested ? "rounded-lg" : "rounded-xl",
          unread
            ? "border-accent/35 bg-accent/[0.06] hover:border-accent/55"
            : "border-border bg-surface hover:border-border-strong",
        )}
      >
        <button
          type="button"
          aria-expanded={false}
          className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-inherit"
          onClick={() => onToggleExpand(item.id)}
        >
          {unread ? (
            <>
              <span className="size-1.75 flex-none rounded-full bg-accent" aria-hidden="true" title="未读" />
              <span className="sr-only">未读</span>
            </>
          ) : null}
          <span
            className={clsx(
              "inline-flex flex-none items-center rounded-full border px-2 py-0.5 text-[0.6875rem] leading-none font-medium",
              TONE_BADGE_CLASSES[info.tone],
            )}
          >
            {info.badge}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{info.title}</span>
          <span className="flex-none text-xs text-dim">{timeText}</span>
          <ChevronRight className="size-3.5 flex-none text-dim" aria-hidden="true" />
        </button>

        {unread ? (
          <button
            type="button"
            className="grid size-7 flex-none place-items-center rounded-md border border-transparent bg-transparent text-dim hover:border-border-strong hover:bg-white/5 hover:text-ink"
            aria-label="标为已读"
            title="标为已读"
            onClick={(event) => {
              event.stopPropagation();
              onMarkRead(item.id);
            }}
          >
            <Check className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </li>
    );
  }

  const interactive = unread || info.action !== null;
  const bodyFolded = !compactMode && foldableBody && !expanded;

  const headerAndTitle = (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {unread ? (
          <>
            <span className="size-1.75 flex-none rounded-full bg-accent" aria-hidden="true" title="未读" />
            <span className="sr-only">未读</span>
          </>
        ) : null}
        <span
          className={clsx(
            "inline-flex items-center rounded-full border px-2 py-0.5 text-[0.6875rem] leading-none font-medium",
            TONE_BADGE_CLASSES[info.tone],
          )}
        >
          {info.badge}
        </span>
        <span className="text-xs text-dim">{timeText}</span>
      </div>
      <div className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{info.title}</div>
      <p
        className={clsx(
          "m-0 text-compact leading-relaxed text-muted [overflow-wrap:anywhere]",
          bodyFolded && "line-clamp-2",
        )}
      >
        {info.body}
      </p>
    </>
  );

  return (
    <li
      className={clsx(
        "flex items-start gap-2 border px-3 py-2.5 transition-colors",
        nested ? "rounded-lg" : "rounded-xl",
        unread
          ? "border-accent/35 bg-accent/[0.06] hover:border-accent/55"
          : "border-border bg-surface hover:border-border-strong",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {interactive ? (
          <button
            type="button"
            className="flex min-w-0 flex-col gap-1 border-0 bg-transparent p-0 text-left text-inherit"
            onClick={handleActivate}
          >
            {headerAndTitle}
          </button>
        ) : (
          <div className="flex min-w-0 flex-col gap-1">{headerAndTitle}</div>
        )}

        {(info.actionLabel || foldableBody || (compactMode && expanded)) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {info.actionLabel ? (
              <button
                type="button"
                className="border-0 bg-transparent p-0 text-xs font-medium text-accent-strong hover:underline"
                onClick={handleActivate}
              >
                {info.actionLabel} →
              </button>
            ) : null}
            {!compactMode && foldableBody ? (
              <button
                type="button"
                aria-expanded={expanded}
                className="inline-flex items-center gap-0.5 border-0 bg-transparent p-0 text-xs text-dim hover:text-ink"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleExpand(item.id);
                }}
              >
                {expanded ? "收起全文" : "展开全文"}
              </button>
            ) : null}
            {compactMode && expanded ? (
              <button
                type="button"
                aria-expanded={true}
                className="inline-flex items-center gap-0.5 border-0 bg-transparent p-0 text-xs text-dim hover:text-ink"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleExpand(item.id);
                }}
              >
                收起
              </button>
            ) : null}
          </div>
        )}
      </div>

      {unread ? (
        <button
          type="button"
          className="grid size-7.5 flex-none place-items-center rounded-md border border-transparent bg-transparent text-dim hover:border-border-strong hover:bg-white/5 hover:text-ink"
          aria-label="标为已读"
          title="标为已读"
          onClick={(event) => {
            event.stopPropagation();
            onMarkRead(item.id);
          }}
        >
          <Check className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}

function DiscoveryGroupCard({
  entry,
  expanded,
  compactMode,
  expandedItemIds,
  isReviewer,
  onToggleGroup,
  onToggleItemExpand,
  onMarkRead,
  onMarkManyRead,
  onNavigate,
}: {
  entry: Extract<InboxDisplayEntry, { type: "discovery_group" }>;
  expanded: boolean;
  compactMode: boolean;
  expandedItemIds: ReadonlySet<string>;
  isReviewer: boolean;
  onToggleGroup: (key: string) => void;
  onToggleItemExpand: (id: string) => void;
  onMarkRead: (id: string) => void;
  onMarkManyRead: (ids: readonly string[]) => void;
  onNavigate: (action: NotificationAction) => void;
}) {
  const hasUnread = entry.unreadCount > 0;
  const timeText = formatNotificationTime(entry.latestCreatedAt);

  return (
    <li
      className={clsx(
        "flex flex-col rounded-xl border transition-colors",
        hasUnread
          ? "border-accent/35 bg-accent/[0.06] hover:border-accent/55"
          : "border-border bg-surface hover:border-border-strong",
      )}
    >
      <div className={clsx("flex items-start gap-2 px-3", compactMode && !expanded ? "items-center py-2" : "py-2.5")}>
        <button
          type="button"
          aria-expanded={expanded}
          className={clsx(
            "flex min-w-0 flex-1 border-0 bg-transparent p-0 text-left text-inherit",
            compactMode && !expanded ? "items-center gap-2" : "flex-col gap-1",
          )}
          onClick={() => onToggleGroup(entry.key)}
        >
          {compactMode && !expanded ? (
            <>
              {hasUnread ? (
                <>
                  <span className="size-1.75 flex-none rounded-full bg-accent" aria-hidden="true" title="未读" />
                  <span className="sr-only">未读</span>
                </>
              ) : null}
              <span
                className={clsx(
                  "inline-flex flex-none items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] leading-none font-medium",
                  TONE_BADGE_CLASSES.accent,
                )}
              >
                <Sparkles className="size-2.75" aria-hidden="true" />
                <span>发现页推荐 ×{entry.items.length}</span>
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{entry.title}</span>
              <span className="flex-none text-xs text-dim">{timeText}</span>
              <ChevronRight className="size-3.5 flex-none text-dim" aria-hidden="true" />
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {hasUnread ? (
                  <>
                    <span className="size-1.75 flex-none rounded-full bg-accent" aria-hidden="true" title="未读" />
                    <span className="sr-only">未读</span>
                  </>
                ) : null}
                <span
                  className={clsx(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] leading-none font-medium",
                    TONE_BADGE_CLASSES.accent,
                  )}
                >
                  <Sparkles className="size-2.75" aria-hidden="true" />
                  <span>发现页推荐 · {entry.items.length} 条合并</span>
                </span>
                {hasUnread ? (
                  <span className="rounded-full border border-accent/35 bg-accent/12 px-1.75 py-0.5 text-[0.6875rem] leading-none font-medium text-accent-strong">
                    {entry.unreadCount} 条未读
                  </span>
                ) : null}
                <span className="text-xs text-dim">{timeText}</span>
              </div>
              <div className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{entry.title}</div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-compact text-muted">
                <span>{entry.summary}</span>
                <span className="inline-flex items-center gap-0.5 text-xs font-medium text-accent-strong">
                  {expanded ? (
                    <>
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                      <span>收起明细</span>
                    </>
                  ) : (
                    <>
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                      <span>展开 {entry.items.length} 条明细</span>
                    </>
                  )}
                </span>
              </div>
              {!expanded && entry.distinctPools.length > 0 ? (
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {entry.distinctPools.map((pool) => (
                    <span
                      key={pool}
                      className="rounded-md border border-border bg-bg/55 px-1.5 py-0.5 text-[0.6875rem] leading-none text-dim"
                    >
                      {DISCOVERY_POOL_LABELS[pool]}
                    </span>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </button>

        {hasUnread ? (
          <button
            type="button"
            className="inline-flex h-7.5 flex-none items-center gap-1 rounded-md border border-transparent bg-transparent px-2 text-xs text-dim hover:border-border-strong hover:bg-white/5 hover:text-ink"
            aria-label="将这组发现页推荐全部标为已读"
            title="整组标为已读"
            onClick={(event) => {
              event.stopPropagation();
              onMarkManyRead(entry.unreadIds);
            }}
          >
            <CheckCheck className="size-3.5" aria-hidden="true" />
            <span className="max-sm:hidden">整组已读</span>
          </button>
        ) : null}
      </div>

      {expanded ? (
        <div className="border-t border-border/80 bg-bg/35 px-3 py-2.5">
          <ul className="m-0 flex list-none flex-col gap-1.5 border-l-2 border-accent/30 p-0 pl-2.5">
            {entry.items.map((item) => (
              <NotificationCard
                key={item.id}
                item={item}
                isReviewer={isReviewer}
                compactMode={false}
                expanded={expandedItemIds.has(item.id)}
                nested
                onToggleExpand={onToggleItemExpand}
                onMarkRead={onMarkRead}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

function NotificationEntryList({
  entries,
  compactMode,
  expandedGroupKeys,
  expandedItemIds,
  isReviewer,
  onToggleGroup,
  onToggleItemExpand,
  onMarkRead,
  onMarkManyRead,
  onNavigate,
}: {
  entries: readonly InboxDisplayEntry[];
  compactMode: boolean;
  expandedGroupKeys: ReadonlySet<string>;
  expandedItemIds: ReadonlySet<string>;
  isReviewer: boolean;
  onToggleGroup: (key: string) => void;
  onToggleItemExpand: (id: string) => void;
  onMarkRead: (id: string) => void;
  onMarkManyRead: (ids: readonly string[]) => void;
  onNavigate: (action: NotificationAction) => void;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {entries.map((entry) =>
        entry.type === "discovery_group" ? (
          <DiscoveryGroupCard
            key={entry.key}
            entry={entry}
            expanded={expandedGroupKeys.has(entry.key)}
            compactMode={compactMode}
            expandedItemIds={expandedItemIds}
            isReviewer={isReviewer}
            onToggleGroup={onToggleGroup}
            onToggleItemExpand={onToggleItemExpand}
            onMarkRead={onMarkRead}
            onMarkManyRead={onMarkManyRead}
            onNavigate={onNavigate}
          />
        ) : (
          <NotificationCard
            key={entry.key}
            item={entry.item}
            isReviewer={isReviewer}
            compactMode={compactMode}
            expanded={expandedItemIds.has(entry.item.id)}
            onToggleExpand={onToggleItemExpand}
            onMarkRead={onMarkRead}
            onNavigate={onNavigate}
          />
        ),
      )}
    </ul>
  );
}

function CategoryFilterPills({
  category,
  unreadLabel,
  unreadByKind,
  mutedSet,
  onCategoryChange,
}: {
  category: NotificationCategoryFilter;
  unreadLabel: string | null;
  unreadByKind?: UnreadNotificationsByKind;
  mutedSet: ReadonlySet<NotificationCategoryId>;
  onCategoryChange: (next: NotificationCategoryFilter) => void;
}) {
  return (
    <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0" aria-label="消息分类筛选">
      <button
        type="button"
        aria-pressed={category === "all"}
        className={clsx(
          "inline-flex min-h-7.5 items-center gap-1.25 rounded-full border px-2.5 py-1 text-xs transition-colors",
          category === "all"
            ? "border-accent/55 bg-accent/16 font-medium text-accent-strong"
            : "border-border bg-bg/50 text-muted hover:border-border-strong hover:text-ink",
        )}
        onClick={() => onCategoryChange("all")}
      >
        <span>全部分类</span>
        {unreadLabel ? (
          <span
            className={clsx(
              "rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none",
              category === "all" ? "bg-accent/25 text-accent-strong" : "bg-white/8 text-dim",
            )}
          >
            {unreadLabel}
          </span>
        ) : null}
      </button>

      {NOTIFICATION_CATEGORIES.map((item) => {
        const selected = category === item.id;
        const catUnread = countUnreadForCategory(unreadByKind, item.id);
        const catBadge = formatUnreadBadge(catUnread);
        const isMuted = mutedSet.has(item.id);

        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected}
            className={clsx(
              "inline-flex min-h-7.5 items-center gap-1.25 rounded-full border px-2.5 py-1 text-xs transition-colors",
              selected
                ? "border-accent/55 bg-accent/16 font-medium text-accent-strong"
                : "border-border bg-bg/50 text-muted hover:border-border-strong hover:text-ink",
            )}
            onClick={() => onCategoryChange(item.id)}
          >
            <span>{item.label}</span>
            {isMuted ? <BellOff className="size-3 text-dim" aria-hidden="true" /> : null}
            {catBadge ? (
              <span
                className={clsx(
                  "rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none",
                  selected
                    ? "bg-accent/25 text-accent-strong"
                    : isMuted
                      ? "bg-white/6 text-dim"
                      : "bg-accent/16 text-accent-strong",
                )}
              >
                {catBadge}
              </span>
            ) : null}
            {isMuted ? <span className="sr-only">（已关闭头像提示点）</span> : null}
          </button>
        );
      })}
    </fieldset>
  );
}

function NotificationDotSettingsPanel({
  mutedSet,
  mutedCount,
  onToggleMutedDotCategory,
  onResetMutedDotCategories,
}: {
  mutedSet: ReadonlySet<NotificationCategoryId>;
  mutedCount: number;
  onToggleMutedDotCategory: (category: NotificationCategoryId) => void;
  onResetMutedDotCategories: () => void;
}) {
  return (
    <section
      aria-label="头像提示点设置"
      className="mt-0.5 rounded-xl border border-border-strong bg-surface-raised/65 p-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-compact font-medium text-ink">头像提示点设置</div>
          <p className="mt-0.5 mb-0 text-xs text-dim">关闭后消息仍会保存在收件箱，仅不再点亮头像提示点。</p>
        </div>
        {mutedCount > 0 ? (
          <button
            type="button"
            className="border-0 bg-transparent p-0 text-xs font-medium text-accent-strong hover:underline"
            onClick={onResetMutedDotCategories}
          >
            恢复全部提示
          </button>
        ) : null}
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {NOTIFICATION_CATEGORIES.map((item) => {
          const enabled = !mutedSet.has(item.id);
          return (
            <button
              key={item.id}
              type="button"
              role="switch"
              aria-checked={enabled}
              className={clsx(
                "flex items-center justify-between gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                enabled
                  ? "border-border-strong bg-surface/85 hover:border-accent/45"
                  : "border-border bg-bg/50 hover:border-border-strong",
              )}
              onClick={() => onToggleMutedDotCategory(item.id)}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-compact font-medium text-ink">
                  <span>{item.label}</span>
                  {!enabled ? <span className="text-[0.6875rem] font-normal text-dim">已关闭提示点</span> : null}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-dim">{item.description}</span>
              </span>
              <span
                aria-hidden="true"
                className={clsx(
                  "relative inline-flex h-5 w-9 flex-none items-center rounded-full border transition-colors",
                  enabled ? "border-accent/60 bg-accent/85" : "border-border-strong bg-white/10",
                )}
              >
                <span
                  className={clsx(
                    "inline-block size-3.5 rounded-full transition-transform",
                    enabled ? "translate-x-4.25 bg-accent-ink" : "translate-x-0.75 bg-muted",
                  )}
                />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function EmptyInboxState({ filter, category }: { filter: NotificationFilter; category: NotificationCategoryFilter }) {
  const activeCategoryDef =
    category === "all" ? null : (NOTIFICATION_CATEGORIES.find((item) => item.id === category) ?? null);
  const title =
    filter === "unread"
      ? activeCategoryDef
        ? `「${activeCategoryDef.label}」暂无未读消息`
        : "暂无未读消息"
      : activeCategoryDef
        ? `「${activeCategoryDef.label}」暂无消息`
        : "暂无消息";
  const detail =
    filter === "unread"
      ? activeCategoryDef
        ? "该分类下的消息都已阅读。"
        : "所有站内消息都已阅读。"
      : activeCategoryDef
        ? activeCategoryDef.description
        : "审核结果、作品入选发现推荐、收到推荐语及账号通知会显示在这里。";

  return (
    <div className="py-10 text-center text-sm text-muted">
      <p className="m-0 font-medium text-ink">{title}</p>
      <p className="mt-1.5 mb-0 text-compact text-dim">{detail}</p>
    </div>
  );
}

export function InboxDialogContent({
  items,
  unreadCount,
  unreadByKind,
  mutedDotCategories,
  filter,
  category,
  onFilterChange,
  onCategoryChange,
  onToggleMutedDotCategory,
  onResetMutedDotCategories,
  loading,
  loadingMore,
  markingAll,
  error,
  hasMore,
  isReviewer,
  onReload,
  onLoadMore,
  onMarkRead,
  onMarkManyRead,
  onMarkAllRead,
  onNavigate,
  onClose,
}: {
  items: readonly NotificationItem[];
  unreadCount: number;
  unreadByKind?: UnreadNotificationsByKind;
  mutedDotCategories: readonly NotificationCategoryId[];
  filter: NotificationFilter;
  category: NotificationCategoryFilter;
  onFilterChange: (next: NotificationFilter) => void;
  onCategoryChange: (next: NotificationCategoryFilter) => void;
  onToggleMutedDotCategory: (category: NotificationCategoryId) => void;
  onResetMutedDotCategories: () => void;
  loading: boolean;
  loadingMore: boolean;
  markingAll: boolean;
  error: UserFacingError | null;
  hasMore: boolean;
  isReviewer: boolean;
  onReload: () => void;
  onLoadMore: () => void;
  onMarkRead: (id: string) => void;
  onMarkManyRead: (ids: readonly string[]) => void;
  onMarkAllRead: () => void;
  onNavigate: (action: NotificationAction) => void;
  onClose: () => void;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [compactMode, setCompactMode] = useState(false);
  const [readCollapsed, setReadCollapsed] = useState(false);
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(() => new Set());
  const [expandedItemIds, setExpandedItemIds] = useState<Set<string>>(() => new Set());

  const mutedSet = useMemo(() => new Set<NotificationCategoryId>(mutedDotCategories), [mutedDotCategories]);
  const unreadLabel = formatUnreadBadge(unreadCount);
  const scopeUnreadCount = countUnreadForCategory(unreadByKind, category, unreadCount);
  const scopeUnreadLabel = formatUnreadBadge(scopeUnreadCount);

  const { unreadItems, readItems } = useMemo(() => {
    const partitioned = partitionNotificationsByReadState(items);
    return { unreadItems: partitioned.unread, readItems: partitioned.read };
  }, [items]);

  const unreadEntries = useMemo(() => groupInboxEntries(unreadItems), [unreadItems]);
  const readEntries = useMemo(() => groupInboxEntries(readItems), [readItems]);
  const flatEntries = useMemo(() => groupInboxEntries(items), [items]);
  const showReadDivider = filter === "all" && unreadItems.length > 0 && readItems.length > 0;

  const toggleGroup = (key: string) => {
    setExpandedGroupKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleItemExpand = (id: string) => {
    setExpandedItemIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCompactMode = () => {
    setCompactMode((prev) => !prev);
    setExpandedItemIds(new Set());
  };

  const markAllLabel = markingAll ? "处理中…" : category === "all" ? "全部已读" : "本类全部已读";

  return (
    <>
      <DialogHeader className="flex flex-none flex-col gap-1.5 max-sheet:px-4 max-sheet:pt-3.5 max-sheet:pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            className="mobile-sheet-back hidden min-h-10 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-sm text-ink max-sheet:inline-flex [&_svg]:size-4"
            onClick={onClose}
          >
            <ArrowLeft aria-hidden="true" />
            <span>返回</span>
          </button>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>收件箱</span>
            {unreadLabel ? (
              <span className="rounded-full border border-accent/45 bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent-strong">
                {unreadLabel} 条未读
              </span>
            ) : null}
          </DialogTitle>
        </div>
        <DialogDescription>审核结果、发现页推荐、收到推荐语及账号动态会显示在这里。</DialogDescription>
      </DialogHeader>

      <div className="flex flex-none flex-col gap-2 border-b border-border px-5 py-2.5 max-sheet:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset
            className="m-0 inline-flex items-center gap-1 rounded-lg border border-border bg-bg/60 p-0.5"
            aria-label="阅读状态筛选"
          >
            {(
              [
                ["all", "全部"],
                ["unread", scopeUnreadLabel ? `未读 (${scopeUnreadLabel})` : "未读"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={clsx(
                  "min-h-8 rounded-md px-3 text-compact transition-colors",
                  filter === key ? "bg-surface-raised font-medium text-ink shadow-xs" : "text-muted hover:text-ink",
                )}
                onClick={() => onFilterChange(key)}
              >
                {label}
              </button>
            ))}
          </fieldset>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={compactMode}
              onClick={toggleCompactMode}
              title={compactMode ? "展开全部正文" : "切换为紧凑单行视图"}
            >
              {compactMode ? (
                <ChevronsUpDown className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronsDownUp className="size-3.5" aria-hidden="true" />
              )}
              <span>{compactMode ? "展开全部" : "收起正文"}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant={settingsOpen ? "secondary" : "ghost"}
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((prev) => !prev)}
              className={clsx(
                mutedDotCategories.length > 0 && !settingsOpen && "text-accent-strong hover:text-accent-strong",
              )}
            >
              {mutedDotCategories.length > 0 ? (
                <BellOff className="size-3.5" aria-hidden="true" />
              ) : (
                <Bell className="size-3.5" aria-hidden="true" />
              )}
              <span>提醒设置</span>
              {mutedDotCategories.length > 0 ? (
                <span className="rounded-full bg-accent/18 px-1.5 py-0.5 text-[0.6875rem] leading-none text-accent-strong">
                  静默 {mutedDotCategories.length}
                </span>
              ) : null}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={loading}
              onClick={onReload}
              title="刷新消息"
              aria-label="刷新消息"
            >
              <RefreshCcw className={clsx("size-3.5", loading && "animate-spin")} aria-hidden="true" />
              <span className="max-sm:hidden">刷新</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={scopeUnreadCount <= 0 || markingAll || loading}
              onClick={onMarkAllRead}
            >
              <Check className="size-3.5" aria-hidden="true" />
              <span>{markAllLabel}</span>
            </Button>
          </div>
        </div>

        <CategoryFilterPills
          category={category}
          unreadLabel={unreadLabel}
          unreadByKind={unreadByKind}
          mutedSet={mutedSet}
          onCategoryChange={onCategoryChange}
        />

        {settingsOpen ? (
          <NotificationDotSettingsPanel
            mutedSet={mutedSet}
            mutedCount={mutedDotCategories.length}
            onToggleMutedDotCategory={onToggleMutedDotCategory}
            onResetMutedDotCategories={onResetMutedDotCategories}
          />
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3 max-sheet:px-4">
        {error && items.length > 0 ? (
          <InlineErrorBanner error={error} onRetry={onReload} retrying={loading} className="mb-3" />
        ) : null}

        {loading && items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted" role="status">
            正在加载消息…
          </p>
        ) : error && items.length === 0 ? (
          <LoadErrorPanel
            title="无法加载站内消息"
            description="这只是暂时读取失败，您的消息不会丢失。"
            error={error}
            retrying={loading}
            onRetry={onReload}
          />
        ) : items.length === 0 ? (
          <EmptyInboxState filter={filter} category={category} />
        ) : showReadDivider ? (
          <div className="flex flex-col gap-3.5">
            <section aria-label="未读消息">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-accent-strong">
                <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                <span>未读消息 · {unreadItems.length} 条</span>
              </div>
              <NotificationEntryList
                entries={unreadEntries}
                compactMode={compactMode}
                expandedGroupKeys={expandedGroupKeys}
                expandedItemIds={expandedItemIds}
                isReviewer={isReviewer}
                onToggleGroup={toggleGroup}
                onToggleItemExpand={toggleItemExpand}
                onMarkRead={onMarkRead}
                onMarkManyRead={onMarkManyRead}
                onNavigate={onNavigate}
              />
            </section>

            <section aria-label="已读消息">
              <button
                type="button"
                aria-expanded={!readCollapsed}
                className="mb-2 flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-bg/45 px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:text-ink"
                onClick={() => setReadCollapsed((prev) => !prev)}
              >
                <span className="inline-flex items-center gap-1.5">
                  {readCollapsed ? (
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  )}
                  <span>已读消息 · {readItems.length} 条</span>
                </span>
                <span className="text-dim">{readCollapsed ? "点击展开" : "收起"}</span>
              </button>
              {!readCollapsed ? (
                <NotificationEntryList
                  entries={readEntries}
                  compactMode={compactMode}
                  expandedGroupKeys={expandedGroupKeys}
                  expandedItemIds={expandedItemIds}
                  isReviewer={isReviewer}
                  onToggleGroup={toggleGroup}
                  onToggleItemExpand={toggleItemExpand}
                  onMarkRead={onMarkRead}
                  onMarkManyRead={onMarkManyRead}
                  onNavigate={onNavigate}
                />
              ) : null}
            </section>
          </div>
        ) : (
          <NotificationEntryList
            entries={flatEntries}
            compactMode={compactMode}
            expandedGroupKeys={expandedGroupKeys}
            expandedItemIds={expandedItemIds}
            isReviewer={isReviewer}
            onToggleGroup={toggleGroup}
            onToggleItemExpand={toggleItemExpand}
            onMarkRead={onMarkRead}
            onMarkManyRead={onMarkManyRead}
            onNavigate={onNavigate}
          />
        )}

        {hasMore ? (
          <div className="mt-3 flex justify-center">
            <Button type="button" size="sm" variant="secondary" disabled={loadingMore} onClick={onLoadMore}>
              {loadingMore ? "加载中…" : "加载更多"}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-none items-center justify-between gap-2 border-t border-border px-5 py-3 text-xs text-dim max-sheet:px-4 max-sheet:pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
        <span>
          站内消息保留 90 天{mutedDotCategories.length > 0 ? ` · 已静默 ${mutedDotCategories.length} 类提示点` : ""}
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          关闭
        </Button>
      </div>
    </>
  );
}
