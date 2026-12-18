import { useCallback, useEffect, useRef, useState } from "react";
import { api, type HomeResponse } from "../api";
import { parseSiteContent } from "../lib/siteContent";
import { canRefreshDiscoveryOnReturn, discoveryFreshUntil } from "./discoveryReturnRefresh";

export type HomeLoadState =
  | { status: "loading" }
  | { status: "ready"; data: HomeResponse }
  | { status: "error"; error: unknown };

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

export function useWorkshopHome(browsing: boolean) {
  const [{ home, discoveryOnReturn }, setSnapshot] = useState<{
    home: HomeLoadState;
    discoveryOnReturn?: HomeResponse["discovery"];
  }>({ home: { status: "loading" } });
  const { refresh, onPublication } = usePublicationRefresh(browsing);
  const latestRead = useRef<{
    refresh: PublicRefresh;
    request: Promise<HomeResponse>;
    discoveryOnly: boolean;
    publicationRead: boolean;
    freshUntil: number;
    pending: boolean;
  } | null>(null);
  const [returnRead, setReturnRead] = useState(0);
  const lastReturnRead = useRef(0);

  useEffect(() => {
    if (!browsing) return;
    function onReturn() {
      const current = latestRead.current;
      if (!current || !canRefreshDiscoveryOnReturn(current, Date.now(), document.visibilityState)) return;
      // Focus and visibilitychange can both fire before React starts the read.
      current.pending = true;
      setReturnRead((count) => count + 1);
    }
    onReturn();
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [browsing]);

  useEffect(() => {
    let active = true;
    const previous = latestRead.current;
    const publicationRead = previous?.refresh !== refresh && !!refresh;
    const returnReadRequested = lastReturnRead.current !== returnRead;
    lastReturnRead.current = returnRead;
    const discoveryOnly = !!previous && !publicationRead && returnReadRequested;
    let current = previous;
    if (!current || publicationRead || returnReadRequested) {
      let reportedDeadline: number | undefined;
      const request = api.home((time) => {
        reportedDeadline = time;
        if (publicationRead) refresh?.(time);
      }, publicationRead || discoveryOnly);
      const read = { refresh, request, discoveryOnly, publicationRead, freshUntil: Infinity, pending: true };
      latestRead.current = read;
      const settle = () => {
        read.freshUntil = discoveryFreshUntil(Date.now(), reportedDeadline);
        read.pending = false;
      };
      void request.then(settle, settle);
      current = read;
    }
    const read = current;
    read.request.then(
      (data) => {
        if (!active) return;
        setSnapshot((previous) => {
          // Keep the original home reference so catalog requests and state are unaffected.
          if (!read.discoveryOnly || previous.home.status !== "ready") return { home: { status: "ready", data } };
          return data.discovery.ok ? { ...previous, discoveryOnReturn: data.discovery } : previous;
        });
      },
      (error: unknown) => {
        // A background refresh must not replace a working shell with a boot error.
        if (!active) return;
        if (read.publicationRead) read.refresh?.(Date.now());
        setSnapshot((previous) => (previous.home.status === "ready" ? previous : { home: { status: "error", error } }));
      },
    );
    return () => {
      active = false;
    };
  }, [refresh, returnRead]);
  const site = home.status === "ready" && home.data.site.ok ? home.data.site.data : null;
  const { communityInviteUrl } = parseSiteContent(site);
  const discovery = discoveryOnReturn ?? (home.status === "ready" ? home.data.discovery : undefined);
  return { home, discovery, site, communityInviteUrl, refresh, onPublication };
}
