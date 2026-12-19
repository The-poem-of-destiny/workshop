import { useEffect, useEffectEvent, useState } from "react";
import { formatUserError } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";

// Each tool owns its first read. Switching tools keeps drafts and pagination intact.
export function useAdminLoad<T>(read: () => Promise<T>, apply: (result: T) => void) {
  const guard = useSessionRequestGuard();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function reload(): Promise<void> {
    const request = guard.begin();
    setBusy(true);
    setError(null);
    try {
      const result = await read();
      if (request.isCurrent()) apply(result);
    } catch (reason) {
      if (request.isCurrent()) setError(formatUserError(reason));
    } finally {
      if (request.isCurrent()) setBusy(false);
    }
  }

  const start = useEffectEvent(reload);
  useEffect(() => {
    void start();
  }, []);
  return { busy, error, reload };
}
