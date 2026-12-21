import { useCallback, useEffect, useRef, useState } from "react";
import { formatUserError, getSessionGeneration } from "../api";

/** Serializes an async mutation with busy state, session staleness guard, and normalized error handling. */
export function useAsyncAction(onError?: (message: string) => void) {
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(
    async <T>(task: (isCurrent: () => boolean) => Promise<T>, errorPrefix?: string): Promise<T | undefined> => {
      if (lockRef.current) return undefined;
      lockRef.current = true;
      setBusy(true);
      const session = getSessionGeneration();
      const isCurrent = () => mountedRef.current && session === getSessionGeneration();
      try {
        return await task(isCurrent);
      } catch (reason) {
        if (isCurrent()) {
          const msg = formatUserError(reason);
          onErrorRef.current?.(errorPrefix ? `${errorPrefix}${msg}` : msg);
        }
        return undefined;
      } finally {
        lockRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [],
  );

  return { busy, run };
}
