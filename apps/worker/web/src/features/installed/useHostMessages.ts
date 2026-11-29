import { useEffect, useEffectEvent, useRef } from "react";
import { isTrustedHostSource } from "../../lib/install-bridge";
import type { HostContext } from "./hostConnectionStatus";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type HostMessagesOptions = {
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  receiveHostContext: (data: Record<string, unknown>) => HostContext | null;
  embedded: boolean;
  hostOrigin: string | null;
  onContext: (context: HostContext) => void;
};
export function useHostMessages({
  requestHostContext,
  receiveHostContext,
  embedded,
  hostOrigin,
  onContext,
}: HostMessagesOptions) {
  const initialized = useRef(false);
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
    if (embedded && !initialized.current) {
      initialized.current = true;
      sendProbe();
    }
    return () => window.removeEventListener("message", onMessage);
  }, [embedded]);
}
