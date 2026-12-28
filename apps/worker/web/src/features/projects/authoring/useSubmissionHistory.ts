import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AuthorProject,
  type AuthorSubmission,
  api,
  formatUserErrorDetail,
  type UserFacingError,
} from "../../../api";
import { reconcileHistory } from "../projectRefresh";

export function useSubmissionHistory(entry: AuthorProject, onRefresh: () => Promise<void>, refreshing = false) {
  const projectId = entry.project.id;
  const [history, setHistory] = useState<{ projectId: string; items: AuthorSubmission[] }>();
  const review = history?.projectId === projectId ? reconcileHistory(entry.latestSubmission, history.items) : null;
  const [submissionsLoading, setSubmissionsLoading] = useState(true);
  const [submissionError, setSubmissionError] = useState<UserFacingError | null>(null);
  const [historyNonce, setHistoryNonce] = useState(0);

  useEffect(() => {
    void historyNonce;
    let active = true;
    setSubmissionsLoading(true);
    setSubmissionError(null);
    api
      .authorSubmissions(projectId)
      .then((response) => {
        if (!active) return;
        setHistory({ projectId, items: response.items });
        setSubmissionsLoading(false);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setSubmissionError(formatUserErrorDetail(reason));
        setSubmissionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, historyNonce]);

  const retrySubmissions = useCallback(() => {
    setHistoryNonce((n) => n + 1);
  }, []);
  // Only retry the stale read once per conflicting submission. Keep the
  // existing manual retry available if the server is still behind.
  const missing = review?.refresh === "history" ? entry.latestSubmission?.id : null;
  useEffect(() => {
    if (missing) retrySubmissions();
  }, [missing, retrySubmissions]);

  // History has no project lock or publication data. Let any in-flight
  // write verification finish before requesting a complete project row.
  const outdated = review?.refresh === "project" ? review.items[0]?.id : null;
  const requested = useRef<string | null>(null);
  useEffect(() => {
    if (!outdated) requested.current = null;
    else if (!refreshing && requested.current !== outdated) {
      requested.current = outdated;
      void onRefresh();
    }
  }, [outdated, refreshing, onRefresh]);

  return {
    reviewOutdated: Boolean(outdated),
    submissions: review?.items ?? [],
    submissionsLoading,
    submissionError,
    retrySubmissions,
  };
}
