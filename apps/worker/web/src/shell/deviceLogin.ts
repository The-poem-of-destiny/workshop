import { ApiError, api } from "../api";

// sessionStorage is partitioned by site and top-level tab, but sibling frames can share it.
// Use the browser-supplied referrer origin only; never trust a host-supplied query string.
function recordKey(): string {
  let parentOrigin = "";
  try {
    parentOrigin = new URL(document.referrer).origin;
  } catch {
    /* no referrer policy */
  }
  return "cw_pending_device_login_v1:" + parentOrigin;
}
const EXPIRED = "本次登录已过期，请重新点击登录。";
const NO_RECEIPT = "Discord 已授权，但这个页面没有收到登录结果。请重新点击登录。";
const REQUEST_TIMEOUT = 30_000;
const NETWORK_TIMEOUT = "连接服务器超时，请检查网络后重新登录。";

type Handoff = { id: string; deviceCode: string; binding: string | null; redeeming?: true };

function peek(): Handoff | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(recordKey()) ?? "null");
    if (
      data &&
      typeof data.id === "string" &&
      typeof data.deviceCode === "string" &&
      (typeof data.binding === "string" || data.binding === null) &&
      (data.redeeming === true || data.redeeming === undefined)
    ) {
      return data;
    }
    if (data) sessionStorage.removeItem(recordKey());
  } catch {
    /* optional; not all embed contexts can write to storage */
  }
  return null;
}

function write(value: Handoff): boolean {
  try {
    const serialized = JSON.stringify(value);
    sessionStorage.setItem(recordKey(), serialized);
    return sessionStorage.getItem(recordKey()) === serialized;
  } catch {
    return false;
  }
}

export type DeviceLogin = { flow: Handoff; saved: boolean };

export function resumeDeviceLogin(): DeviceLogin | null {
  const flow = peek();
  return flow ? { flow, saved: true } : null;
}

export function beginDeviceLogin(flow: Handoff, embedded: boolean): DeviceLogin {
  return { flow, saved: embedded && write(flow) };
}

export function forgetDeviceLogin(login: DeviceLogin | null): void {
  if (login?.saved && peek()?.id === login.flow.id) {
    try {
      sessionStorage.removeItem(recordKey());
    } catch {
      /* best effort */
    }
  }
}

function waitForForeground(signal: AbortSignal, delay: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: number | undefined;
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("focus", foreground);
      window.removeEventListener("pageshow", foreground);
      document.removeEventListener("visibilitychange", foreground);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    function foreground() {
      if (!document.hidden) finish();
      else clearTimeout(timer);
    }
    window.addEventListener("focus", foreground);
    window.addEventListener("pageshow", foreground);
    document.addEventListener("visibilitychange", foreground);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
    else if (!document.hidden) timer = window.setTimeout(finish, delay);
  });
}

function retryableFlowError(error: unknown, redeeming?: boolean): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof ApiError &&
      (error.status >= 500 || error.status === 429 || Boolean(redeeming && error.status === 409)))
  );
}

/** Poll only in the foreground. A lost redemption response is not permission to redeem a second time. */
export async function finishDeviceLogin(
  login: DeviceLogin,
  controller: AbortController,
  accept: (token: string) => Promise<void>,
): Promise<void> {
  const { flow, saved } = login;
  const { signal } = controller;
  const current = () => !signal.aborted && (!saved || peek()?.id === flow.id);
  // Only server status decides expiry. Local elapsed time controls polling and transport.
  const fastPollUntil = performance.now() + 15_000;
  let timedOut = false;
  let delay = 0;
  let sent = false;
  let receiptWaitStarted: number | undefined;
  let failureStarted: number | undefined;
  while (current() && !api.hasSession()) {
    await waitForForeground(signal, delay);
    if (!current() || document.hidden || api.hasSession()) continue;
    delay = performance.now() < fastPollUntil ? 3000 : 10_000;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT);
    try {
      const status = await api.authFlowStatus(flow.id, flow.deviceCode, flow.binding, signal);
      if (!current() || api.hasSession()) break;
      if (status.error) throw new Error(status.error);
      if (status.status === "expired") throw new Error(EXPIRED);
      if (status.status === "pending") {
        failureStarted = undefined;
        continue;
      }
      const exchange = async (): Promise<boolean> => {
        if (!current() || api.hasSession()) return true;
        if (status.status === "redeemed" || flow.redeeming || (saved && peek()?.redeeming)) {
          // With the per-flow lock, any live writer has already finished. On older hosts
          // let a different iframe finish rather than clearing its pending receipt.
          if (!navigator.locks && saved && !sent) {
            if (status.status !== "redeemed") return false;
            receiptWaitStarted ??= performance.now();
            if (performance.now() - receiptWaitStarted < REQUEST_TIMEOUT) return false;
          }
          throw new Error(NO_RECEIPT);
        }
        flow.redeeming = true;
        if (saved && !write(flow)) throw new Error("无法保存本次登录进度，请重新登录。");
        sent = true;
        const result = await api.redeemFlow(flow.id, flow.deviceCode, flow.binding, signal);
        if (current() && !api.hasSession()) {
          clearTimeout(timeout);
          await accept(result.token);
        }
        return true;
      };
      const completed = navigator.locks
        ? await navigator.locks.request("cw-device-redeem:" + flow.id, { signal }, exchange)
        : await exchange();
      if (completed) return;
      failureStarted = undefined;
    } catch (error) {
      if (signal.aborted) break;
      // Retry only transient transport failures or a disputed redemption; never resend redemption.
      if (!retryableFlowError(error, flow.redeeming)) throw error;
      failureStarted ??= performance.now();
      if (performance.now() - failureStarted >= REQUEST_TIMEOUT) {
        throw new Error(flow.redeeming ? NO_RECEIPT : NETWORK_TIMEOUT);
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  if (timedOut) throw new Error(flow.redeeming ? NO_RECEIPT : NETWORK_TIMEOUT);
}
