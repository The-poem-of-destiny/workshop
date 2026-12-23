import { isTrustedHostSource, parseHostOrigin } from "./install-bridge";

export const webBuildLabel = __CW_WEB_BUILD_REVISION__.slice(0, 8) || (import.meta.env.DEV ? "开发" : "未知");

export function webBuildHostOrigin(): string | null {
  if (window.parent === window) return null;
  const params = new URLSearchParams(location.search);
  if (params.get("embed") !== "1" || params.get("hostToolbar") !== "1" || params.get("hostBuildStamp") !== "1") {
    return null;
  }
  return parseHostOrigin(params.get("hostOrigin")) ?? parseHostOrigin(document.referrer);
}

export function exposeWebBuildToHost(onError?: (error: unknown) => void) {
  const origin = webBuildHostOrigin();
  if (!origin || !__CW_WEB_BUILD_REVISION__) return;
  const newDocumentId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  let documentId = newDocumentId();
  const send = (payload: Record<string, unknown>) => {
    try {
      window.parent.postMessage({ ...payload, documentId }, origin);
    } catch (reason) {
      onError?.(reason);
    }
  };
  const announce = () => send({ type: "cw:web-build-ready" });

  // Accept the same host and helper sources as the context bridge. This is public, display-only metadata,
  // independent of the install/close bridge and its compatibility check.
  window.addEventListener("message", (event) => {
    if (event.origin !== origin || !isTrustedHostSource(event.source, window.parent)) return;
    const data = event.data;
    if (
      data?.type !== "cw:request-web-build" ||
      typeof data.requestId !== "string" ||
      (data.documentId !== undefined && data.documentId !== documentId)
    )
      return;
    send({ type: "cw:web-build", requestId: data.requestId, revision: __CW_WEB_BUILD_REVISION__ });
  });
  window.addEventListener("pagehide", () => send({ type: "cw:web-build-hidden" }));
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      documentId = newDocumentId();
      announce();
    }
  });
  // Modules execute before images finish: do not wait for iframe load to identify this document.
  announce();
}
