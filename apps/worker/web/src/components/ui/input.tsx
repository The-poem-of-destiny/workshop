import { clsx } from "clsx";
import type { ComponentPropsWithRef } from "react";
export const TEXT_INPUT_CLASS =
  "flex w-full rounded-md border border-border-strong bg-surface-input px-3 text-sm pointer-coarse:text-base text-ink shadow-sm transition-colors placeholder:text-dim focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/30 disabled:cursor-not-allowed disabled:opacity-50";

export function Input({ className, ...props }: ComponentPropsWithRef<"input">) {
  return <input className={clsx(TEXT_INPUT_CLASS, "min-h-10 py-1.5", className)} {...props} />;
}
