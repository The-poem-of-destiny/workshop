import type { InteractionStateItem } from "@workshop/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, formatUserErrorDetail, getSessionGeneration, type ProjectSummary, type UserFacingError } from "../../api";

export function withInteractionCounts(project: ProjectSummary, counts: InteractionStateItem["counts"]): ProjectSummary {
  if (!counts || (project.counts.likes === counts.likes && project.counts.subscriptions === counts.subscriptions))
    return project;
  return { ...project, counts: { ...project.counts, likes: counts.likes, subscriptions: counts.subscriptions } };
}

type Detail = {
  projectId: string;
  session: number;
  version: string | null | undefined;
};
type InteractionState = {
  detail: Detail;
  item: InteractionStateItem | null;
  status: "loading" | "ready" | "error" | "unavailable";
  error?: UserFacingError | null;
};

export function useProjectInteractions(
  projectId: string | undefined,
  version: string | null | undefined,
  updateCounts: (id: string, counts: NonNullable<InteractionStateItem["counts"]>) => void,
) {
  const session = getSessionGeneration();
  const detail = useMemo(() => (projectId ? { projectId, session, version } : null), [projectId, session, version]);
  const [state, setState] = useState<InteractionState | null>(null);
  const requests = useRef(new Map<string, Promise<unknown>>());

  // A write can finish after the detail closes. Only the latest private read for
  // that project can update the catalogue, and never across a change of session.
  const refresh = useCallback(
    async (id: string) => {
      if (session !== getSessionGeneration()) return;
      const request = api.meState([id]);
      requests.current.set(id, request);
      const current = () => requests.current.get(id) === request && session === getSessionGeneration();
      try {
        const result = await request;
        if (!current()) return;
        const item = result.items.find((row) => row.projectId === id);
        if (item?.counts) updateCounts(id, item.counts);
        setState((previous) => {
          if (!previous || previous.detail.projectId !== id || previous.detail.session !== session) return previous;
          if (!item) return { ...previous, status: "unavailable", item: null };
          // A count refresh must not roll back a separately saved recommendation.
          const recommendation = previous.item
            ? previous.item.recommendation
            : item.recommendation?.projectVersionId === previous.detail.version
              ? item.recommendation
              : null;
          return { ...previous, status: "ready", item: { ...item, recommendation }, error: null };
        });
      } catch (reason) {
        if (current())
          setState((previous) =>
            previous?.detail.projectId === id && previous.status === "loading"
              ? { ...previous, status: "error", error: formatUserErrorDetail(reason) }
              : previous,
          );
      } finally {
        if (requests.current.get(id) === request) requests.current.delete(id);
      }
    },
    [session, updateCounts],
  );

  const reload = useCallback(() => {
    setState(detail ? { detail, status: "loading", item: null } : null);
    if (detail) void refresh(detail.projectId);
  }, [detail, refresh]);
  useEffect(reload, [reload]);

  const setInteraction = (update: (value: InteractionStateItem) => InteractionStateItem) => {
    setState((previous) =>
      previous?.detail === detail && previous.item ? { ...previous, item: update(previous.item) } : previous,
    );
  };
  return {
    interaction: state?.detail === detail ? state.item : null,
    status: state?.detail === detail ? state.status : "loading",
    error: state?.detail === detail ? (state.error ?? null) : null,
    setInteraction,
    reload,
    refresh,
  };
}

export type ProjectInteractions = ReturnType<typeof useProjectInteractions>;
