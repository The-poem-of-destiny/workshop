import { useEffect, useEffectEvent } from "react";
import { isTrustedHostSource } from "../../lib/install-bridge";
import type { HostContext } from "./hostConnectionStatus";

const PROBE_RETRY_INTERVAL_MS = 1500;
const PROBE_MAX_RETRIES = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type HostMessagesOptions = {
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  receiveHostContext: (data: Record<string, unknown>) => HostContext | null;
  embedded: boolean;
  hostOrigin: string | null;
  hasContext: boolean;
  onContext: (context: HostContext) => void;
};
export function useHostMessages({
  requestHostContext,
  receiveHostContext,
  embedded,
  hostOrigin,
  hasContext,
  onContext,
}: HostMessagesOptions) {
  const sendProbe = useEffectEvent(() => requestHostContext("cw:ready"));
  const receiveMessage = useEffectEvent((event: MessageEvent) => {
    if (!hostOrigin || window.parent === window || event.origin !== hostOrigin) return;
    if (!isTrustedHostSource(event.source, window.parent)) return;
    if (!isRecord(event.data)) return;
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
