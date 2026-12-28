import { ApiError } from "./api-errors";
import { authHeaders } from "./session";

async function throwApiError(response: Response): Promise<never> {
  let message = "";
  let code: string | null = null;
  let details: unknown;
  let requestId: string | null = null;
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && !Array.isArray(body)) {
      if ("error" in body && typeof body.error === "object" && body.error !== null && !Array.isArray(body.error)) {
        if ("message" in body.error && typeof body.error.message === "string") message = body.error.message;
        if ("code" in body.error && typeof body.error.code === "string") code = body.error.code;
        if ("details" in body.error) details = body.error.details;
        if ("requestId" in body.error && typeof body.error.requestId === "string" && body.error.requestId.trim()) {
          requestId = body.error.requestId.trim();
        }
      }
    }
  } catch {
    /* non-json error */
  }
  if (!requestId) {
    const headerId = response.headers?.get?.("x-request-id")?.trim() || response.headers?.get?.("cf-ray")?.trim();
    if (headerId) requestId = headerId;
  }
  throw new ApiError(response.status, response.statusText, code, message, details, requestId);
}

async function fetchJson<T>(path: string, init: RequestInit) {
  const response = await fetch(path, init);
  if (!response.ok) await throwApiError(response);
  if (response.status === 204) return { data: undefined as T, headers: response.headers };
  return { data: (await response.json()) as T, headers: response.headers };
}

export function publicGet<T>(
  path: string,
  { revalidate, signal }: { revalidate?: boolean; signal?: AbortSignal } = {},
) {
  return fetchJson<T>(path, {
    credentials: "omit",
    headers: { accept: "application/json" },
    ...(revalidate ? { cache: "no-cache" } : {}),
    signal,
  });
}
export async function publicJson<T>(path: string, signal?: AbortSignal) {
  return (await publicGet<T>(path, { signal })).data;
}

export function requestJsonWithHeaders<T>(path: string, init: RequestInit = {}) {
  return fetchJson<T>(path, { ...init, headers: { accept: "application/json", ...authHeaders(), ...init.headers } });
}
export async function requestJson<T>(path: string, init?: RequestInit) {
  return (await requestJsonWithHeaders<T>(path, init)).data;
}

export function jsonRequest<T>(
  path: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  return requestJson<T>(path, {
    method,
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

function isSameOriginUrl(url: string): boolean {
  try {
    if (typeof location === "undefined") {
      return url.startsWith("/") && !url.startsWith("//");
    }
    return new URL(url, location.origin).origin === location.origin;
  } catch {
    return false;
  }
}

export async function requestBlob(url: string): Promise<Blob> {
  const response = await fetch(url, { headers: isSameOriginUrl(url) ? authHeaders() : {} });
  if (!response.ok) await throwApiError(response);
  return response.blob();
}

export async function requestReleaseFile(url: string, extraHeaders: Record<string, string>): Promise<ArrayBuffer> {
  const headers = isSameOriginUrl(url) ? { ...authHeaders(), ...extraHeaders } : {};
  const response = await fetch(url, { headers, redirect: "error" });
  if (!response.ok) await throwApiError(response);
  return response.arrayBuffer();
}
