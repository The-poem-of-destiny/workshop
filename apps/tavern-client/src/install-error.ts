const ACTIONABLE_CHINESE = /[\u4e00-\u9fff]/;
const RAW_TECHNICAL_OR_HOST_NOISE =
  /failed to fetch|networkerror|load failed|network request failed|aborted|aborterror|\b(?:typeerror|syntaxerror|referenceerror|rangeerror|domexception|quotaexceedederror|aggregateerror)\b|unexpected token|unexpected end|cannot read propert|is not a function|sha-?256|utf-?8|\b(?:worldbook|regex|start)\b/i;

interface AggregateErrorLike extends Error {
  readonly errors: readonly unknown[];
}

export function isAggregateErrorLike(error: unknown): error is AggregateErrorLike {
  if (typeof AggregateError === "function" && error instanceof AggregateError) return true;
  return (
    error instanceof Error && error.name === "AggregateError" && Array.isArray((error as { errors?: unknown }).errors)
  );
}

export function createAggregateError(errors: unknown[], message: string): AggregateErrorLike {
  if (typeof AggregateError === "function") {
    return new AggregateError(errors, message);
  }
  const error = new Error(message) as Error & { errors: unknown[] };
  error.name = "AggregateError";
  error.errors = errors;
  return error;
}

export function extractDiagnostic(error: unknown): string | undefined {
  if (error instanceof InstallDiagnosticError) {
    return error.diagnostic ?? error.receipt;
  }
  if (isAggregateErrorLike(error)) {
    const parts: string[] = [];
    const own = error.message
      .trim()
      .replace(/^Error:\s*/i, "")
      .trim();
    if (own) parts.push(own);
    for (const item of error.errors) {
      const sub = extractDiagnostic(item);
      if (sub && !parts.includes(sub)) parts.push(sub);
    }
    return parts.length ? parts.join("；") : undefined;
  }
  if (error instanceof Error) {
    const cleaned = error.message
      .trim()
      .replace(/^Error:\s*/i, "")
      .trim();
    if (
      error.name &&
      error.name !== "Error" &&
      cleaned &&
      !cleaned.toLowerCase().startsWith(`${error.name.toLowerCase()}:`)
    ) {
      return `${error.name}: ${cleaned}`;
    }
    return cleaned || error.name || undefined;
  }
  if (typeof error === "string") {
    const cleaned = error
      .trim()
      .replace(/^Error:\s*/i, "")
      .trim();
    return cleaned || undefined;
  }
  if (error == null) return undefined;
  const text = String(error)
    .trim()
    .replace(/^Error:\s*/i, "")
    .trim();
  return text || undefined;
}

export function isPlainChineseCause(text: string | undefined): text is string {
  if (!text) return false;
  return ACTIONABLE_CHINESE.test(text) && !RAW_TECHNICAL_OR_HOST_NOISE.test(text);
}

/**
 * Error with a plain everyday Chinese player-facing `receipt` and an optional
 * precise `diagnostic` detail for the collapsed troubleshooting panel.
 */
export class InstallDiagnosticError extends Error {
  readonly receipt: string;
  readonly diagnostic?: string;

  constructor(receipt: string, diagnostic?: string, options?: { cause?: unknown; message?: string }) {
    const normalizedDiagnostic = diagnostic?.trim() || undefined;
    const effectiveDiagnostic =
      normalizedDiagnostic && normalizedDiagnostic !== receipt.trim() ? normalizedDiagnostic : undefined;
    super(
      options?.message ?? (effectiveDiagnostic ? `${receipt}（${effectiveDiagnostic}）` : receipt),
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.receipt = receipt;
    this.diagnostic = effectiveDiagnostic;
  }
}
