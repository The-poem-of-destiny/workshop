import { captureSession, subscribeSessionChange } from "./session";

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TOKEN_TTL_MS = 240_000;
const SCRIPT_TIMEOUT_MS = 10_000;

export interface TurnstileConfig {
  enabled: boolean;
  siteKey: string | null;
}

export interface TurnstileRenderOptions {
  sitekey: string;
  theme?: "light" | "dark" | "auto";
  language?: string;
  callback?: (token: string) => void;
  "error-callback"?: (code?: string) => void;
  "expired-callback"?: () => void;
  "before-interactive-callback"?: () => void;
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  remove: (widgetId: string) => void;
  reset: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let configPromise: Promise<TurnstileConfig> | null = null;
let scriptPromise: Promise<TurnstileApi> | null = null;
let cachedToken: { value: string; expiresAt: number; current: () => boolean } | null = null;
let cancelPrefetch: (() => void) | null = null;
subscribeSessionChange(() => {
  cancelPrefetch?.();
  cachedToken = null;
});

type InteractiveRequester = (siteKey: string, signal?: AbortSignal) => Promise<string>;
let interactiveRequester: InteractiveRequester | null = null;

export function registerTurnstileInteractiveRequester(requester: InteractiveRequester) {
  interactiveRequester = requester;
  return () => {
    if (interactiveRequester === requester) interactiveRequester = null;
  };
}

export function loadTurnstileConfig(): Promise<TurnstileConfig> {
  if (!configPromise) {
    configPromise = fetch("/api/v1/turnstile/config", { credentials: "omit", headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) {
          configPromise = null;
          return { enabled: false, siteKey: null };
        }
        const data = (await res.json()) as { enabled?: unknown; siteKey?: unknown };
        return {
          enabled: data.enabled === true && typeof data.siteKey === "string" && data.siteKey.length > 0,
          siteKey: typeof data.siteKey === "string" && data.siteKey.length > 0 ? data.siteKey : null,
        };
      })
      .catch(() => {
        configPromise = null;
        return { enabled: false, siteKey: null };
      });
  }
  return configPromise;
}

export function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("当前环境无法加载人机验证组件。"));
  }
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);
    const script = existing ?? document.createElement("script");
    const timeout = window.setTimeout(
      () => finish("人机验证组件加载超时，请检查代理或临时关闭广告拦截后重试。"),
      SCRIPT_TIMEOUT_MS,
    );
    const failed = () => finish("人机验证组件加载失败，请检查代理及广告拦截插件。");
    const ready = () => finish();
    function finish(message?: string) {
      window.clearTimeout(timeout);
      script.removeEventListener("load", ready);
      script.removeEventListener("error", failed);
      if (!message && window.turnstile) return resolve(window.turnstile);
      if (!existing) script.remove();
      scriptPromise = null;
      reject(new Error(message ?? "人机验证组件未能初始化，请检查网络或广告拦截规则后重试。"));
    }
    script.addEventListener("load", ready);
    script.addEventListener("error", failed);
    if (!existing) {
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
  return scriptPromise;
}

export async function prefetchTurnstileToken(): Promise<void> {
  if (typeof window === "undefined" || cancelPrefetch) return;
  if (cachedToken?.current() && cachedToken.expiresAt > Date.now() + 30_000) return;
  const current = captureSession();
  let remove: (() => void) | undefined;
  let timeout: number | undefined;
  function cleanup() {
    if (cancelPrefetch !== cleanup) return;
    cancelPrefetch = null;
    window.clearTimeout(timeout);
    remove?.();
  }
  cancelPrefetch = cleanup;
  try {
    const config = await loadTurnstileConfig();
    if (!config.enabled || !config.siteKey || !current() || cancelPrefetch !== cleanup) return cleanup();
    const api = await loadTurnstileScript();
    if (cancelPrefetch !== cleanup || !current()) return cleanup();
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
    document.body.appendChild(host);
    let widgetId: string | undefined;
    remove = () => {
      host.remove();
      if (widgetId) {
        try {
          api.remove(widgetId);
        } catch {
          /* already detached */
        }
      }
    };
    timeout = window.setTimeout(cleanup, 12_000);
    widgetId = api.render(host, {
      sitekey: config.siteKey,
      theme: "dark",
      language: "zh-CN",
      callback: (value) => {
        if (cancelPrefetch === cleanup && current())
          cachedToken = { value, expiresAt: Date.now() + TOKEN_TTL_MS, current };
        cleanup();
      },
      "before-interactive-callback": cleanup,
      "error-callback": cleanup,
      "expired-callback": cleanup,
    });
  } catch {
    cleanup();
  }
}

export async function acquireTurnstileToken(
  forceInteractive: boolean,
  check: () => void,
  signal?: AbortSignal,
): Promise<string | null> {
  const config = await loadTurnstileConfig();
  check();
  if (!config.enabled || !config.siteKey) return null;
  const cached = cachedToken;
  cachedToken = null;
  if (!forceInteractive && cached?.current() && cached.expiresAt > Date.now()) {
    void prefetchTurnstileToken();
    return cached.value;
  }
  if (!interactiveRequester) throw new Error("人机验证组件尚未就绪，请刷新页面后重试。");
  const token = await interactiveRequester(config.siteKey, signal);
  check();
  void prefetchTurnstileToken();
  return token;
}
