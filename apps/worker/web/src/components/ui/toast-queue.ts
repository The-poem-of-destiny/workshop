export type ToastTone = "info" | "success" | "warning" | "error";

type ToastAction = {
  label: string;
  onClick: () => void;
};

export type ToastInput = {
  message: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
  /** Optional key to deduplicate/refresh an existing toast in place. */
  dedupeKey?: string;
  /** Optional screen-reader announcement override. */
  announcement?: string;
  /** Optional action button displayed inside the toast. */
  action?: ToastAction;
  /** Optional focus target restored when dismissed via keyboard. */
  returnFocus?: HTMLElement | null;
};

export type ToastItem = {
  id: string;
  message: string;
  description?: string;
  tone: ToastTone;
  durationMs: number;
  dedupeKey?: string;
  announcement: string;
  action?: ToastAction;
  returnFocus?: HTMLElement | null;
};

export const MAX_VISIBLE_TOASTS = 5;

const DEFAULT_DURATION_BY_TONE: Record<ToastTone, number> = {
  info: 4500,
  success: 4500,
  warning: 7500,
  error: 7500,
};

export function defaultToastDurationMs(tone: ToastTone): number {
  return DEFAULT_DURATION_BY_TONE[tone];
}

export function enqueueToast(
  queue: readonly ToastItem[],
  input: ToastInput,
  id: string,
  maxVisible = MAX_VISIBLE_TOASTS,
): ToastItem[] {
  const tone: ToastTone = input.tone ?? "info";
  const durationMs = input.durationMs ?? defaultToastDurationMs(tone);
  const nextItem: ToastItem = {
    id,
    message: input.message,
    description: input.description,
    tone,
    durationMs,
    dedupeKey: input.dedupeKey,
    announcement: input.announcement ?? (input.description ? `${input.message}：${input.description}` : input.message),
    action: input.action,
    returnFocus: input.returnFocus,
  };

  let filtered: readonly ToastItem[] = queue;
  const top = queue[0];
  if (input.dedupeKey) {
    filtered = queue.filter((item) => item.dedupeKey !== input.dedupeKey);
  } else if (
    top &&
    !top.dedupeKey &&
    top.message === nextItem.message &&
    top.description === nextItem.description &&
    top.tone === nextItem.tone
  ) {
    filtered = queue.slice(1);
  }

  const limit = Math.max(1, maxVisible);
  return [nextItem, ...filtered].slice(0, limit);
}

export function dismissToast(queue: readonly ToastItem[], id: string): ToastItem[] {
  const next = queue.filter((item) => item.id !== id);
  return next.length === queue.length ? [...queue] : next;
}

export function dismissToastByKey(queue: readonly ToastItem[], dedupeKey: string): ToastItem[] {
  const next = queue.filter((item) => item.dedupeKey !== dedupeKey);
  return next.length === queue.length ? [...queue] : next;
}
