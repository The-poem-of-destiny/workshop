import { useCallback, useEffect, useRef, useState } from "react";
import { type AuthorSubmission, api, formatUserErrorDetail, type UserFacingError } from "../../../api";

export function useDraftCoverAndHistory(projectId: string, source: { url: string | null; file?: File }) {
  const [loadedCover, setLoadedCover] = useState<{ source: typeof source; url: string } | null>(null);
  const [submissions, setSubmissions] = useState<AuthorSubmission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(true);
  const [submissionError, setSubmissionError] = useState<UserFacingError | null>(null);
  const [historyNonce, setHistoryNonce] = useState(0);
  const historyRequest = useRef<{ generation: number } | null>(null);
  const loadedProjectIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    let url: string | undefined;
    function accept(blob: Blob) {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setLoadedCover({ source, url });
    }
    // Do not display the previous file while a newer crop or image is loading.
    if (source.file) accept(source.file);
    else if (source.url)
      void api
        .authorCover(source.url)
        .then(accept)
        .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);

  useEffect(() => {
    let active = true;
    const request = { generation: historyNonce };
    historyRequest.current = request;
    const projectChanged = loadedProjectIdRef.current !== projectId;
    if (projectChanged) {
      loadedProjectIdRef.current = projectId;
      setSubmissions([]);
    }
    setSubmissionsLoading(true);
    setSubmissionError(null);
    api
      .authorSubmissions(projectId)
      .then((response) => {
        if (!active || historyRequest.current !== request) return;
        setSubmissions(response.items);
        setSubmissionError(null);
        setSubmissionsLoading(false);
      })
      .catch((reason: unknown) => {
        if (!active || historyRequest.current !== request) return;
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

  return {
    coverUrl: loadedCover?.source === source ? loadedCover.url : null,
    submissions,
    submissionsLoading,
    submissionError,
    setHistoryNonce,
    retrySubmissions,
  };
}
