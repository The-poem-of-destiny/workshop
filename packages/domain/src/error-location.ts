export interface ErrorDetail {
  name: string;
  message: string;
  source: string;
  line: number;
  column: number;
  stack: string;
}

export const MAX_ERROR_NAME_LENGTH = 64;
export const MAX_ERROR_MESSAGE_LENGTH = 300;
export const MAX_ERROR_SOURCE_LENGTH = 200;
export const MAX_ERROR_STACK_LENGTH = 800;

const MAX_STACK_FRAMES = 6;
const URL_IN_TEXT_RE = /[a-z][a-z0-9+.-]*:\/\/[^\s)"'<>]+/gi;

function truncate(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

function cleanControlChars(text: string, whitespaceToSpace: boolean): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029) {
      if (whitespaceToSpace) out += " ";
      continue;
    }
    if (code <= 0x1f || code === 0x7f) continue;
    out += text[i]!;
  }
  return out;
}

function stripUrlSecrets(rawUrl: string): string {
  const trailingMatch = /[.,;:!?]+$/.exec(rawUrl);
  const trailing = trailingMatch ? trailingMatch[0] : "";
  const candidate = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "tauri:") {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}${trailing}`;
    }
    if (parsed.protocol === "blob:") {
      return `blob:${sanitizeSourcePath(parsed.pathname)}${trailing}`;
    }
    return `${parsed.protocol}${parsed.pathname}${trailing}`;
  } catch {
    const cleaned = candidate.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/\s]+@/i, "$1").replace(/[?#].*$/, "");
    return `${cleaned}${trailing}`;
  }
}

export function validCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99999999;
}

export function sanitizeErrorName(value: unknown): string {
  if (typeof value !== "string") return "Error";
  const cleaned = cleanControlChars(value, true).trim();
  if (!cleaned) return "Error";
  return /^[A-Za-z_$][\w$.-]{0,63}$/.test(cleaned)
    ? cleaned
    : truncate(cleaned.replace(/[^\w$.-]/g, ""), MAX_ERROR_NAME_LENGTH) || "Error";
}

export function sanitizeErrorMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  const collapsed = cleanControlChars(value, true)
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!collapsed) return "";
  const sanitized = collapsed.replace(URL_IN_TEXT_RE, (match) => stripUrlSecrets(match));
  return truncate(sanitized, MAX_ERROR_MESSAGE_LENGTH);
}

export function sanitizeSourcePath(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = cleanControlChars(value, false).trim();
  if (!trimmed) return "";
  if (/^blob:/i.test(trimmed)) {
    const inner = trimmed.slice(5);
    return truncate(`blob:${sanitizeSourcePath(inner)}`, MAX_ERROR_SOURCE_LENGTH);
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return truncate(parsed.pathname || "/", MAX_ERROR_SOURCE_LENGTH);
    } catch {
      const fallback = trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/\s]*/i, "").replace(/[?#].*$/, "");
      return truncate(fallback || "/", MAX_ERROR_SOURCE_LENGTH);
    }
  }
  return truncate(trimmed.replace(/[?#].*$/, ""), MAX_ERROR_SOURCE_LENGTH);
}

interface ParsedFrame {
  fn: string;
  source: string;
  line: number;
  column: number;
}

function parseFrameLine(rawLine: string, allowFallback: boolean): ParsedFrame | null {
  const line = cleanControlChars(rawLine, true).trim();
  if (!line) return null;

  // V8: "at fn (url:line:col)"
  const v8Paren = /^at\s+(.+?)\s+\((.+?):(\d{1,8}):(\d{1,8})\)$/.exec(line);
  if (v8Paren) {
    return {
      fn: sanitizeErrorMessage(v8Paren[1]!),
      source: sanitizeSourcePath(v8Paren[2]!),
      line: Number(v8Paren[3]),
      column: Number(v8Paren[4]),
    };
  }

  // V8: "at url:line:col"
  const v8Bare = /^at\s+(.+?):(\d{1,8}):(\d{1,8})$/.exec(line);
  if (v8Bare) {
    return {
      fn: "",
      source: sanitizeSourcePath(v8Bare[1]!),
      line: Number(v8Bare[2]),
      column: Number(v8Bare[3]),
    };
  }

  // V8 anonymous/native: "at fn (<anonymous>)"
  const v8Native = /^at\s+(.+?)\s+\((<anonymous>|native)\)$/.exec(line);
  if (v8Native) {
    return { fn: sanitizeErrorMessage(v8Native[1]!), source: v8Native[2]!, line: 0, column: 0 };
  }

  // WebKit / Safari / WebKitGTK / Firefox: "fn@url:line:col" or "@url:line:col"
  const webkitAt = /^([^:\n]*)@(.+?):(\d{1,8}):(\d{1,8})$/.exec(line);
  if (webkitAt) {
    return {
      fn: sanitizeErrorMessage(webkitAt[1]!),
      source: sanitizeSourcePath(webkitAt[2]!),
      line: Number(webkitAt[3]),
      column: Number(webkitAt[4]),
    };
  }

  // WebKit native frame: "fn@[native code]"
  const webkitNative = /^([^:\n]+)@\[native code\]$/.exec(line);
  if (webkitNative) {
    return { fn: sanitizeErrorMessage(webkitNative[1]!), source: "[native code]", line: 0, column: 0 };
  }

  // WebKit anonymous top-level URL frame: "https://example.test/app.js:12:34"
  const bareUrl = /^([a-z][a-z0-9+.-]*:\/\/[^\n]+?):(\d{1,8}):(\d{1,8})$/i.exec(line);
  if (bareUrl) {
    return {
      fn: "",
      source: sanitizeSourcePath(bareUrl[1]!),
      line: Number(bareUrl[2]),
      column: Number(bareUrl[3]),
    };
  }

  // Already-normalized frame forms (keeps sanitizeErrorStack strictly idempotent across relays).
  const normalizedParen =
    /^([^:\n]+?)\s+\(((?:blob:)?\/[^\n]*?|[a-z][a-z0-9+.-]*:\/\/[^\n]+?|[^:\s)][^\n]*?):(\d{1,8}):(\d{1,8})\)$/.exec(
      line,
    );
  if (normalizedParen) {
    return {
      fn: sanitizeErrorMessage(normalizedParen[1]!),
      source: sanitizeSourcePath(normalizedParen[2]!),
      line: Number(normalizedParen[3]),
      column: Number(normalizedParen[4]),
    };
  }

  const normalizedNative = /^([^:\n]+?)\s+\((<anonymous>|native|\[native code\])\)$/.exec(line);
  if (normalizedNative) {
    return { fn: sanitizeErrorMessage(normalizedNative[1]!), source: normalizedNative[2]!, line: 0, column: 0 };
  }

  const normalizedBarePath = /^((?:blob:)?\/[^\n]*?):(\d{1,8}):(\d{1,8})$/.exec(line);
  if (normalizedBarePath) {
    return {
      fn: "",
      source: sanitizeSourcePath(normalizedBarePath[1]!),
      line: Number(normalizedBarePath[2]),
      column: Number(normalizedBarePath[3]),
    };
  }

  const normalizedBareNative = /^(<anonymous>|native|\[native code\])$/.exec(line);
  if (normalizedBareNative) {
    return { fn: "", source: normalizedBareNative[1]!, line: 0, column: 0 };
  }

  if (allowFallback) {
    const fallback = /^([^\s:][^:\n]*?):(\d{1,8}):(\d{1,8})\)?$/.exec(line);
    if (fallback) {
      return {
        fn: "",
        source: sanitizeSourcePath(fallback[1]!),
        line: Number(fallback[2]),
        column: Number(fallback[3]),
      };
    }
  }

  return null;
}

function formatFrame(frame: ParsedFrame): string {
  const location = frame.line > 0 ? `${frame.source || "<unknown>"}:${frame.line}:${frame.column}` : frame.source;
  return frame.fn ? `${frame.fn} (${location})` : location;
}

function parseStack(stackText: string): { source: string; line: number; column: number; stack: string } {
  const lines = stackText.slice(0, 8192).split(/\r?\n/);
  const frames: ParsedFrame[] = [];
  for (let i = 0; i < lines.length && frames.length < MAX_STACK_FRAMES; i += 1) {
    const parsed = parseFrameLine(lines[i]!, i > 0);
    if (parsed) frames.push(parsed);
  }
  const primary = frames.find((frame) => frame.line > 0);
  const formatted: string[] = [];
  let total = 0;
  for (const frame of frames) {
    const text = formatFrame(frame);
    if (!text) continue;
    const nextLength = total + (formatted.length > 0 ? 1 : 0) + text.length;
    if (nextLength > MAX_ERROR_STACK_LENGTH) {
      if (formatted.length === 0) formatted.push(truncate(text, MAX_ERROR_STACK_LENGTH));
      break;
    }
    formatted.push(text);
    total = nextLength;
  }
  return {
    source: primary?.source ?? "",
    line: primary?.line ?? 0,
    column: primary?.column ?? 0,
    stack: formatted.join("\n"),
  };
}

export function sanitizeErrorStack(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const parsed = parseStack(value).stack;
  if (parsed) return parsed;
  const lines = value
    .slice(0, 4096)
    .split(/\r?\n/)
    .map((line) => sanitizeErrorMessage(line))
    .filter(Boolean)
    .slice(0, MAX_STACK_FRAMES);
  return truncate(lines.join("\n"), MAX_ERROR_STACK_LENGTH);
}

export function extractErrorDetail(reason: unknown): ErrorDetail {
  const result: ErrorDetail = { name: "Error", message: "", source: "", line: 0, column: 0, stack: "" };
  try {
    if (typeof reason === "string") {
      result.message = sanitizeErrorMessage(reason);
      return result;
    }
    if (!reason || typeof reason !== "object") return result;
    const { name, message, stack } = reason as { name?: unknown; message?: unknown; stack?: unknown };
    if (typeof name === "string" && name.trim()) result.name = sanitizeErrorName(name);
    if (typeof message === "string") result.message = sanitizeErrorMessage(message);
    if (typeof stack === "string") {
      const parsed = parseStack(stack);
      result.source = parsed.source;
      result.line = parsed.line;
      result.column = parsed.column;
      result.stack = parsed.stack;
    }
  } catch {
    // An arbitrary rejection reason can even have throwing getters.
  }
  return result;
}
