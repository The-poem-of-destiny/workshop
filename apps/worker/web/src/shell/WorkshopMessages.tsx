import { Megaphone, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MeResponse, SiteSettings } from "../api";
import { parseSiteContent } from "../lib/siteContent";
import type { useWorkshopNavigation } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand for restricted WebViews.
    }
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export function WorkshopMessages({
  authorFeedbackHost,
  site: home,
  view,
  error,
  errorDetail,
  setError,
  authInviteHint,
  clearAuthInviteHint,
  pendingPolicyUser,
  onOpenPolicy,
  sessionError,
  retrySession,
  loginFallback,
  onOpenLoginFallback,
  notice,
  setNotice,
}: {
  authorFeedbackHost: HTMLDivElement | null;
  site: SiteSettings | null;
  view: ReturnType<typeof useWorkshopNavigation>["view"];
  error: string | null;
  errorDetail?: string | null;
  setError: (message: string | null) => void;
  authInviteHint?: boolean;
  clearAuthInviteHint?: () => void;
  pendingPolicyUser?: MeResponse["user"] | null;
  onOpenPolicy?: () => void;
  sessionError: boolean;
  retrySession: () => void;
  loginFallback: ReturnType<typeof useWorkshopSession>["loginFallback"];
  onOpenLoginFallback?: (url: string) => Promise<boolean>;
  notice: string | null;
  setNotice: (message: string | null) => void;
}) {
  const { communityInviteUrl, announcement } = parseSiteContent(home);
  const [copiedLoginFallback, setCopiedLoginFallback] = useState(false);
  const copyResetTimer = useRef<number | null>(null);
  useEffect(() => {
    void loginFallback;
    setCopiedLoginFallback(false);
    if (copyResetTimer.current !== null) {
      window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = null;
    }
  }, [loginFallback]);
  useEffect(
    () => () => {
      if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
    },
    [],
  );
  const hasFloating = Boolean(error || sessionError || loginFallback || notice);
  // Keep author feedback in the open dialog's reading and tab order.
  // The callback ref resets on close; session-level messages remain global.
  const authorTarget = view === "projects" && !sessionError && !loginFallback ? authorFeedbackHost : null;
  const portalTarget = authorTarget ?? (typeof document !== "undefined" ? document.body : null);

  return (
    <div className="workshop-messages">
      {announcement && view === "browse" ? (
        <section className="site-announcement" aria-label="站点公告">
          <Megaphone aria-hidden="true" />
          <span>{announcement}</span>
        </section>
      ) : null}
      {pendingPolicyUser ? (
        <div className="notice policy-guest-banner" role="status">
          <span className="policy-guest-banner-text">
            <ShieldAlert aria-hidden="true" />
            <span>
              当前以游客身份只读浏览（账号：{pendingPolicyUser.globalName || pendingPolicyUser.username}
              ）。完成使用政策确认与 3 道简短问答后即可点赞、订阅、安装与投稿。
            </span>
          </span>
          {onOpenPolicy ? (
            <button type="button" className="policy-guest-banner-btn" onClick={onOpenPolicy}>
              立即完成确认
            </button>
          ) : null}
        </div>
      ) : null}
      {portalTarget && hasFloating
        ? createPortal(
            <div className="workshop-alert-layer" aria-live="polite" data-workshop-floating-layer="">
              {error ? (
                <div className="error" role="alert">
                  <div className="error-main">
                    <span>{error}</span>
                    {errorDetail ? (
                      <details>
                        <summary>错误详情</summary>
                        <code>{errorDetail}</code>
                      </details>
                    ) : null}
                    {authInviteHint ? (
                      <a
                        className="error-invite-link"
                        href={communityInviteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        尚未加入社区服务器？前往 Discord 社区服务器 →
                      </a>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      clearAuthInviteHint?.();
                    }}
                    aria-label="关闭提示"
                  >
                    ×
                  </button>
                </div>
              ) : null}
              {sessionError ? (
                <p className="error" role="alert">
                  无法恢复登录状态，请检查网络后重试。
                  <button type="button" onClick={retrySession}>
                    重试
                  </button>
                </p>
              ) : null}
              {loginFallback ? (
                <div className="notice flex-wrap">
                  <a
                    href={loginFallback}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={
                      onOpenLoginFallback
                        ? (event) => {
                            event.preventDefault();
                            void onOpenLoginFallback(loginFallback)
                              .catch(() => false)
                              .then((opened) => {
                                if (!opened) window.open(loginFallback, "_blank");
                              });
                          }
                        : undefined
                    }
                  >
                    打开 Discord 登录页
                  </a>
                  <button
                    type="button"
                    className="flex-none cursor-pointer rounded-[6px] border border-[rgba(200,174,130,0.45)] bg-[rgba(200,174,130,0.16)] px-2.5 py-1 text-[length:var(--fs-compact)] text-[var(--text)] hover:bg-[rgba(200,174,130,0.28)]"
                    onClick={() => {
                      void copyTextToClipboard(loginFallback).then((copied) => {
                        if (!copied) {
                          setNotice("自动复制失败，请长按或右键「打开 Discord 登录页」手动复制链接。");
                          return;
                        }
                        setCopiedLoginFallback(true);
                        if (copyResetTimer.current !== null) window.clearTimeout(copyResetTimer.current);
                        copyResetTimer.current = window.setTimeout(() => {
                          copyResetTimer.current = null;
                          setCopiedLoginFallback(false);
                        }, 2000);
                      });
                    }}
                  >
                    {copiedLoginFallback ? "已复制" : "复制链接"}
                  </button>
                </div>
              ) : null}
              {notice ? (
                <div className="toast" role="status" aria-live="polite">
                  <span>{notice}</span>
                  <button type="button" aria-label="关闭通知" onClick={() => setNotice(null)}>
                    <X aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>,
            portalTarget,
          )
        : null}
    </div>
  );
}
