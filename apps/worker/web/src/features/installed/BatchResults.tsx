import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";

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
        <div className="batch-summary-banner" role="status">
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
        <p className="install-warning" role="alert">
          {error}
        </p>
      ) : null}
      {outcomes.length > 0 ? (
        <ul className="batch-outcome-list">
          {outcomes.map((outcome) => (
            <li key={outcome.id} className="batch-outcome-row" data-status={outcome.status}>
              <span className="batch-outcome-badge" data-status={outcome.status}>
                {labels[outcome.status]}
              </span>
              <div className="batch-outcome-copy">
                <span className="batch-outcome-title">{outcome.title}</span>
                {outcome.detail ? <span className="batch-outcome-detail">{outcome.detail}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
