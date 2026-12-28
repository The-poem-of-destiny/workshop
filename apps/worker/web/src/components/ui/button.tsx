import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import type { ComponentProps } from "react";

const buttonVariants = cva(
  "font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "border-accent-strong bg-accent text-accent-ink hover:bg-accent-strong",
        secondary: "border-border bg-surface-interactive text-ink hover:border-accent-border hover:bg-accent-soft",
        ghost: "border-transparent bg-transparent text-muted hover:bg-surface-hover hover:text-ink",
        destructive: "border-danger-border bg-danger-soft text-danger hover:bg-danger-soft-hover",
      },
      size: {
        default: "h-9 px-3",
        sm: "h-8 px-2.5 text-xs",
      },
    },
    defaultVariants: { variant: "secondary", size: "default" },
  },
);

export function Button({
  className,
  variant,
  size,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border",
        size !== "sm" && "text-sm",
        buttonVariants({ variant, size }),
        className,
      )}
      {...props}
    />
  );
}
