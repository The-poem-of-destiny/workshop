import { DiagnosticError } from "./api-errors";

const TAURI_HOST_ORIGIN = "tauri://localhost";
const TAURI_HOST_ORIGINS = new Set([TAURI_HOST_ORIGIN, "http://tauri.localhost", "https://tauri.localhost"]);
const DEFAULT_HOST_TIMEOUT_MS = 30_000;

/** Returns true when the host origin belongs to a Tauri WebView (desktop or mobile). */
export function isTauriHostOrigin(origin: string | null | undefined): boolean {
  return typeof origin === "string" && TAURI_HOST_ORIGINS.has(origin.trim());
}

/** Parses an allowed SillyTavern host origin (http/https origin or exact Tauri localhost origin). */
export function parseHostOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === TAURI_HOST_ORIGIN) return TAURI_HOST_ORIGIN;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function isTrustedHostSource(eventSource: MessageEventSource | null, expectedHost: Window): boolean {
  if (eventSource === expectedHost) return true;
  try {
    return (
      eventSource !== null &&
      typeof eventSource === "object" &&
      "parent" in eventSource &&
      (eventSource as Window).parent === expectedHost
    );
  } catch {
    return false;
  }
}

export interface HostTransportOptions {
  origin: string;
  source?: Window;
  timeoutMs?: number;
  resolveTimeoutMs?: (type: string, explicitTimeoutMs: number | undefined) => number;
  validateResult: (type: string, result: unknown) => boolean;
  buildFailure?: (type: string, data: Record<string, unknown>) => Error;
  buildInvalidResultError?: (type: string) => Error;
  buildTimeoutError?: (type: string) => Error;
  buildDisposeError?: (type: string) => Error;
  closedErrorMessage?: string;
  invalidOriginErrorMessage?: string;
}

export interface HostTransport {
  request<T>(type: string, payload?: Record<string, unknown>): Promise<T>;
  dispose(): void;
}

function defaultBuildFailure(_type: string, data: Record<string, unknown>): Error {
  const message = typeof data.message === "string" ? data.message : "酒馆操作失败";
  const diagnostic = typeof data.diagnostic === "string" ? data.diagnostic.trim() || null : null;
  return diagnostic ? new DiagnosticError(message, diagnostic) : new Error(message);
}

/**
 * Thin request/response postMessage transport bound to a single exact SillyTavern host origin.
 * Bridges layer their own message schemas, protocol tags, and runtime validators on top.
 */
export function createHostTransport({
  origin,
  source = window.parent,
  timeoutMs,
  resolveTimeoutMs = (_type, explicit) => explicit ?? DEFAULT_HOST_TIMEOUT_MS,
  validateResult,
  buildFailure = defaultBuildFailure,
  buildInvalidResultError = () => new Error("酒馆返回的数据格式无效，请更新工坊脚本后重试。"),
  buildTimeoutError = () => new Error("等待酒馆响应超时，请重试。"),
  buildDisposeError = () => new Error("酒馆连接已关闭"),
  closedErrorMessage = "酒馆连接已关闭",
  invalidOriginErrorMessage = "连接需要明确的酒馆 origin",
}: HostTransportOptions): HostTransport {
  if (origin === "*" || origin === "null" || parseHostOrigin(origin) !== origin) {
    throw new Error(invalidOriginErrorMessage);
  }

  let disposed = false;
  const pending = new Map<
    string,
    {
      type: string;
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
      timer: number;
    }
  >();

  function onMessage(event: MessageEvent): void {
    if (
      event.origin !== origin ||
      !isTrustedHostSource(event.source, source) ||
      !event.data ||
      typeof event.data !== "object"
    ) {
      return;
    }
    const data = event.data as Record<string, unknown>;
    if (typeof data.requestId !== "string") return;
    const request = pending.get(data.requestId);
    if (!request || data.type !== `${request.type}-result` || typeof data.ok !== "boolean") return;
    pending.delete(data.requestId);
    clearTimeout(request.timer);
    if (data.ok) {
      if (validateResult(request.type, data.result)) {
        request.resolve(data.result);
      } else {
        request.reject(buildInvalidResultError(request.type));
      }
      return;
    }
    request.reject(buildFailure(request.type, data));
  }

  window.addEventListener("message", onMessage);

  return {
    request<T>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
      if (disposed) return Promise.reject(new Error(closedErrorMessage));
      // Correlation only; getRandomValues also works in local HTTP previews.
      const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) =>
        word.toString(16).padStart(8, "0"),
      ).join("");
      return new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(
          () => {
            pending.delete(requestId);
            reject(buildTimeoutError(type));
          },
          resolveTimeoutMs(type, timeoutMs),
        );
        pending.set(requestId, { type, resolve: (value) => resolve(value as T), reject, timer });
        try {
          source.postMessage({ type, requestId, ...payload }, origin);
        } catch (reason) {
          clearTimeout(timer);
          pending.delete(requestId);
          reject(reason instanceof Error ? reason : new Error(String(reason)));
        }
      });
    },
    dispose() {
      disposed = true;
      window.removeEventListener("message", onMessage);
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(buildDisposeError(entry.type));
      }
      pending.clear();
    },
  };
}
