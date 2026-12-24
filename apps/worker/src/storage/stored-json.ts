import type { z } from "zod";

export interface StoredJsonContext {
  table: string;
  column: string;
  rowId: string;
  versionId?: string | null;
}

export class StorageDataError extends Error {
  readonly table: string;
  readonly column: string;
  readonly rowId: string;
  readonly versionId?: string | null;
  readonly issues?: readonly string[];

  constructor(context: StoredJsonContext, reason: string, issues?: readonly string[]) {
    const versionPart = context.versionId ? ` version=${context.versionId}` : "";
    super(`[${context.table}.${context.column} row=${context.rowId}${versionPart}] ${reason}`);
    this.name = "StorageDataError";
    this.table = context.table;
    this.column = context.column;
    this.rowId = context.rowId;
    this.versionId = context.versionId;
    this.issues = issues;
  }
}

function redactStorageText(text: string): string {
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

function summarizeZodIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 10).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "$";
    return `${path}: ${issue.message}`;
  });
}

export function logStorageParseError(context: StoredJsonContext, reason: string, issues?: readonly string[]): void {
  console.error(
    JSON.stringify({
      level: "error",
      event: "storage_parse_error",
      table: context.table,
      column: context.column,
      rowId: context.rowId,
      ...(context.versionId ? { versionId: context.versionId } : {}),
      reason: redactStorageText(reason).slice(0, 500),
      ...(issues && issues.length > 0 ? { issues } : {}),
    }),
  );
}

export function logStorageError(event: string, error: unknown, fields: Record<string, unknown> = {}): void {
  const errorFields =
    error instanceof Error
      ? {
          errorName: error.name || "Error",
          errorMessage: redactStorageText(error.message).slice(0, 1000),
          ...(error.stack ? { stack: redactStorageText(error.stack).slice(0, 2000) } : {}),
        }
      : {
          errorName: typeof error,
          errorMessage: redactStorageText(String(error ?? "")).slice(0, 1000),
        };
  const cleanFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) cleanFields[key] = value;
  }
  console.error(
    JSON.stringify({
      level: "error",
      event,
      ...cleanFields,
      ...errorFields,
    }),
  );
}

export function parseStoredJson<T>(raw: string, schema: z.ZodType<T>, context: StoredJsonContext): T;
export function parseStoredJson<T, F>(
  raw: string,
  schema: z.ZodType<T>,
  context: StoredJsonContext,
  options: { fallback: F },
): T | F;
export function parseStoredJson<T, F = never>(
  raw: string,
  schema: z.ZodType<T>,
  context: StoredJsonContext,
  options?: { fallback?: F },
): T | F {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON";
    logStorageParseError(context, reason);
    if (options && "fallback" in options) return options.fallback as F;
    throw new StorageDataError(context, reason);
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    const issues = summarizeZodIssues(result.error);
    const reason = `Schema validation failed (${issues.join("; ")})`;
    logStorageParseError(context, reason, issues);
    if (options && "fallback" in options) return options.fallback as F;
    throw new StorageDataError(context, reason, issues);
  }

  return result.data;
}
