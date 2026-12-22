import { useEffect, useMemo, useState } from "react";
import { ApiError, api, formatUserError, getSessionGeneration } from "../../api";
import { isBlockingFinding, parseCheckReport } from "./check-report";
import { clearSubmissionSource } from "./source-files";
import type { useReviewQueue } from "./useReviewQueue";
import { useReviewRecheck } from "./useReviewRecheck";

type ReviewDecisionOptions = Pick<
  ReturnType<typeof useReviewQueue>,
  | "detail"
  | "reason"
  | "decision"
  | "setReason"
  | "setDecision"
  | "selectedId"
  | "setBusy"
  | "invalidateDetail"
  | "setDiff"
  | "setDiffError"
  | "setCounts"
  | "advance"
  | "select"
  | "retryDecision"
  | "position"
  | "loadingQueue"
  | "polling"
  | "setItems"
  | "selectedRef"
  | "setDetail"
  | "setPolling"
> & { onError: (message: string) => void; onNotice: (message: string) => void };
type DecisionConflict = {
  submissionId: string;
  title: string;
  versionNo: number;
  session: number;
};

export function useReviewDecision({
  detail,
  reason,
  decision,
  setReason,
  setDecision,
  selectedId,
  setBusy,
  invalidateDetail,
  setDiff,
  setDiffError,
  setCounts,
  advance,
  select,
  retryDecision,
  position,
  loadingQueue,
  polling,
  setItems,
  selectedRef,
  setDetail,
  setPolling,
  onError,
  onNotice,
}: ReviewDecisionOptions) {
  const [conflict, setConflict] = useState<DecisionConflict | null>(null);
  const loadedId = detail?.submission.id;
  useEffect(() => {
    // Keep the warning in the queue after a withdrawal, but retire it once a different task loads.
    if (loadedId) setConflict((current) => (current?.submissionId === loadedId ? current : null));
  }, [loadedId]);
  const decisionConflict =
    conflict?.session === getSessionGeneration() && (selectedId === null || selectedId === conflict.submissionId)
      ? conflict
      : null;
  const report = useMemo(() => {
    if (!detail) return null;
    return parseCheckReport(detail.submission.checkReport);
  }, [detail]);

  const routeGate = detail?.submission.routeGate ?? report?.routeGate ?? null;
  const checkFailed = detail?.submission.checkStatus === "failed";
  // A completed report still owns this poll until its comparison has settled.
  const checking =
    polling || detail?.submission.checkStatus === "queued" || detail?.submission.checkStatus === "running";
  /** No usable server gate: the decision has to be recorded as a manual approval. */
  const manualApproval =
    Boolean(detail) &&
    (routeGate === "block" ||
      routeGate === null ||
      checkFailed ||
      detail?.submission.clientGate === "missing" ||
      detail?.submission.clientGate === "block");
  const blockingFindings = (report?.findings ?? []).filter(isBlockingFinding);
  const trimmedReason = reason.trim();
  const canDecide = !loadingQueue && !checking && position > 0 && detail?.submission.status === "pending";
  const confirmDisabled =
    !canDecide ||
    (decision === "reject"
      ? trimmedReason.length === 0
      : decision === "approve" && manualApproval
        ? trimmedReason.length === 0
        : false);
  function openDecision(kind: "approve" | "reject", prefillReason?: string): void {
    if (!canDecide) return;
    const retry = retryDecision.current;
    if (prefillReason !== undefined) {
      setReason(prefillReason);
    } else {
      setReason(retry?.kind === kind && retry.versionId === detail.version.id ? retry.reason : "");
    }
    retryDecision.current = null;
    setDecision(kind);
  }
  async function submitDecision(): Promise<void> {
    if (!canDecide || !decision || !detail || !selectedId) return;
    const currentDecision = decision;
    const currentId = selectedId;
    const sessionGeneration = getSessionGeneration();
    if (currentDecision === "reject" && !trimmedReason) {
      onError("拒绝审核必须填写理由。");
      return;
    }
    if (currentDecision === "approve" && manualApproval && trimmedReason.length === 0) {
      onError("人工批准需要填写说明（至少 1 个字符）。");
      return;
    }
    setBusy(true);
    try {
      await api.adminReview(currentId, {
        decision: currentDecision,
        reason: trimmedReason || undefined,
        versionId: detail.version.id,
        manifestHash: detail.version.manifestHash ?? undefined,
        reportHash: detail.submission.checkReportHash ?? undefined,
      });
      if (sessionGeneration !== getSessionGeneration()) return;
      setDecision(null);
      setReason("");
      setConflict(null);
      onNotice(currentDecision === "approve" ? "已通过审核。" : "已拒绝审核。");
      clearSubmissionSource(currentId);
      invalidateDetail(currentId);
      setCounts((previous) => {
        if (!previous) return previous;
        const decremented = Math.max(0, previous.pending - 1);
        return currentDecision === "approve"
          ? { ...previous, pending: decremented, approved: previous.approved + 1 }
          : { ...previous, pending: decremented, rejected: previous.rejected + 1 };
      });
      advance(currentId);
    } catch (value) {
      if (sessionGeneration !== getSessionGeneration()) return;
      if (value instanceof ApiError && value.status === 409) {
        if (selectedRef.current !== currentId) return;
        retryDecision.current = { kind: currentDecision, versionId: detail.version.id, reason };
        invalidateDetail(currentId);
        setConflict({
          submissionId: currentId,
          title: detail.version.title,
          versionNo: detail.version.versionNo,
          session: sessionGeneration,
        });
        await select(currentId);
      } else {
        onError(formatUserError(value));
      }
    } finally {
      setBusy(false);
    }
  }

  const recheck = useReviewRecheck({
    detail,
    selectedId,
    selectedRef,
    setBusy,
    invalidateDetail,
    setDiff,
    setDiffError,
    setDetail,
    setItems,
    setPolling,
    onError,
    onNotice,
  });
  return {
    checking,
    decisionConflict,
    recheck,
    routeGate,
    report,
    openDecision,
    manualApproval,
    confirmDisabled,
    submitDecision,
    checkFailed,
    blockingFindings,
    trimmedReason,
  };
}
