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

const PROJECT_TYPE_TONES: Record<string, string> = {
  角色: "bg-[#312409] text-[#e1bb75]",
  世界与事件: "bg-[#371d29] text-[#f2a7ca]",
  系统核心: "bg-[#28223a] text-[#c6b4fa]",
  玩法机制: "bg-[#10293a] text-[#87c9fb]",
  美化与优化: "bg-[#072d25] text-[#77d6bd]",
  开局设定: "bg-[#381e0f] text-[#f4b284]",
};

export function projectTypeBadgeClass(type: string, extra?: string): string {
  return clsx(
    "project-type-tag inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] px-2 py-[2.5px] text-xs font-[560] leading-[1.45]",
    PROJECT_TYPE_TONES[type] ?? "bg-white/[0.065] text-[#c6c3bb]",
    extra,
  );
}
