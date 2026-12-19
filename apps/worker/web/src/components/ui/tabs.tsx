import { clsx } from "clsx";
import type { ButtonHTMLAttributes, KeyboardEvent } from "react";

export function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  tabs: ReadonlyArray<{ id: T }>,
  currentId: T,
  onSelect: (id: T) => void,
  orientation: "horizontal" | "vertical",
  idPrefix: string,
): void {
  const prevKey = orientation === "horizontal" ? "ArrowLeft" : "ArrowUp";
  const nextKey = orientation === "horizontal" ? "ArrowRight" : "ArrowDown";
  const index = tabs.findIndex((tab) => tab.id === currentId);
  if (index < 0) return;
  let nextIndex = -1;
  if (event.key === nextKey) nextIndex = (index + 1) % tabs.length;
  else if (event.key === prevKey) nextIndex = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = tabs.length - 1;
  else return;
  event.preventDefault();
  const nextTab = tabs[nextIndex];
  if (!nextTab) return;
  onSelect(nextTab.id);
  document.getElementById(`${idPrefix}-${nextTab.id}`)?.focus();
}

export interface TabButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
  variant?: "rail" | "pill" | "underline";
  panelId: string;
}

export function TabButton({ active, variant = "pill", panelId, className, ...props }: TabButtonProps) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      className={clsx(
        "transition-colors",
        variant === "rail" &&
          clsx(
            "flex w-full items-center justify-between gap-2 rounded-[7px] border px-3 py-[9px] text-left text-compact leading-[1.35]",
            active
              ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] font-semibold text-accent-strong"
              : "border-transparent bg-transparent font-normal text-muted hover:bg-white/[0.055] hover:text-ink",
          ),
        variant === "pill" &&
          clsx(
            "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs",
            active
              ? "border-accent-border bg-accent-soft font-semibold text-accent-strong"
              : "border-border bg-transparent text-muted hover:text-ink",
          ),
        variant === "underline" &&
          clsx(
            "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 bg-transparent px-3 py-2 text-compact font-medium",
            active ? "border-b-accent text-accent-strong" : "border-b-transparent text-muted hover:text-ink",
          ),
        className,
      )}
      {...props}
    />
  );
}
