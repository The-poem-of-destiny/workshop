import { useCallback, useEffect, useRef, useState } from "react";
import { api, type HomeResponse } from "../../api";
import { parseSiteContent } from "../../lib/siteContent";
import {
  canRefreshDiscovery,
  discoveryFreshUntil,
  discoveryNextPeriodicRefreshAt,
  needsFreshDiscovery,
} from "./discoveryReturnRefresh";
import { useDiscoveryPresentation } from "./useDiscoveryPresentation";

export type DiscoverySnapshot = {
  discovery: HomeResponse["discovery"] | undefined;
  deadline: number;
  refresh: () => void;
};

export type HomeLoadState =
  { status: "loading" } | { status: "ready"; data: Pick<HomeResponse, "site"> } | { status: "error"; error: unknown };

export type Publication = { write: number; freshUntil: number };

type Snapshot = {
  home: HomeLoadState;
  discovery?: HomeResponse["discovery"];
  freshUntil: number;
  nextPeriodicRefreshAt: number;
};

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
  const [snapshot, setSnapshot] = useState<Snapshot>({
    home: { status: "loading" },
    freshUntil: Infinity,
    nextPeriodicRefreshAt: Infinity,
  });
  const [write, setWrite] = useState(0);
  const [publication, setPublication] = useState<Publication>();
  const onPublication = useCallback(() => setWrite((value) => value + 1), []);
  // undefined while booting, null after first use or an independent list query.
  const seed = useRef<HomeResponse["projects"] | null | undefined>(undefined);
  const latest = useRef<{
    pending: boolean;
    returnReadRequested: boolean;
    freshUntil: number;
    nextPeriodicRefreshAt: number;
  } | null>(null);

  const read = useCallback((returned: boolean, published?: Publication) => {
    const initial = latest.current === null;
    const confirm = needsFreshDiscovery(returned, !!published, latest.current);
    const current = {
      pending: true,
      returnReadRequested: confirm,
      freshUntil: Infinity,
      nextPeriodicRefreshAt: Infinity,
    };
    latest.current = current;
    const controller = confirm ? new AbortController() : null;
    const timeout = controller ? window.setTimeout(() => controller.abort(), 8000) : undefined;
    function settle(data: HomeResponse | undefined, deadline?: number, error?: unknown) {
      window.clearTimeout(timeout);
      if (latest.current !== current) return;
      const now = Date.now();
      current.pending = false;
      current.freshUntil = discoveryFreshUntil(now, deadline);
      current.nextPeriodicRefreshAt = discoveryNextPeriodicRefreshAt(now, current.freshUntil);
      if (published) published.freshUntil = Math.max(published.freshUntil, deadline ?? (data ? 0 : now));
      if (initial && seed.current === undefined) seed.current = data?.projects;
      setSnapshot((previous) => {
        let home = previous.home;
        if (data && (!returned || published || home.status !== "ready"))
          home = { status: "ready", data: { site: data.site } };
        else if (!data && home.status !== "ready") home = { status: "error", error };
        const discovery =
          confirm && !data?.discovery.ok
            ? (unconfirmedDiscovery(previous.discovery) ?? data?.discovery)
            : (data?.discovery ?? previous.discovery);
        return {
          home,
          discovery,
          freshUntil: current.freshUntil,
          nextPeriodicRefreshAt: current.nextPeriodicRefreshAt,
        };
      });
    }
    void api.home({ revalidate: !initial, signal: controller?.signal }).then(
      ({ data, freshUntil }) => settle(data, freshUntil),
      (error: unknown) => settle(undefined, undefined, error),
    );
  }, []);

  const wake = useCallback(
    (periodic = false) => {
      const current = latest.current;
      if (
        current &&
        canRefreshDiscovery(
          current.pending,
          periodic ? current.nextPeriodicRefreshAt : current.freshUntil,
          Date.now(),
          document.visibilityState,
        )
      )
        read(true);
      return latest.current?.nextPeriodicRefreshAt ?? Infinity;
    },
    [read],
  );

  useEffect(() => {
    if (!latest.current) read(false);
    if (!browsing) return;
    const first = write !== (publication?.write ?? 0);
    const expires = publication?.freshUntil;
    if (first || (expires && Date.now() >= expires)) {
      // Recheck the two public reads once after both advertised lifetimes have elapsed.
      const next = { write, freshUntil: first ? 0 : Infinity };
      setPublication(next);
      const current = latest.current;
      read(
        !!current && canRefreshDiscovery(current.pending, current.freshUntil, Date.now(), document.visibilityState),
        next,
      );
    } else wake();
  }, [browsing, write, publication, read, wake]);

  const { home, discovery, freshUntil, nextPeriodicRefreshAt } = snapshot;
  const site = home.status === "ready" && home.data.site.ok ? home.data.site.data : null;
  const { communityInviteUrl, announcement } = parseSiteContent(site);
  const { discoveryNow, discoveryPoolById } = useDiscoveryPresentation(discovery);
  return {
    home,
    announcement,
    communityInviteUrl,
    discoveryNow,
    discoveryPoolById,
    discoverySnapshot: { discovery, deadline: freshUntil, refresh: wake },
    refresh: { publication, seed, wake, nextPeriodicRefreshAt },
    onPublication,
  };
}
