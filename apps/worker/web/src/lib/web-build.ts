import { parseHostOrigin } from "./install-bridge";

export const webBuildLabel = __CW_WEB_BUILD_REVISION__.slice(0, 8) || (import.meta.env.DEV ? "开发" : "未知");

export function exposeWebBuildToHost() {
  if (window.parent === window || !__CW_WEB_BUILD_REVISION__) return;
  const params = new URLSearchParams(location.search);
  if (params.get("embed") !== "1" || params.get("hostBuildStamp") !== "1") return;
  const origin = parseHostOrigin(params.get("hostOrigin")) ?? parseHostOrigin(document.referrer);
  if (!origin) return;

  // Answer only the exact outer window. This is public, display-only metadata,
  // independent of the install/close bridge and its compatibility check.
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== origin) return;
    const data = event.data;
    if (data?.type !== "cw:request-web-build" || typeof data.requestId !== "string") return;
    window.parent.postMessage(
      { type: "cw:web-build", requestId: data.requestId, revision: __CW_WEB_BUILD_REVISION__ },
      origin,
    );
  });
}
