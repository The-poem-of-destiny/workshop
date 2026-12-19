import { clsx } from "clsx";
import { ArrowLeft, Check, RefreshCcw } from "lucide-react";
import type { NotificationItem } from "../../api";
import { Button } from "../../components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import {
  formatNotificationTime,
  formatUnreadBadge,
  type NotificationAction,
  type NotificationFilter,
  type NotificationTone,
  presentNotification,
} from "./notificationModel";

const TONE_BADGE_CLASSES: Record<NotificationTone, string> = {
  success: "border-[#a5ddc4]/35 bg-[#a5ddc4]/12 text-[#a5ddc4]",
  warning: "border-warning/40 bg-warning/12 text-warning",
  accent: "border-accent/45 bg-accent/14 text-accent-strong",
  neutral: "border-border-strong bg-white/5 text-muted",
};

export function InboxDialogContent({
  items,
  unreadCount,
  filter,
  onFilterChange,
  loading,
  loadingMore,
  markingAll,
  error,
  hasMore,
  isReviewer,
  onReload,
  onLoadMore,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
  onClose,
}: {
  items: readonly NotificationItem[];
  unreadCount: number;
  filter: NotificationFilter;
  onFilterChange: (next: NotificationFilter) => void;
  loading: boolean;
  loadingMore: boolean;
  markingAll: boolean;
  error: string | null;
  hasMore: boolean;
  isReviewer: boolean;
  onReload: () => void;
  onLoadMore: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigate: (action: NotificationAction) => void;
  onClose: () => void;
}) {
  const unreadLabel = formatUnreadBadge(unreadCount);

  return (
    <>
      <DialogHeader className="flex flex-col gap-2 max-sheet:px-4 max-sheet:pt-3.5 max-sheet:pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            className="mobile-sheet-back hidden min-h-10 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-sm text-ink max-sheet:inline-flex [&_svg]:size-4"
            onClick={onClose}
          >
            <ArrowLeft aria-hidden="true" />
            <span>返回</span>
          </button>
          <DialogTitle className="flex items-center gap-2">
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

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2.5 max-sheet:px-4">
        <fieldset
          className="m-0 inline-flex items-center gap-1 rounded-lg border border-border bg-bg/60 p-0.5"
          aria-label="消息筛选"
        >
          {(
            [
              ["all", "全部"],
              ["unread", unreadLabel ? `未读 (${unreadLabel})` : "未读"],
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

        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" disabled={loading} onClick={onReload} title="刷新消息">
            <RefreshCcw className={clsx("size-3.5", loading && "animate-spin")} aria-hidden="true" />
            <span>刷新</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={unreadCount <= 0 || markingAll || loading}
            onClick={onMarkAllRead}
          >
            <Check className="size-3.5" aria-hidden="true" />
            <span>{markingAll ? "处理中…" : "全部已读"}</span>
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3 max-sheet:px-4">
        {error ? (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-danger/35 bg-danger/10 px-3 py-2.5 text-sm text-danger">
            <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
            <Button type="button" size="sm" variant="ghost" onClick={onReload}>
              重试
            </Button>
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted" role="status">
            正在加载消息…
          </p>
        ) : items.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted">
            <p className="m-0 font-medium text-ink">{filter === "unread" ? "暂无未读消息" : "暂无消息"}</p>
            <p className="mt-1.5 mb-0 text-compact text-dim">
              {filter === "unread"
                ? "所有站内消息都已阅读。"
                : "审核结果、作品入选发现推荐、收到推荐语及账号通知会显示在这里。"}
            </p>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {items.map((item) => {
              const unread = item.readAt === null;
              const info = presentNotification(item, { isReviewer });
              const timeText = formatNotificationTime(item.createdAt);
              const handleActivate = () => {
                if (unread) onMarkRead(item.id);
                if (info.action) onNavigate(info.action);
              };

              const interactive = unread || info.action !== null;
              const content = (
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
                  <p className="m-0 text-compact leading-relaxed text-muted [overflow-wrap:anywhere]">{info.body}</p>
                  {info.actionLabel ? (
                    <span className="mt-0.5 text-xs font-medium text-accent-strong">{info.actionLabel} →</span>
                  ) : null}
                </>
              );

              return (
                <li
                  key={item.id}
                  className={clsx(
                    "flex items-start gap-2 rounded-xl border px-3 py-2.5 transition-colors",
                    unread
                      ? "border-accent/35 bg-accent/[0.06] hover:border-accent/55"
                      : "border-border bg-surface hover:border-border-strong",
                  )}
                >
                  {interactive ? (
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 flex-col gap-1 border-0 bg-transparent p-0 text-left text-inherit"
                      onClick={handleActivate}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="flex min-w-0 flex-1 flex-col gap-1">{content}</div>
                  )}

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
            })}
          </ul>
        )}

        {hasMore ? (
          <div className="mt-3 flex justify-center">
            <Button type="button" size="sm" variant="secondary" disabled={loadingMore} onClick={onLoadMore}>
              {loadingMore ? "加载中…" : "加载更多"}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3 text-xs text-dim max-sheet:px-4 max-sheet:pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
        <span>站内消息保留 90 天</span>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          关闭
        </Button>
      </div>
    </>
  );
}
