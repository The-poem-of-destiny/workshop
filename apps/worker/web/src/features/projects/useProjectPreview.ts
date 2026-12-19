import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectSummary, subscribeSessionChange } from "../../api";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

type Result = { key: string; data: PreviewData } | { key: string; error: string };

// Each mounted preview belongs to a single publication. Never reuse a response across sessions.
export function useProjectPreview(
  { id, publishedVersionId }: ProjectSummary,
  kind: PreviewKind,
  loggedIn: boolean,
  open: boolean,
) {
  const cache = useRef(new Map<string, Promise<PreviewData>>());
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const cacheKey = JSON.stringify([id, publishedVersionId, kind, generation]);
  const key = JSON.stringify([cacheKey, attempt]);
  useEffect(() => {
    setResult(null);
    if (!loggedIn) cache.current.clear();
    if (!loggedIn || !open) return;
    let active = true;
    let pending = cache.current.get(cacheKey);
    if (!pending) {
      pending = api.projectPreview(id, kind).then((value) => {
        if (publishedVersionId && value.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
        return value;
      });
      cache.current.set(cacheKey, pending);
    }
    const current = () => active && generation === getSessionGeneration();
    void pending.then(
      (data) => {
        if (current()) setResult({ key, data });
      },
      (reason) => {
        if (cache.current.get(cacheKey) === pending) cache.current.delete(cacheKey);
        if (current()) setResult({ key, error: formatUserError(reason) });
      },
    );
    return () => {
      active = false;
    };
  }, [key, id, kind, publishedVersionId, loggedIn, open, generation, cacheKey]);

  const visible = loggedIn && open && result?.key === key ? result : null;
  return {
    previewData: visible && "data" in visible ? visible.data : null,
    previewError: visible && "error" in visible ? visible.error : null,
    previewLoading: loggedIn && open && !visible,
    retry: () => setAttempt((value) => value + 1),
  };
}
