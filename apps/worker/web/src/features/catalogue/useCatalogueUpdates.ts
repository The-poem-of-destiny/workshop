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
  read,
  canReplace,
  canApplyQuietly,
  apply,
}: {
  current: CatalogueFirstPage | null;
  read: (signal: AbortSignal, reportFreshUntil: (deadline: number) => void) => Promise<ProjectListResponse>;
  canReplace: () => boolean;
  canApplyQuietly: () => boolean;
  apply: (candidate: Candidate) => void;
}) {
  const [pending, setPending] = useState<(Candidate & { basis: CatalogueFirstPage }) | null>(null);
  const confirmed = useRef<{
    basis: CatalogueFirstPage;
    checkedAt: number;
    freshUntil: number;
    retryAt: number;
  } | null>(null);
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
    if (!current) return;
    const basis = current;
    let clock = confirmed.current;
    if (clock?.basis !== basis) {
      clock = { basis, checkedAt: basis.checkedAt, freshUntil: basis.freshUntil, retryAt: 0 };
      confirmed.current = clock;
    }
    const timing = clock;
    let active = true;
    let timer: number | undefined;
    let inFlight: AbortController | null = null;

    async function check() {
      const controller = new AbortController();
      inFlight = controller;
      // A canceled read also consumes a slot: rapid visibility changes cannot create a second poll.
      timing.retryAt = Date.now() + REFRESH_INTERVAL_MS;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TIMEOUT_MS);
      let freshUntil = 0;
      try {
        const result = await readPage(controller.signal, (value) => {
          freshUntil = value;
        });
        if (!active || !isCurrent(basis) || controller.signal.aborted || document.visibilityState !== "visible") return;
        // A successful check doesn't have to replace the snapshot (or change its cursor).
        const checkedAt = Date.now();
        timing.checkedAt = checkedAt;
        timing.freshUntil = freshUntil;
        timing.retryAt = 0;
        received(basis, { result, checkedAt, freshUntil });
      } catch {
        // An error changes the retry schedule, not the date of the last successful read.
        if (active && isCurrent(basis) && (timedOut || !controller.signal.aborted)) {
          timing.retryAt = Date.now() + REFRESH_INTERVAL_MS;
        }
      } finally {
        window.clearTimeout(timeout);
        inFlight = null;
        if (active) schedule();
      }
    }

    function schedule() {
      window.clearTimeout(timer);
      if (!isCurrent(basis)) return;
      if (document.visibilityState !== "visible") {
        inFlight?.abort();
        return;
      }
      if (inFlight) return;
      const due = Math.max(timing.checkedAt + REFRESH_INTERVAL_MS, timing.freshUntil, timing.retryAt);
      const remaining = due - Date.now();
      if (remaining <= 0) void check();
      else timer = window.setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    }

    schedule();
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      inFlight?.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [current]);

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
