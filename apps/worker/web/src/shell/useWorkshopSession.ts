import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  api,
  formatUserErrorDetail,
  getSessionGeneration,
  type MeResponse,
  setSessionToken,
  subscribeSessionChange,
  type UserFacingError,
  type UserPolicyState,
  withErrorPrefix,
} from "../api";
import { useSessionRequestGuard } from "../hooks/useSessionRequestGuard";
import { type ExternalUrlOpenResult, openDeviceLoginUrl } from "../lib/install-bridge";
import {
  beginDeviceLogin,
  type DeviceLogin,
  finishDeviceLogin,
  forgetDeviceLogin,
  resumeDeviceLogin,
} from "./deviceLogin";

type Feedback = { setNotice: (message: string) => string; dismissToast: (id: string) => void };
type WorkshopSessionOptions = Feedback & {
  embedded: boolean;
  resetAuthView: () => void;
  openExternalUrl?: (url: string) => Promise<ExternalUrlOpenResult>;
};

const STORAGE_ERROR = "浏览器无法保存登录状态。请允许工坊使用网站存储后重新登录。";

function isGuildAdmissionError(message: string): boolean {
  return message.includes("不在允许的 Discord 服务器中") || message.includes("缺少允许的 Discord 身份组");
}

type LoginAttempt = { controller: AbortController; device?: DeviceLogin | null; progress?: string };

async function openLoginWindow(
  signal: AbortSignal,
  accept: (token: string) => void,
  fail: (message: string, invite: boolean) => void,
) {
  const { flow } = await api.createAuthFlow("browser");
  if (signal.aborted || api.hasSession()) return true;
  function receive(event: MessageEvent) {
    const data = event.data;
    if (event.origin !== location.origin || data?.state !== flow.state) return;
    if (data.type === "oauth-error" && typeof data.error === "string") {
      window.removeEventListener("message", receive);
      fail(data.error, typeof data.inviteUrl === "string" && !!data.inviteUrl);
    } else if (data.type === "oauth-success" && typeof data.token === "string") {
      window.removeEventListener("message", receive);
      accept(data.token);
    }
  }
  window.addEventListener("message", receive, { signal });
  if (window.open(flow.url, "cw-discord-login", "width=520,height=720")) return true;
  window.removeEventListener("message", receive);
  return false;
}

async function openDeviceLogin(signal: AbortSignal, embedded: boolean) {
  const { flow, binding } = await api.createAuthFlow("device");
  if (signal.aborted || api.hasSession()) return;
  if (!flow.deviceCode) throw new Error("未收到登录凭据，请重新登录。");
  const device = beginDeviceLogin(
    { id: flow.id, deviceCode: flow.deviceCode, binding, expiresAt: Date.parse(flow.expiresAt) },
    embedded,
  );
  return { device, flow };
}

export function useWorkshopSession({
  embedded,
  setNotice,
  dismissToast,
  resetAuthView,
  openExternalUrl,
}: WorkshopSessionOptions) {
  const [verified, setAccount] = useState<
    (MeResponse & { generation: number; matches: () => boolean; policyReceipt?: symbol }) | null
  >(null);
  const account = verified?.generation === getSessionGeneration() ? verified : null;
  const [policyDialogOpen, setPolicyDialogOpen] = useState(false);
  const [authInviteHint, setAuthInviteHint] = useState(false);
  const [loginFallback, setLoginFallback] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<UserFacingError | null>(null);
  const [loginError, setLoginError] = useState<UserFacingError | null>(null);
  const loginAttempt = useRef<LoginAttempt | null>(null);
  const logoutController = useRef<AbortController | null>(null);
  const promptedGeneration = useRef<number>(-1);
  const internalSessionChange = useRef(false);
  const accountRequest = useSessionRequestGuard();

  const identity =
    account && (account.policy.accepted || account.user.banned)
      ? { user: account.user, current: account.matches, generation: account.generation }
      : null;
  const canAuthor = Boolean(account?.policy.accepted && account.canAuthor && !account.user.banned);
  const pendingPolicyUser = account && !account.user.banned && !account.policy.accepted ? account.user : null;
  const policyState: UserPolicyState | null = account?.policy ?? null;

  // Only a missing or conclusively expired startup session may resume a pending device login.
  async function refreshMe(attempt?: { signal: AbortSignal; notify: boolean; token: string }): Promise<boolean> {
    const request = accountRequest.begin();
    const check = api.checkSession(attempt?.token, attempt?.signal);
    if (!check) {
      if (attempt) setLoginError({ message: STORAGE_ERROR, detail: null });
      setAccount(null);
      return !attempt;
    }
    const { generation, matches } = check;
    function stillCurrent(): boolean {
      if (!request.isCurrent() || attempt?.signal.aborted) return false;
      if (matches()) return true;
      setAccount(null);
      setSessionError({ message: "登录状态已变化，请重新确认。", detail: null });
      return false;
    }
    setSessionError(null);
    try {
      const value = await check.response;
      if (!stillCurrent()) return false;
      setLoginError(null);
      setAccount((previous) => {
        const same = previous?.generation === generation && previous.user.id === value.user.id;
        return {
          ...value,
          generation,
          matches: same ? previous.matches : matches,
          policyReceipt: same && value.policy.accepted && !value.user.banned ? previous.policyReceipt : undefined,
        };
      });
      if (!value.user.banned && !value.policy.accepted && (attempt || promptedGeneration.current !== generation)) {
        promptedGeneration.current = generation;
        setPolicyDialogOpen(true);
      } else if (attempt?.notify && !value.user.banned && value.policy.accepted) {
        setNotice("登录成功。");
      }
    } catch (reason) {
      if (!stillCurrent()) return false;
      const result = check.revokeIfConfirmed(reason);
      if (!result) {
        setSessionError(withErrorPrefix("无法恢复登录状态：", reason));
      } else if (result !== "superseded") {
        setAccount(null);
        if (result === "storage-unverified") setSessionError({ message: STORAGE_ERROR, detail: null });
        else if (attempt) setLoginError(formatUserErrorDetail(reason));
        return result === "cleared";
      }
    }
    return false;
  }

  const onSessionChange = useEffectEvent((external: boolean) => {
    if (internalSessionChange.current) return;
    if (external) logoutController.current?.abort();
    stopLogin(external && embedded);
    setLoginError(null);
    setAuthInviteHint(false);
    setAccount(null);
    setPolicyDialogOpen(false);
    setSessionError(null);
    if (api.hasSession()) {
      void refreshMe();
    } else {
      resetAuthView();
    }
  });

  function startLogin(resumed?: DeviceLogin | null): void {
    if (pendingPolicyUser) {
      setPolicyDialogOpen(true);
      return;
    }
    if (api.hasSession()) {
      void refreshMe();
      return;
    }
    const previous = loginAttempt.current;
    if (previous && (embedded || previous.device)) return;
    previous?.controller.abort();
    const controller = new AbortController();
    const attempt: LoginAttempt = { controller, device: resumed };
    loginAttempt.current = attempt;
    const { signal } = controller;
    setLoginError(null);
    setSessionError(null);
    setAuthInviteHint(false);
    setLoginFallback(null);

    async function accept(token: string, notify: boolean) {
      if (controller.signal.aborted || api.hasSession()) return;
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
        setLoginError({ message: STORAGE_ERROR, detail: null });
        return;
      }
      await refreshMe({ signal: controller.signal, notify, token });
    }
    function fail(reason: unknown, invite = false) {
      if (loginAttempt.current !== attempt) return;
      const error = formatUserErrorDetail(reason);
      setLoginError(error);
      setAuthInviteHint(invite || isGuildAdmissionError(error.message));
    }
    function finish() {
      if (loginAttempt.current === attempt) stopLogin();
    }
    async function begin() {
      if (
        !embedded &&
        (await openLoginWindow(
          signal,
          (token) => void accept(token, false).finally(finish),
          (message, invite) => {
            fail(message, invite);
            finish();
          },
        ))
      )
        return;
      if (signal.aborted) return;
      if (attempt.device) {
        setLoginFallback("");
        attempt.progress = setNotice("正在接续上一次 Discord 登录。");
      } else {
        const started = await openDeviceLogin(signal, embedded);
        if (!started || signal.aborted) return;
        const { device, flow } = started;
        attempt.device = device;
        if (device.flow.id === flow.id) {
          setLoginFallback(flow.url);
          const warn = embedded && !device.saved ? " 当前无法保留登录进度，请勿关闭工坊。" : "";
          attempt.progress = setNotice("请前往 Discord 授权，然后返回此页。" + warn);
          if (embedded) void openDeviceLoginUrl(flow.url, openExternalUrl).catch(() => false);
        } else setLoginFallback("");
      }
      await finishDeviceLogin(attempt.device, controller, (token) => accept(token, true));
      finish();
    }
    void begin().catch((reason) => {
      fail(reason);
      finish();
    });
  }

  const boot = useEffectEvent(async (signal: AbortSignal) => {
    const mayResume = await refreshMe();
    if (signal.aborted || !embedded) return;
    if (api.hasSession()) {
      forgetDeviceLogin(resumeDeviceLogin());
      return;
    }
    if (!mayResume) return;
    const pending = resumeDeviceLogin((message) => setLoginError({ message, detail: null }));
    if (pending) startLogin(pending);
  });

  useEffect(() => {
    const controller = new AbortController();
    const unsubscribe = subscribeSessionChange((source) => {
      // A different document's session decision supersedes startup recovery. A local
      // 401, on the other hand, can still fall back to this tab's pending device flow.
      if (source === "storage") controller.abort();
      onSessionChange(source === "storage");
    });
    void boot(controller.signal);
    return () => {
      controller.abort();
      unsubscribe();
      loginAttempt.current?.controller.abort();
      loginAttempt.current = null; // detach without discarding the device receipt
      logoutController.current?.abort();
    };
  }, []);

  function stopLogin(external = false) {
    const attempt = loginAttempt.current;
    loginAttempt.current = null;
    attempt?.controller.abort();
    if (attempt?.progress) dismissToast(attempt.progress);
    setLoginFallback(null);
    forgetDeviceLogin(attempt?.device ?? (external ? resumeDeviceLogin() : null));
  }

  function cancelLogin(): void {
    stopLogin();
    setLoginError(null);
  }

  function completePolicy(nextPolicy: UserPolicyState) {
    if (
      !pendingPolicyUser ||
      !account?.matches() ||
      !nextPolicy.accepted ||
      nextPolicy.acceptedVersion !== account.policy.currentVersion
    )
      return false;
    accountRequest.invalidate();
    const policyReceipt = Symbol();
    setAccount((current) =>
      current && current.matches === account.matches ? { ...current, policy: nextPolicy, policyReceipt } : current,
    );
    setPolicyDialogOpen(false);
    setNotice("已完成工坊使用政策确认，现在可以正常使用全部功能。");
    return true;
  }

  async function logout(): Promise<boolean> {
    if (!account?.matches()) {
      setLoginError({ message: "登录状态已变化，请重新确认。", detail: null });
      return false;
    }
    cancelLogin();
    setAuthInviteHint(false);
    setPolicyDialogOpen(false);
    const generation = getSessionGeneration();
    const controller = new AbortController();
    logoutController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const result = await api.logout(controller.signal);
      if (result === "superseded") return false;
      if (controller.signal.aborted || (generation !== getSessionGeneration() && api.hasSession())) return false;
      setAccount(null);
      setSessionError(null);
      if (result === "storage-unverified") {
        setNotice("原会话已注销，无法确认本机登录信息是否已清除。请检查浏览器的网站存储权限。");
      }
      return true;
    } catch (reason) {
      if (generation === getSessionGeneration()) {
        setLoginError(
          controller.signal.aborted
            ? { message: "退出登录超时，暂时无法确认是否已退出。请先复制未保存的内容。", detail: null }
            : withErrorPrefix("退出登录失败：", reason),
        );
      }
      return false;
    } finally {
      window.clearTimeout(timeout);
      logoutController.current = null;
    }
  }

  return {
    accountIsCurrent: account?.matches,
    identity,
    me: identity?.user ?? null,
    canAuthor,
    unreadNotificationsCount: account?.unreadNotificationsCount ?? 0,
    unreadNotificationsByKind: account?.unreadNotificationsByKind,
    policyReceipt: account?.policyReceipt,
    pendingPolicyUser,
    policyState,
    policyDialogOpen,
    setPolicyDialogOpen,
    completePolicy,
    authInviteHint,
    loginError,
    dismissLoginError: () => {
      setLoginError(null);
      setAuthInviteHint(false);
    },
    logout,
    login: () => startLogin(embedded ? resumeDeviceLogin() : null),
    cancelLogin,
    loginFallback,
    refreshMe,
    sessionError,
  };
}
