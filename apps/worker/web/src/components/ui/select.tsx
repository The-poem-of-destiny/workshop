import { clsx } from "clsx";
import { ChevronDown } from "lucide-react";
import type { ComponentPropsWithRef } from "react";
import "./select.css";

export function Select({ className, ...props }: ComponentPropsWithRef<"select">) {
  return (
    <div className="relative w-full">
      <select
        className={clsx(
          "workshop-select inline-block min-h-10 w-full cursor-pointer appearance-none rounded-md border border-border-strong bg-surface-input py-[9px] pl-3 pr-9 align-top text-sm pointer-coarse:text-base font-normal leading-5 text-ink transition-colors hover:border-white/[0.24] focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/16 disabled:cursor-not-allowed disabled:opacity-50 [&::picker-icon]:hidden",
          className,
        )}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
      />
    </div>
  );
}
