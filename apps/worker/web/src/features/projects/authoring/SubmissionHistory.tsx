import { clsx } from "clsx";
import type { AuthorSubmission, UserFacingError } from "../../../api";
import { InlineErrorBanner, LoadErrorPanel } from "../../../components/ui/error-state";
import { CHECK_STATUS_LABELS, formatDateTime, GATE_TEXT, SUBMISSION_STATUS_LABELS } from "./status";

const STATUS_BORDER: Record<string, string> = {
  rejected: "border-l-danger",
  approved: "border-l-[#8fae74]",
  pending: "border-l-warning",
  checking: "border-l-warning",
};

/** Frozen submission timeline, including explicit author withdrawals. */
export function SubmissionHistory({
  items,
  loading = false,
  error,
  busy,
  onRetry,
  onWithdraw,
}: {
  items: readonly AuthorSubmission[];
  loading?: boolean;
  error: UserFacingError | null;
  busy: boolean;
  onRetry?: () => void;
  onWithdraw: (submission: AuthorSubmission) => void;
}) {
  return (
    <section className="grid gap-2.5 border-t border-border pt-3">
      <div>
        <h3 className="m-0 text-base text-ink">提交与审核记录</h3>
      </div>
      {error && items.length > 0 ? (
        <InlineErrorBanner title="无法刷新提交历史" error={error} onRetry={onRetry} retrying={loading} />
      ) : null}
      {loading && items.length === 0 ? (
        <p className="m-0 text-compact text-muted" role="status">
          正在加载提交记录…
        </p>
      ) : null}
      {!loading && error && items.length === 0 ? (
        <LoadErrorPanel
          title="无法加载提交历史"
          description="暂时无法读取该项目的提交与审核记录，您已提交的记录不会丢失。"
          error={error}
          retrying={loading}
          onRetry={onRetry}
        />
      ) : null}
      {!loading && !error && items.length === 0 ? <p className="m-0 text-compact text-dim">还没有提交记录。</p> : null}
      <ol className="m-0 grid list-none gap-2 p-0">
        {items.map((item) => (
          <li
            className={clsx(
              "submission-item grid gap-1 rounded-md border border-border border-l-2 bg-surface-muted px-3 py-2.5",
              STATUS_BORDER[item.status] ?? "border-l-border-strong",
            )}
            key={item.id}
          >
            <div className="flex flex-wrap justify-between gap-2 text-compact">
              <strong>{item.withdrawnAt ? "已撤回" : SUBMISSION_STATUS_LABELS[item.status]}</strong>
              <span className="text-compact text-muted">提交于 {formatDateTime(item.submittedAt)}</span>
            </div>
            <p className="m-0 text-compact leading-normal text-muted">
              检查：{CHECK_STATUS_LABELS[item.checkStatus]}
              {item.checkedAt ? `（${formatDateTime(item.checkedAt)}）` : ""}
              {item.gate ? ` · 本地预检：${GATE_TEXT[item.gate] ?? item.gate}` : ""}
            </p>
            {item.withdrawnAt ? (
              <p className="m-0 text-compact leading-normal text-muted">撤回于 {formatDateTime(item.withdrawnAt)}</p>
            ) : null}
            {item.status === "pending" || item.status === "checking" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onWithdraw(item)}
                className="inline-flex h-8 w-fit items-center justify-center rounded-md border border-border-strong bg-surface-raised px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-45"
              >
                撤回这次提交
              </button>
            ) : null}
            {item.decision ? (
              <p className="m-0 text-compact leading-normal text-muted">
                审核结果：{item.decision === "approve" ? "通过" : "退回"}
                {item.reviewedAt ? `（${formatDateTime(item.reviewedAt)}）` : ""}
              </p>
            ) : null}
            {item.reason ? (
              <p className="m-0 text-compact leading-normal text-ink [overflow-wrap:anywhere]">原因：{item.reason}</p>
            ) : null}
            {item.checkError ? (
              <p className="m-0 text-compact leading-normal text-ink [overflow-wrap:anywhere]">
                检查错误：{item.checkError}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
