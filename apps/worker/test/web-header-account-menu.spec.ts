import { describe, expect, it, vi } from "vitest";
import { bindAccountMenuDismiss } from "../web/src/shell/accountMenu";

describe("WorkshopHeader controlled account menu dismiss behavior (no HTML Popover API)", () => {
  it("dismisses on outside pointerdown or Escape (restoring focus) and cleans up listeners", () => {
    const listeners = new Map<string, Set<EventListener>>();
    const doc = {
      addEventListener(type: string, fn: EventListener) {
        const set = listeners.get(type) ?? new Set<EventListener>();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: EventListener) {
        listeners.get(type)?.delete(fn);
      },
    };
    const emit = (type: string, event: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(event as unknown as Event);
      }
    };

    const insideTarget = {} as EventTarget;
    const outsideTarget = {} as EventTarget;
    const onClose = vi.fn();
    const onRestoreFocus = vi.fn();

    const cleanup = bindAccountMenuDismiss({
      doc,
      containsTarget: (target: EventTarget | null) => target === insideTarget,
      onClose,
      onRestoreFocus,
    });

    // Click inside does not dismiss
    emit("pointerdown", { target: insideTarget });
    expect(onClose).not.toHaveBeenCalled();

    // Click outside dismisses without stealing focus
    emit("pointerdown", { target: outsideTarget });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRestoreFocus).not.toHaveBeenCalled();

    // Non-Escape key does nothing
    const enterPrevent = vi.fn();
    emit("keydown", { key: "Enter", preventDefault: enterPrevent });
    expect(enterPrevent).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    // Escape dismisses, prevents default, and restores focus to trigger
    const escPrevent = vi.fn();
    emit("keydown", { key: "Escape", preventDefault: escPrevent });
    expect(escPrevent).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onRestoreFocus).toHaveBeenCalledTimes(1);

    // Cleanup removes listeners cleanly
    cleanup();
    emit("pointerdown", { target: outsideTarget });
    emit("keydown", { key: "Escape", preventDefault: vi.fn() });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
