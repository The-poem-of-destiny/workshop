import { useEffect, useRef, useSyncExternalStore } from "react";
import type { AdminSubmissionDetail, SubmissionDiff } from "../../api";
import { api, formatUserError, getSessionGeneration, subscribeSessionChange } from "../../api";

export interface LoadedReviewDetail {
  detail: AdminSubmissionDetail;
  diff: SubmissionDiff | null;
  diffError: string | null;
}

export function useReviewDetailCache() {
  const sessionGeneration = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const cache = useRef(new Map<string, LoadedReviewDetail>());
  const inflight = useRef(new Map<string, Promise<LoadedReviewDetail>>());
  const generation = useRef(sessionGeneration);
  function clearCache() {
    cache.current.clear();
    inflight.current.clear();
    generation.current = getSessionGeneration();
  }
  if (generation.current !== sessionGeneration) clearCache();
  useEffect(
    () =>
      subscribeSessionChange(() => {
        cache.current.clear();
        inflight.current.clear();
        generation.current = getSessionGeneration();
      }),
    [],
  );

  function invalidateDetail(id: string): void {
    cache.current.delete(id);
    inflight.current.delete(id);
  }
  async function loadDetail(id: string): Promise<LoadedReviewDetail> {
    if (generation.current !== getSessionGeneration()) clearCache();
    const startedGeneration = getSessionGeneration();
    const cached = cache.current.get(id);
    if (cached) return cached;
    const pending = inflight.current.get(id);
    if (pending) return pending;
    const request = Promise.allSettled([api.adminSubmission(id), api.adminDiff(id)])
      .then(([detailResult, diffResult]) => {
        if (startedGeneration !== getSessionGeneration() || inflight.current.get(id) !== request) {
          throw new Error("审核会话或任务已变化，请重新加载。");
        }
        if (detailResult.status === "rejected") {
          throw detailResult.reason;
        }
        const value: LoadedReviewDetail = {
          detail: detailResult.value,
          diff: diffResult.status === "fulfilled" ? diffResult.value : null,
          diffError: diffResult.status === "rejected" ? formatUserError(diffResult.reason) : null,
        };
        // Cache only complete loads so a transient diff error stays retryable on next select.
        if (value.diffError === null) {
          cache.current.set(id, value);
        }
        return value;
      })
      .finally(() => {
        if (inflight.current.get(id) === request) inflight.current.delete(id);
      });
    inflight.current.set(id, request);
    return request;
  }
  return { cache, inflight, loadDetail, invalidateDetail, clearCache };
}
