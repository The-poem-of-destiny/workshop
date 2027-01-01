import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  api,
  type MyRecommendationsResponse,
  type ReportRequiredError,
  type UserFacingError,
  withErrorPrefix,
} from "../../api";
import { InlineErrorBanner } from "../../components/ui/error-state";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { ReviewDecisionDialog } from "./ReviewDecisionDialog";
import { ReviewEvidence } from "./ReviewEvidence";
import { ReviewQueue } from "./ReviewQueue";
import { ReviewTaskActions } from "./ReviewTaskActions";
import { ReviewTaskDialog } from "./ReviewTaskDialog";
import {
  REVIEW_BTN_DANGER,
  REVIEW_BTN_SECONDARY,
  REVIEW_EYEBROW_CLASS,
  REVIEW_MUTED_CLASS,
  REVIEW_SUMMARY_FOCUS,
} from "./reviewStyles";
import { useReviewDecision } from "./useReviewDecision";
import { useReviewEvidence } from "./useReviewEvidence";
import { useReviewQueue } from "./useReviewQueue";

function MyRecommendationsSection({
  myRecs,
  withdrawingId,
  onWithdraw,
  onOpenProject,
}: {
  myRecs: MyRecommendationsResponse;
  withdrawingId: string | null;
  onWithdraw: (item: MyRecommendationsResponse["items"][number]) => void;
  onOpenProject?: (projectId: string) => void;
}) {
  return (
    <details className="border-b border-border py-1.5">
      <summary className={`${REVIEW_SUMMARY_FOCUS} py-2 text-compact font-semibold text-ink`}>
        我的编辑推荐（{myRecs.items.length}
        {myRecs.limit !== null ? ` / ${myRecs.limit}` : ""}）
      </summary>
      <div className="grid gap-2.5 pb-3 pt-1">
        <p className={REVIEW_MUTED_CLASS}>
          有效期可设为 1～90 天，默认 30 天。到期自动移出并释放名额，改评语不延长期限。
        </p>
        {myRecs.items.length === 0 ? (
          <p className={REVIEW_MUTED_CLASS}>暂无生效中的编辑推荐。</p>
        ) : (
          <div className="grid gap-2.5">
            {myRecs.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-x-4 gap-y-3.5 rounded-lg border border-border bg-surface px-4 py-3.5 transition-colors hover:border-border-strong hover:bg-surface-raised max-md:flex-col max-md:items-stretch"
              >
                <div className="grid min-w-0 gap-1">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5">
                    <button
                      type="button"
                      className="cursor-pointer border-0 bg-transparent p-0 font-inherit text-accent underline hover:text-accent-strong"
                      onClick={() => onOpenProject?.(item.projectId)}
                    >
                      {item.projectTitle}
                    </button>
                    <span className="text-compact text-muted">
                      剩 {Math.max(1, Math.ceil((Date.parse(item.expiresAt) - Date.now()) / 86_400_000))} 天（至{" "}
                      {item.expiresAt.slice(0, 10)}）
                    </span>
                  </div>
                  <p className={REVIEW_MUTED_CLASS}>{item.comment}</p>
                </div>
                <button
                  type="button"
                  className={REVIEW_BTN_DANGER}
                  disabled={withdrawingId === item.id}
                  onClick={() => onWithdraw(item)}
                >
                  {withdrawingId === item.id ? "撤回中…" : "撤回"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

function useStableCallback<Args extends unknown[], Result>(fn: (...args: Args) => Result): (...args: Args) => Result {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...args: Args) => ref.current(...args), []);
}

export function ReviewWorkbench({
  onError,
  onNotice,
  onOpenProject,
  onDirtyChange,
}: {
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
  onOpenProject?: (projectId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [myRecs, setMyRecs] = useState<MyRecommendationsResponse | null>(null);
  const [loadingMyRecs, setLoadingMyRecs] = useState(true);
  const [myRecsError, setMyRecsError] = useState<UserFacingError | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const myRecsGuard = useSessionRequestGuard();
  const loadMyRecs = useEffectEvent(() => {
    const req = myRecsGuard.begin();
    setLoadingMyRecs(true);
    setMyRecsError(null);
    void api
      .myRecommendations()
      .then(
        (data) => {
          if (!req.isCurrent()) return;
          setMyRecs(data);
          setMyRecsError(null);
        },
        (reason) => {
          if (!req.isCurrent()) return;
          const formatted = withErrorPrefix("加载我的编辑推荐失败：", reason);
          setMyRecsError(formatted);
          onError(formatted);
        },
      )
      .finally(() => {
        if (req.isCurrent()) setLoadingMyRecs(false);
      });
  });
  useEffect(() => {
    loadMyRecs();
  }, []);
  const withdrawRec = (item: MyRecommendationsResponse["items"][number]) => {
    if (withdrawingId) return;
    setWithdrawingId(item.id);
    void api
      .playerRecommendation(item.projectId, { projectVersionId: item.projectVersionId }, true)
      .then(
        () => {
          setMyRecs((prev) => (prev ? { ...prev, items: prev.items.filter((x) => x.id !== item.id) } : prev));
          onNotice("编辑推荐已撤回。");
        },
        (reason) => onError(withErrorPrefix("撤回失败：", reason)),
      )
      .finally(() => setWithdrawingId(null));
  };
  const queue = useReviewQueue({ onError, onNotice });
  const decisionState = useReviewDecision({ ...queue, onError, onNotice });
  const evidence = useReviewEvidence({ ...queue, ...decisionState, onError, onNotice });
  const {
    refresh,
    loadingQueue,
    queueError,
    counts,
    visibleItems,
    selectedId,
    moveSelection,
    clearSelection,
    detail,
    diff,
    loadingDetail,
    detailError,
    diffError,
    snooze,
    busy,
    position,
    decision,
  } = queue;
  const { checking, decisionConflict, recheck, openDecision, manualApproval, trimmedReason, routeGate, report } =
    decisionState;
  const { exporting, exportMarkdown, downloadKind } = evidence;
  const stableSelect = useStableCallback(queue.select);
  const stableReloadDiff = useStableCallback(queue.reloadDiff);
  const stableOpenDecision = useStableCallback(openDecision);
  const stableDownload = useStableCallback(evidence.download);
  const stableOnError = useStableCallback(onError);
  const stableOnNotice = useStableCallback(onNotice);
  const hasUnsavedReason = decision !== null && detail !== null && trimmedReason.length > 0;
  useEffect(() => {
    onDirtyChange(hasUnsavedReason);
    return () => onDirtyChange(false);
  }, [hasUnsavedReason, onDirtyChange]);

  const conflictNotice = decisionConflict ? (
    <p
      className="mb-0 mt-4 border-l-2 border-warning bg-warning/10 px-3 py-2 text-compact leading-normal text-warning [overflow-wrap:anywhere]"
      role="alert"
    >
      《{decisionConflict.title}》 · 第 {decisionConflict.versionNo} 版：提交状态或版本已变化，请重新核对内容后再决定。
    </p>
  ) : null;

  return (
    <div className="min-w-0 text-ink">
      <header className="flex items-start justify-between gap-5 border-b border-border pb-4 max-md:flex-col max-md:items-stretch max-md:gap-3">
        <div>
          <p className={REVIEW_EYEBROW_CLASS}>内容审核</p>
          <h2 className="mb-0 mt-0.5 text-heading leading-tight tracking-normal text-ink">审核台</h2>
          <p className="mb-0 mt-1.5 text-compact leading-normal text-muted">
            核对提交内容与检查报告，确认无误后放行发布。
          </p>
        </div>
        <button
          className={`${REVIEW_BTN_SECONDARY} max-md:self-start`}
          type="button"
          onClick={() => {
            void refresh();
            void loadMyRecs();
          }}
          disabled={loadingQueue || busy}
        >
          {loadingQueue ? "刷新中..." : "刷新队列"}
        </button>
      </header>

      {myRecsError ? (
        <InlineErrorBanner
          error={myRecsError}
          retrying={loadingMyRecs}
          onRetry={() => loadMyRecs()}
          className="my-2.5"
        />
      ) : null}

      {myRecs ? (
        <MyRecommendationsSection
          myRecs={myRecs}
          withdrawingId={withdrawingId}
          onWithdraw={withdrawRec}
          onOpenProject={onOpenProject}
        />
      ) : null}

      <section
        className="flex min-h-11 flex-wrap items-center gap-x-5 gap-y-2 border-b border-border text-compact text-muted"
        aria-label="提交状态计数"
      >
        {counts ? (
          (
            [
              [counts.pending, "待审核"],
              [counts.checking, "检查中"],
              [counts.approved, "已通过"],
              [counts.rejected, "已退回"],
            ] as const
          ).map(([value, label]) => (
            <span key={label} className="whitespace-nowrap">
              <b className="mr-1.5 text-base tabular-nums text-ink">{value}</b> {label}
            </span>
          ))
        ) : loadingQueue ? (
          <span className="text-compact text-muted">状态计数加载中...</span>
        ) : queueError ? (
          <span className="text-compact text-danger">状态计数加载失败</span>
        ) : (
          <span className="text-compact text-muted">暂无状态计数</span>
        )}
      </section>

      <div className="mt-4 grid grid-cols-[minmax(320px,360px)_minmax(0,1fr)] items-start gap-6 max-[1099px]:mt-3.5 max-[1099px]:block">
        <ReviewQueue queue={queue} decisionWarning={selectedId === null ? conflictNotice : null} />
        <ReviewTaskDialog
          selectedId={selectedId}
          detail={detail}
          busy={busy}
          decision={decision}
          clearSelection={clearSelection}
          returnFocus={queue.returnFocus}
          taskScroll={queue.taskScroll}
          headerActions={
            <>
              <button
                className={REVIEW_BTN_SECONDARY}
                type="button"
                disabled={busy || checking || loadingQueue}
                title="主动重检可选；未运行也可依据冻结内容作人工决定"
                onClick={() => void recheck()}
              >
                重新检查
              </button>
              <button
                className={REVIEW_BTN_SECONDARY}
                type="button"
                disabled={exporting}
                onClick={() => void exportMarkdown()}
              >
                {exporting ? "导出中..." : "导出复核 Markdown"}
              </button>
            </>
          }
          footer={
            <ReviewTaskActions
              clearSelection={clearSelection}
              busy={busy || loadingQueue}
              checking={checking}
              position={position}
              total={visibleItems.length}
              moveSelection={moveSelection}
              snooze={snooze}
              openDecision={openDecision}
              manualApproval={manualApproval}
            />
          }
        >
          {selectedId !== null ? conflictNotice : null}
          <ReviewEvidence
            selectedId={selectedId}
            loadingDetail={loadingDetail}
            detailError={detailError}
            diffError={diffError}
            detail={detail}
            diff={diff}
            busy={busy || loadingQueue}
            checking={checking}
            routeGate={routeGate}
            report={report}
            downloadKind={downloadKind}
            onSelect={stableSelect}
            onReloadDiff={stableReloadDiff}
            onOpenDecision={stableOpenDecision}
            onDownload={stableDownload}
            onError={stableOnError}
            onNotice={stableOnNotice}
          />
        </ReviewTaskDialog>
      </div>

      <ReviewDecisionDialog queue={queue} state={decisionState} />
    </div>
  );
}
