import { useCallback, useEffect, useRef, useState } from "react";
import { api, type HomeResponse } from "../api";
import { parseSiteContent } from "../lib/siteContent";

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
  const [home, setHome] = useState<HomeLoadState>({ status: "loading" });
  const { refresh, onPublication } = usePublicationRefresh(browsing);
  const initial = useRef<Promise<HomeResponse> | null>(null);
  useEffect(() => {
    let active = true;
    const request = refresh || !initial.current ? api.home(refresh) : initial.current;
    initial.current = request;
    request.then(
      (data) => {
        if (active) setHome({ status: "ready", data });
      },
      (error: unknown) => {
        // A background refresh must not replace a working shell with a boot error.
        if (!active) return;
        refresh?.(Date.now());
        setHome((previous) => (previous.status === "ready" ? previous : { status: "error", error }));
      },
    );
    return () => {
      active = false;
    };
  }, [refresh]);
  const site = home.status === "ready" && home.data.site.ok ? home.data.site.data : null;
  const { communityInviteUrl } = parseSiteContent(site);
  return { home, site, communityInviteUrl, refresh, onPublication };
}
