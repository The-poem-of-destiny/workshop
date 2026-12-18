import { useCallback, useEffect, useMemo, useRef } from "react";
import { getSessionGeneration } from "../api";

export interface RequestGuardToken {
  isCurrent: () => boolean;
}

/** Tracks request generations, unmount state, and auth session changes so stale responses are ignored. */
export function useSessionRequestGuard() {
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  const begin = useCallback((): RequestGuardToken => {
    const generation = ++generationRef.current;
    const session = getSessionGeneration();
    return {
      isCurrent: () => mountedRef.current && generation === generationRef.current && session === getSessionGeneration(),
    };
  }, []);

  const invalidate = useCallback((): void => {
    generationRef.current += 1;
  }, []);

  return useMemo(() => ({ begin, invalidate }), [begin, invalidate]);
}
