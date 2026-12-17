import { useEffect, useEffectEvent, useState } from "react";
import { api, formatUserError, type MyRecommendationsResponse } from "../../api";
import { ReviewDecisionDialog } from "./ReviewDecisionDialog";
import { ReviewEvidence } from "./ReviewEvidence";
import { ReviewQueue } from "./ReviewQueue";
import { ReviewTaskActions } from "./ReviewTaskActions";
import { ReviewTaskDialog } from "./ReviewTaskDialog";
import { useReviewDecision } from "./useReviewDecision";
import { useReviewEvidence } from "./useReviewEvidence";
import { useReviewQueue } from "./useReviewQueue";
import "./review.css";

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
    <details className="review-my-recs">
      <summary>
        我的编辑推荐（{myRecs.items.length}
        {myRecs.limit !== null ? ` / ${myRecs.limit}` : ""}）
      </summary>
      <div className="review-my-recs-body">
        <p className="review-muted">有效期 14 或 30 天，到期自动移出并释放名额，改评语不延长期限。</p>
        {myRecs.items.length === 0 ? (
          <p className="review-muted">暂无生效中的编辑推荐。</p>
        ) : (
          <div className="review-my-recs-list">
            {myRecs.items.map((item) => (
              <div key={item.id} className="review-my-rec-row">
                <div className="review-my-rec-info">
                  <div className="review-my-rec-title">
                    <button type="button" className="link-button" onClick={() => onOpenProject?.(item.projectId)}>
                      {item.projectTitle}
                    </button>
                    <span className="review-muted">
                      剩 {Math.max(1, Math.ceil((Date.parse(item.expiresAt) - Date.now()) / 86_400_000))} 天（至{" "}
                      {item.expiresAt.slice(0, 10)}）
                    </span>
                  </div>
                  <p className="review-muted">{item.comment}</p>
                </div>
                <button
                  type="button"
                  className="review-button review-button-danger"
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

export function ReviewWorkbench({
  onError,
  onNotice,
  onOpenProject,
  onDirtyChange,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onOpenProject?: (projectId: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [myRecs, setMyRecs] = useState<MyRecommendationsResponse | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const loadMyRecs = useEffectEvent(() => {
    void api
      .myRecommendations()
      .then(setMyRecs, (reason) => onError(`加载我的编辑推荐失败：${formatUserError(reason)}`));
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
        (reason) => onError(`撤回失败：${formatUserError(reason)}`),
      )
      .finally(() => setWithdrawingId(null));
  };
  const queue = useReviewQueue({ onError, onNotice });
  const decisionState = useReviewDecision({ ...queue, onError, onNotice });
  const evidence = useReviewEvidence({ ...queue, ...decisionState, onError, onNotice });
  const {
    refresh,
    loadingQueue,
    counts,
    query,
    setQuery,
    visibleItems,
    items,
    selectedId,
    queueError,
    select,
    moveSelection,
    prefetch,
    nextCursor,
    loadingMore,
    loadMore,
    clearSelection,
    loadingDetail,
    detailError,
    detail,
    snooze,
    busy,
    diff,
    position,
    decision,
    setDecision,
    setReason,
    reason,
  } = queue;
  const {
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
  } = decisionState;
  const { exporting, exportMarkdown, downloadKind, download } = evidence;
  const hasUnsavedReason = decision !== null && detail !== null && trimmedReason.length > 0;
  useEffect(() => {
    onDirtyChange(hasUnsavedReason);
    return () => onDirtyChange(false);
  }, [hasUnsavedReason, onDirtyChange]);

  const conflictNotice = decisionConflict ? (
    <p className="review-decision-conflict" role="alert">
      《{decisionConflict.title}》 · 第 {decisionConflict.versionNo} 版：提交状态或版本已变化，请重新核对内容后再决定。
    </p>
  ) : null;

  return (
    <div className="review-workbench" data-testid="review-workbench">
      <header className="review-header">
        <div>
          <p className="review-eyebrow">内容审核</p>
          <h2>审核台</h2>
          <p className="review-subtitle">核对提交内容与检查报告，确认无误后放行发布。</p>
        </div>
        <button
          className="review-button review-button-secondary"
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

      {myRecs ? (
        <MyRecommendationsSection
          myRecs={myRecs}
          withdrawingId={withdrawingId}
          onWithdraw={withdrawRec}
          onOpenProject={onOpenProject}
        />
      ) : null}

      <section className="review-counts" aria-label="提交状态计数">
        {counts ? (
          <>
            <span>
              <b>{counts.pending}</b> 待审核
            </span>
            <span>
              <b>{counts.checking}</b> 检查中
            </span>
            <span>
              <b>{counts.approved}</b> 已通过
            </span>
            <span>
              <b>{counts.rejected}</b> 已退回
            </span>
          </>
        ) : (
          <span className="review-muted">状态计数加载中...</span>
        )}
      </section>

      <div className="review-columns">
        <ReviewQueue
          selectedId={selectedId}
          items={items}
          counts={counts}
          query={query}
          setQuery={setQuery}
          loadingQueue={loadingQueue}
          queueError={queueError}
          decisionWarning={selectedId === null ? conflictNotice : null}
          refresh={refresh}
          visibleItems={visibleItems}
          select={select}
          moveSelection={moveSelection}
          prefetch={prefetch}
          nextCursor={nextCursor}
          loadingMore={loadingMore}
          loadMore={loadMore}
        />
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
                className="review-button review-button-secondary"
                type="button"
                disabled={busy || checking || loadingQueue}
                title="主动重检可选；未运行也可依据冻结内容作人工决定"
                onClick={() => void recheck()}
              >
                重新检查
              </button>
              <button
                className="review-button review-button-secondary"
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
            select={select}
            detail={detail}
            checking={checking}
            busy={busy || loadingQueue}
            routeGate={routeGate}
            report={report}
            diff={diff}
            downloadKind={downloadKind}
            download={download}
            openDecision={openDecision}
            onError={onError}
            onNotice={onNotice}
          />
        </ReviewTaskDialog>
      </div>

      <ReviewDecisionDialog
        detail={detail}
        decision={decision}
        manualApproval={manualApproval}
        busy={busy}
        confirmDisabled={confirmDisabled}
        submitDecision={submitDecision}
        setDecision={setDecision}
        setReason={setReason}
        routeGate={routeGate}
        checkFailed={checkFailed}
        blockingFindings={blockingFindings}
        reason={reason}
        trimmedReason={trimmedReason}
      />
    </div>
  );
}
