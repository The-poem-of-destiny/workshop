import { useCallback, useLayoutEffect, useRef } from "react";
import { ApiError, formatUserErrorDetail, type ProjectSummary, type ReportError } from "../api";
import { type PublishedRead, readPublishedProject } from "../features/projects/usePublishedDetail";
import { useSessionRequestGuard } from "../hooks/useSessionRequestGuard";
import type { useWorkshopNavigation } from "./useWorkshopNavigation";

type InboxOrigin = { dismiss: () => void; unavailable: () => void };

export function useProjectNavigation({
  navigation: { detail: selected, select, leaveDetail },
  scope,
  setError,
}: {
  navigation: Pick<ReturnType<typeof useWorkshopNavigation>, "detail" | "select" | "leaveDetail">;
  scope: string;
  setError: ReportError;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const lookup = useSessionRequestGuard();

  // biome-ignore lint/correctness/useExhaustiveDependencies: A lookup belongs to the current page and detail.
  useLayoutEffect(() => lookup.invalidate, [lookup, scope, selected]);

  const openProject = useCallback(
    (project: ProjectSummary, trigger?: HTMLElement | null, origin?: "catalogue") => {
      lookup.invalidate();
      opener.current = trigger ?? null;
      select({ id: project.id, summary: project }, origin);
    },
    [lookup, select],
  );

  // These origins only have an ID. Check availability before dismissing the
  // current surface, then reuse that exact read for this opening alone.
  function openProjectById(id: string, inbox?: InboxOrigin) {
    const pending = lookup.begin();
    const reveal = (read: PublishedRead) => {
      if (!pending.isCurrent()) return;
      leaveDetail(() => {
        if (!pending.isCurrent()) return;
        opener.current = null;
        select({ id: read.detail.id, summary: read.detail, initial: read });
      });
    };
    void readPublishedProject(id)
      .then((read) => {
        if (!pending.isCurrent()) return;
        if (!inbox) return reveal(read);
        inbox.dismiss();
        requestAnimationFrame(() => reveal(read));
      })
      .catch((reason) => {
        if (!pending.isCurrent()) return;
        if (inbox && reason instanceof ApiError && reason.status === 404) inbox.unavailable();
        else setError(formatUserErrorDetail(reason));
      });
  }

  return {
    selected,
    opener,
    openProject,
    openProjectById,
    cancelLookup: lookup.invalidate,
    leave: leaveDetail,
  };
}

export type ProjectNavigation = ReturnType<typeof useProjectNavigation>;
