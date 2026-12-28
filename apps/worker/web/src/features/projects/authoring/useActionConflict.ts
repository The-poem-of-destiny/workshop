import { useState } from "react";
import { ApiError, formatUserError } from "../../../api";

// A rejected write must not turn the confirm button into another stale write.
// Refreshing only reads the project. A new decision requires a new confirmation.
export function useActionConflict(onReload: () => Promise<boolean>, onClose: () => void) {
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function reject(reason: unknown) {
    if (!(reason instanceof ApiError) || (reason.status !== 409 && reason.status !== 412)) return false;
    setMessage(reason.status === 412 ? "项目已有更新。请刷新项目，核对最新状态后再决定。" : formatUserError(reason));
    return true;
  }

  function close() {
    setMessage(null);
    onClose();
  }

  async function reload() {
    if (loading) return;
    setLoading(true);
    try {
      if (await onReload()) close();
    } catch (reason) {
      setMessage(`未能刷新项目。${formatUserError(reason)}`);
    } finally {
      setLoading(false);
    }
  }

  return { message, reject, loading, reload, close, requireRead: setMessage };
}
