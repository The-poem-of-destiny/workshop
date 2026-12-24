import { clsx } from "clsx";
import { AlertCircle, Check, Copy, RefreshCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UserFacingError } from "../../lib/api-errors";
import { copyToClipboard } from "../../lib/clipboard";
import { Alert } from "./alert";
import { Button } from "./button";
import { DiagnosticDetails } from "./diagnostic-details";

function normalizeError(error: UserFacingError | string | null | undefined): UserFacingError | null {
  if (!error) return null;
  if (typeof error === "string") {
    const trimmed = error.trim();
    return trimmed ? { message: trimmed, detail: null } : null;
  }
  return error.message ? error : null;
}

export function RequestIdBadge({
  requestId,
  className,
  tone = "danger",
}: {
  requestId?: string | null;
  className?: string;
  tone?: "danger" | "warning" | "subtle";
}) {
  const trimmed = requestId?.trim();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const resetTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  if (!trimmed) return null;

  const handleCopy = () => {
    void copyToClipboard(trimmed).then((copied) => {
      if (!mountedRef.current) return;
      setCopyState(copied ? "copied" : "failed");
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(
        () => {
          resetTimerRef.current = null;
          if (mountedRef.current) setCopyState("idle");
        },
        copied ? 2000 : 3000,
      );
    });
  };

  return (
    <div
      className={clsx(
        "mt-1.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs",
        tone === "danger"
          ? "border-danger/35 bg-black/25 text-[#f5d3cf]"
          : tone === "subtle"
            ? "border-border bg-surface-muted/80 text-muted"
            : "border-warning/35 bg-black/20 text-warning",
        className,
      )}
    >
      <span className="text-muted">错误编号：</span>
      <code className="min-w-0 font-mono text-[11px] text-ink/95 select-text [overflow-wrap:anywhere]">{trimmed}</code>
      <button
        type="button"
        className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-strong bg-surface-raised/85 px-1.5 py-0.5 text-[11px] font-medium text-ink transition-colors hover:bg-surface-raised"
        onClick={handleCopy}
        aria-label="复制错误编号"
      >
        {copyState === "copied" ? (
          <Check className="size-3" aria-hidden="true" />
        ) : (
          <Copy className="size-3" aria-hidden="true" />
        )}
        <span>{copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制"}</span>
      </button>
    </div>
  );
}

export function InlineErrorBanner({
  error,
  title,
  tone = "danger",
  onRetry,
  retryLabel = "重试",
  retrying = false,
  onDismiss,
  className,
}: {
  error: UserFacingError | string;
  title?: string;
  tone?: "danger" | "warning";
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  onDismiss?: () => void;
  className?: string;
}) {
  const normalized = normalizeError(error);
  if (!normalized) return null;

  return (
    <Alert tone={tone} role="alert" className={clsx("flex flex-col gap-1.5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          {title ? <strong className="mr-1.5 font-semibold text-ink">{title}</strong> : null}
          <span className="[overflow-wrap:anywhere]">{normalized.message}</span>
        </div>
        {onRetry || onDismiss ? (
          <div className="flex flex-none items-center gap-1.5">
            {onRetry ? (
              <Button type="button" size="sm" variant="secondary" disabled={retrying} onClick={onRetry}>
                <RefreshCcw className={clsx("size-3.5", retrying && "animate-spin")} aria-hidden="true" />
                <span>{retrying ? "重试中…" : retryLabel}</span>
              </Button>
            ) : null}
            {onDismiss ? (
              <button
                type="button"
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded border-0 bg-transparent text-base leading-none text-inherit hover:bg-white/10"
                onClick={onDismiss}
                aria-label="关闭提示"
              >
                ×
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <RequestIdBadge requestId={normalized.requestId} tone={tone} className="mt-0.5 self-start" />
      <DiagnosticDetails detail={normalized.detail} tone={tone} className="mt-1" />
    </Alert>
  );
}

export function LoadErrorPanel({
  title,
  description,
  error,
  onRetry,
  retryLabel = "重新加载",
  retrying = false,
  className,
}: {
  title: string;
  description?: string;
  error?: UserFacingError | string | null;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
}) {
  const normalized = normalizeError(error);

  return (
    <section
      className={clsx(
        "flex flex-col items-start gap-2.5 rounded-xl border border-danger-border/75 bg-surface px-5 py-5 text-left shadow-sm",
        className,
      )}
      role="alert"
    >
      <div className="flex items-center gap-2">
        <AlertCircle className="size-4.5 flex-none text-danger" aria-hidden="true" />
        <h3 className="m-0 text-base font-semibold text-ink">{title}</h3>
      </div>
      {description ? <p className="m-0 text-sm leading-relaxed text-muted">{description}</p> : null}
      {normalized && normalized.message !== description ? (
        <p className="m-0 text-compact leading-relaxed text-[#ffddd6] [overflow-wrap:anywhere]">{normalized.message}</p>
      ) : null}
      <RequestIdBadge requestId={normalized?.requestId} tone="danger" className="mt-0" />
      <DiagnosticDetails detail={normalized?.detail} tone="danger" className="mt-0.5 w-full" />
      {onRetry ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={retrying} onClick={onRetry}>
            <RefreshCcw className={clsx("size-3.5", retrying && "animate-spin")} aria-hidden="true" />
            <span>{retrying ? "加载中…" : retryLabel}</span>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
