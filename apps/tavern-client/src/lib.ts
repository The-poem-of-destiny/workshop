import { extractProjectEntries, isProjectRegexEntry, validateProjectContent } from "@workshop/domain";
import { logProblem } from "./diagnostics.js";

export function worldbookEntries(raw: unknown) {
  // Legacy downloads may have a bare array. New uploads require the entries envelope.
  const book = Array.isArray(raw) ? { entries: raw } : raw;
  const validation = validateProjectContent(book, "worldbook");
  if (!validation.valid) throw new Error(validation.error);
  return extractProjectEntries(book, "worldbook");
}

function regexValues(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== "object") throw new Error("正则文件格式不正确");
  // Never reinterpret a single rule's metadata as a legacy container, even if the rule is incomplete.
  if ("scriptName" in raw || "script_name" in raw || "replaceString" in raw || "replace_string" in raw) return [raw];
  const containers = ["regex_scripts", "regexScripts", "scripts", "entries"]
    .map((key) => (raw as Record<string, unknown>)[key])
    .filter(Array.isArray);
  if (containers.length !== 1) throw new Error("无法确定正则文件中的规则列表");
  return containers[0]!;
}

export function regexEntries(raw: unknown) {
  const rows = regexValues(raw).map((value) => {
    if (isProjectRegexEntry(value)) return value;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("正则条目格式不正确");
    const row = value as Record<string, unknown>;
    if (!("scriptName" in row || "replaceString" in row)) {
      const legacy = { ...row, scriptName: row.script_name, replaceString: row.replace_string };
      if (isProjectRegexEntry(legacy)) return legacy;
    }
    throw new Error("正则条目缺少有效的名称或替换内容");
  });
  const validation = validateProjectContent(rows, "regex");
  if (!validation.valid) throw new Error(validation.error);
  return rows;
}

export function normalizeWorkshopOrigin(value: unknown, fallback: string): string {
  const raw = typeof value === "string" && value.trim() ? value.trim() : fallback;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return fallback;
    return url.origin;
  } catch {
    return fallback;
  }
}

export const TAURI_HOST_ORIGIN = "tauri://localhost";
const MAX_EXTERNAL_URL_LENGTH = 4096;

export function resolveHostOriginParam(location: { protocol?: string; origin?: string }): string | null {
  if (location.protocol === "https:" || location.protocol === "http:" || location.origin === TAURI_HOST_ORIGIN) {
    return typeof location.origin === "string" && location.origin && location.origin !== "null"
      ? location.origin
      : null;
  }
  return null;
}

export function validateExternalUrl(rawUrl: unknown, allowedHttpOrigin: string): string {
  if (typeof rawUrl !== "string" || rawUrl.length === 0 || rawUrl.length > MAX_EXTERNAL_URL_LENGTH) {
    throw new Error("无效的外部链接地址");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error("无效的外部链接地址");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("无效的外部链接地址");
  }
  if (parsed.username || parsed.password) {
    throw new Error("不支持包含凭据的外部链接");
  }
  const allowedHttp =
    parsed.protocol === "http:" &&
    (parsed.origin === allowedHttpOrigin || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !allowedHttp) {
    throw new Error("仅允许打开安全的外部链接");
  }
  return parsed.toString();
}

export interface ExternalUrlHost {
  __TAURI__?: {
    core?: {
      invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    };
  };
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
  __TAURITAVERN__?: unknown;
  __TAURITAVERN_HOST__?: unknown;
  __TAURITAVERN_MOBILE_WINDOW_OPEN_COMPAT__?: unknown;
  open?: (url?: string | URL, target?: string, features?: string) => unknown;
}

function isTauriTavernHost(host: ExternalUrlHost): boolean {
  return (
    host.__TAURITAVERN_MOBILE_WINDOW_OPEN_COMPAT__ === true ||
    Boolean(host.__TAURITAVERN__) ||
    Boolean(host.__TAURITAVERN_HOST__)
  );
}

export function hasNativeExternalOpener(host: ExternalUrlHost): boolean {
  return (
    typeof host.__TAURI__?.core?.invoke === "function" ||
    typeof host.__TAURI_INTERNALS__?.invoke === "function" ||
    isTauriTavernHost(host)
  );
}

async function invokeTauriOpener(host: ExternalUrlHost, url: string): Promise<boolean> {
  if (typeof host.__TAURI__?.core?.invoke === "function") {
    try {
      await host.__TAURI__.core.invoke("plugin:opener|open_url", { url });
      return true;
    } catch (error) {
      logProblem("CW-OPENER", "打开外部链接", "系统浏览器调用失败，尝试备用方式", error, "warn");
    }
  } else if (typeof host.__TAURI_INTERNALS__?.invoke === "function") {
    try {
      await host.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", { url });
      return true;
    } catch (error) {
      logProblem("CW-OPENER", "打开外部链接", "系统浏览器调用失败，尝试备用方式", error, "warn");
    }
  }
  return false;
}

export async function openExternalUrlInHost(
  host: ExternalUrlHost,
  rawUrl: unknown,
  allowedHttpOrigin: string,
): Promise<{ opened: boolean }> {
  const url = validateExternalUrl(rawUrl, allowedHttpOrigin);
  if (await invokeTauriOpener(host, url)) {
    return { opened: true };
  }
  if (typeof host.open !== "function") {
    return { opened: false };
  }
  // Omit window features so TauriTavern routes external links to the system
  // browser instead of an in-app popup (returning null by contract).
  try {
    const popup = host.open(url, "_blank");
    return { opened: Boolean(popup) || isTauriTavernHost(host) };
  } catch (error) {
    logProblem("CW-OPEN", "打开外部链接", "宿主未能打开链接", error);
    return { opened: false };
  }
}

export type ClientChannel = "stable" | "staging" | "compatibility";

export function detectCurrentScriptUrl(currentScriptSrc?: string | null, stack?: string): string | null {
  if (typeof currentScriptSrc === "string" && currentScriptSrc.trim()) return currentScriptSrc.trim();
  if (typeof stack === "string") {
    const match = /https?:\/\/[^\s)"']+\/client\/(?:staging|stable|compatibility)\/index\.js\b/.exec(stack);
    if (match) return match[0];
  }
  return null;
}

export function resolveScriptRuntime(
  scriptUrl: string | null | undefined,
  fallbackOrigin: string,
  pinnedChannel?: string | null,
): { channel: ClientChannel; defaultOrigin: string } {
  const pinned = pinnedChannel === "compatibility" ? "compatibility" : null;
  if (typeof scriptUrl === "string" && scriptUrl.trim()) {
    try {
      const url = new URL(scriptUrl.trim());
      if (url.protocol === "https:" || url.protocol === "http:") {
        if (/\/client\/staging\/index\.js$/.test(url.pathname)) {
          const defaultOrigin = url.hostname.startsWith("assets-staging.")
            ? `${url.protocol}//workshop-staging.${url.host.slice("assets-staging.".length)}`
            : url.origin;
          return { channel: pinned ?? "staging", defaultOrigin };
        }
        if (/\/client\/compatibility\/index\.js$/.test(url.pathname)) {
          const defaultOrigin = url.hostname.startsWith("assets-staging.")
            ? `${url.protocol}//workshop-staging.${url.host.slice("assets-staging.".length)}`
            : url.hostname.startsWith("assets.")
              ? `${url.protocol}//workshop.${url.host.slice("assets.".length)}`
              : url.origin;
          return { channel: "compatibility", defaultOrigin };
        }
        if (/\/staging\//.test(url.pathname)) {
          return { channel: pinned ?? "staging", defaultOrigin: fallbackOrigin };
        }
      }
    } catch {
      // Ignore malformed script URLs and fall back to build defaults.
    }
  }
  return { channel: pinned ?? "stable", defaultOrigin: fallbackOrigin };
}

// One close decision per overlay. A missing reply must never silently discard work.
export function createCloseGuard(options: {
  nextId: () => string;
  ask: (requestId: string) => void;
  confirm: (unknown: boolean, choose: (discard: boolean) => void) => void;
  resume: () => void;
  close: () => void;
  unknownImmediately?: boolean;
}) {
  let pending: string | null = null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let confirming = false;
  let disposed = false;
  function finish(dirty: boolean | null) {
    clearTimeout(timeout);
    pending = null;
    if (disposed) return;
    if (dirty === false) return options.close();
    confirming = true;
    options.confirm(dirty === null, (discard) => {
      if (disposed) return;
      confirming = false;
      if (discard) options.close();
      else options.resume();
    });
  }
  return {
    request() {
      if (pending || confirming || disposed) return false;
      if (options.unknownImmediately) {
        finish(null);
        return true;
      }
      pending = options.nextId();
      timeout = setTimeout(() => finish(null), 1500);
      options.ask(pending);
      return true;
    },
    receive(data: { requestId?: unknown; dirty?: unknown }) {
      if (
        !pending ||
        Array.isArray(data) ||
        Object.keys(data).length !== 3 ||
        data.requestId !== pending ||
        typeof data.dirty !== "boolean"
      )
        return;
      finish(data.dirty);
    },
    dispose() {
      disposed = true;
      clearTimeout(timeout);
      pending = null;
    },
  };
}
