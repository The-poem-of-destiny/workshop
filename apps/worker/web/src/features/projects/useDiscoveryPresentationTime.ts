import { useEffect, useState } from "react";
import { nextEditorialExpiry } from "./discoveryPresentation";

export function useDiscoveryPresentationTime(items: Parameters<typeof nextEditorialExpiry>[0]): number {
  const now = Date.now();
  useExpiryTick(nextEditorialExpiry(items, now));
  return now;
}

export function useExpiryTick(nextExpiry: number) {
  const [, setExpiryTick] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    let timer: number | undefined;
    function schedule() {
      const remaining = nextExpiry - Date.now();
      if (remaining <= 0) setExpiryTick((tick) => tick + 1);
      else timer = window.setTimeout(schedule, Math.min(2_147_483_647, remaining));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
}
