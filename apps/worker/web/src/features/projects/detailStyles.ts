import { clsx } from "clsx";

export const DETAIL_SECTION_CLASS =
  "flex flex-col gap-3.5 rounded-lg border border-border bg-surface px-5 py-4.5 max-[900px]:p-3.5";

export const DETAIL_SECTION_HEAD_CLASS =
  "flex items-center justify-between gap-2.5 border-b border-border pb-2.5 [&_h3]:m-0 [&_h3]:inline-flex [&_h3]:items-center [&_h3]:gap-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-ink [&_svg]:size-4 [&_svg]:flex-none [&_svg]:text-accent";

export const DETAIL_SECTION_BADGE_CLASS =
  "inline-flex items-center whitespace-nowrap rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent-strong";

export const RAIL_SECTION_CLASS =
  "flex min-w-0 shrink-0 flex-col gap-2.5 rounded-lg border border-border bg-surface p-3.5";

export const DETAIL_ACTION_BTN_CLASS =
  "inline-flex min-h-8.5 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-interactive px-2.5 py-1.5 text-sm text-ink transition-colors hover:enabled:border-accent-border hover:enabled:bg-accent-soft disabled:opacity-50 max-sm:min-h-10 [&_svg]:size-3.5 [&_svg]:flex-none";

export const DETAIL_PRIMARY_BTN_CLASS =
  "inline-flex min-h-8.5 items-center justify-center gap-1.5 rounded-md border border-accent-strong bg-accent px-2.5 py-1.5 text-sm font-medium text-accent-ink transition-colors hover:enabled:bg-accent-strong disabled:opacity-50 max-sm:min-h-10 [&_svg]:size-3.5 [&_svg]:flex-none";

export const DETAIL_STATE_ERROR_CLASS =
  "flex items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2.5 text-compact text-ink [&_p]:m-0 [&_svg]:size-3.5 [&_svg]:flex-none";

export const DETAIL_SUBTLE_BTN_CLASS =
  "inline-flex min-h-8.5 items-center justify-center gap-1.5 self-start rounded-md border border-border-strong bg-surface-raised px-3 py-1.5 text-compact text-ink transition-colors hover:enabled:border-accent hover:enabled:text-accent-strong disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:flex-none";

export const DETAIL_HINT_CLASS = "m-0 text-sm leading-normal text-muted";
export const DETAIL_SELECT_CLASS =
  "m-0 w-full rounded-md border border-border-strong bg-surface-raised px-2.5 py-1.5 text-compact pointer-coarse:text-base text-ink";
export const DETAIL_TEXTAREA_CLASS =
  "min-h-18 w-full resize-y rounded-md border border-border-strong bg-surface-raised px-2.5 py-2 text-compact pointer-coarse:text-base leading-normal text-ink";

const KIND_BADGE_CLASSES = {
  worldbook: "border-kind-worldbook-border bg-kind-worldbook-bg text-kind-worldbook",
  regex: "border-kind-regex-border bg-kind-regex-bg text-kind-regex",
  start: "border-kind-start-border bg-kind-start-bg text-kind-start",
} as const;

export function contentKindBadgeClass(kind: "worldbook" | "regex" | "start", extra?: string): string {
  return clsx(
    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium leading-snug [&_svg]:size-3.5 [&_svg]:flex-none",
    KIND_BADGE_CLASSES[kind],
    extra,
  );
}
