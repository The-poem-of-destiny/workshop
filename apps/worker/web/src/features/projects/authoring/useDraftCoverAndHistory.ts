import { useEffect, useRef, useState } from "react";
import { type AuthorSubmission, api, formatUserError } from "../../../api";

export function useDraftCoverAndHistory(projectId: string, workingVersionId: string | null) {
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [submissions, setSubmissions] = useState<AuthorSubmission[]>([]);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [historyNonce, setHistoryNonce] = useState(0);
  const coverRequest = useRef(0);
  const historyRequest = useRef<{ generation: number } | null>(null);

  useEffect(
    () => () => {
      if (coverUrl) URL.revokeObjectURL(coverUrl);
    },
    [coverUrl],
  );

  useEffect(() => {
    const request = ++coverRequest.current;
    setCoverUrl(null);
    if (!workingVersionId) return;
    api
      .authorCover(projectId, workingVersionId)
      .then((blob) => {
        if (coverRequest.current === request) setCoverUrl(URL.createObjectURL(blob));
      })
      .catch(() => {
        if (coverRequest.current === request) setCoverUrl(null);
      });
    return () => {
      coverRequest.current += 1;
    };
  }, [projectId, workingVersionId]);

  // The accepted file is already here. A late read of the old cover must not replace it.
  function acceptCover(file: File) {
    coverRequest.current += 1;
    setCoverUrl(URL.createObjectURL(file));
  }

  useEffect(() => {
    let active = true;
    const request = { generation: historyNonce };
    historyRequest.current = request;
    api
      .authorSubmissions(projectId)
      .then((response) => {
        if (!active || historyRequest.current !== request) return;
        setSubmissions(response.items);
        setSubmissionError(null);
      })
      .catch((reason: unknown) => {
        if (!active || historyRequest.current !== request) return;
        setSubmissions([]);
        setSubmissionError(formatUserError(reason));
      });
    return () => {
      active = false;
    };
  }, [projectId, historyNonce]);

  return { coverUrl, acceptCover, submissions, submissionError, setHistoryNonce };
}
