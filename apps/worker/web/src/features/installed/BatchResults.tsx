import { clsx } from "clsx";
import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { formatUserErrorDetail, subscribeSessionChange, type UserFacingError } from "../../api";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";
import { batchTask } from "./batchTask";
import {
  BATCH_LIST_CLASS,
  BATCH_PROGRESS_BLOCK_CLASS,
  INSTALL_ACTIONS_CLASS,
  INSTALL_BODY_CLASS,
  INSTALL_HEADER_CLASS,
  INSTALL_WARNING_CLASS,
} from "./installDialogStyles";

const labels = { succeeded: "成功", skipped: "跳过", failed: "失败", notRun: "未执行", uncertain: "待核对" };

function BatchResults({
  summary,
  progress,
  error,
}: {
  summary: BatchOperationSummary | null;
  progress: BatchOperationProgress | null;
  error: UserFacingError | null;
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
          {summary.cancelled ? "（已停止）" : null}
        </div>
      ) : null}
      {error ? (
        <div className={INSTALL_WARNING_CLASS} role="alert">
          <p className="m-0">{error.message}</p>
          <DiagnosticDetails detail={error.detail} tone="warning" />
        </div>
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
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium text-ink">{outcome.title}</span>
                {outcome.detail ? (
                  <span
                    className={clsx(
                      "text-xs",
                      outcome.status === "succeeded"
                        ? "mt-0.5 rounded-md border border-warning/35 bg-warning/8 px-2 py-1 leading-relaxed text-amber-200/95"
                        : "text-muted",
                    )}
                  >
                    {outcome.detail}
                  </span>
                ) : null}
                <DiagnosticDetails
                  detail={outcome.diagnostic}
                  tone={outcome.status === "failed" ? "danger" : "subtle"}
                  className="mt-1.5"
                />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

type BatchRunOptions = { signal: AbortSignal; onProgress: (value: BatchOperationProgress) => void };

// Only unstarted plans depend on the list and host target shown at opening.
// A write in flight keeps its progress and final receipt across later refreshes.
export function useBatchTask(source: object | null) {
  const [state, dispatch] = useReducer(batchTask, { phase: "closed" });
  const abortRef = useRef<AbortController | null>(null);
  const openedFor = useRef<object | null>(null);
  useLayoutEffect(() => {
    if (state.phase === "closed") openedFor.current = null;
    if ((state.phase === "ready" || state.phase === "failed") && source !== openedFor.current) {
      dispatch({ type: "close" });
    }
  }, [source, state.phase]);
  useEffect(() => subscribeSessionChange(() => dispatch({ type: "session" })), []);
  useEffect(
    () => () => {
      const controller = abortRef.current;
      abortRef.current = null;
      controller?.abort();
    },
    [],
  );

  async function start(
    total: number,
    currentTitle: string,
    run: (options: BatchRunOptions) => Promise<BatchOperationSummary>,
  ) {
    // Lock synchronously before React commits the disabled button.
    if (!source || source !== openedFor.current) return;
    if (abortRef.current || total === 0 || (state.phase !== "ready" && state.phase !== "failed")) return;
    const controller = new AbortController();
    abortRef.current = controller;
    dispatch({ type: "start", progress: { current: 0, total, currentTitle, outcomes: [] } });
    try {
      const summary = await run({
        signal: controller.signal,
        onProgress(progress) {
          if (abortRef.current === controller) dispatch({ type: "progress", progress });
        },
      });
      if (abortRef.current === controller) dispatch({ type: "finish", summary });
    } catch (reason) {
      if (abortRef.current === controller) dispatch({ type: "error", error: formatUserErrorDetail(reason) });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  return {
    open: state.phase !== "closed",
    running: state.phase === "running",
    progress: "progress" in state ? state.progress : null,
    summary: state.phase === "finished" ? state.summary : null,
    error: state.phase === "failed" ? state.error : null,
    show: () => {
      if (!source || abortRef.current) return;
      openedFor.current = source;
      dispatch({ type: "show" });
    },
    close: () => dispatch({ type: "close" }),
    start,
    stop: () => abortRef.current?.abort(),
  };
}

export function BatchTaskDialog({
  task: { running, progress, summary, error, close, stop },
  action,
  title,
  runningDescription,
  prepareDescription,
  canStart,
  total,
  onStart,
  onInspect,
  children,
}: {
  task: ReturnType<typeof useBatchTask>;
  action: "安装" | "更新";
  title: string;
  runningDescription: string;
  prepareDescription: string;
  canStart: boolean;
  total: number;
  onStart: () => void;
  onInspect: () => void;
  children: ReactNode;
}) {
  const pct = progress && progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        mobileSheet
        layout="stack"
        heightLimit="workflow"
        compactGutter
        maxWidth="max-w-[720px]"
        onEscapeKeyDown={(event) => {
          if (running) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (running) event.preventDefault();
        }}
      >
        <DialogHeader className={INSTALL_HEADER_CLASS}>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {running
              ? runningDescription
              : summary?.uncertain
                ? `批量${action}已暂停，不会自动继续。请在原角色卡中勾选涉及的世界书并重新扫描。`
                : summary
                  ? `批量${action}已结束，以下为执行结果汇总。`
                  : prepareDescription}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className={INSTALL_BODY_CLASS} role="region" aria-label="操作详情">
          {!running && !summary ? children : null}
          {running && progress ? (
            <div className={BATCH_PROGRESS_BLOCK_CLASS} role="status" aria-live="polite">
              <p className="m-0 text-compact font-medium text-ink">
                正在{action} {progress.current}/{progress.total}：{progress.currentTitle}
              </p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/8" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          ) : null}
          <BatchResults summary={summary} progress={progress} error={error} />
        </DialogBody>
        <DialogFooter className={INSTALL_ACTIONS_CLASS}>
          {running ? (
            <Button type="button" variant="secondary" onClick={stop}>
              停止剩余任务
            </Button>
          ) : summary?.uncertain ? (
            <>
              <Button variant="ghost" type="button" onClick={close}>
                关闭
              </Button>
              <Button
                type="button"
                onClick={() => {
                  close();
                  onInspect();
                }}
              >
                前往扫描范围
              </Button>
            </>
          ) : summary ? (
            <Button type="button" onClick={close}>
              关闭
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={close}>
                取消
              </Button>
              <Button type="button" disabled={!canStart} onClick={onStart}>
                开始{action}（{total}）
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
