import { useEffect } from "react";

/** Warns before unloading the page while unsaved edits or writes are in progress. */
export function useBeforeUnload(active: boolean, onActiveChange?: (active: boolean) => void): void {
  useEffect(() => {
    onActiveChange?.(active);
    const protect = (event: BeforeUnloadEvent): void => {
      if (!active) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      onActiveChange?.(false);
      window.removeEventListener("beforeunload", protect);
    };
  }, [active, onActiveChange]);
}
