import { type MutableRefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ApiError,
  api,
  formatUserError,
  getSessionGeneration,
  type MeResponse,
  setSessionToken,
  subscribeSessionChange,
  type UserPolicyState,
} from "../api";
import { type ExternalUrlOpenResult, openDeviceLoginUrl } from "../lib/install-bridge";
import type { WorkshopView } from "./useWorkshopNavigation";

type Feedback = { setError: (message: string | null) => void; setNotice: (message: string | null) => void };
type WorkshopSessionOptions = Feedback & {
  embedded: boolean;
  setView: (view: WorkshopView) => Promise<boolean>;
  resetAuthView: () => void;
  openExternalUrl?: (url: string) => Promise<ExternalUrlOpenResult>;
};

const STORAGE_ERROR = "浏览器无法保存登录状态。请允许工坊使用网站存储后重新登录。";

function isGuildAdmissionError(message: string): boolean {
  return message.includes("不在允许的 Discord 服务器中") || message.includes("缺少允许的 Discord 身份组");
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
  onSuccess,
  onFailure,
}: {
  flowId: string;
  deviceCode: string;
  binding: string | null;
  controller: AbortController;
  loginController: MutableRefObject<AbortController | null>;
  devicePoll: MutableRefObject<Promise<void> | null>;
  onSuccess: (token: string, notify: boolean) => Promise<void>;
  onFailure: (message: string, hasExplicitInvite?: boolean) => void;
}): Promise<void> {
  const startedAt = Date.now();
  const deadline = startedAt + 3 * 60 * 1000;
  const timeout = setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort();
      onFailure("等待登录超时，请重新发起。");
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
    (token) => {
      clearDeadline();
      return onSuccess(token, true);
    },
    (message) => {
      controller.abort();
      onFailure(message);
    },
  ).catch((reason) => {
    if (!controller.signal.aborted) onFailure(formatUserError(reason));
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
  openExternalUrl,
  setLoginFallback,
  setNotice,
  onSuccess,
  onFailure,
}: {
  mode: "browser" | "device";
  controller: AbortController;
  loginController: MutableRefObject<AbortController | null>;
  devicePoll: MutableRefObject<Promise<void> | null>;
  openExternalUrl?: (url: string) => Promise<ExternalUrlOpenResult>;
  setLoginFallback: (url: string | null) => void;
  setNotice: Feedback["setNotice"];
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
        onFailure(formatUserError(data.error), typeof data.inviteUrl === "string" && data.inviteUrl.length > 0);
        return;
      }
      if (data.type !== "oauth-success" || typeof data.token !== "string") return;
      browserListener.abort();
      void onSuccess(data.token, false).finally(() => {
        if (loginController.current === controller) loginController.current = null;
      });
    };
    window.addEventListener("message", onMessage, { signal: browserListener.signal });
    const popup = window.open(flow.url, "cw-discord-login", "width=520,height=720");
    if (popup) return;
    browserListener.abort();
    controller.signal.removeEventListener("abort", abortBrowserListener);

    const { flow: deviceFlow, binding: deviceBinding } = await api.createAuthFlow("device");
    if (controller.signal.aborted || !deviceFlow.deviceCode) return;
    setLoginFallback(deviceFlow.url);
    setNotice("请点击下方链接前往 Discord 授权登录，本页会自动继续。");
    await runDeviceFlowPolling({
      flowId: deviceFlow.id,
      deviceCode: deviceFlow.deviceCode,
      binding: deviceBinding,
      controller,
      loginController,
      devicePoll,
      onSuccess,
      onFailure,
    });
    return;
  }

  const { flow, binding } = await api.createAuthFlow("device");
  if (controller.signal.aborted || !flow.deviceCode) return;
  setLoginFallback(flow.url);
  const opened = await openDeviceLoginUrl(flow.url, openExternalUrl);
  if (controller.signal.aborted) return;
  if (opened) {
    setNotice("请在打开的 Discord 页面完成授权，本页会自动登录。");
  } else {
    setNotice("请点击下方链接前往 Discord 授权登录，或复制链接到系统浏览器打开。");
  }
  await runDeviceFlowPolling({
    flowId: flow.id,
    deviceCode: flow.deviceCode,
    binding,
    controller,
    loginController,
    devicePoll,
    onSuccess,
    onFailure,
  });
}

export function useWorkshopSession({
  embedded,
  setError,
  setNotice,
  setView,
  resetAuthView,
  openExternalUrl,
}: WorkshopSessionOptions) {
  const [account, setAccount] = useState<MeResponse | null>(null);
  const [policyDialogOpen, setPolicyDialogOpen] = useState(false);
  const [authInviteHint, setAuthInviteHint] = useState(false);
  const [loginFallback, setLoginFallback] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState(false);
  const loginController = useRef<AbortController | null>(null);
  const devicePoll = useRef<Promise<void> | null>(null);
  const promptedGeneration = useRef<number>(-1);
  const internalSessionChange = useRef(false);

  useEffect(() => () => loginController.current?.abort(), []);

  const me = account && (account.policy.accepted || account.user.banned) ? account.user : null;
  const canAuthor = Boolean(account?.policy.accepted && account.canAuthor && !account.user.banned);
  const pendingPolicyUser = account && !account.user.banned && !account.policy.accepted ? account.user : null;
  const policyState: UserPolicyState | null = account?.policy ?? null;

  async function refreshMe(attempt?: { signal: AbortSignal; notify: boolean; token: string }): Promise<void> {
    if (!api.hasSession(attempt?.token)) {
      if (attempt) setError(STORAGE_ERROR);
      setAccount(null);
      return;
    }
    const generation = getSessionGeneration();
    function stillCurrent(): boolean {
      if (attempt?.signal.aborted || generation !== getSessionGeneration()) return false;
      // Clearing site data outside the app does not advance the in-memory generation.
      if (attempt && !api.hasSession(attempt.token)) {
        setAccount(null);
        setError("登录状态已变化，请重新登录。");
        return false;
      }
      return true;
    }
    setSessionError(false);
    try {
      const value = await api.me(attempt?.signal);
      if (!stillCurrent()) return;
      setAccount(value);
      if (!value.user.banned && !value.policy.accepted && (attempt || promptedGeneration.current !== generation)) {
        promptedGeneration.current = generation;
        setPolicyDialogOpen(true);
      } else if (attempt?.notify && !value.user.banned && value.policy.accepted) {
        setNotice("登录成功。");
      }
    } catch (reason) {
      if (!stillCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) {
        setSessionToken(null);
        setAccount(null);
        if (attempt) setError(formatUserError(reason));
      } else {
        setSessionError(true);
      }
    }
  }

  const onSessionChange = useEffectEvent(() => {
    if (internalSessionChange.current) return;
    const activeLogin = loginController.current;
    if (activeLogin) {
      loginController.current = null;
      activeLogin.abort();
      setNotice(null);
      setError(null);
    }
    setLoginFallback(null);
    setAuthInviteHint(false);
    setAccount(null);
    setPolicyDialogOpen(false);
    setSessionError(false);
    if (api.hasSession()) {
      void refreshMe();
    } else {
      resetAuthView();
    }
  });

  useEffect(() => subscribeSessionChange(() => onSessionChange()), []);

  function login(): void {
    if (pendingPolicyUser) {
      setPolicyDialogOpen(true);
      return;
    }
    loginController.current?.abort();
    const controller = new AbortController();
    loginController.current = controller;
    setError(null);
    setNotice(null);
    setSessionError(false);
    setAuthInviteHint(false);
    setLoginFallback(null);
    void executeOAuthFlow({
      mode: embedded ? "device" : "browser",
      controller,
      loginController,
      devicePoll,
      openExternalUrl,
      setLoginFallback,
      setNotice,
      onSuccess: async (token, notify) => {
        setNotice(null);
        setLoginFallback(null);
        setAuthInviteHint(false);
        internalSessionChange.current = true;
        let stored = false;
        try {
          stored = Boolean(token) && setSessionToken(token);
        } finally {
          internalSessionChange.current = false;
        }
        if (!stored) {
          setError(STORAGE_ERROR);
          return;
        }
        await refreshMe({ signal: controller.signal, notify, token });
      },
      onFailure: (message, hasExplicitInvite = false) => {
        setLoginFallback(null);
        setNotice(null);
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
    setNotice(null);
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
        void setView("browse");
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
    unreadNotificationsCount: account?.unreadNotificationsCount ?? 0,
    unreadNotificationsByKind: account?.unreadNotificationsByKind,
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
