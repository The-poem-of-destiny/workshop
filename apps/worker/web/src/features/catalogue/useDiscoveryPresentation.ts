import { useEffect, useState } from "react";
import type { HomeResponse } from "../../api";
import { nextEditorialExpiry, visibleDiscoveryPool } from "./discoveryPresentation";

export function useDiscoveryPresentation(discovery: HomeResponse["discovery"] | undefined) {
  const items = discovery?.ok ? discovery.data.items : [];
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
  return {
    discoveryNow: now,
    discoveryPoolById: new Map(items.map((item) => [item.id, visibleDiscoveryPool(item, now)] as const)),
  };
}
