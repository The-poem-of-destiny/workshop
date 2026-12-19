import { clsx } from "clsx";
import type { HTMLAttributes } from "react";

export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <section
      className={clsx(
        "flex min-w-0 flex-col gap-4 rounded-[10px] border border-white/[0.09] bg-surface px-4 py-4 sm:px-[22px] sm:py-5",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeading({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={clsx("flex flex-wrap items-center justify-between gap-2.5 border-b border-border pb-2.5", className)}
      {...props}
    />
  );
}
