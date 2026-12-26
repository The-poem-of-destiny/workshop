import { useCallback, useEffect, useRef, useState } from "react";
import { api, type HomeResponse } from "../api";
import { parseSiteContent } from "../lib/siteContent";
import { seedTurnstileConfig } from "../lib/turnstile";
import {
  canRefreshDiscoveryOnReturn,
  canRefreshDiscoveryPeriodically,
  discoveryFreshUntil,
  discoveryNextPeriodicRefreshAt,
  needsFreshDiscovery,
} from "./discoveryReturnRefresh";

export type HomeLoadState =
  { status: "loading" } | { status: "ready"; data: HomeResponse } | { status: "error"; error: unknown };

// A new callback represents a new publication snapshot read.
export type PublicRefresh = ((time: number) => void) | undefined;

function usePublicationRefresh(browsing: boolean) {
  const [write, setWrite] = useState(0);
  const [refresh, setRefresh] = useState<PublicRefresh>();
  const latest = useRef({ write: 0, freshUntil: Infinity });
  const onPublication = useCallback(() => setWrite((value) => value + 1), []);

  useEffect(() => {
    if (!browsing) return;
    const firstRead = latest.current.write !== write;
    const expires = latest.current.freshUntil;
    if (!firstRead && (!expires || Date.now() < expires)) return;

    // On later Browse, allow one more read after the advertised cache lifetime;
    // do not poll or let an older response update the current read's lifetime.
    const current = { write, freshUntil: firstRead ? 0 : Infinity };
    latest.current = current;
    setRefresh(() => (time: number) => {
      current.freshUntil = Math.max(current.freshUntil, time);
    });
  }, [browsing, write]);

  return { refresh, onPublication };
}

// A failed refresh may retain the full cached discovery list, but cannot confirm editorial placement.
function unconfirmedDiscovery(discovery: HomeResponse["discovery"] | undefined) {
  if (!discovery?.ok) return undefined;
  return {
    ok: true as const,
    data: {
      ...discovery.data,
      items: discovery.data.items.map((item) => ({
        ...item,
        recommendations: item.recommendations.map((recommendation) =>
          recommendation.tier === "editorial" ? { ...recommendation, expiresAt: null } : recommendation,
        ),
      })),
    },
  };
}

export function useWorkshopHome(browsing: boolean) {
  const [{ home, discoveryOnReturn, discoveryReadDeadline, discoveryPeriodicRefreshAt }, setSnapshot] = useState<{
    home: HomeLoadState;
    discoveryOnReturn?: HomeResponse["discovery"];
    discoveryReadDeadline: number;
    discoveryPeriodicRefreshAt: number;
  }>({ home: { status: "loading" }, discoveryReadDeadline: Infinity, discoveryPeriodicRefreshAt: Infinity });
  const { refresh, onPublication } = usePublicationRefresh(browsing);
  const latestRead = useRef<{
    refresh: PublicRefresh;
    request: Promise<HomeResponse>;
    discoveryOnly: boolean;
    returnReadRequested: boolean;
    publicationRead: boolean;
    freshUntil: number;
    nextPeriodicRefreshAt: number;
    pending: boolean;
  } | null>(null);
  const [returnRead, setReturnRead] = useState(0);
  const lastReturnRead = useRef(0);

  const requestDiscoveryRefresh = useCallback(() => {
    const current = latestRead.current;
    if (!current || !canRefreshDiscoveryOnReturn(current, Date.now(), document.visibilityState)) return;
    // Focus and visibilitychange can both fire before React starts the read.
    current.pending = true;
    setReturnRead((count) => count + 1);
  }, []);

  const requestPeriodicDiscoveryRefresh = useCallback(() => {
    const current = latestRead.current;
    if (!current || !canRefreshDiscoveryPeriodically(current, Date.now(), document.visibilityState)) return;
    current.pending = true;
    setReturnRead((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!browsing) return;
    requestDiscoveryRefresh();
    window.addEventListener("focus", requestDiscoveryRefresh);
    document.addEventListener("visibilitychange", requestDiscoveryRefresh);
    return () => {
      window.removeEventListener("focus", requestDiscoveryRefresh);
      document.removeEventListener("visibilitychange", requestDiscoveryRefresh);
    };
  }, [browsing, requestDiscoveryRefresh]);

  useEffect(() => {
    if (!browsing || !Number.isFinite(discoveryPeriodicRefreshAt)) return;
    let timer: number | undefined;
    function schedule() {
      const remaining = discoveryPeriodicRefreshAt - Date.now();
      if (remaining <= 0) requestPeriodicDiscoveryRefresh();
      else timer = window.setTimeout(schedule, Math.min(2_147_483_647, remaining));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [browsing, discoveryPeriodicRefreshAt, requestPeriodicDiscoveryRefresh]);

  useEffect(() => {
    let active = true;
    const previous = latestRead.current;
    const publicationRead = previous?.refresh !== refresh && !!refresh;
    const returnReadRequested = lastReturnRead.current !== returnRead;
    lastReturnRead.current = returnRead;
    const discoveryOnly = !!previous && !publicationRead && returnReadRequested;
    const confirmDiscovery = needsFreshDiscovery(returnReadRequested, publicationRead, previous);
    let current = previous;
    if (!current || publicationRead || returnReadRequested) {
      let reportedDeadline: number | undefined;
      const controller = confirmDiscovery ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 8_000) : undefined;
      const request = api.home(
        (time) => {
          reportedDeadline = time;
          if (publicationRead) refresh?.(time);
        },
        publicationRead || discoveryOnly,
        controller?.signal,
      );
      const read = {
        refresh,
        request,
        discoveryOnly,
        returnReadRequested: confirmDiscovery,
        publicationRead,
        freshUntil: Infinity,
        nextPeriodicRefreshAt: Infinity,
        pending: true,
      };
      latestRead.current = read;
      const settle = () => {
        window.clearTimeout(timer);
        const settledAt = Date.now();
        read.freshUntil = discoveryFreshUntil(settledAt, reportedDeadline);
        read.nextPeriodicRefreshAt = discoveryNextPeriodicRefreshAt(settledAt, read.freshUntil);
        read.pending = false;
      };
      void request.then(settle, settle);
      current = read;
    }
    const read = current;
    read.request.then(
      (data) => {
        if (!active) return;
        seedTurnstileConfig(data.turnstile);
        setSnapshot((previous) => {
          // Keep the original home reference so catalog requests and state are unaffected.
          const discoveryReadDeadline = read.freshUntil;
          const discoveryPeriodicRefreshAt = read.nextPeriodicRefreshAt;
          const cachedDiscovery =
            previous.discoveryOnReturn ?? (previous.home.status === "ready" ? previous.home.data.discovery : undefined);
          const fallback =
            read.returnReadRequested && !data.discovery.ok ? unconfirmedDiscovery(cachedDiscovery) : undefined;
          if (!read.discoveryOnly || previous.home.status !== "ready") {
            return {
              home: { status: "ready", data },
              discoveryReadDeadline,
              discoveryPeriodicRefreshAt,
              discoveryOnReturn: fallback,
            };
          }
          return {
            ...previous,
            discoveryReadDeadline,
            discoveryPeriodicRefreshAt,
            discoveryOnReturn: data.discovery.ok ? data.discovery : (fallback ?? data.discovery),
          };
        });
      },
      (error: unknown) => {
        // A background refresh must not replace a working shell with a boot error.
        if (!active) return;
        if (read.publicationRead) read.refresh?.(Date.now());
        setSnapshot((previous) => {
          const discoveryReadDeadline = read.freshUntil;
          const discoveryPeriodicRefreshAt = read.nextPeriodicRefreshAt;
          if (previous.home.status !== "ready") {
            return { home: { status: "error", error }, discoveryReadDeadline, discoveryPeriodicRefreshAt };
          }
          return {
            ...previous,
            discoveryReadDeadline,
            discoveryPeriodicRefreshAt,
            discoveryOnReturn: read.returnReadRequested
              ? unconfirmedDiscovery(previous.discoveryOnReturn ?? previous.home.data.discovery)
              : previous.discoveryOnReturn,
          };
        });
      },
    );
    return () => {
      active = false;
    };
  }, [refresh, returnRead]);
  const site = home.status === "ready" && home.data.site.ok ? home.data.site.data : null;
  const { communityInviteUrl } = parseSiteContent(site);
  const discovery = discoveryOnReturn ?? (home.status === "ready" ? home.data.discovery : undefined);
  return {
    home,
    discoverySnapshot: { discovery, deadline: discoveryReadDeadline, refresh: requestDiscoveryRefresh },
    site,
    communityInviteUrl,
    refresh,
    onPublication,
  };
}
