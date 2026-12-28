import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  AdminSubmissionDetail,
  AdminSubmissionListItem,
  AdminSubmissionListResponse,
  ReportRequiredError,
  UserFacingError,
} from "../../api";
import { api, formatUserErrorDetail, subscribeSessionChange } from "../../api";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useReviewTask } from "./useReviewTask";

type QueueCheckStatus = AdminSubmissionListItem["checkStatus"];

const knownCheckStatuses: readonly QueueCheckStatus[] = ["queued", "running", "done", "needs_human", "failed"];

/** The detail DTO widens the check status to a string; map it back onto the queue contract. */
function toQueueCheckStatus(value: string): QueueCheckStatus | null {
  return knownCheckStatuses.find((status) => status === value) ?? null;
}

function filterQueueItems(items: AdminSubmissionListItem[], query: string): AdminSubmissionListItem[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return items;
  return items.filter((item) =>
    [item.projectTitle, item.author.name, item.id, item.status, item.gate ?? "", item.checkStatus]
      .join(" ")
      .toLocaleLowerCase()
      .includes(normalized),
  );
}

function mergeUniqueQueueItems(
  previous: AdminSubmissionListItem[],
  incoming: AdminSubmissionListItem[],
): AdminSubmissionListItem[] {
  const seen = new Set(previous.map((item) => item.id));
  return [...previous, ...incoming.filter((item) => !seen.has(item.id))];
}

function nextVisibleItem(visibleItems: AdminSubmissionListItem[], currentId: string): AdminSubmissionListItem | null {
  const index = visibleItems.findIndex((item) => item.id === currentId);
  return visibleItems[index + 1] ?? visibleItems[index - 1] ?? null;
}

type Queue = {
  items: AdminSubmissionListItem[];
  counts: AdminSubmissionListResponse["counts"] | null;
  nextCursor: string | null;
  query: string;
  continuation: { resolvedId: string; nextId: string | null } | null;
};

const emptyQueue: Queue = { items: [], counts: null, nextCursor: null, query: "", continuation: null };

function applyDecision(queue: Queue, id: string, decision: "approve" | "reject"): Queue {
  const { items, counts, query } = queue;
  const next = nextVisibleItem(filterQueueItems(items, query), id);
  const status = decision === "approve" ? "approved" : "rejected";
  return {
    ...queue,
    items: items.filter((item) => item.id !== id),
    counts: counts && { ...counts, pending: Math.max(0, counts.pending - 1), [status]: counts[status] + 1 },
    continuation: { resolvedId: id, nextId: next?.id ?? null },
  };
}

type ReviewQueueOptions = {
  accountIsCurrent: () => boolean;
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
};
export function useReviewQueue({ onError, onNotice, accountIsCurrent }: ReviewQueueOptions) {
  const [queue, setQueue] = useState(emptyQueue);
  const { items, counts, nextCursor, query, continuation } = queue;
  const [loading, setLoading] = useState<"refresh" | "more" | null>("refresh");
  const [queueError, setQueueError] = useState<UserFacingError | null>(null);
  const { busy, run } = useAsyncAction(onError, accountIsCurrent);
  const queueGuard = useSessionRequestGuard();
  const pendingPage = useRef<{ acceptCounts: boolean } | null>(null);

  function syncRow({ submission }: AdminSubmissionDetail) {
    const gate = submission.routeGate ?? submission.clientGate;
    const status = toQueueCheckStatus(submission.checkStatus);
    setQueue((previous) => ({
      ...previous,
      items: previous.items.map((item) =>
        item.id === submission.id ? { ...item, gate, checkStatus: status ?? item.checkStatus } : item,
      ),
    }));
  }

  const visibleItems = useMemo(() => filterQueueItems(items, query), [items, query]);
  const selection = useReviewTask({
    syncRow,
    onResolved: () => void refresh(),
    items,
    onNotice,
    onError,
  });
  const { selected, clearSelection, select, selectedId, invalidateDetail } = selection;
  const position = selectedId ? visibleItems.findIndex((item) => item.id === selectedId) + 1 : 0;
  function moveSelection(direction: -1 | 1) {
    const next = visibleItems[Math.min(Math.max(position - 1 + direction, 0), visibleItems.length - 1)];
    if (next) void select(next.id);
  }
  const leaveHiddenRow = useEffectEvent(() => {
    if (!continuation || continuation.resolvedId !== selectedId) return clearSelection();
    if (continuation.nextId) void select(continuation.nextId);
    else clearSelection();
    if (items.length < 5) void loadMore();
  });
  useLayoutEffect(() => {
    if (selectedId && position === 0) leaveHiddenRow();
  }, [selectedId, position]);
  useEffect(
    () =>
      subscribeSessionChange(() => {
        queueGuard.invalidate();
        pendingPage.current = null;
        setQueue(emptyQueue);
        setQueueError(null);
        setLoading(null);
      }),
    [queueGuard],
  );

  async function load(cursor?: string): Promise<void> {
    if (cursor && pendingPage.current) return;
    const req = queueGuard.begin();
    const page = { acceptCounts: !busy };
    pendingPage.current = page;
    setLoading(cursor ? "more" : "refresh");
    if (!cursor) setQueueError(null);
    try {
      const result = await api.adminSubmissions("pending", cursor);
      if (!req.isCurrent()) return;
      if (cursor) {
        const { acceptCounts } = page;
        setQueue((current) => ({
          ...current,
          items: mergeUniqueQueueItems(current.items, result.items),
          counts: acceptCounts ? result.counts : current.counts,
          nextCursor: result.nextCursor,
        }));
        return;
      }
      setQueue((current) => ({ ...current, ...result, continuation: null }));
      // A fresh queue can reflect another reviewer's recheck, even for prefetched rows.
      selection.clearCache();
      const current = selected.current?.id;
      if (current && result.items.some((item) => item.id === current)) void select(current);
      else if (current) clearSelection();
    } catch (value) {
      if (!req.isCurrent()) return;
      const formatted = formatUserErrorDetail(value);
      if (cursor) onError(formatted);
      else setQueueError(formatted);
    } finally {
      if (req.isCurrent()) {
        pendingPage.current = null;
        setLoading(null);
      }
    }
  }

  function refresh() {
    return load();
  }

  async function loadMore() {
    if (nextCursor) await load(nextCursor);
  }

  function runReview(task: (isCurrent: () => boolean) => Promise<void>) {
    // A concurrent page can include the decision before its receipt or predate it.
    // Accept its rows, but only let the receipt adjust counts for this decision.
    if (pendingPage.current) pendingPage.current.acceptCounts = false;
    return run(task);
  }

  async function recheck(): Promise<void> {
    const { detail } = selection;
    if (!detail || detail.submission.id !== selectedId || selection.checking || loading === "refresh") return;
    const id = detail.submission.id;
    await run(async (isCurrent) => {
      invalidateDetail(id);
      try {
        const result = await api.adminRecheck(id);
        if (isCurrent() && selection.acceptRecheck(detail, toQueueCheckStatus(result.status) ?? "queued")) {
          onNotice("已重新排队检查，完成后会自动刷新当前提交。");
        }
      } catch (reason) {
        if (isCurrent() && selected.current?.id === id) onError(formatUserErrorDetail(reason));
      }
    });
  }

  function advance(currentId: string, decision: "approve" | "reject"): void {
    invalidateDetail(currentId);
    setQueue((current) => applyDecision(current, currentId, decision));
  }
  const loadInitial = useEffectEvent(refresh);
  useEffect(() => {
    void loadInitial();
  }, []);

  function snooze(): void {
    if (!selectedId) return;
    const current = items.find((item) => item.id === selectedId);
    if (!current) return;
    const next = nextVisibleItem(visibleItems, selectedId);
    setQueue((previous) => ({
      ...previous,
      items: [...previous.items.filter((item) => item.id !== selectedId), current],
    }));
    if (next) void select(next.id);
    onNotice("已把当前提交移到队列末尾，稍后再处理。");
  }

  return {
    ...selection,
    refresh,
    loadingQueue: loading === "refresh",
    counts,
    query,
    setQuery: (query: string) => setQueue((current) => ({ ...current, query })),
    visibleItems,
    items,
    queueError,
    nextCursor,
    loadingMore: loading !== null,
    loadMore,
    snooze,
    moveSelection,
    position,
    advance,
    busy,
    runReview,
    recheck,
  };
}
