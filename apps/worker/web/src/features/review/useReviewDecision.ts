import { useEffect, useState } from "react";
import { ApiError, api, formatUserError, getSessionGeneration } from "../../api";
import { clearSubmissionSource } from "./source-files";
import type { useReviewQueue } from "./useReviewQueue";

type ReviewDecisionOptions = ReturnType<typeof useReviewQueue> & {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
};
type DecisionConflict = {
  submissionId: string;
  title: string;
  versionNo: number;
  session: number;
};

export function useReviewDecision({
  detail,
  report,
  reason,
  decision,
  draft,
  setDraft,
  selectedId,
  runReview,
  invalidateDetail,
  advance,
  select,
  position,
  loadingQueue,
  checking,
  selected,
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
  const routeGate = detail?.submission.routeGate ?? report?.routeGate ?? null;
  const checkFailed = detail?.submission.checkStatus === "failed";
  /** No usable server gate: the decision has to be recorded as a manual approval. */
  const manualApproval =
    Boolean(detail) &&
    (routeGate === "block" ||
      routeGate === null ||
      checkFailed ||
      detail?.submission.clientGate === "missing" ||
      detail?.submission.clientGate === "block");
  const trimmedReason = reason.trim();
  const canDecide = !loadingQueue && !checking && position > 0 && detail?.submission.status === "pending";
  const reasonError = trimmedReason
    ? null
    : decision === "reject"
      ? "拒绝审核必须填写理由。"
      : decision === "approve" && manualApproval
        ? "人工批准需要填写说明（至少 1 个字符）。"
        : null;
  const confirmDisabled = !canDecide || !!reasonError;
  function openDecision(kind: "approve" | "reject", prefillReason?: string): void {
    if (!canDecide) return;
    const versionId = detail.version.id;
    const retry = draft?.phase === "retry" && draft.kind === kind && draft.versionId === versionId;
    setDraft({ phase: "open", kind, versionId, reason: prefillReason ?? (retry ? draft.reason : "") });
  }
  async function submitDecision(): Promise<void> {
    if (!canDecide || !decision || !detail || !selectedId) return;
    const currentDecision = decision;
    const currentId = selectedId;
    const sessionGeneration = getSessionGeneration();
    if (reasonError) {
      onError(reasonError);
      return;
    }
    await runReview(async (isCurrent) => {
      try {
        await api.adminReview(currentId, {
          decision: currentDecision,
          reason: trimmedReason || undefined,
          versionId: detail.version.id,
          manifestHash: detail.version.manifestHash ?? undefined,
          reportHash: detail.submission.checkReportHash ?? undefined,
        });
        if (!isCurrent()) return;
        setDraft(null);
        setConflict(null);
        onNotice(currentDecision === "approve" ? "已通过审核。" : "已拒绝审核。");
        clearSubmissionSource(currentId);
        advance(currentId, currentDecision);
      } catch (value) {
        if (!isCurrent()) return;
        if (value instanceof ApiError && value.status === 409) {
          if (selected.current?.id !== currentId) return;
          setDraft({ phase: "retry", kind: currentDecision, versionId: detail.version.id, reason });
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
      }
    });
  }
  return {
    checking,
    decisionConflict,
    routeGate,
    report,
    openDecision,
    manualApproval,
    confirmDisabled,
    submitDecision,
    checkFailed,
    trimmedReason,
  };
}
