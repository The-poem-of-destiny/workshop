import { clsx } from "clsx";
import { RotateCcw, Save, Search } from "lucide-react";
import type { ReactNode } from "react";
import type { UserFacingError } from "../../api";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";

export function LocalSearch(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  const { value, onChange, placeholder, label } = props;
  return (
    <div className="relative min-w-[200px] flex-1">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-dim"
        aria-hidden="true"
      />
      <input
        type="search"
        className="w-full rounded-md border border-border bg-bg py-1.5 pr-3 pl-8 text-compact text-ink placeholder:text-dim"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
      />
    </div>
  );
}

export const TOGGLE_STATUSES = [
  ["all", "全部"],
  ["enabled", "已启用"],
  ["disabled", "已关闭"],
] as const;

export function LocalFilter<T extends string>(props: {
  label: string;
  caption?: string;
  options: readonly (readonly [T, string])[];
  selected: T;
  onChange: (value: T) => void;
}) {
  const { label, caption, options, selected, onChange } = props;
  return (
    <fieldset className="m-0 flex flex-wrap items-center gap-1 border-0 p-0" aria-label={label}>
      {caption ? <span className="mr-1 text-dim">{caption}</span> : null}
      {options.map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={selected === value}
          className={clsx(
            "rounded-full border px-2.5 py-0.5 transition-colors",
            selected === value
              ? "border-accent-border bg-accent-soft font-medium text-accent-strong"
              : "border-border bg-transparent text-muted hover:text-ink",
          )}
          onClick={() => onChange(value)}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

export function ToggleFeedback(props: { error: UserFacingError | null; saveNotice: string | null; wrap?: boolean }) {
  const { error, saveNotice, wrap = false } = props;
  return (
    <>
      {error ? (
        <div
          role="alert"
          className={clsx(
            "rounded-lg border border-warning p-3 text-compact text-warning",
            wrap && "[overflow-wrap:anywhere]",
          )}
        >
          <p className="m-0">{error.message}</p>
          <DiagnosticDetails detail={error.detail} tone="warning" />
        </div>
      ) : null}

      {saveNotice ? (
        <div
          role="status"
          className="rounded-lg border border-[#6ab57e]/40 bg-[#6ab57e]/10 px-3 py-2 text-compact text-[#a8d8b5]"
        >
          {saveNotice}
        </div>
      ) : null}
    </>
  );
}

export function PendingToggles(props: {
  label: string;
  busy: boolean;
  saving: boolean;
  saveDisabled?: boolean;
  onUndo: () => void;
  onSave: () => void;
  children: ReactNode;
}) {
  const { label, busy, saving, saveDisabled = false, onUndo, onSave, children } = props;
  return (
    <section
      aria-label={label}
      className="sticky top-[calc(var(--header-height)_+_8px)] z-20 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-accent bg-surface-raised px-4 py-2.5 shadow-lg"
    >
      <span className="text-compact font-medium text-accent-strong">{children}</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onUndo}>
          <RotateCcw className="size-3.5" aria-hidden="true" />
          撤销改动
        </Button>
        <Button type="button" size="sm" variant="default" disabled={busy || saveDisabled} onClick={onSave}>
          <Save className="size-3.5" aria-hidden="true" />
          {saving ? "保存中…" : "确认保存"}
        </Button>
      </div>
    </section>
  );
}
