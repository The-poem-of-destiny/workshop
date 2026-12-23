export interface HostRuntimeWindow {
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
  Capacitor?: unknown;
  SillyTavern?: { getContext?: unknown };
  location?: { protocol?: string; hostname?: string };
  navigator?: { userAgent?: string };
}

const SAFE_PROTOCOLS = new Set(["http:", "https:", "tauri:", "file:", "capacitor:", "app:"]);
const SAFE_HELPER_VERSION_RE = /^[0-9A-Za-z._+-]{1,32}$/;

export function isTauriTavernHost(host: HostRuntimeWindow | null | undefined): boolean {
  if (!host) return false;
  return (
    host.__TAURITAVERN_MOBILE_WINDOW_OPEN_COMPAT__ === true ||
    Boolean(host.__TAURITAVERN__) ||
    Boolean(host.__TAURITAVERN_HOST__)
  );
}

export function hasTauriBridge(host: HostRuntimeWindow | null | undefined): boolean {
  if (!host) return false;
  return typeof host.__TAURI__?.core?.invoke === "function" || typeof host.__TAURI_INTERNALS__?.invoke === "function";
}

export function sanitizeHelperVersion(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return SAFE_HELPER_VERSION_RE.test(trimmed) ? trimmed : undefined;
}

export function describeHostRuntime(options: {
  host?: HostRuntimeWindow | null;
  hasSillyTavernContext?: boolean;
  userAgent?: string;
}): string {
  const host = options.host ?? undefined;
  const ua = typeof options.userAgent === "string" ? options.userAgent : "";
  let protocol = "";
  let isTauriLocalhost = false;
  try {
    const raw = host?.location?.protocol;
    if (typeof raw === "string" && SAFE_PROTOCOLS.has(raw)) protocol = raw;
    if (host?.location?.hostname === "tauri.localhost") isTauriLocalhost = true;
  } catch {
    // Ignore unreadable cross-origin location.
  }

  let hasTauriMarker = false;
  let hasTauriTavern = false;
  let hasCapacitor = false;
  let hasSillyTavern = Boolean(options.hasSillyTavernContext);
  try {
    hasTauriTavern = isTauriTavernHost(host);
    hasTauriMarker =
      hasTauriBridge(host) ||
      Boolean(host?.__TAURI__) ||
      Boolean(host?.__TAURI_INTERNALS__) ||
      protocol === "tauri:" ||
      isTauriLocalhost;
    hasCapacitor = Boolean(host?.Capacitor);
    if (!hasSillyTavern && typeof host?.SillyTavern?.getContext === "function") hasSillyTavern = true;
  } catch {
    // Ignore inaccessible host globals.
  }

  let shell = "未知宿主";
  if (hasTauriTavern) shell = "TauriTavern";
  else if (hasTauriMarker) shell = "Tauri";
  else if (hasCapacitor) shell = "Capacitor";
  else if (/\bElectron\/\d/i.test(ua)) shell = "Electron";
  else if (hasSillyTavern) shell = "SillyTavern";

  const qualifiers: string[] = [];
  if (/;\s*wv\)/i.test(ua)) {
    qualifiers.push("Android WebView");
  } else if (/\b(?:iPhone|iPad|iPod)\b/i.test(ua) && /AppleWebKit\//i.test(ua) && !/\bSafari\//i.test(ua)) {
    qualifiers.push("iOS WebView");
  } else if (ua && (shell === "SillyTavern" || shell === "未知宿主")) {
    qualifiers.push("浏览器");
  }
  if (protocol) qualifiers.push(protocol);

  return qualifiers.length > 0 ? `${shell}(${qualifiers.join(", ")})` : shell;
}
