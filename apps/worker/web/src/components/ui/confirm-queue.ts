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

interface ConfirmController {
  request: (options: ConfirmOptions, returnFocus?: HTMLElement | null) => Promise<boolean>;
  settle: (confirmed: boolean) => ConfirmEntry | null;
  cancelAll: () => void;
  getActive: () => ConfirmEntry | null;
  getQueuedCount: () => number;
}

export function createConfirmController(onChange: (active: ConfirmEntry | null) => void): ConfirmController {
  let seq = 0;
  let active: ConfirmEntry | null = null;
  const queued: ConfirmEntry[] = [];

  function request(options: ConfirmOptions, returnFocus: HTMLElement | null = null): Promise<boolean> {
    const key = confirmEntryKey(options);
    if (active?.key === key || queued.some((entry) => entry.key === key)) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      const entry: ConfirmEntry = {
        id: ++seq,
        key,
        options,
        returnFocus,
        resolve,
      };
      if (!active) {
        active = entry;
        onChange(active);
      } else {
        queued.push(entry);
      }
    });
  }

  function settle(confirmed: boolean): ConfirmEntry | null {
    if (!active) return null;
    const settled = active;
    active = queued.shift() ?? null;
    onChange(active);
    settled.resolve(confirmed);
    return settled;
  }

  function cancelAll(): void {
    const pending: ConfirmEntry[] = [];
    if (active) {
      pending.push(active);
      active = null;
    }
    while (queued.length > 0) {
      const next = queued.shift();
      if (next) pending.push(next);
    }
    if (pending.length > 0) {
      onChange(null);
      for (const entry of pending) entry.resolve(false);
    }
  }

  return {
    request,
    settle,
    cancelAll,
    getActive: () => active,
    getQueuedCount: () => queued.length,
  };
}
