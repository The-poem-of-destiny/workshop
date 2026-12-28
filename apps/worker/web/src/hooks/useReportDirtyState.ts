import { useCallback, useLayoutEffect, useState } from "react";

/** Keep each mounted child's revision when multiple editors share one leave prompt. */
export function useDirtyRevision() {
  const [revision, setRevision] = useState<symbol | null>(null);
  const report = useCallback((dirty: boolean) => setRevision(dirty ? Symbol() : null), []);
  return [revision, report] as const;
}

/** Report new input even while dirty stays true. Pass only stable draft and write dependencies. */
export function useReportDirtyState(
  dirty: boolean,
  onDirtyChange: (dirty: boolean) => void,
  revision: readonly unknown[],
): void {
  useLayoutEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange, ...revision]);

  // Only release the previous owner on unmount or replacement, never between edits.
  useLayoutEffect(() => () => onDirtyChange(false), [onDirtyChange]);
}
