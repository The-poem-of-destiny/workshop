import { clsx } from "clsx";
import type { ReactNode } from "react";
import { REVIEW_BTN_SECONDARY, REVIEW_SECTION_HEAD_CLASS, reviewGateClass } from "./reviewStyles";
import type { useReviewQueue } from "./useReviewQueue";

const checkStatusLabels: Record<string, string> = {
  queued: "排队中",
  running: "检查中",
  done: "已完成",
  needs_human: "需人工确认",
  failed: "失败",
};

const gateLabels: Record<string, string> = {
  pass: "通过",
  warn: "提示",
  block: "阻断",
  missing: "未预检",
};

function formatDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });
}

export function ReviewQueue({
  selectedId,
  items,
  counts,
  query,
  setQuery,
  loadingQueue,
  queueError,
  decisionWarning,
  refresh,
  visibleItems,
  select,
  moveSelection,
  prefetch,
  nextCursor,
  loadingMore,
  loadMore,
}: {
  selectedId: ReturnType<typeof useReviewQueue>["selectedId"];
  items: ReturnType<typeof useReviewQueue>["items"];
  counts: ReturnType<typeof useReviewQueue>["counts"];
  query: ReturnType<typeof useReviewQueue>["query"];
  setQuery: ReturnType<typeof useReviewQueue>["setQuery"];
  loadingQueue: ReturnType<typeof useReviewQueue>["loadingQueue"];
  queueError: ReturnType<typeof useReviewQueue>["queueError"];
  decisionWarning: ReactNode;
  refresh: ReturnType<typeof useReviewQueue>["refresh"];
  visibleItems: ReturnType<typeof useReviewQueue>["visibleItems"];
  select: ReturnType<typeof useReviewQueue>["select"];
  moveSelection: ReturnType<typeof useReviewQueue>["moveSelection"];
  prefetch: ReturnType<typeof useReviewQueue>["prefetch"];
  nextCursor: ReturnType<typeof useReviewQueue>["nextCursor"];
  loadingMore: ReturnType<typeof useReviewQueue>["loadingMore"];
  loadMore: ReturnType<typeof useReviewQueue>["loadMore"];
}) {
  return (
    <aside
      className="sticky top-[calc(var(--header-height)_+_12px)] flex max-h-[calc(100dvh_-_var(--header-height)_-_24px)] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface max-[1099px]:static max-[1099px]:max-h-none max-[1099px]:overflow-visible"
      aria-label="待审核队列"
    >
      <div className="flex-none border-b border-border px-4 pb-3 pt-3.5">
        <div className={REVIEW_SECTION_HEAD_CLASS}>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h3 className="m-0 text-base tracking-normal text-ink">待审核队列</h3>
            <p className="mb-0 mt-1.5 text-compact leading-normal text-muted">
              {items.length ? "点击条目查看审核证据" : "当前页没有待处理提交"}
            </p>
          </div>
          <span className="flex-none text-compact tabular-nums text-muted" data-testid="review-queue-count">
            已加载 {items.length} / 待审 {counts?.pending ?? "…"}
          </span>
        </div>
        {decisionWarning}

        <div className="mt-3 grid gap-1.5">
          <label htmlFor="review-queue-search" className="text-xs font-semibold text-muted">
            搜索当前队列
          </label>
          <div className="flex items-center gap-2">
            <input
              id="review-queue-search"
              type="search"
              className="min-h-9 w-full min-w-0 flex-auto rounded-md border border-border-strong bg-surface-muted px-2.5 py-1.5 text-sm text-ink placeholder:text-dim focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent/20"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="项目名、作者或提交编号…"
              autoComplete="off"
            />
            <span className="flex-none text-xs tabular-nums text-muted">
              {visibleItems.length}/{items.length}
            </span>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain px-3 pb-3.5 pt-1.5 max-[1099px]:overflow-visible">
        {loadingQueue && items.length === 0 ? (
          <p className="my-5 grid gap-2 text-compact leading-normal text-muted" role="status">
            正在加载队列...
          </p>
        ) : queueError && items.length === 0 ? (
          <div className="my-5 grid gap-2 text-compact leading-normal text-danger" role="alert">
            <strong className="text-ink">队列加载失败</strong>
            <span>{queueError}</span>
            <button className={REVIEW_BTN_SECONDARY} type="button" onClick={() => void refresh()}>
              重试
            </button>
          </div>
        ) : items.length === 0 ? (
          <p className="my-5 grid gap-2 text-compact leading-normal text-muted">暂无待处理提交。</p>
        ) : visibleItems.length === 0 ? (
          <p className="my-5 grid gap-2 text-compact leading-normal text-muted">当前搜索没有匹配项。</p>
        ) : (
          <div className="mt-2.5 grid gap-1">
            {visibleItems.map((item) => (
              <button
                className={clsx(
                  "flex min-h-20 w-full items-start justify-between gap-3 rounded-lg border border-transparent border-b-border bg-transparent p-3.5 text-left text-ink transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  item.id === selectedId && "border-accent-border bg-accent-soft",
                )}
                type="button"
                aria-current={item.id === selectedId ? "true" : undefined}
                key={item.id}
                onClick={() => void select(item.id)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    moveSelection(1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    moveSelection(-1);
                  }
                }}
                onMouseEnter={() => prefetch(item.id)}
                onFocus={() => prefetch(item.id)}
                data-testid="review-queue-item"
              >
                <span className="grid min-w-0 gap-1">
                  <strong className="truncate text-sm font-semibold">{item.projectTitle}</strong>
                  <span className="truncate text-compact text-muted">{item.author.name}</span>
                  <small className="truncate text-xs text-dim">
                    {formatDate(item.submittedAt)} · {checkStatusLabels[item.checkStatus] ?? item.checkStatus} ·{" "}
                    {item.projectVisibility === "public" ? "公开" : "私有"}
                  </small>
                </span>
                <span className={reviewGateClass(item.gate)}>{gateLabels[item.gate ?? "missing"] ?? item.gate}</span>
              </button>
            ))}
          </div>
        )}
        {nextCursor ? (
          <button
            className="mt-3 min-h-9 w-full rounded-md border border-border bg-transparent text-compact text-muted transition-colors hover:enabled:border-accent hover:enabled:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "加载中..." : "加载更多提交"}
          </button>
        ) : null}
      </div>
    </aside>
  );
}
