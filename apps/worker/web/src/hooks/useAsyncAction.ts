import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { formatUserErrorDetail, type ReportRequiredError, withErrorPrefix } from "../lib/api-errors";
import { getSessionGeneration } from "../lib/session";

/** Serializes an async mutation with busy state, session staleness guard, and normalized error handling. */
export function useAsyncAction(onError?: ReportRequiredError, accountIsCurrent?: () => boolean) {
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(
    async <T>(task: (isCurrent: () => boolean) => Promise<T>, errorPrefix?: string): Promise<T | undefined> => {
      if (lockRef.current || !mountedRef.current) return;
      if (accountIsCurrent && !accountIsCurrent()) {
        onErrorRef.current?.("登录状态已变化，请重新确认。");
        return;
      }
      lockRef.current = true;
      setBusy(true);
      const session = getSessionGeneration();
      // A verified account already checks both the session generation and the stored credential.
      const isCurrent = () =>
        mountedRef.current && (accountIsCurrent ? accountIsCurrent() : session === getSessionGeneration());
      try {
        return await task(isCurrent);
      } catch (reason) {
        if (isCurrent()) {
          onErrorRef.current?.(errorPrefix ? withErrorPrefix(errorPrefix, reason) : formatUserErrorDetail(reason));
        }
        return undefined;
      } finally {
        lockRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [accountIsCurrent],
  );

  return { busy, run };
}
