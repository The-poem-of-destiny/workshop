import type { AdminSubmissionListItem } from "../../api";
import { api, formatUserError, getSessionGeneration } from "../../api";
import type { useReviewQueue } from "./useReviewQueue";

type QueueCheckStatus = AdminSubmissionListItem["checkStatus"];

const knownCheckStatuses: readonly QueueCheckStatus[] = ["queued", "running", "done", "needs_human", "failed"];

/** The detail DTO widens the check status to a string; map it back onto the queue contract. */
function toQueueCheckStatus(value: string): QueueCheckStatus | null {
  return knownCheckStatuses.find((status) => status === value) ?? null;
}
type ReviewRecheckOptions = Pick<
  ReturnType<typeof useReviewQueue>,
  | "detail"
  | "selectedId"
  | "selectedRef"
  | "setBusy"
  | "invalidateDetail"
  | "setDetail"
  | "setDiff"
  | "setDiffError"
  | "setItems"
  | "setPolling"
> & { onError: (message: string) => void; onNotice: (message: string) => void };
export function useReviewRecheck({
  detail,
  selectedId,
  selectedRef,
  setBusy,
  invalidateDetail,
  setDetail,
  setDiff,
  setDiffError,
  setItems,
  setPolling,
  onError,
  onNotice,
}: ReviewRecheckOptions) {
  async function recheck(): Promise<void> {
    if (!selectedId) return;
    const currentId = selectedId;
    const sessionGeneration = getSessionGeneration();
    invalidateDetail(currentId);
    setBusy(true);
    try {
      const result = await api.adminRecheck(currentId);
      if (sessionGeneration !== getSessionGeneration()) return;
      // Submission counts track review decisions, not the independent checker lifecycle.
      invalidateDetail(currentId);
      const nextStatus: QueueCheckStatus = toQueueCheckStatus(result.status) ?? "queued";
      setItems((previous) =>
        previous.map((item) =>
          item.id === currentId
            ? { ...item, gate: detail?.submission.clientGate ?? null, checkStatus: nextStatus }
            : item,
        ),
      );
      if (selectedRef.current !== currentId) return;
      setDiff(null);
      setDiffError(null);
      setDetail((previous) =>
        previous
          ? {
              ...previous,
              submission: {
                ...previous.submission,
                checkStatus: nextStatus,
                routeGate: null,
                checkReport: null,
                checkReportHash: null,
                checkError: null,
                checkAttempts: 0,
                reportCleanedAt: null,
                durationMs: null,
                checkedAt: null,
                checkerVersion: null,
              },
            }
          : previous,
      );
      setPolling(true);
      onNotice("已重新排队检查，完成后会自动刷新当前提交。");
    } catch (value) {
      if (sessionGeneration !== getSessionGeneration() || selectedRef.current !== currentId) return;
      onError(formatUserError(value));
    } finally {
      setBusy(false);
    }
  }
  return recheck;
}
