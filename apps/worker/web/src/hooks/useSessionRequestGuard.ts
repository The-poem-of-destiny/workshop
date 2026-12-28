import { useLayoutEffect, useMemo, useRef } from "react";
import { getSessionGeneration } from "../lib/session";

type RequestToken = { isCurrent: () => boolean };

export function useSessionRequestGuard() {
  // null is idle. After unmount even a retained callback cannot issue a valid token.
  const slot = useRef<RequestToken | null | undefined>(null);
  useLayoutEffect(() => {
    if (slot.current === undefined) slot.current = null;
    return () => {
      slot.current = undefined;
    };
  }, []);

  return useMemo(
    () => ({
      begin() {
        const session = getSessionGeneration();
        const token: RequestToken = {
          isCurrent: () => slot.current === token && session === getSessionGeneration(),
        };
        if (slot.current !== undefined) slot.current = token;
        return token;
      },
      invalidate() {
        if (slot.current !== undefined) slot.current = null;
      },
      active: () => !!slot.current?.isCurrent(),
    }),
    [],
  );
}
