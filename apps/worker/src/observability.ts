export const REQUEST_ID_HEADER = "x-request-id";
export const INTERNAL_REQUEST_ID_HEADER = "x-internal-request-id";

export type LogLevel = "info" | "warn" | "error";

export interface SerializedError {
  errorName: string;
  errorMessage: string;
  stack?: string;
}

const requestIds = new WeakMap<Request, string>();

export function generateRequestId(): string {
  return crypto.randomUUID();
}

export function bindRequestId(request: Request, requestId: string): string {
  requestIds.set(request, requestId);
  return requestId;
}

export function getOrCreateRequestId(request: Request): string {
  const existing = requestIds.get(request);
  if (existing) return existing;
  const created = generateRequestId();
  requestIds.set(request, created);
  return created;
}

export function extractCfRay(headers: Headers): string | undefined {
  const ray = headers.get("cf-ray")?.trim();
  return ray && ray.length > 0 ? ray : undefined;
}

export function getVersionId(env?: { VERSION_METADATA?: { id?: string }; APP_VERSION?: string }): string | undefined {
  const metadataId = env?.VERSION_METADATA?.id?.trim();
  if (metadataId) return metadataId;
  const appVersion = env?.APP_VERSION?.trim();
  return appVersion || undefined;
}

export function redactSensitiveText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[^\s"',;}\]]+/gi, "$1 [redacted]")
    .replace(
      /((?:["'])?\b(?:client_secret|access_token|refresh_token|session_token|api_key|authorization|password)\b(?:["'])?\s*[:=]\s*)(["'])(?:\\.|(?!\2)[^\\])*\2/gi,
      "$1$2[redacted]$2",
    )
    .replace(
      /(\b(?:client_secret|access_token|refresh_token|session_token|api_key|authorization|password)\b\s*[:=]\s*)(?!["']|(?:Bearer|Basic)\s+)([^\s&,;"'}\]]+)/gi,
      "$1[redacted]",
    );
}

export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    return {
      errorName: error.name || "Error",
      errorMessage: redactSensitiveText(error.message).slice(0, 1000),
      ...(error.stack ? { stack: redactSensitiveText(error.stack).slice(0, 2000) } : {}),
    };
  }
  return {
    errorName: typeof error,
    errorMessage: redactSensitiveText(String(error ?? "")).slice(0, 1000),
  };
}

export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const payload: Record<string, unknown> = { level, event };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (key === "error") {
      Object.assign(payload, serializeError(value));
      continue;
    }
    payload[key] = typeof value === "string" ? redactSensitiveText(value) : value;
  }
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}
