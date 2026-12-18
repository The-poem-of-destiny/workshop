import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import type { HTMLAttributes } from "react";

const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap border font-medium leading-[1.4] tabular-nums",
  {
    variants: {
      tone: {
        neutral: "border-border-strong bg-surface-raised text-muted",
        muted: "border-border bg-white/[0.045] text-[#c6c3bb]",
        accent: "border-accent-border bg-accent-soft text-accent-strong",
        warning: "border-[rgba(230,186,101,0.45)] bg-[rgba(230,186,101,0.13)] text-warning",
        danger: "border-danger-border bg-danger-soft text-danger",
        success: "border-[rgba(121,201,133,0.34)] bg-[rgba(121,201,133,0.12)] text-[#79c985]",
        worldbook: "border-kind-worldbook-border bg-kind-worldbook-bg text-kind-worldbook",
        regex: "border-kind-regex-border bg-kind-regex-bg text-kind-regex",
        start: "border-kind-start-border bg-kind-start-bg text-kind-start",
      },
      size: {
        xs: "rounded-full px-2 py-px text-[11px]",
        sm: "rounded-[5px] px-[7px] py-[2px] text-xs",
        pill: "rounded-full px-2.5 py-0.5 text-xs",
      },
    },
    defaultVariants: { tone: "neutral", size: "sm" },
  },
);

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, size, ...props }: BadgeProps) {
  return <span className={clsx(badgeVariants({ tone, size }), className)} {...props} />;
}
