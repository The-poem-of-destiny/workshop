import { extractErrorDetail, sanitizeErrorMessage, sanitizeSourcePath, validCoordinate } from "@workshop/domain";
import { webBuildHostOrigin } from "./web-build";

export type WebDiagnosticKind = "startup" | "version" | "error" | "rejection";

export function reportWebDiagnostic(kind: WebDiagnosticKind, reason: unknown, event?: ErrorEvent): void {
  try {
    const origin = webBuildHostOrigin();
    if (!origin) return;
    const detail = extractErrorDetail(reason);
    if (event) {
      if (!detail.message && typeof event.message === "string") {
        detail.message = sanitizeErrorMessage(event.message);
      }
      if (!detail.source && typeof event.filename === "string") {
        detail.source = sanitizeSourcePath(event.filename);
      }
      if (detail.line === 0 && validCoordinate(event.lineno) && event.lineno > 0) {
        detail.line = event.lineno;
        detail.column = validCoordinate(event.colno) ? event.colno : 0;
      }
    }
    window.parent.postMessage({ type: "cw:diagnostic", kind, ...detail }, origin);
  } catch {
    // Reporting must never create a second error.
  }
}

export function observeWebErrors() {
  if (webBuildHostOrigin()) {
    window.addEventListener("error", (event) => reportWebDiagnostic("error", event.error, event));
    window.addEventListener("unhandledrejection", (event) => reportWebDiagnostic("rejection", event.reason));
  }
  return reportWebDiagnostic;
}
