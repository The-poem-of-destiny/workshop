import { clsx } from "clsx";
import { type ButtonHTMLAttributes, type KeyboardEvent, useId } from "react";
import { nextTabIndex } from "./tabNavigation";

function tabId(prefix: string, id: string) {
  return `${prefix}-${id}`;
}

export function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  tabs: ReadonlyArray<{ id: T }>,
  currentId: T,
  onSelect: (id: T) => void,
  orientation: "horizontal" | "vertical",
  idPrefix: string,
): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const index = tabs.findIndex((tab) => tab.id === currentId);
  const nextIndex = nextTabIndex(event.key, index, tabs.length, orientation);
  if (nextIndex === null) return;
  event.preventDefault();
  const nextTab = tabs[nextIndex];
  if (!nextTab) return;
  onSelect(nextTab.id);
  document.getElementById(tabId(idPrefix, nextTab.id))?.focus();
}

export interface TabButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
  variant?: "rail" | "pill" | "custom";
  panelId: string;
}

export function useTabs<T extends string>(
  tabs: ReadonlyArray<{ id: T }>,
  active: T,
  onSelect: (id: T) => void,
  panels: "shared" | "separate" = "shared",
) {
  const group = useId();
  const prefix = `${group}-tab`;
  const panelId = (id: T) => (panels === "shared" ? `${group}-panel` : `${group}-panel-${id}`);

  function moveTo(id: T) {
    if (id !== active) onSelect(id);
  }

  function tabProps(id: T): TabButtonProps {
    return {
      id: tabId(prefix, id),
      active: id === active,
      variant: "custom",
      panelId: panelId(id),
      onClick: () => onSelect(id),
      onKeyDown: (event) => handleTabListKeyDown(event, tabs, id, moveTo, "horizontal", prefix),
    };
  }

  function panelProps(id: T = active) {
    return {
      id: panelId(id),
      role: "tabpanel",
      "aria-labelledby": tabId(prefix, id),
      tabIndex: id === active ? 0 : -1,
      hidden: id !== active,
    };
  }

  return { tabProps, panelProps };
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
        variant !== "custom" && "transition-colors",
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
        className,
      )}
      {...props}
    />
  );
}
