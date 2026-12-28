import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ProjectListResponse, ProjectSummary } from "../../api";

const REFRESH_INTERVAL_MS = 30 * 60_000;
const TIMEOUT_MS = 8_000;

export function cataloguePublicationKey(items: readonly ProjectSummary[]): string {
  return JSON.stringify(
    items.map(({ id, publishedVersionId, publishedAt, updatedAt, archivedAt }) => [
      id,
      publishedVersionId ?? null,
      publishedAt,
      updatedAt,
      archivedAt ?? null,
    ]),
  );
}

export type CatalogueFirstPage = {
  publicationKey: string;
  checkedAt: number;
  freshUntil: number;
};

type Candidate = { result: ProjectListResponse; checkedAt: number; freshUntil: number };

export function useCatalogueUpdates({
  current,
  enabled,
  wake,
  nextPeriodicRefreshAt,
  read,
  canReplace,
  canApplyQuietly,
  apply,
}: {
  current: CatalogueFirstPage | null;
  enabled: boolean;
  wake: (periodic: boolean) => number;
  nextPeriodicRefreshAt: number;
  read: (signal: AbortSignal) => Promise<{ data: ProjectListResponse; freshUntil?: number }>;
  canReplace: () => boolean;
  canApplyQuietly: () => boolean;
  apply: (candidate: Candidate) => void;
}) {
  const [pending, setPending] = useState<(Candidate & { basis: CatalogueFirstPage }) | null>(null);
  const confirmed = useRef<{ basis: CatalogueFirstPage; due: number } | null>(null);
  const schedulePeriodic = useRef<(() => void) | null>(null);
  const readPage = useEffectEvent(read);
  const isCurrent = useEffectEvent((basis: CatalogueFirstPage) => current === basis);

  const received = useEffectEvent((basis: CatalogueFirstPage, candidate: Candidate) => {
    if (current !== basis) return;
    if (cataloguePublicationKey(candidate.result.items) === basis.publicationKey) {
      setPending((value) => (value?.basis === basis ? null : value));
    } else if (pending?.basis !== basis && canReplace() && canApplyQuietly()) {
      apply(candidate);
    } else {
      setPending({ ...candidate, basis });
    }
  });

  useEffect(() => {
    if (!enabled) return;
    if (current && confirmed.current?.basis !== current) {
      confirmed.current = {
        basis: current,
        due: Math.max(current.checkedAt + REFRESH_INTERVAL_MS, current.freshUntil),
      };
    }
    const clock = current ? confirmed.current : null;
    let active = true;
    let timer: number | undefined;
    let inFlight: AbortController | null = null;

    async function check(timing: { basis: CatalogueFirstPage; due: number }) {
      const { basis } = timing;
      const controller = new AbortController();
      inFlight = controller;
      // A canceled read also consumes a slot: rapid visibility changes cannot create a second poll.
      timing.due = Date.now() + REFRESH_INTERVAL_MS;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TIMEOUT_MS);
      try {
        const { data: result, freshUntil = 0 } = await readPage(controller.signal);
        if (!active || !isCurrent(basis) || controller.signal.aborted || document.visibilityState !== "visible") return;
        // A successful check doesn't have to replace the snapshot (or change its cursor).
        const checkedAt = Date.now();
        timing.due = Math.max(checkedAt + REFRESH_INTERVAL_MS, freshUntil);
        received(basis, { result, checkedAt, freshUntil });
      } catch {
        // An error changes the retry schedule, not the date of the last successful read.
        if (active && isCurrent(basis) && (timedOut || !controller.signal.aborted)) {
          timing.due = Date.now() + REFRESH_INTERVAL_MS;
        }
      } finally {
        window.clearTimeout(timeout);
        inFlight = null;
        if (active) schedule();
      }
    }

    // A foreground event may check discovery after its TTL. Timers only check the hourly deadline.
    function schedule(periodic = true) {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") {
        inFlight?.abort();
        return;
      }
      const discoveryDue = wake(periodic);
      const now = Date.now();
      if (clock && !inFlight && clock.due <= now && isCurrent(clock.basis)) void check(clock);
      const due = Math.min(discoveryDue, !inFlight && clock ? clock.due : Infinity);
      if (Number.isFinite(due)) timer = window.setTimeout(schedule, Math.min(due - now, 2_147_483_647));
    }

    const foreground = () => schedule(false);
    schedulePeriodic.current = schedule;
    schedule();
    window.addEventListener("focus", foreground);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      active = false;
      schedulePeriodic.current = null;
      inFlight?.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", foreground);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [enabled, current, wake]);

  // A completed home read moves the next wakeup without canceling an independent catalogue check.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scheduler reads the latest clock when woken.
  useEffect(() => schedulePeriodic.current?.(), [nextPeriodicRefreshAt]);

  const update = pending?.basis === current ? pending : null;
  return {
    hasUpdate: update !== null,
    applyUpdate: (prepare: (ids: readonly string[]) => void) => {
      if (!update || !canReplace()) return;
      prepare(update.result.items.map(({ id }) => id));
      apply(update);
      setPending(null);
    },
  };
}
