import { clsx } from "clsx";
import type { AuthorSubmission } from "../../../api";
import { CHECK_STATUS_LABELS, formatDateTime, GATE_TEXT, SUBMISSION_STATUS_LABELS } from "./status";

/** Frozen submission timeline, including explicit author withdrawals. */
export function SubmissionHistory({
  items,
  error,
  busy,
  onWithdraw,
}: {
  items: readonly AuthorSubmission[];
  error: string | null;
  busy: boolean;
  onWithdraw: (submission: AuthorSubmission) => void;
}) {
  return (
    <section className="grid gap-2.5">
      <div>
        <h3 className="m-0 text-[15px] font-semibold text-[var(--text)]">提交与审核记录</h3>
      </div>
      {error ? (
        <p className="m-0 text-[13px] leading-[1.5] text-[var(--danger)]" role="alert">
          无法加载提交历史：{error}
        </p>
      ) : null}
      {!error && items.length === 0 ? <p className="m-0 text-[13px] text-[var(--dim)]">还没有提交记录。</p> : null}
      <ol className="m-0 grid list-none gap-2 p-0">
        {items.map((item) => (
          <li
            className={clsx(
              "submission-item grid gap-1 rounded-[6px] border border-[var(--border)] border-l-2 bg-[var(--surface-muted)] px-3 py-2.5",
              item.status === "rejected"
                ? "border-l-[var(--danger)]"
                : item.status === "approved"
                  ? "border-l-[#8fae74]"
                  : item.status === "pending" || item.status === "checking"
                    ? "border-l-[var(--warning)]"
                    : "border-l-[var(--border-strong)]",
            )}
            key={item.id}
          >
            <div className="flex flex-wrap justify-between gap-2 text-[13px]">
              <strong className="text-[var(--text)]">
                {item.withdrawnAt ? "已撤回" : SUBMISSION_STATUS_LABELS[item.status]}
              </strong>
              <span className="text-[13px] text-[var(--muted)]">提交于 {formatDateTime(item.submittedAt)}</span>
            </div>
            <p className="m-0 text-[13px] leading-[1.5] text-[var(--muted)]">
              检查：{CHECK_STATUS_LABELS[item.checkStatus]}
              {item.checkedAt ? `（${formatDateTime(item.checkedAt)}）` : ""}
              {item.gate ? ` · 本地预检：${GATE_TEXT[item.gate] ?? item.gate}` : ""}
            </p>
            {item.withdrawnAt ? (
              <p className="m-0 text-[13px] leading-[1.5] text-[var(--muted)]">
                撤回于 {formatDateTime(item.withdrawnAt)}
              </p>
            ) : null}
            {item.status === "pending" || item.status === "checking" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onWithdraw(item)}
                className="mt-0.5 inline-flex h-8 w-fit items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
              >
                撤回这次提交
              </button>
            ) : null}
            {item.decision ? (
              <p className="m-0 text-[13px] leading-[1.5] text-[var(--muted)]">
                审核结果：{item.decision === "approve" ? "通过" : "退回"}
                {item.reviewedAt ? `（${formatDateTime(item.reviewedAt)}）` : ""}
              </p>
            ) : null}
            {item.reason ? (
              <p className="m-0 break-words text-[13px] leading-[1.55] text-[var(--text)]">原因：{item.reason}</p>
            ) : null}
            {item.checkError ? (
              <p className="m-0 break-words text-[13px] leading-[1.55] text-[var(--text)]">
                检查错误：{item.checkError}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
