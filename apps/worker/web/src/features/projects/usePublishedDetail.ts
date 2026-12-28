import { useEffect, useMemo, useState } from "react";
import { api, formatUserErrorDetail, getSessionGeneration, type ProjectDetail, type UserFacingError } from "../../api";

type DetailRequest = { projectId: string; attempt: number };
type DetailResult = { request: DetailRequest; detail: ProjectDetail | null; error: UserFacingError | null };

export async function readPublishedProject(projectId: string) {
  const session = getSessionGeneration();
  const detail = await api.project(projectId);
  if (detail.id !== projectId || detail.visibility !== "public" || !detail.publishedVersionId) {
    throw new Error("暂时无法确认作品的公开版本，请重试。");
  }
  return { detail, session };
}

export type PublishedRead = Awaited<ReturnType<typeof readPublishedProject>>;

export function usePublishedDetail(projectId: string | undefined, initial?: PublishedRead) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<DetailResult | null>(null);
  // A preview can seed its own opening. The public document itself carries no viewer data.
  const request = useMemo(
    () =>
      projectId
        ? {
            projectId,
            attempt,
            verified:
              initial?.detail.id === projectId && initial.session === getSessionGeneration() ? initial.detail : null,
          }
        : null,
    [projectId, attempt, initial],
  );

  useEffect(() => {
    if (!request || request.verified) {
      setResult(null);
      return;
    }
    let active = true;
    readPublishedProject(request.projectId)
      .then(({ detail }) => {
        if (active) setResult({ request, detail, error: null });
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
    detail: request?.verified ?? current?.detail ?? null,
    error: current?.error ?? null,
    retry: () => setAttempt((value) => value + 1),
  };
}

export type PublishedDetail = ReturnType<typeof usePublishedDetail>;
