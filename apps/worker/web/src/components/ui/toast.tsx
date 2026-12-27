import { AlertCircle, AlertTriangle, Check, Info, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  dismissToast,
  dismissToastByKey,
  enqueueToast,
  type ToastInput,
  type ToastItem,
  type ToastTone,
} from "./toast-queue";

export type { ToastInput } from "./toast-queue";

const MIN_RESUME_MS = 800;

const TONE_CARD_CLASSES: Record<ToastTone, string> = {
  info: "border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--surface-raised)_96%,transparent)] text-[var(--text)]",
  success: "border-[#578064]/70 bg-[color-mix(in_srgb,var(--surface-raised)_96%,transparent)] text-[var(--text)]",
  warning:
    "border-[color-mix(in_srgb,var(--warning)_55%,transparent)] bg-[color-mix(in_srgb,var(--surface-raised)_96%,transparent)] text-[var(--text)]",
  error: "border-[var(--danger-border)] bg-[rgba(42,17,17,0.96)] text-[var(--text)]",
};

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === "success") {
    return (
      <Check
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 rounded-full border border-[#578064] bg-[#24382f] p-0.5 text-[#bde5cc]"
      />
    );
  }
  if (tone === "warning") {
    return <AlertTriangle aria-hidden="true" className="mt-0.5 size-[18px] shrink-0 text-[var(--warning)]" />;
  }
  if (tone === "error") {
    return <AlertCircle aria-hidden="true" className="mt-0.5 size-[18px] shrink-0 text-[var(--danger)]" />;
  }
  return <Info aria-hidden="true" className="mt-0.5 size-[18px] shrink-0 text-[var(--accent-strong)]" />;
}

function restoreFocusIfKeyboard(detail: number, target: HTMLElement | null | undefined): void {
  if (detail === 0 && target?.isConnected && !target.closest("[inert]") && target.getClientRects().length > 0) {
    target.focus({ preventScroll: true });
  }
}

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remainingRef = useRef(toast.durationMs);
  const startedAtRef = useRef<number | null>(null);
  const paused = hovered || focused;

  useEffect(() => {
    if (toast.durationMs <= 0) return;
    if (paused) {
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(MIN_RESUME_MS, remainingRef.current - elapsed);
        startedAtRef.current = null;
      }
      return;
    }
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remainingRef.current);
    return () => {
      window.clearTimeout(timer);
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(MIN_RESUME_MS, remainingRef.current - elapsed);
        startedAtRef.current = null;
      }
    };
  }, [onDismiss, paused, toast.durationMs, toast.id]);

  const hasCustomAnnouncement = toast.announcement !== toast.message;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`pointer-events-auto relative flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[length:var(--fs-sm)] shadow-[0_12px_32px_rgba(0,0,0,0.52)] backdrop-blur-md transition-[transform,opacity] duration-150 ${TONE_CARD_CLASSES[toast.tone]}`}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
    >
      <button
        type="button"
        aria-label="关闭通知"
        className="absolute inset-0 cursor-pointer rounded-xl border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        onClick={(event) => {
          onDismiss(toast.id);
          restoreFocusIfKeyboard(event.detail, toast.returnFocus);
        }}
      />
      <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-start gap-2.5">
        <ToastIcon tone={toast.tone} />
        <div className="min-w-0 flex-1">
          {hasCustomAnnouncement ? <span className="sr-only">{toast.announcement}</span> : null}
          <p className="m-0 leading-[1.4] break-words" aria-hidden={hasCustomAnnouncement || undefined}>
            {toast.message}
          </p>
          {toast.description ? (
            <p
              className="mt-0.5 mb-0 text-[length:var(--fs-compact)] leading-[1.35] text-[var(--muted)] break-words"
              aria-hidden={hasCustomAnnouncement || undefined}
            >
              {toast.description}
            </p>
          ) : null}
        </div>
      </div>
      <div className="relative z-10 flex shrink-0 items-center gap-1.5 self-center">
        {toast.action ? (
          <button
            type="button"
            className="pointer-events-auto cursor-pointer rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[length:var(--fs-compact)] font-medium text-[var(--accent-strong)] transition-colors hover:bg-[rgba(207,169,110,0.22)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
            onClick={(event) => {
              event.stopPropagation();
              const action = toast.action;
              onDismiss(toast.id);
              action?.onClick();
            }}
          >
            {toast.action.label}
          </button>
        ) : null}
        <span
          aria-hidden="true"
          className="pointer-events-none grid size-7 place-items-center rounded-lg text-[var(--muted)]"
        >
          <X className="size-4" />
        </span>
      </div>
    </div>
  );
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: readonly ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0 || typeof document === "undefined") return null;

  return createPortal(
    <section
      aria-label="通知"
      data-workshop-floating-layer=""
      className="pointer-events-none fixed inset-x-[max(12px,env(safe-area-inset-left))] bottom-[max(16px,calc(env(safe-area-inset-bottom)+12px))] z-[130] flex flex-col-reverse gap-2 min-[769px]:bottom-auto min-[769px]:left-auto min-[769px]:right-[max(calc(16px_+_var(--longcat-viewport-gutter,0px)),env(safe-area-inset-right))] min-[769px]:top-[calc(var(--header-height,72px)+12px)] min-[769px]:w-[min(380px,calc(100vw_-_32px_-_var(--longcat-viewport-gutter,0px)))] min-[769px]:flex-col"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </section>,
    document.body,
  );
}

export function useToastQueue() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seqRef = useRef(0);

  const pushToast = useCallback((input: ToastInput): string => {
    const id = `toast-${++seqRef.current}`;
    setToasts((current) => enqueueToast(current, input, id));
    return id;
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => dismissToast(current, id));
  }, []);

  const dismissByKey = useCallback((dedupeKey: string) => {
    setToasts((current) => dismissToastByKey(current, dedupeKey));
  }, []);

  const clear = useCallback(() => {
    setToasts([]);
  }, []);

  return {
    toasts,
    pushToast,
    dismissToast: dismiss,
    dismissToastByKey: dismissByKey,
    clearToasts: clear,
  };
}
