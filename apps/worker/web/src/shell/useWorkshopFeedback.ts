import { useCallback, useEffect, useState } from "react";
import {
  formatEmbeddedApiError,
  formatUserErrorDetail,
  type ReportError,
  subscribeSessionChange,
  type UserFacingError,
} from "../api";
import { useToastQueue } from "../components/ui/toast";
import type { HomeLoadState } from "../features/catalogue/useWorkshopHome";

export function useHomeErrorSync(home: HomeLoadState, setError: ReportError) {
  useEffect(() => {
    if (home.status === "error") {
      setError(formatUserErrorDetail(home.error));
    } else if (home.status === "ready" && !home.data.site.ok) {
      setError(formatEmbeddedApiError(home.data.site.error));
    }
  }, [home, setError]);
}

export function useWorkshopFeedback() {
  const [errorState, setErrorState] = useState<UserFacingError | null>(null);
  const setError = useCallback<ReportError>((error, detail = null, requestId = null) => {
    if (error === null) {
      setErrorState(null);
    } else if (typeof error === "string") {
      setErrorState(error ? { message: error, detail, ...(requestId ? { requestId } : {}) } : null);
    } else {
      setErrorState(error.message ? error : null);
    }
  }, []);
  const { toasts, pushToast, dismissToast, dismissToastByKey, clearToasts } = useToastQueue();
  useEffect(
    () =>
      subscribeSessionChange(() => {
        setErrorState(null);
        clearToasts();
      }),
    [clearToasts],
  );

  const setNotice = useCallback((message: string) => pushToast({ message }), [pushToast]);
  return {
    error: errorState,
    setError,
    toasts,
    pushToast,
    dismissToast,
    dismissToastByKey,
    setNotice,
  };
}
