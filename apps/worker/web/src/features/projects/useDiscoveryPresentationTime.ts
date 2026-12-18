import { useEffect, useState } from "react";
import { nextEditorialExpiry } from "./discoveryPresentation";

export function useDiscoveryPresentationTime(items: Parameters<typeof nextEditorialExpiry>[0]): number {
  const [, setExpiryTick] = useState(0);
  const now = Date.now();
  const nextExpiry = nextEditorialExpiry(items, now);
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
  return now;
}
