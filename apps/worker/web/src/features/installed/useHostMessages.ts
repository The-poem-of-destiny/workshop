import { useEffect, useEffectEvent } from "react";
import { isTrustedHostSource } from "../../lib/install-bridge";
import type { HostContext } from "./hostConnectionStatus";

const PROBE_RETRY_INTERVAL_MS = 1500;
const PROBE_MAX_RETRIES = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type HostMessagesOptions = {
  hasUnsavedChanges: () => boolean;
  postToHost: (payload: Record<string, unknown>) => void;
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  receiveHostContext: (data: Record<string, unknown>) => HostContext | null;
  embedded: boolean;
  hostOrigin: string | null;
  hasContext: boolean;
  onContext: (context: HostContext) => void;
};
export function useHostMessages({
  hasUnsavedChanges,
  postToHost,
  requestHostContext,
  receiveHostContext,
  embedded,
  hostOrigin,
  hasContext,
  onContext,
}: HostMessagesOptions) {
  const sendProbe = useEffectEvent(() => requestHostContext("cw:ready"));
  const sendToolbarSpace = useEffectEvent(() => postToHost({ type: "cw:toolbar-space", reserved: false }));
  const receiveMessage = useEffectEvent((event: MessageEvent) => {
    if (!hostOrigin || window.parent === window || event.origin !== hostOrigin) return;
    if (!isTrustedHostSource(event.source, window.parent)) return;
    if (!isRecord(event.data)) return;
    if (embedded && event.data.type === "cw:request-close-state") {
      const { requestId } = event.data;
      if (
        Object.keys(event.data).length !== 2 ||
        typeof requestId !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(requestId)
      )
        return;
      postToHost({ type: "cw:close-state", requestId, dirty: hasUnsavedChanges() });
      return;
    }
    if (event.data.type === "cw:context") {
      const parsed = receiveHostContext(event.data);
      if (parsed) onContext(parsed);
    }
  });
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => receiveMessage(event);
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => {
    if (
      !embedded ||
      !hostOrigin ||
      window.parent === window ||
      new URLSearchParams(location.search).get("hostToolbar") !== "1"
    )
      return;
    // Tell older clients (PR #223) to place the close bar in normal flow above the iframe.
    sendToolbarSpace();
  }, [embedded, hostOrigin]);
  useEffect(() => {
    if (!embedded || !hostOrigin || hasContext) return;
    sendProbe();
    let retries = 0;
    const timer = window.setInterval(() => {
      retries += 1;
      if (retries > PROBE_MAX_RETRIES) {
        window.clearInterval(timer);
        return;
      }
      sendProbe();
    }, PROBE_RETRY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [embedded, hostOrigin, hasContext]);
}
