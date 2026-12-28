import type { InteractionStateItem } from "@workshop/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, formatUserErrorDetail, type ProjectSummary, type UserFacingError } from "../../api";
import type { Relation, RelationAccount } from "../subscriptions/subscriptionUpdates";

export function withInteractionCounts(project: ProjectSummary, counts: InteractionStateItem["counts"]): ProjectSummary {
  if (!counts || (project.counts.likes === counts.likes && project.counts.subscriptions === counts.subscriptions))
    return project;
  return { ...project, counts: { ...project.counts, likes: counts.likes, subscriptions: counts.subscriptions } };
}

type Detail = {
  projectId: string;
  account: RelationAccount;
  version: string | null | undefined;
};
// A subscription receipt confirms membership, but carries no eligibility or counts.
type Interaction = Omit<InteractionStateItem, "recommendationEligible"> & { recommendationEligible: boolean | null };
type InteractionState = {
  detail: Detail;
  item: Interaction | null;
  status: "loading" | "ready" | "error" | "unavailable";
  error?: UserFacingError | null;
};

function matchesProject(
  state: InteractionState | null,
  id: string,
  account: RelationAccount,
): state is InteractionState {
  return state?.detail.projectId === id && state.detail.account === account;
}

export function useProjectInteractions(
  projectId: string | undefined,
  version: string | null | undefined,
  updateCounts: (id: string, counts: NonNullable<InteractionStateItem["counts"]>) => void,
  account: RelationAccount | null,
) {
  const detail = useMemo(
    () => (projectId && account ? { projectId, account, version } : null),
    [projectId, account, version],
  );
  const [state, setState] = useState<InteractionState | null>(null);
  const requests = useRef(new Map<string, Promise<unknown>>());

  // A write can finish after the detail closes. Only the latest private read for
  // that project can update the catalogue, and never across a change of session.
  const refresh = useCallback(
    async (id: string) => {
      if (!account?.current()) return;
      const request = api.meState(id);
      requests.current.set(id, request);
      const current = () => requests.current.get(id) === request && account.current();
      try {
        const item = await request;
        if (!current()) return;
        if (item?.counts) updateCounts(id, item.counts);
        setState((previous) => {
          if (!matchesProject(previous, id, account)) return previous;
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
            matchesProject(previous, id, account) && previous.status === "loading"
              ? { ...previous, status: "error", error: formatUserErrorDetail(reason) }
              : previous,
          );
      } finally {
        if (requests.current.get(id) === request) requests.current.delete(id);
      }
    },
    [account, updateCounts],
  );

  const confirmRelation = useCallback(
    (id: string, kind: Relation, enabled: boolean) => {
      if (!account) return;
      setState((previous) => {
        if (!matchesProject(previous, id, account) || !previous.item || previous.item[kind] === enabled)
          return previous;
        const item = { ...previous.item, [kind]: enabled };
        if (kind === "subscribed") item.recommendationEligible = null;
        return { ...previous, item };
      });
      void refresh(id);
    },
    [account, refresh],
  );

  const reload = useCallback(() => {
    setState(detail ? { detail, status: "loading", item: null } : null);
    if (detail) void refresh(detail.projectId);
  }, [detail, refresh]);
  useEffect(reload, [reload]);

  const setRecommendation = (recommendation: Interaction["recommendation"]) => {
    setState((previous) =>
      previous?.detail === detail && previous.item
        ? { ...previous, item: { ...previous.item, recommendation } }
        : previous,
    );
  };
  return {
    interaction: state?.detail === detail ? state.item : null,
    status: state?.detail === detail ? state.status : "loading",
    error: state?.detail === detail ? (state.error ?? null) : null,
    setRecommendation,
    confirmRelation,
    current: account?.current,
    reload,
    refresh,
  };
}

export type ProjectInteractions = ReturnType<typeof useProjectInteractions>;
