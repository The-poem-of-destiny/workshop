import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { AdminSubmissionDetail, AdminSubmissionListItem, SubmissionDiff } from "../../api";
import { api, formatUserError, subscribeSessionChange } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useReviewDetailCache } from "./useReviewDetailCache";

type ReviewSelectionOptions = {
  syncRow: (detail: AdminSubmissionDetail) => void;
  onResolved: () => void;
  items: AdminSubmissionListItem[];
  visibleItems: AdminSubmissionListItem[];
  setPolling: (value: boolean) => void;
  onError: (message: string) => void;
};
export function useReviewSelection({
  syncRow,
  onResolved,
  items,
  visibleItems,
  setPolling,
  onError,
}: ReviewSelectionOptions) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminSubmissionDetail | null>(null);
  const [diff, setDiff] = useState<SubmissionDiff | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const taskScroll = useRef<HTMLDivElement | null>(null);
  const selectGuard = useSessionRequestGuard();
  const retryDecision = useRef<{ kind: "approve" | "reject"; versionId: string; reason: string } | null>(null);
  const { cache, inflight, loadDetail, invalidateDetail, clearCache } = useReviewDetailCache();

  function nextId(id: string): string | null {
    const index = items.findIndex((item) => item.id === id);
    return index >= 0 ? (items[index + 1]?.id ?? null) : null;
  }

  function prefetch(id: string | null): void {
    if (!id || cache.current.has(id) || inflight.current.has(id)) return;
    void loadDetail(id).catch(() => undefined);
  }

  function clearSelection(): void {
    retryDecision.current = null;
    selectedRef.current = null;
    setSelectedId(null);
    setDetail(null);
    setDiff(null);
    setDiffError(null);
    setDetailError(null);
    setLoadingDetail(false);
    setPolling(false);
    setDecision(null);
    setReason("");
  }
  const clearSessionSelection = useEffectEvent(() => clearSelection());
  useEffect(() => {
    const unsubscribe = subscribeSessionChange(() => clearSessionSelection());
    return () => {
      selectedRef.current = null;
      unsubscribe();
    };
  }, []);
  async function select(id: string): Promise<void> {
    if (selectedRef.current === null)
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const req = selectGuard.begin();
    const isCurrent = () => req.isCurrent() && selectedRef.current === id;
    if (selectedRef.current !== id) {
      retryDecision.current = null;
      const pane = taskScroll.current?.closest(".review-detail-pane");
      if (pane && pane.getBoundingClientRect().top < 0) pane.scrollIntoView({ block: "start" });
      taskScroll.current?.scrollTo({ top: 0 });
    }
    setPolling(false);
    selectedRef.current = id;
    setSelectedId(id);
    setDetailError(null);
    setDiffError(null);
    setReason("");
    setDecision(null);
    const cached = cache.current.get(id);
    if (!cached) {
      setLoadingDetail(true);
      setDetail(null);
      setDiff(null);
    }
    try {
      const value = cached ?? (await loadDetail(id));
      if (!isCurrent()) return;
      if (value.detail.submission.status !== "pending") {
        clearSelection();
        onResolved();
        return;
      }
      syncRow(value.detail);
      setDetail(value.detail);
      setDiff(value.diff);
      setDiffError(value.diffError);
      setPolling(value.detail.submission.checkStatus === "queued" || value.detail.submission.checkStatus === "running");
      prefetch(nextId(id));
    } catch (value) {
      if (!isCurrent()) return;
      const message = formatUserError(value);
      setDetailError(message);
      onError(message);
    } finally {
      if (isCurrent()) setLoadingDetail(false);
    }
  }
  async function reloadDiff(): Promise<void> {
    const id = selectedRef.current;
    if (!id) return;
    const req = selectGuard.begin();
    setDiffError(null);
    try {
      const nextDiff = await api.adminDiff(id);
      if (!req.isCurrent() || selectedRef.current !== id) return;
      setDiff(nextDiff);
    } catch (value) {
      if (!req.isCurrent() || selectedRef.current !== id) return;
      setDiffError(formatUserError(value));
    }
  }
  function moveSelection(direction: -1 | 1): void {
    if (!visibleItems.length) return;
    const index = selectedId ? visibleItems.findIndex((item) => item.id === selectedId) : -1;
    const next = visibleItems[Math.min(Math.max(index + direction, 0), visibleItems.length - 1)];
    if (next) void select(next.id);
  }
  return {
    selectedRef,
    returnFocus,
    taskScroll,
    clearSelection,
    select,
    setReason,
    setDecision,
    clearCache,
    invalidateDetail,
    setDetail,
    detail,
    setDiff,
    diff,
    setDiffError,
    diffError,
    reloadDiff,
    prefetch,
    selectedId,
    retryDecision,
    moveSelection,
    loadingDetail,
    detailError,
    busy,
    decision,
    reason,
    setBusy,
  };
}
