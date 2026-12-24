import { useEffect, useMemo, useState } from "react";
import { api, formatUserErrorDetail, getSessionGeneration, type ProjectDetail, type UserFacingError } from "../../api";

type DetailRequest = { projectId: string; session: number; attempt: number };
type DetailResult = { request: DetailRequest; detail: ProjectDetail | null; error: UserFacingError | null };

export function usePublishedDetail(projectId: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<DetailResult | null>(null);
  const session = getSessionGeneration();
  // Reopening the same card needs a new read, even when its cached version hasn't changed.
  const request = useMemo(() => (projectId ? { projectId, session, attempt } : null), [projectId, session, attempt]);

  useEffect(() => {
    if (!request) {
      setResult(null);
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
  }, [request]);

  const current = result?.request === request ? result : null;
  return {
    detail: current?.detail ?? null,
    error: current?.error ?? null,
    retry: () => setAttempt((value) => value + 1),
  };
}

export type PublishedDetail = ReturnType<typeof usePublishedDetail>;
