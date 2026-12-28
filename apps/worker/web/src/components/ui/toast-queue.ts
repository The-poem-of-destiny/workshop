export type ToastTone = "info" | "success" | "warning" | "error";

export type ToastInput = {
  message: string;
  description?: string;
  tone?: ToastTone;
  /** Optional key to deduplicate/refresh an existing toast in place. */
  dedupeKey?: string;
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
  const nextItem: ToastItem = {
    id,
    message: input.message,
    description: input.description,
    tone,
    durationMs: defaultToastDurationMs(tone),
    dedupeKey: input.dedupeKey,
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
  return queue.filter((item) => item.id !== id);
}

export function dismissToastByKey(queue: readonly ToastItem[], dedupeKey: string): ToastItem[] {
  return queue.filter((item) => item.dedupeKey !== dedupeKey);
}
