import {
  type ErrorDetail,
  extractErrorDetail,
  MAX_ERROR_MESSAGE_LENGTH,
  MAX_ERROR_NAME_LENGTH,
  MAX_ERROR_SOURCE_LENGTH,
  MAX_ERROR_STACK_LENGTH,
  sanitizeErrorMessage,
  sanitizeErrorName,
  sanitizeErrorStack,
  sanitizeSourcePath,
  validCoordinate,
} from "@workshop/domain";

export const logHelp = "请打开酒馆助手 → 日志查看器，搜索「命定创意工坊」，在刷新或重载脚本前复制本条错误。";
let client = "未知";
let web = "未知";
export function setClientLabel(label: string) {
  client = label;
}
export function setWebRevision(revision?: string) {
  web = revision?.slice(0, 8) ?? "未知";
}

export function parseEngineMajor(userAgent?: string): string {
  if (typeof userAgent !== "string" || !userAgent) return "未知";
  const chrome = /(?:Chrome|Chromium)\/(\d{1,4})(?:\.|$|\s)/.exec(userAgent)?.[1];
  if (chrome) return chrome;
  const safari = /\bVersion\/(\d{1,4})(?:\.|$|\s)/.exec(userAgent)?.[1];
  if (safari) return `Safari ${safari}`;
  const webkit = /\bAppleWebKit\/(\d{1,4})(?:\.|$|\s)/.exec(userAgent)?.[1];
  if (webkit) return `WebKit ${webkit}`;
  return "未知";
}

export async function copyDiagnosticText(doc: Document, text: string): Promise<boolean> {
  try {
    const clipboard =
      doc.defaultView?.navigator?.clipboard ?? (typeof navigator !== "undefined" ? navigator.clipboard : undefined);
    if (clipboard && typeof clipboard.writeText === "function") {
      await clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand("copy") for WebViews / non-HTTPS contexts.
  }
  const body = doc.body;
  if (!body || typeof doc.execCommand !== "function") return false;
  const previous = doc.activeElement;
  const input = doc.createElement("textarea");
  try {
    input.value = text;
    input.readOnly = true;
    input.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
    body.append(input);
    input.focus();
    input.select();
    return Boolean(doc.execCommand("copy"));
  } catch {
    return false;
  } finally {
    input.remove();
    if (previous && previous !== input && typeof (previous as HTMLElement).focus === "function") {
      try {
        (previous as HTMLElement).focus();
      } catch {
        // Ignore focus restoration errors if element detached.
      }
    }
  }
}

let writing = false;
const recent = new Map<string, number>();
export function logProblem(
  code: string,
  stage: string,
  summary: string,
  error?: unknown,
  level: "error" | "warn" = "error",
): string {
  return writeProblem(code, stage, summary, error === undefined ? undefined : extractErrorDetail(error), level);
}

function formatLocation(detail: ErrorDetail): string {
  if (detail.source && detail.line > 0) return `${detail.source}:${detail.line}:${detail.column}`;
  if (detail.source) return detail.source;
  if (detail.line > 0) return `${detail.line}:${detail.column}`;
  return "";
}

function formatProblem(
  code: string,
  stage: string,
  summary: string,
  detail?: ErrorDetail,
): {
  key: string;
  text: string;
} {
  const errorHeading = detail ? (detail.message ? `${detail.name}: ${detail.message}` : detail.name) : "";
  const location = detail ? formatLocation(detail) : "";
  const key = [code, stage, errorHeading, location].join("|");
  const major = parseEngineMajor(typeof navigator !== "undefined" ? navigator.userAgent : undefined);
  let size = "未知";
  try {
    size = `${window.parent.innerWidth} × ${window.parent.innerHeight}`;
  } catch {
    // Parent may be inaccessible.
  }
  const lines = [
    `[命定创意工坊] ${code}`,
    `来源：${code.startsWith("CW-WEB-") ? "网页" : "客户端脚本"}  阶段：${stage}`,
    `现象：${summary}`,
  ];
  if (errorHeading) lines.push(`错误：${errorHeading}`);
  if (location) lines.push(`位置：${location}`);
  if (detail?.stack) {
    lines.push(
      `堆栈：\n${detail.stack
        .split("\n")
        .map((frame) => `  ${frame}`)
        .join("\n")}`,
    );
  }
  lines.push(`环境：客户端 ${client} · 网页 ${web} · 内核 ${major} · 窗口 ${size}`);
  lines.push("建议：刷新或重载脚本前请复制本条日志并反馈");
  return { key, text: lines.join("\n") };
}

function writeProblem(
  code: string,
  stage: string,
  summary: string,
  detail?: ErrorDetail,
  level: "error" | "warn" = "error",
): string {
  const { key, text } = formatProblem(code, stage, summary, detail);
  if (writing) return text;
  writing = true;
  try {
    const now = Date.now();
    for (const [entry, time] of recent) if (now - time >= 10000) recent.delete(entry);
    if (recent.has(key)) return text;
    if (recent.size >= 24) recent.clear();
    recent.set(key, now);
    console[level](text);
  } catch {
    // Logging is best effort, including when the host replaces console methods.
  } finally {
    writing = false;
  }
  return text;
}

const DIAGNOSTIC_KEYS = new Set(["type", "kind", "name", "message", "source", "line", "column", "stack"]);

export function createWebReporter() {
  const times: number[] = [];
  return (value: unknown, ready: boolean): string | undefined => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const keys = Object.keys(value);
    if (keys.length !== DIAGNOSTIC_KEYS.size || keys.some((key) => !DIAGNOSTIC_KEYS.has(key))) return undefined;
    const { type, kind, name, message, source, line, column, stack } = value as Record<string, unknown>;
    if (
      type !== "cw:diagnostic" ||
      (kind !== "error" && kind !== "rejection" && kind !== "startup" && kind !== "version") ||
      typeof name !== "string" ||
      name.length === 0 ||
      name.length > MAX_ERROR_NAME_LENGTH ||
      typeof message !== "string" ||
      message.length > MAX_ERROR_MESSAGE_LENGTH ||
      typeof source !== "string" ||
      source.length > MAX_ERROR_SOURCE_LENGTH ||
      !validCoordinate(line) ||
      !validCoordinate(column) ||
      typeof stack !== "string" ||
      stack.length > MAX_ERROR_STACK_LENGTH
    )
      return undefined;
    const now = Date.now();
    while (times.length && now - times[0]! >= 60000) times.shift();
    if (times.length >= 8) return undefined;
    times.push(now);
    const summary = {
      error: "网页发生未捕获异常",
      rejection: "网页异步操作失败（未处理的 Promise 拒绝）",
      startup: "网页初始化失败",
      version: "无法显示网页版本，继续启动",
    }[kind];
    return writeProblem(
      "CW-WEB-" + kind.toUpperCase(),
      ready ? "网页运行" : "网页启动",
      summary,
      {
        name: sanitizeErrorName(name),
        message: sanitizeErrorMessage(message),
        source: sanitizeSourcePath(source),
        line,
        column,
        stack: sanitizeErrorStack(stack),
      },
      kind === "version" ? "warn" : "error",
    );
  };
}
