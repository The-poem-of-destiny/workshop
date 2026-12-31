import { ApiError, getSessionGeneration, subscribeSessionChange } from "./api-client";

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_TIMEOUT_MS = 45_000;

interface TurnstileConfig {
  enabled: boolean;
  siteKey: string | null;
}

interface TurnstileRenderOptions {
  sitekey: string;
  theme: "dark";
  language: string;
  size: "flexible" | "compact";
  callback: (token: string) => void;
  "error-callback": (code: string) => void;
  "expired-callback": () => void;
  "timeout-callback": () => void;
  "unsupported-callback": () => void;
  "before-interactive-callback": () => void;
  "after-interactive-callback": () => void;
}

export interface TurnstileApi {
  ready?: (callback: () => void) => void;
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let configLoad: { promise: Promise<TurnstileConfig>; controller: AbortController } | null = null;
let scriptLoad: { promise: Promise<TurnstileApi>; controller: AbortController } | null = null;
let scriptReady = false;
let scriptInjected = false;

type InteractiveRequester = (signal: AbortSignal) => Promise<string>;
let interactiveRequester: InteractiveRequester | null = null;

export function registerTurnstileInteractiveRequester(requester: InteractiveRequester | null): void {
  interactiveRequester = requester;
}

export function loadTurnstileConfig(): Promise<TurnstileConfig> {
  if (!configLoad) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    const promise = fetch("/api/v1/turnstile/config", {
      credentials: "omit",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { enabled?: unknown; siteKey?: unknown };
        if (data.enabled === false) return { enabled: false, siteKey: null };
        if (data.enabled !== true || typeof data.siteKey !== "string" || !data.siteKey) throw new Error();
        return { enabled: true, siteKey: data.siteKey };
      })
      .catch(() => {
        throw new Error("暂时无法获取安全验证配置，请重试。");
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (configLoad?.controller === controller) configLoad = null;
      });
    configLoad = { promise, controller };
  }
  return configLoad.promise;
}

function injectScript(signal: AbortSignal): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    let settled = false;
    const finish = (api?: TurnstileApi, error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
      if (api) resolve(api);
      else {
        script.remove();
        reject(error);
      }
    };
    const onAbort = () => finish(undefined, new Error("已重新加载验证组件。"));
    const onError = () => finish(undefined, new Error("暂时无法连接验证服务，请重试。"));
    const onLoad = () => {
      const api = window.turnstile;
      if (!api) return onError();
      try {
        if (api.ready) api.ready(() => finish(api));
        else finish(api);
      } catch {
        onError();
      }
    };
    const timer = window.setTimeout(onError, SCRIPT_TIMEOUT_MS);
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    document.head.appendChild(script);
  });
}

export function loadTurnstileScript(): Promise<TurnstileApi> {
  if (scriptLoad) return scriptLoad.promise;
  if (!scriptInjected && window.turnstile) return Promise.resolve(window.turnstile);
  scriptInjected = true;

  const controller = new AbortController();
  const promise = injectScript(controller.signal)
    .catch((error) => {
      if (controller.signal.aborted) throw error;
      return injectScript(controller.signal);
    })
    .then((api) => {
      if (scriptLoad?.controller === controller) scriptReady = true;
      return api;
    })
    .catch((error) => {
      if (scriptLoad?.controller === controller) scriptLoad = null;
      throw error;
    });
  scriptLoad = { promise, controller };
  return promise;
}

export function restartTurnstileLoad(): void {
  configLoad?.controller.abort();
  configLoad = null;
  // A loaded API is reusable; only a pending or failed script needs another network load.
  if (scriptReady) return;
  scriptLoad?.controller.abort();
  scriptLoad = null;
}

export async function prefetchTurnstileScript(): Promise<void> {
  try {
    const config = await loadTurnstileConfig();
    if (config.enabled) await loadTurnstileScript();
  } catch {
    // Prewarming must never block reading the detail page.
  }
}

function requiresTurnstile(error: unknown): boolean {
  return error instanceof ApiError && error.code === "turnstile_required";
}

// The leader alone submits a fresh token. Concurrent requests wait for that
// submission and then use their own ordinary server-authorized request.
let verification: { generation: number; done: Promise<void> } | null = null;
let verificationRevision = 0;

function waitForVerification(done: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return done;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    void done.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function withTurnstileHeader<T>(
  run: (headers: Record<string, string>) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const generation = getSessionGeneration();
  const revision = verificationRevision;
  const checkCurrent = () => {
    signal?.throwIfAborted();
    if (generation !== getSessionGeneration()) throw new Error("登录状态已变化，请重新操作。");
  };
  checkCurrent();
  try {
    return await run({});
  } catch (error) {
    if (!requiresTurnstile(error)) throw error;
  }
  checkCurrent();
  // A sibling may have established the pass while this request was in flight.
  if (revision !== verificationRevision) {
    try {
      return await run({});
    } catch (error) {
      if (!requiresTurnstile(error)) throw error;
    }
    checkCurrent();
  }

  if (verification?.generation === generation) {
    await waitForVerification(verification.done, signal);
    checkCurrent();
    return run({});
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const unsubscribe = subscribeSessionChange(abort);
  const verifiedRequest = async () => {
    if (!interactiveRequester) throw new Error("安全验证界面尚未就绪，请重试。");
    for (let attempt = 0; ; attempt++) {
      checkCurrent();
      const token = await interactiveRequester(controller.signal);
      checkCurrent();
      try {
        return await run({ "x-turnstile-token": token });
      } catch (error) {
        if (attempt >= 1 || !requiresTurnstile(error)) throw error;
      }
    }
  };
  const result = verifiedRequest();
  const done = result.then(
    () => {
      verificationRevision++;
    },
    (error) => {
      // Business rejections can occur after the server accepted the challenge;
      // let followers consult the server rather than copying the leader's error.
      if (error instanceof ApiError && !requiresTurnstile(error) && error.status < 500) {
        verificationRevision++;
        return;
      }
      throw error;
    },
  );
  void done.catch(() => {});
  verification = { generation, done };
  try {
    return await result;
  } finally {
    signal?.removeEventListener("abort", abort);
    unsubscribe();
    if (verification?.done === done) verification = null;
  }
}
