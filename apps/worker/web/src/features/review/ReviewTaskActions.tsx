import { REVIEW_BTN_DANGER, REVIEW_BTN_PRIMARY, REVIEW_BTN_SECONDARY } from "./reviewStyles";

const ACTION_BTN_MOBILE =
  "max-md:min-h-8.5 max-md:min-w-15 max-md:flex-1 max-md:whitespace-nowrap max-md:px-2 max-md:py-1.5";
const DECISION_BTN_MOBILE =
  "max-md:min-h-[38px] max-md:flex-[1_1_calc(50%_-_4px)] max-md:whitespace-nowrap max-md:px-2 max-md:py-1.5";

export function ReviewTaskActions({
  clearSelection,
  busy,
  checking,
  position,
  total,
  moveSelection,
  snooze,
  openDecision,
  manualApproval,
}: {
  clearSelection: () => void;
  busy: boolean;
  checking: boolean;
  position: number;
  total: number;
  moveSelection: (direction: -1 | 1) => void;
  snooze: () => void;
  openDecision: (value: "approve" | "reject") => void;
  manualApproval: boolean;
}) {
  return (
    <div className="sticky bottom-0 z-[4] flex items-center gap-3 rounded-b-lg border-t border-border bg-surface-raised px-5 py-3 max-md:flex-col max-md:items-stretch max-md:gap-1.5 max-md:rounded-none max-md:bg-bg max-md:px-3 max-md:pt-2 max-md:pb-[max(8px,env(safe-area-inset-bottom))]">
      <button
        className={`${REVIEW_BTN_SECONDARY} max-md:hidden`}
        type="button"
        disabled={busy}
        onClick={clearSelection}
      >
        返回队列
      </button>
      <div className="flex flex-1 items-center gap-2 max-md:flex-wrap max-md:gap-1.5" data-testid="review-action-bar">
        <button
          className={`${REVIEW_BTN_SECONDARY} ${ACTION_BTN_MOBILE}`}
          type="button"
          disabled={busy || position <= 1}
          onClick={() => moveSelection(-1)}
        >
          上一个
        </button>
        <span className="min-w-11 text-center text-compact tabular-nums text-muted max-md:min-w-8.5 max-md:flex-none max-md:text-xs">
          {position > 0 ? position : "–"}/{total}
        </span>
        <button
          className={`${REVIEW_BTN_SECONDARY} ${ACTION_BTN_MOBILE}`}
          type="button"
          disabled={busy || position <= 0 || position >= total}
          onClick={() => moveSelection(1)}
        >
          下一个
        </button>
        <span className="flex-1 max-md:hidden" />
        <button
          className={`${REVIEW_BTN_SECONDARY} ${ACTION_BTN_MOBILE}`}
          type="button"
          disabled={busy}
          title="移至队列末尾并切换到下一条"
          onClick={snooze}
        >
          稍后处理
        </button>
        <button
          className={`${REVIEW_BTN_PRIMARY} ${DECISION_BTN_MOBILE}`}
          type="button"
          disabled={busy || checking}
          title={checking ? "检查完成前不能批准" : "主动重新检查可选"}
          onClick={() => openDecision("approve")}
          data-testid="review-approve"
        >
          {manualApproval ? "人工批准" : "批准"}
        </button>
        <button
          className={`${REVIEW_BTN_DANGER} ${DECISION_BTN_MOBILE}`}
          type="button"
          disabled={busy || checking}
          title={checking ? "检查完成前不能拒绝" : undefined}
          onClick={() => openDecision("reject")}
          data-testid="review-reject"
        >
          拒绝
        </button>
      </div>
    </div>
  );
}
