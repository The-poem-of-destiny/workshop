import { useEffect, useLayoutEffect, useState } from "react";
import { copyToClipboard } from "../lib/clipboard";
import { useSessionRequestGuard } from "./useSessionRequestGuard";

/** A late clipboard rejection must not reselect a replaced value or update an unrelated dialog. */
export function useCopyFeedback(scope?: string | null) {
  const guard = useSessionRequestGuard();
  const [result, setResult] = useState<{ ok: boolean; key?: string } | null>(null);

  useLayoutEffect(() => {
    void scope;
    setResult(null);
    return guard.invalidate;
  }, [guard, scope]);

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), result.ok ? 2000 : 3000);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy(text: string, key?: string) {
    const request = guard.begin();
    const ok = await copyToClipboard(text, request.isCurrent);
    if (!request.isCurrent()) return;
    setResult({ ok, key });
    return ok;
  }

  return {
    copy,
    copyState: !result ? "idle" : result.ok ? "copied" : "failed",
    copiedKey: result?.ok ? result.key : null,
  } as const;
}
