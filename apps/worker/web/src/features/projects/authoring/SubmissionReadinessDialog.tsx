import { clsx } from "clsx";
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import type { ReadinessAction, SubmissionReadiness } from "./submissionReadiness";

export function SubmissionReadinessDialog({
  open,
  readiness,
  busy,
  onAction,
  onRefreshCheck,
  onOpenSubmit,
  onClose,
}: {
  open: boolean;
  readiness: SubmissionReadiness;
  busy: boolean;
  onAction: (action: ReadinessAction) => void;
  onRefreshCheck: () => void;
  onOpenSubmit: () => void;
  onClose: () => void;
}) {
  const pendingJumpRef = useRef<(() => void) | null>(null);

  function triggerAction(action: ReadinessAction): void {
    if (action === "retry_files") {
      onRefreshCheck();
      return;
    }
    pendingJumpRef.current = () => onAction(action);
    onClose();
  }

  const bannerTone =
    readiness.outcome === "auto_publish"
      ? "border-[rgba(121,201,133,0.45)] bg-[rgba(121,201,133,0.12)]"
      : readiness.outcome === "manual_review"
        ? "border-warning/45 bg-warning/10"
        : readiness.outcome === "cannot_submit"
          ? "border-danger/45 bg-danger/10"
          : "border-border bg-surface-muted";

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        maxWidth="max-w-[560px]"
        className="max-h-[calc(100dvh-32px)] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          const jump = pendingJumpRef.current;
          if (!jump) return;
          pendingJumpRef.current = null;
          event.preventDefault();
          jump();
        }}
      >
        <DialogHeader>
          <DialogTitle>提交前自检 · 过审预判</DialogTitle>
          <DialogDescription>
            仅用于本地自检核对，<strong>不会</strong>提交审核。系统按服务端同一套规则预判本次内容能否自动通过。
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5 px-5 pt-4 text-xs">
          <div className={clsx("flex items-start gap-3 rounded-lg border p-3.5", bannerTone)}>
            {readiness.outcome === "auto_publish" ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#79c985]" aria-hidden="true" />
            ) : readiness.outcome === "manual_review" ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
            ) : readiness.outcome === "cannot_submit" ? (
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
            ) : (
              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-muted" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div
                className={clsx(
                  "text-sm font-semibold",
                  readiness.outcome === "auto_publish"
                    ? "text-[#9ad9a2]"
                    : readiness.outcome === "manual_review"
                      ? "text-warning"
                      : readiness.outcome === "cannot_submit"
                        ? "text-danger"
                        : "text-ink",
                )}
              >
                {readiness.headline}
              </div>
              <p className="m-0 leading-relaxed text-muted">{readiness.summary}</p>
            </div>
          </div>

          {readiness.requirements.length > 0 ? (
            <div className="grid gap-2">
              <div className="text-xs font-semibold text-ink">
                {readiness.outcome === "cannot_submit" ? "送审前必须处理" : "想自动通过并发布，还需处理以下项"}
              </div>
              <ul className="m-0 grid list-none gap-2 p-0">
                {readiness.requirements.map((item) => (
                  <li
                    key={item.id}
                    className={clsx(
                      "flex items-start justify-between gap-3 rounded-lg border p-3",
                      item.kind === "cannot_submit"
                        ? "border-danger/35 bg-danger/8"
                        : item.kind === "manual_policy"
                          ? "border-warning/40 bg-warning/8"
                          : "border-border bg-surface-muted",
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      {item.kind === "cannot_submit" ? (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
                      ) : item.kind === "manual_policy" ? (
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-ink">{item.title}</div>
                        <p className="m-0 leading-relaxed text-muted">{item.detail}</p>
                      </div>
                    </div>
                    {item.action && item.actionLabel ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => triggerAction(item.action!)}
                        className="shrink-0 rounded border border-border-strong bg-surface-raised px-2.5 py-1 text-xs font-medium text-accent-strong transition-colors hover:border-accent disabled:opacity-50"
                      >
                        {item.actionLabel}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : readiness.outcome === "auto_publish" ? (
            <div className="rounded-lg border border-border bg-surface-muted px-3.5 py-3 leading-relaxed text-muted">
              <div className="font-medium text-ink">
                {readiness.baselineExemptionTier ? "已满足基线豁免自动发布条件" : "已满足全部自动发布条件"}
              </div>
              <ul className="m-0 mt-1.5 grid gap-1 pl-4">
                <li>作品资料完整且符合规范</li>
                <li>内容文件有效且已完成本地自检</li>
                {readiness.baselineExemptionTier === "tier0_content_identical" ? (
                  <li>内容文件与当前已公开版本完全一致（未改动任何条目内容）</li>
                ) : readiness.baselineExemptionTier === "tier1_blocking_unchanged" ? (
                  <li>无新增或变化的阻断项，且命中的旧阻断关联条目与公开基线完全一致</li>
                ) : (
                  <li>无阻断自动发布的代码或未声明变量写入问题</li>
                )}
              </ul>
              {readiness.hasUnsavedChanges ? (
                <p className="m-0 mt-2 text-warning">
                  提示：当前草稿还有未保存修改，点击「核对送审」时会自动按顺序保存后再提交。
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="m-0 text-[11px] leading-relaxed text-dim">
            说明：正式送审后服务端会用同源规则复检一次；除极少数服务端超时、检查器升级或并发冲突兜底转人工外，最终结果与此处预判一致。
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || readiness.outcome === "loading"}
            onClick={onRefreshCheck}
            className="gap-1.5"
          >
            <RefreshCw className={clsx("h-3.5 w-3.5", readiness.outcome === "loading" && "animate-spin")} />
            重新自检
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              关闭
            </Button>
            {readiness.outcome === "auto_publish" || readiness.outcome === "manual_review" ? (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => {
                  pendingJumpRef.current = onOpenSubmit;
                  onClose();
                }}
              >
                去核对送审
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
