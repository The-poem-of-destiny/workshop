import type { ReactNode } from "react";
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
    <aside className="review-queue" aria-label="待审核队列">
      <div className="review-queue-head">
        <div className="review-section-heading">
          <div>
            <h3>待审核队列</h3>
            <p>{items.length ? "点击条目查看审核证据" : "当前页没有待处理提交"}</p>
          </div>
          <span className="review-queue-total" data-testid="review-queue-count">
            已加载 {items.length} / 待审 {counts?.pending ?? "…"}
          </span>
        </div>
        {decisionWarning}

        <div className="review-search">
          <label htmlFor="review-queue-search">搜索当前队列</label>
          <div className="review-search-row">
            <input
              id="review-queue-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="项目名、作者或提交编号…"
              autoComplete="off"
            />
            <span className="review-search-count">
              {visibleItems.length}/{items.length}
            </span>
          </div>
        </div>
      </div>

      <div className="review-queue-scroll">
        {loadingQueue && items.length === 0 ? (
          <p className="review-state" role="status">
            正在加载队列...
          </p>
        ) : queueError && items.length === 0 ? (
          <div className="review-state review-state-error" role="alert">
            <strong>队列加载失败</strong>
            <span>{queueError}</span>
            <button className="review-button review-button-secondary" type="button" onClick={() => void refresh()}>
              重试
            </button>
          </div>
        ) : items.length === 0 ? (
          <p className="review-state">暂无待处理提交。</p>
        ) : visibleItems.length === 0 ? (
          <p className="review-state">当前搜索没有匹配项。</p>
        ) : (
          <div className="review-queue-list">
            {visibleItems.map((item) => (
              <button
                className={`review-queue-item${item.id === selectedId ? " is-selected" : ""}`}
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
                <span className="review-queue-item-main">
                  <strong>{item.projectTitle}</strong>
                  <span>{item.author.name}</span>
                  <small>
                    {formatDate(item.submittedAt)} · {checkStatusLabels[item.checkStatus] ?? item.checkStatus} ·{" "}
                    {item.projectVisibility === "public" ? "公开" : "私有"}
                  </small>
                </span>
                <span className={`review-gate review-gate-${item.gate ?? "missing"}`}>
                  {gateLabels[item.gate ?? "missing"] ?? item.gate}
                </span>
              </button>
            ))}
          </div>
        )}
        {nextCursor ? (
          <button className="review-load-more" type="button" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? "加载中..." : "加载更多提交"}
          </button>
        ) : null}
      </div>
    </aside>
  );
}
