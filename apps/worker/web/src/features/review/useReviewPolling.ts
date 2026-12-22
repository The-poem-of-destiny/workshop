import { useEffect, useEffectEvent } from "react";
import type { AdminSubmissionDetail } from "../../api";
import { api, formatUserError, getSessionGeneration } from "../../api";
import type { useReviewSelection } from "./useReviewSelection";

type ReviewPollingOptions = Pick<
  ReturnType<typeof useReviewSelection>,
  "clearSelection" | "selectedId" | "selectedRef" | "setDetail" | "setDiff" | "setDiffError" | "invalidateDetail"
> & {
  polling: boolean;
  setPolling: (value: boolean) => void;
  syncRow: (detail: AdminSubmissionDetail) => void;
  refresh: () => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
};
export function useReviewPolling({
  polling,
  selectedId,
  selectedRef,
  setDetail,
  setDiff,
  setDiffError,
  invalidateDetail,
  syncRow,
  clearSelection,
  setPolling,
  refresh,
  onError,
  onNotice,
}: ReviewPollingOptions) {
  const syncFromEffect = useEffectEvent(syncRow);
  const clearResolved = useEffectEvent(clearSelection);
  const refreshFromEffect = useEffectEvent(() => void refresh());
  const reportNotice = useEffectEvent((message: string) => onNotice(message));
  const reportError = useEffectEvent((message: string) => onError(message));
  const isSelected = useEffectEvent((id: string) => selectedRef.current === id);
  const invalidateFromEffect = useEffectEvent((id: string) => invalidateDetail(id));
  useEffect(() => {
    refreshFromEffect();
  }, []);

  // Check the open queued/running submission every 10s while visible, for at most 120s of wall time.
  useEffect(() => {
    if (!polling || !selectedId) return;
    const id = selectedId;
    let cancelled = false;
    let stopped = false;
    const sessionGeneration = getSessionGeneration();
    let inFlight = false;
    let resumePending = false;
    const isCurrent = () => !cancelled && !stopped && sessionGeneration === getSessionGeneration() && isSelected(id);
    let timer: number | undefined;
    const startedAt = Date.now();
    const settle = (message: string) => {
      if (cancelled) return;
      stopped = true;
      setPolling(false);
      reportNotice(message);
    };
    const refreshCompletedCheck = async () => {
      setDiff(null);
      setDiffError(null);
      try {
        const nextDiff = await api.adminDiff(id);
        if (!isCurrent()) return;
        setDiff(nextDiff);
        setDiffError(null);
      } catch (value) {
        if (!isCurrent()) return;
        // The diff refresh is best-effort; record error so incremental focus fails open.
        setDiffError(formatUserError(value));
      }
      if (!isCurrent()) return;
      settle("检查已完成，报告已刷新。");
    };
    const tick = async () => {
      if (!isCurrent() || document.hidden || inFlight) return;
      if (Date.now() - startedAt > 120_000) {
        settle("检查仍未结束，请稍后手动刷新。");
        return;
      }
      inFlight = true;
      try {
        const next = await api.adminSubmission(id);
        if (!isCurrent() || document.hidden) return;
        invalidateFromEffect(id);
        if (next.submission.status !== "pending") {
          clearResolved();
          reportNotice("这条提交已不在待审队列。");
          refreshFromEffect();
          return;
        }
        setDetail(next);
        syncFromEffect(next);
        if (next.submission.checkStatus !== "queued" && next.submission.checkStatus !== "running") {
          await refreshCompletedCheck();
          return;
        }
        if (!document.hidden) timer = window.setTimeout(() => void tick(), 10_000);
      } catch (value) {
        if (!isCurrent()) return;
        stopped = true;
        setPolling(false);
        reportError(formatUserError(value));
      } finally {
        inFlight = false;
        if (resumePending && isCurrent()) {
          resumePending = false;
          if (timer !== undefined) window.clearTimeout(timer);
          void tick();
        }
      }
    };
    const onVisibilityChange = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (document.hidden) {
        resumePending = false;
      } else if (inFlight) {
        resumePending = true;
      } else {
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (!document.hidden) timer = window.setTimeout(() => void tick(), 10_000);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [polling, selectedId, setPolling, setDetail, setDiff, setDiffError]);
}
