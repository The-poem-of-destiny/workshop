import { errorLocation, validCoordinate } from "@workshop/domain";
import { webBuildHostOrigin } from "./web-build";

export function observeWebErrors() {
  const origin = webBuildHostOrigin();
  function report(kind: "startup" | "version" | "error" | "rejection", reason: unknown, event?: ErrorEvent) {
    if (!origin) return;
    try {
      const location = errorLocation(reason);
      if (event && validCoordinate(event.lineno) && event.lineno && validCoordinate(event.colno)) {
        location.line = event.lineno;
        location.column = event.colno;
      }
      window.parent.postMessage({ type: "cw:diagnostic", kind, ...location }, origin);
    } catch {
      // Reporting must never create a second error.
    }
  }
  if (origin) {
    window.addEventListener("error", (event) => report("error", event.error, event));
    window.addEventListener("unhandledrejection", (event) => report("rejection", event.reason));
  }
  return report;
}
