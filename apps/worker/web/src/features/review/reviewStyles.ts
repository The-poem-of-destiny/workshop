import { clsx } from "clsx";

export const REVIEW_BTN_BASE =
  "inline-flex min-h-8.5 items-center justify-center rounded-md border px-3 py-1.5 text-compact font-semibold transition-colors focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-[0.62]";

export const REVIEW_BTN_SECONDARY = clsx(
  REVIEW_BTN_BASE,
  "border-border-strong bg-transparent text-ink hover:enabled:border-accent",
);

export const REVIEW_BTN_PRIMARY = clsx(
  REVIEW_BTN_BASE,
  "border-accent bg-accent text-accent-ink hover:enabled:bg-accent-strong",
);

export const REVIEW_BTN_DANGER = clsx(
  REVIEW_BTN_BASE,
  "border-danger-border bg-transparent text-danger hover:enabled:bg-danger-soft",
);

export const REVIEW_SECTION_CLASS = "border-b border-border py-5";
export const REVIEW_SECTION_HEAD_CLASS = "flex items-start justify-between gap-3.5";
export const REVIEW_MUTED_CLASS = "m-0 text-compact text-muted";
export const REVIEW_EYEBROW_CLASS = "m-0 text-xs font-bold tracking-[0.1em] leading-snug text-accent";
export const REVIEW_SUMMARY_FOCUS =
  "cursor-pointer [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const GATE_TONES: Record<string, string> = {
  pass: "border-emerald-400/50 text-[#a8d7ad]",
  allow: "border-emerald-400/50 text-[#a8d7ad]",
  block: "border-danger-border text-danger",
  fail: "border-danger-border text-danger",
  missing: "border-danger-border text-danger",
  warn: "border-warning/45 text-warning",
  warning: "border-warning/45 text-warning",
};

export function reviewGateClass(gate: string | null | undefined, extra?: string): string {
  const key = gate ?? "missing";
  return clsx(
    "inline-flex min-h-[22px] flex-none items-center rounded-md border border-border-strong px-2 py-0.5 text-xs font-bold lowercase leading-tight text-muted",
    GATE_TONES[key],
    extra,
  );
}

const SEVERITY_CHIP_TONES: Record<string, string> = {
  high: "border-danger-border bg-danger-soft text-danger",
  warn: "border-warning/45 bg-warning/10 text-warning",
  hint: "border-accent-border bg-accent-soft text-accent-strong",
  info: "border-border text-muted",
};

export function reviewSeverityClass(level: string): string {
  return clsx(
    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-2 py-0.5 text-xs font-bold leading-normal",
    SEVERITY_CHIP_TONES[level],
  );
}
