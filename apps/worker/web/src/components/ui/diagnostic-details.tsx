import { clsx } from "clsx";
import { useEffect, useRef, useState } from "react";
import { copyToClipboard } from "../../lib/clipboard";

export function DiagnosticDetails({
  detail,
  className,
  tone = "warning",
}: {
  detail?: string | null;
  className?: string;
  tone?: "warning" | "danger" | "subtle";
}) {
  const trimmed = detail?.trim();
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
    <details
      className={clsx(
        "group/diag mt-2 min-w-0 rounded-md border px-2.5 py-1.5 text-xs",
        tone === "danger"
          ? "border-danger/35 bg-black/25 text-[#f1c4bf]/90"
          : tone === "subtle"
            ? "border-border bg-surface-muted/80 text-muted"
            : "border-warning/35 bg-black/20 text-muted",
        className,
      )}
    >
      <summary
        className={clsx(
          "flex cursor-pointer list-none items-center gap-1.5 select-none font-medium transition-colors [&::-webkit-details-marker]:hidden",
          tone === "danger" ? "text-[#f5d3cf] hover:text-white" : "text-ink/85 hover:text-ink",
        )}
      >
        <span
          aria-hidden="true"
          className="inline-block text-[10px] leading-none transition-transform duration-150 group-open/diag:rotate-90"
        >
          ▶
        </span>
        <span>查看排障详情</span>
      </summary>
      <div className="mt-1.5 flex items-center justify-end gap-2">
        <button
          type="button"
          className="cursor-pointer rounded border border-border-strong bg-surface-raised/80 px-2 py-0.5 text-[11px] font-medium text-ink transition-colors hover:bg-surface-raised"
          onClick={handleCopy}
        >
          {copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败，请手动选中" : "复制排障详情"}
        </button>
      </div>
      <pre className="mt-1.5 mb-0 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-white/8 bg-black/30 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink/90 select-text [overflow-wrap:anywhere]">
        {trimmed}
      </pre>
    </details>
  );
}
