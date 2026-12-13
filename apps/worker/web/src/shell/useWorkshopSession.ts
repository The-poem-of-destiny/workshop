import { type MutableRefObject, useEffect, useRef, useState } from "react";
import {
  ApiError,
  api,
  formatUserError,
  getSessionGeneration,
  type MeResponse,
  setSessionToken,
  type UserPolicyState,
} from "../api";
import type { WorkshopView } from "./useWorkshopNavigation";

type Feedback = { setError: (message: string | null) => void; setNotice: (message: string | null) => void };
type WorkshopSessionOptions = Feedback & { embedded: boolean; setView: (view: WorkshopView) => void };

function isGuildAdmissionError(message: string): boolean {
  return message.includes("不在允许的 Discord 服务器中") || message.includes("缺少允许的 Discord 身份组");
}

const VERIFY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function resolveEmbedHostOrigin(): string | null {
  try {
    const url = new URL(document.referrer || new URLSearchParams(location.search).get("hostOrigin") || "");
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

function randomPkceVerifier(): string {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function requestHostOAuthPopup(hostOrigin: string, url: string, state: string, signal: AbortSignal): Promise<boolean> {
  if (window.parent === window) return Promise.resolve(false);
  const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) =>
    word.toString(16).padStart(8, "0"),
  ).join("");
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (opened: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("message", onAck);
      signal.removeEventListener("abort", onAbort);
      resolve(opened);
    };
    const onAbort = (): void => finish(false);
    const onAck = (event: MessageEvent): void => {
      if (event.origin !== hostOrigin || !event.data || typeof event.data !== "object") return;
      const data = event.data as { type?: unknown; requestId?: unknown; ok?: unknown; result?: { opened?: unknown } };
      if (data.type !== "cw:open-oauth-result" || data.requestId !== requestId) return;
      finish(Boolean(data.ok && data.result?.opened));
    };
    const timer = window.setTimeout(() => finish(false), 1500);
    window.addEventListener("message", onAck);
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      window.parent.postMessage({ type: "cw:open-oauth", requestId, url, state }, hostOrigin);
    } catch {
      finish(false);
    }
  });
}

async function tryHostDirectEmbedOAuth({
  controller,
  loginController,
  setLoginFallback,
  setNotice,
  setError,
  onSuccess,
  onFailure,
}: {
  controller: AbortController;
  loginController: MutableRefObject<AbortController | null>;
  setLoginFallback: (url: string | null) => void;
  setNotice: Feedback["setNotice"];
  setError: Feedback["setError"];
  onSuccess: (token: string, notify: boolean) => Promise<void>;
  onFailure: (message: string, hasExplicitInvite?: boolean) => void;
}): Promise<boolean> {
  const hostOrigin = resolveEmbedHostOrigin();
  if (!hostOrigin || window.parent === window || !globalThis.crypto?.subtle) return false;

  const verifier = randomPkceVerifier();
  const codeChallenge = await sha256Base64Url(verifier);
  const { flow, binding } = await api.createAuthFlow("embed", { codeChallenge, hostOrigin });
  if (controller.signal.aborted) return true;

  const embedListener = new AbortController();
  const abortEmbed = (): void => embedListener.abort();
  controller.signal.addEventListener("abort", abortEmbed, { once: true });
  const onResult = (event: MessageEvent): void => {
    if (event.origin !== hostOrigin || embedListener.signal.aborted || controller.signal.aborted) return;
    const data: {
      type?: unknown;
      resultType?: unknown;
      state?: unknown;
      code?: unknown;
      flowId?: unknown;
      error?: unknown;
      inviteUrl?: unknown;
    } = event.data ?? {};
    if (data.type !== "cw:oauth-result" || data.state !== flow.state) return;
    if (data.resultType === "oauth-error" && typeof data.error === "string") {
      controller.abort();
      if (loginController.current === controller) loginController.current = null;
      setLoginFallback(null);
      onFailure(formatUserError(data.error), typeof data.inviteUrl === "string" && data.inviteUrl.length > 0);
      return;
    }
    if (data.resultType !== "oauth-code" || typeof data.code !== "string") return;
    embedListener.abort();
    const code = data.code;
    void api
      .redeemEmbedFlow(flow.id, code, verifier, binding)
      .then((session) => {
        if (controller.signal.aborted) return;
        controller.abort();
        if (loginController.current === controller) loginController.current = null;
        return onSuccess(session.token, true);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(formatUserError(reason));
      });
  };
  window.addEventListener("message", onResult, { signal: embedListener.signal });

  const opened = await requestHostOAuthPopup(hostOrigin, flow.url, flow.state, controller.signal);
  if (controller.signal.aborted) return true;
  if (!opened) {
    embedListener.abort();
    controller.signal.removeEventListener("abort", abortEmbed);
    return false;
  }
  setNotice("请在打开的 Discord 窗口中完成授权，本页会自动登录。");
  return true;
}

function authFlowLaunchPath(flowId: string, binding?: string | null): string {
  const base = `/api/v1/auth/flows/${encodeURIComponent(flowId)}/launch`;
  return binding ? `${base}#binding=${encodeURIComponent(binding)}` : base;
}

async function deriveLaunchVerifyCode(flowId: string, binding: string | null): Promise<string | null> {
  if (!binding || !globalThis.crypto?.subtle) return null;
  try {
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`cw-oauth-code-v1:${flowId}:${binding}`),
    );
    const bytes = new Uint8Array(digest);
    let out = "";
    for (let i = 0; i < 6; i++) out += VERIFY_CODE_ALPHABET[bytes[i]! % VERIFY_CODE_ALPHABET.length];
    return `${out.slice(0, 3)}-${out.slice(3)}`;
  } catch {
    return null;
  }
}

function registerLaunchBindListener(flowId: string, binding: string | null, signal: AbortSignal): void {
  if (!binding) return;
  const onLaunchMessage = (event: MessageEvent): void => {
    if (event.origin !== location.origin || signal.aborted) return;
    if (!event.data || typeof event.data !== "object") return;
    const data = event.data as { type?: unknown; flowId?: unknown };
    if (data.type !== "cw:oauth-launch-ready" || data.flowId !== flowId) return;
    (event.source as WindowProxy | null)?.postMessage(
      { type: "cw:oauth-launch-bind", flowId, binding },
      location.origin,
    );
  };
  window.addEventListener("message", onLaunchMessage, { signal });
}

function waitForDevicePoll(signal: AbortSignal, delay: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let timer: number | undefined;
    const finish = (): void => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const onVisibility = (): void => {
      clearTimeout(timer);
      if (!document.hidden) finish();
    };
    document.addEventListener("visibilitychange", onVisibility);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
    else if (!document.hidden) timer = window.setTimeout(finish, delay);
  });
}

async function pollDeviceFlow(
  id: string,
  deviceCode: string,
  binding: string | null,
  signal: AbortSignal,
  startedAt: number,
  deadline: number,
  previous: Promise<void> | null,
  onAuthorized: (token: string) => Promise<void>,
  onError: (message: string) => void,
): Promise<void> {
  await previous;
  while (!signal.aborted && Date.now() < deadline) {
    await waitForDevicePoll(signal, Date.now() - startedAt < 15_000 ? 3000 : 10_000);
    if (signal.aborted) return;
    if (Date.now() >= deadline) {
      onError("等待登录超时，请重新发起。");
      return;
    }
    const status = await api.authFlowStatus(id, deviceCode, binding);
    if (signal.aborted) return;
    if (status.error) {
      onError(formatUserError(status.error));
      return;
    }
    if (status.status === "authorized") {
      const session = await api.redeemFlow(id, deviceCode, binding);
      if (!signal.aborted) await onAuthorized(session.token);
      return;
    }
    if (status.status === "expired") {
      onError("登录已过期，请重新发起。");
      return;
    }
    if (status.status === "redeemed") {
      onError("登录凭据已被使用，请重新发起。");
      return;
    }
  }
}

async function runDeviceFlowPolling({
  flowId,
  deviceCode,
  binding,
  controller,
  loginController,
  devicePoll,
  setLoginFallback,
  setError,
  onSuccess,
  onFailure,
}: {
  flowId: string;
  deviceCode: string;
  binding: string | null;
  controller: AbortController;
  loginController: MutableRefObject<AbortController | null>;
  devicePoll: MutableRefObject<Promise<void> | null>;
  setLoginFallback: (url: string | null) => void;
  setError: Feedback["setError"];
  onSuccess: (token: string, notify: boolean) => Promise<void>;
  onFailure: (message: string, hasExplicitInvite?: boolean) => void;
}): Promise<void> {
  const startedAt = Date.now();
  const deadline = startedAt + 10 * 60 * 1000;
  const timeout = setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort();
      setError("等待登录超时，请重新发起。");
    }
  }, deadline - Date.now());
  const clearDeadline = (): void => clearTimeout(timeout);
  controller.signal.addEventListener("abort", clearDeadline, { once: true });
  const polling = pollDeviceFlow(
    flowId,
    deviceCode,
    binding,
    controller.signal,
    startedAt,
    deadline,
    devicePoll.current,
    (token) => onSuccess(token, true),
    (message) => {
      controller.abort();
      setLoginFallback(null);
      onFailure(message);
    },
  ).catch((reason) => {
    if (!controller.signal.aborted) setError(formatUserError(reason));
  });
  devicePoll.current = polling;
  try {
    await polling;
  } finally {
    clearTimeout(timeout);
    controller.signal.removeEventListener("abort", clearDeadline);
    if (devicePoll.current === polling) devicePoll.current = null;
    if (loginController.current === controller) loginController.current = null;
  }
}

async function executeOAuthFlow({
  mode,
  controller,
  loginController,
  devicePoll,
  setLoginFallback,
  setNotice,
  setError,
  onSuccess,
  onFailure,
}: {
  mode: "browser" | "device";
  controller: AbortController;
  loginController: MutableRefObject<AbortController | null>;
  devicePoll: MutableRefObject<Promise<void> | null>;
  setLoginFallback: (url: string | null) => void;
  setNotice: Feedback["setNotice"];
  setError: Feedback["setError"];
  onSuccess: (token: string, notify: boolean) => Promise<void>;
  onFailure: (message: string, hasExplicitInvite?: boolean) => void;
}): Promise<void> {
  if (mode === "browser") {
    const { flow } = await api.createAuthFlow("browser");
    if (controller.signal.aborted) return;
    const browserListener = new AbortController();
    const abortBrowserListener = (): void => browserListener.abort();
    controller.signal.addEventListener("abort", abortBrowserListener, { once: true });
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== location.origin || browserListener.signal.aborted || controller.signal.aborted) return;
      const data: { type?: unknown; state?: unknown; token?: unknown; error?: unknown; inviteUrl?: unknown } =
        event.data ?? {};
      if (data.state !== flow.state) return;
      if (data.type === "oauth-error" && typeof data.error === "string") {
        controller.abort();
        if (loginController.current === controller) loginController.current = null;
        setLoginFallback(null);
        onFailure(formatUserError(data.error), typeof data.inviteUrl === "string" && data.inviteUrl.length > 0);
        return;
      }
      if (data.type !== "oauth-success" || typeof data.token !== "string") return;
      controller.abort();
      if (loginController.current === controller) loginController.current = null;
      void onSuccess(data.token, false);
    };
    window.addEventListener("message", onMessage, { signal: browserListener.signal });
    const popup = window.open(flow.url, "cw-discord-login", "width=520,height=720");
    if (popup) return;
    browserListener.abort();
    controller.signal.removeEventListener("abort", abortBrowserListener);

    const { flow: deviceFlow, binding: deviceBinding } = await api.createAuthFlow("device");
    if (controller.signal.aborted || !deviceFlow.deviceCode) return;
    registerLaunchBindListener(deviceFlow.id, deviceBinding, controller.signal);
    const verifyCode = await deriveLaunchVerifyCode(deviceFlow.id, deviceBinding);
    setLoginFallback(authFlowLaunchPath(deviceFlow.id, deviceBinding));
    setNotice(
      verifyCode
        ? `请在打开的新页面核对确认码 ${verifyCode} 并完成 Discord 登录，本页会自动继续。`
        : "请在打开的新页面完成 Discord 登录，本页会自动继续。",
    );
    await runDeviceFlowPolling({
      flowId: deviceFlow.id,
      deviceCode: deviceFlow.deviceCode,
      binding: deviceBinding,
      controller,
      loginController,
      devicePoll,
      setLoginFallback,
      setError,
      onSuccess,
      onFailure,
    });
    return;
  }

  const directStarted = await tryHostDirectEmbedOAuth({
    controller,
    loginController,
    setLoginFallback,
    setNotice,
    setError,
    onSuccess,
    onFailure,
  });
  if (directStarted) return;

  const popup = window.open("", "cw-discord-login", "width=520,height=720");
  let created: { flow: Awaited<ReturnType<typeof api.createAuthFlow>>["flow"]; binding: string | null };
  try {
    created = await api.createAuthFlow("device");
  } catch (error) {
    try {
      popup?.close();
    } catch {}
    throw error;
  }
  const { flow, binding } = created;
  if (controller.signal.aborted || !flow.deviceCode) {
    try {
      popup?.close();
    } catch {}
    return;
  }
  registerLaunchBindListener(flow.id, binding, controller.signal);
  const launchUrl = authFlowLaunchPath(flow.id, binding);
  const verifyCode = await deriveLaunchVerifyCode(flow.id, binding);
  let opened = false;
  if (popup && !popup.closed) {
    try {
      popup.location.replace(launchUrl);
      opened = true;
    } catch {
      opened = false;
    }
  }
  if (opened) {
    setNotice(
      verifyCode
        ? `请在打开的新页面完成 Discord 登录（如需核对确认码，请确认显示为 ${verifyCode}），本页会自动继续。`
        : "请在打开的新页面完成 Discord 登录，本页会自动继续。",
    );
  } else {
    setLoginFallback(launchUrl);
    setNotice(
      verifyCode
        ? `请点击下方链接打开登录页，核对确认码 ${verifyCode} 后完成 Discord 登录，本页会自动继续。`
        : "请在打开的新页面完成 Discord 登录，本页会自动继续。",
    );
  }
  await runDeviceFlowPolling({
    flowId: flow.id,
    deviceCode: flow.deviceCode,
    binding,
    controller,
    loginController,
    devicePoll,
    setLoginFallback,
    setError,
    onSuccess,
    onFailure,
  });
}

export function useWorkshopSession({ embedded, setError, setNotice, setView }: WorkshopSessionOptions) {
  const [account, setAccount] = useState<MeResponse | null>(null);
  const [policyDialogOpen, setPolicyDialogOpen] = useState(false);
  const [authInviteHint, setAuthInviteHint] = useState(false);
  const [loginFallback, setLoginFallback] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState(false);
  const loginController = useRef<AbortController | null>(null);
  const devicePoll = useRef<Promise<void> | null>(null);
  const promptedGeneration = useRef<number>(-1);

  useEffect(() => () => loginController.current?.abort(), []);

  const me = account && (account.policy.accepted || account.user.banned) ? account.user : null;
  const canAuthor = Boolean(account?.policy.accepted && account.canAuthor && !account.user.banned);
  const pendingPolicyUser = account && !account.user.banned && !account.policy.accepted ? account.user : null;
  const policyState: UserPolicyState | null = account?.policy ?? null;

  async function refreshMe(forceOpenPolicy = false): Promise<void> {
    if (!api.hasSession()) {
      setAccount(null);
      return;
    }
    const generation = getSessionGeneration();
    setSessionError(false);
    try {
      const value = await api.me();
      if (generation !== getSessionGeneration()) return;
      setAccount(value);
      if (
        !value.user.banned &&
        !value.policy.accepted &&
        (forceOpenPolicy || promptedGeneration.current !== generation)
      ) {
        promptedGeneration.current = generation;
        setPolicyDialogOpen(true);
      }
    } catch (reason) {
      if (generation !== getSessionGeneration()) return;
      if (reason instanceof ApiError && reason.status === 401) {
        setSessionToken(null);
        setAccount(null);
      } else {
        setSessionError(true);
      }
    }
  }

  function login(): void {
    if (pendingPolicyUser) {
      setPolicyDialogOpen(true);
      return;
    }
    loginController.current?.abort();
    const controller = new AbortController();
    loginController.current = controller;
    setError(null);
    setAuthInviteHint(false);
    setLoginFallback(null);
    void executeOAuthFlow({
      mode: embedded ? "device" : "browser",
      controller,
      loginController,
      devicePoll,
      setLoginFallback,
      setNotice,
      setError,
      onSuccess: async (token, notify) => {
        setSessionToken(token);
        setLoginFallback(null);
        setAuthInviteHint(false);
        if (notify) setNotice("登录成功。");
        await refreshMe(true);
      },
      onFailure: (message, hasExplicitInvite = false) => {
        setError(message);
        setAuthInviteHint(hasExplicitInvite || isGuildAdmissionError(message));
      },
    }).catch((reason) => {
      if (!controller.signal.aborted) setError(formatUserError(reason));
    });
  }

  function completePolicy(nextPolicy: UserPolicyState): void {
    setAccount((current) => (current ? { ...current, policy: nextPolicy } : current));
    setPolicyDialogOpen(false);
    setNotice("已完成工坊使用政策确认，现在可以正常使用全部功能。");
  }

  function logout(): void {
    loginController.current?.abort();
    setLoginFallback(null);
    setAuthInviteHint(false);
    setPolicyDialogOpen(false);
    const generation = getSessionGeneration();
    setError(null);
    void api
      .logout()
      .then(() => {
        if (generation !== getSessionGeneration() && api.hasSession()) return;
        setAccount(null);
        setSessionError(false);
        setView("browse");
      })
      .catch(() => {
        if (generation === getSessionGeneration()) {
          setError("退出登录失败，请检查网络后再次点击退出登录。");
        }
      });
  }

  return {
    me,
    canAuthor,
    pendingPolicyUser,
    policyState,
    policyDialogOpen,
    setPolicyDialogOpen,
    completePolicy,
    authInviteHint,
    clearAuthInviteHint: () => setAuthInviteHint(false),
    logout,
    login,
    loginFallback,
    refreshMe,
    sessionError,
  };
}
