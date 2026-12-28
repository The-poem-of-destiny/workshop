import type { ReactNode } from "react";
import { Alert } from "../../components/ui/alert";

function focusConflict(element: HTMLDivElement | null) {
  element?.focus();
}

export function CollectionConflict({ children, className }: { children: ReactNode; className: string }) {
  return (
    <div role="alert" tabIndex={-1} ref={focusConflict}>
      <Alert tone="warning" className={className}>
        {children}
      </Alert>
    </div>
  );
}

export function CollectionChoice({
  title,
  info,
  checked,
  disabled,
  full,
  onChange,
}: {
  title: string;
  info?: string;
  checked: boolean;
  disabled: boolean;
  full: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="collection-check-row flex min-h-9 cursor-pointer flex-row items-center gap-2.5 rounded-md px-2 py-1 text-sm text-ink hover:bg-white/5">
      <input
        type="checkbox"
        className="m-0 size-4 flex-none accent-[var(--accent)]"
        checked={checked}
        disabled={disabled || (!checked && full)}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{title}</span>
      {info && <small className="ml-auto shrink-0 whitespace-nowrap text-dim">{info}</small>}
    </label>
  );
}
