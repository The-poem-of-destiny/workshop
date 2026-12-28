type ConfirmTone = "default" | "danger";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  dedupeKey?: string;
}

export interface ConfirmEntry {
  id: number;
  key: string;
  options: ConfirmOptions;
  returnFocus: HTMLElement | null;
  resolve: (confirmed: boolean) => void;
}

function confirmEntryKey(options: ConfirmOptions): string {
  return options.dedupeKey ?? `${options.title}\0${options.description ?? ""}`;
}

export function createConfirmController(onChange: (active: ConfirmEntry | null) => void) {
  let seq = 0;
  const pending: ConfirmEntry[] = [];
  const getActive = () => pending[0] ?? null;

  function request(options: ConfirmOptions, returnFocus: HTMLElement | null = null): Promise<boolean> {
    const key = confirmEntryKey(options);
    if (pending.some((entry) => entry.key === key)) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const entry = { id: ++seq, key, options, returnFocus, resolve };
      pending.push(entry);
      if (pending.length === 1) onChange(entry);
    });
  }

  function settle(expected: ConfirmEntry | null, confirmed: boolean) {
    if (!expected || expected !== getActive()) return null;
    pending.shift();
    onChange(getActive());
    expected.resolve(confirmed);
    return expected;
  }

  function cancelAll() {
    if (!pending.length) return;
    const cancelled = pending.splice(0);
    onChange(null);
    for (const entry of cancelled) entry.resolve(false);
  }

  return { request, settle, cancelAll, getActive };
}
