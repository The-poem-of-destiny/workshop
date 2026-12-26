import { useEffect, useMemo, useState } from "react";
import { api, formatUserErrorDetail, getSessionGeneration, type ProjectDetail, type UserFacingError } from "../../api";

type DetailRequest = { projectId: string; session: number; attempt: number };
type DetailResult = { request: DetailRequest; detail: ProjectDetail | null; error: UserFacingError | null };

export function usePublishedDetail(projectId: string | undefined, prefetched?: ProjectDetail | null) {
  const [retryState, setRetryState] = useState<{ projectId: string; attempt: number } | null>(null);
  const [result, setResult] = useState<DetailResult | null>(null);
  const session = getSessionGeneration();
  const attempt = retryState && retryState.projectId === projectId ? retryState.attempt : 0;
  // Reopening the same card needs a new read, even when its cached version hasn't changed.
  const request = useMemo(() => (projectId ? { projectId, session, attempt } : null), [projectId, session, attempt]);
  const reusablePrefetch =
    request &&
    attempt === 0 &&
    prefetched &&
    prefetched.id === request.projectId &&
    prefetched.visibility === "public" &&
    prefetched.publishedVersionId
      ? prefetched
      : null;

  useEffect(() => {
    if (!request) {
      setResult(null);
      return;
    }
    if (reusablePrefetch) {
      setResult({ request, detail: reusablePrefetch, error: null });
      return;
    }
    let active = true;
    api
      .project(request.projectId)
      .then((detail) => {
        if (!active) return;
        if (detail.id !== request.projectId || detail.visibility !== "public" || !detail.publishedVersionId) {
          throw new Error("暂时无法确认作品的公开版本，请重试。");
        }
        setResult({ request, detail, error: null });
      })
      .catch((reason) => {
        if (active) setResult({ request, detail: null, error: formatUserErrorDetail(reason) });
      });
    return () => {
      active = false;
    };
  }, [request, reusablePrefetch]);

  const current = result?.request === request ? result : null;
  return {
    detail: current?.detail ?? reusablePrefetch ?? null,
    error: current?.error ?? null,
    retry: () => {
      if (!projectId) return;
      setRetryState((previous) => ({
        projectId,
        attempt: previous && previous.projectId === projectId ? previous.attempt + 1 : 1,
      }));
    },
  };
}

export type PublishedDetail = ReturnType<typeof usePublishedDetail>;
