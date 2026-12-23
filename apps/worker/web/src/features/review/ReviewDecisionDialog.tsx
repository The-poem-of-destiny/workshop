import { useRef } from "react";
import { ConfirmDialog, useConfirm } from "../../components/ui/confirm-dialog";
import { keyedItems } from "../../lib/keyedItems";
import { bookLabel, gateLabels, isBlockingFinding } from "./check-report";
import { canSplitReviewDecisionBaselineBlocking } from "./local-recheck";
import type { useReviewDecision } from "./useReviewDecision";
import type { useReviewQueue } from "./useReviewQueue";

export function ReviewDecisionDialog({
  queue,
  state,
}: {
  queue: ReturnType<typeof useReviewQueue>;
  state: ReturnType<typeof useReviewDecision>;
}) {
  const confirm = useConfirm();
  const { detail, diff, decision, busy, setDecision, setReason, reason } = queue;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const { manualApproval, confirmDisabled, submitDecision, routeGate, checkFailed, blockingFindings, trimmedReason } =
    state;
  const clientGate = detail?.submission.clientGate ?? null;
  const canSplitBaselineBlocking = canSplitReviewDecisionBaselineBlocking(diff, state.report);
  const newOrChangedBlockingRefs = canSplitBaselineBlocking
    ? [...(diff?.findings?.added ?? []), ...(diff?.findings?.changed ?? [])].filter((item) => isBlockingFinding(item))
    : [];
  const carriedBlockingRefs = canSplitBaselineBlocking
    ? (diff?.findings?.accepted ?? []).filter((item) => isBlockingFinding(item))
    : [];
  return (
    <ConfirmDialog
      open={decision !== null && detail !== null}
      title={decision === "reject" ? "确认拒绝这条提交？" : manualApproval ? "确认人工批准？" : "确认批准这条提交？"}
      description={
        decision === "reject"
          ? "拒绝后提交退回作者，理由会展示给作者。"
          : manualApproval
            ? "人工批准及说明都会记入审核记录。"
            : "批准后提交进入发布流程，决定会记录在案。"
      }
      confirmLabel={decision === "reject" ? "确认拒绝" : manualApproval ? "确认人工批准" : "确认批准"}
      danger={decision === "reject"}
      busy={busy}
      confirmDisabled={confirmDisabled}
      onConfirm={() => void submitDecision()}
      onCancel={() => {
        if (busy) return;
        if (!trimmedReason) {
          setDecision(null);
          setReason("");
          return;
        }
        void confirm({
          title: "放弃未提交的审核理由？",
          description: "已填写的审核理由尚未提交，关闭后不会保留。",
          confirmLabel: "放弃并关闭",
          tone: "danger",
          dedupeKey: "review-decision-discard",
        }).then((ok) => {
          if (!ok || busyRef.current) return;
          setDecision(null);
          setReason("");
        });
      }}
    >
      {detail ? (
        <p className="m-0 text-compact text-muted [overflow-wrap:anywhere]">
          《{detail.version.title}》 · 第 {detail.version.versionNo} 版 · {detail.project.author.name}
          <br />
          提交编号：{detail.submission.id}
        </p>
      ) : null}
      {decision === "approve" && manualApproval ? (
        <div className="mb-3 rounded-md border border-danger-border bg-danger-soft px-3 py-2.5">
          <strong className="text-compact text-danger">人工批准依据</strong>
          <p className="mb-0 mt-1 text-compact leading-normal text-muted">
            本地预检：{clientGate ? (gateLabels[clientGate] ?? clientGate) : "未记录"}
          </p>
          <p className="mb-0 mt-1 text-compact leading-normal text-muted">
            服务端门禁：{routeGate ? (gateLabels[routeGate] ?? routeGate) : "未取得结果"}
          </p>
          {checkFailed ? (
            <p className="mb-0 mt-1 text-compact leading-normal text-muted">最近一次服务端检查失败。</p>
          ) : null}
          {canSplitBaselineBlocking && (newOrChangedBlockingRefs.length > 0 || carriedBlockingRefs.length > 0) ? (
            <div className="mt-2 grid gap-2">
              {newOrChangedBlockingRefs.length > 0 ? (
                <div>
                  <span className="text-xs font-semibold text-danger">
                    本次新增 / 变化阻断（{newOrChangedBlockingRefs.length} 项）
                  </span>
                  <ul className="mb-0 mt-1 grid list-none gap-1.5 p-0">
                    {keyedItems(newOrChangedBlockingRefs).map(({ item: finding, key }) => (
                      <li key={key} className="flex flex-wrap items-baseline gap-2 text-compact">
                        <code className="rounded-[3px] bg-surface-hover px-1 text-xs">{finding.ruleId}</code>
                        <span>{finding.message || "阻断项"}</span>
                        <small className="text-xs text-dim">
                          {finding.file ? bookLabel(finding.file) : "未标记文件"}
                          {finding.line === null ? "" : `:${finding.line}`}
                        </small>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {carriedBlockingRefs.length > 0 ? (
                <div>
                  <span className="text-xs font-semibold text-muted">
                    基线沿用阻断（{carriedBlockingRefs.length} 项）
                  </span>
                  <ul className="mb-0 mt-1 grid list-none gap-1.5 p-0 text-muted">
                    {keyedItems(carriedBlockingRefs).map(({ item: finding, key }) => (
                      <li key={key} className="flex flex-wrap items-baseline gap-2 text-compact">
                        <code className="rounded-[3px] bg-surface-hover px-1 text-xs">{finding.ruleId}</code>
                        <span>{finding.message || "阻断项"}</span>
                        <small className="text-xs text-dim">
                          {finding.file ? bookLabel(finding.file) : "未标记文件"}
                          {finding.line === null ? "" : `:${finding.line}`}
                        </small>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : blockingFindings.length > 0 ? (
            <ul className="mb-0 mt-2 grid list-none gap-1.5 p-0">
              {keyedItems(blockingFindings).map(({ item: finding, key }) => (
                <li key={key} className="flex flex-wrap items-baseline gap-2 text-compact">
                  <code className="rounded-[3px] bg-surface-hover px-1 text-xs">{finding.ruleId}</code>
                  <span>{finding.title || "阻断项"}</span>
                  <small className="text-xs text-dim">
                    {bookLabel(finding.book) || "未标记文件"}
                    {finding.line === null ? "" : `:${finding.line}`}
                  </small>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <label className="review-reason mt-4 grid gap-2 text-compact font-semibold text-muted">
        <span>
          {decision === "reject"
            ? "拒绝理由（必填）"
            : manualApproval
              ? "人工批准说明（必填，至少 1 个字符）"
              : "审核说明（可选）"}
        </span>
        <textarea
          className="min-h-22 w-full min-w-0 resize-y rounded-md border border-border-strong bg-surface-muted px-2.5 py-2 text-sm pointer-coarse:text-base font-normal leading-normal text-ink placeholder:text-dim focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent/20"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={
            decision === "reject"
              ? "说明拒绝原因，方便作者修改"
              : manualApproval
                ? "说明复核依据，以及为何仍批准"
                : "补充审核依据（可选）"
          }
          maxLength={4000}
          rows={4}
        />
        <small className="text-right text-xs font-normal text-dim">{trimmedReason.length}/4000</small>
      </label>
    </ConfirmDialog>
  );
}
