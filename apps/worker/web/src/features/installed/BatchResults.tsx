import { clsx } from "clsx";
import { Badge } from "../../components/ui/badge";
import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";
import { BATCH_LIST_CLASS, INSTALL_WARNING_CLASS } from "./InstallDialogSteps";

const labels = { succeeded: "成功", skipped: "跳过", failed: "失败", notRun: "未执行", uncertain: "待核对" };

export function BatchResults({
  summary,
  progress,
  error,
}: {
  summary: BatchOperationSummary | null;
  progress: BatchOperationProgress | null;
  error: string | null;
}) {
  const outcomes = summary
    ? [
        ...(summary.uncertain ? [summary.uncertain] : []),
        ...summary.failed,
        ...summary.notRun,
        ...summary.skipped,
        ...summary.succeeded,
      ]
    : (progress?.outcomes ?? []);
  return (
    <>
      {summary ? (
        <div
          className="rounded-lg border border-accent-border bg-accent-soft px-3 py-2.5 text-compact font-medium text-accent-strong"
          role="status"
        >
          {[
            summary.uncertain && "待核对 1 项",
            summary.notRun.length && `未执行 ${summary.notRun.length} 项`,
            summary.succeeded.length && `成功 ${summary.succeeded.length} 项`,
            summary.skipped.length && `跳过 ${summary.skipped.length} 项`,
            summary.failed.length && `失败 ${summary.failed.length} 项`,
          ]
            .filter(Boolean)
            .join(" · ")}
          {summary.cancelled ? "（已手动停止）" : null}
        </div>
      ) : null}
      {error ? (
        <p className={INSTALL_WARNING_CLASS} role="alert">
          {error}
        </p>
      ) : null}
      {outcomes.length > 0 ? (
        <ul className={BATCH_LIST_CLASS}>
          {outcomes.map((outcome) => (
            <li
              key={outcome.id}
              className={clsx(
                "flex items-start gap-2 rounded-lg border px-2.5 py-2 text-compact",
                outcome.status === "failed" ? "border-danger-border bg-danger-soft" : "border-border bg-surface",
              )}
              data-status={outcome.status}
            >
              <Badge
                tone={
                  outcome.status === "succeeded"
                    ? "success"
                    : outcome.status === "failed"
                      ? "danger"
                      : outcome.status === "notRun"
                        ? "neutral"
                        : "warning"
                }
                size="xs"
              >
                {labels[outcome.status]}
              </Badge>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-ink [overflow-wrap:anywhere]">{outcome.title}</span>
                {outcome.detail ? (
                  <span className="text-xs text-muted [overflow-wrap:anywhere]">{outcome.detail}</span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
