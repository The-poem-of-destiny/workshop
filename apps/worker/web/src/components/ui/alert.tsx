import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { forwardRef, type HTMLAttributes } from "react";

const alertVariants = cva("rounded-lg border text-compact leading-[1.55] break-words", {
  variants: {
    tone: {
      info: "border-border-strong border-l-[3px] border-l-accent bg-surface-raised px-4 py-3 text-muted",
      warning: "border-warning/40 bg-warning/10 px-4 py-3 text-warning",
      danger: "border-danger-border bg-danger-soft px-3.5 py-2.5 text-[#ffddd6]",
    },
  },
  defaultVariants: { tone: "info" },
});

export interface AlertProps extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {}

export const Alert = forwardRef<HTMLDivElement, AlertProps>(function Alert({ className, tone, ...props }, ref) {
  return <div ref={ref} className={clsx(alertVariants({ tone }), className)} {...props} />;
});
Alert.displayName = "Alert";
