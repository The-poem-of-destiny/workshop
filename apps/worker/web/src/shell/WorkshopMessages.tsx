import { Megaphone, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MeResponse, SiteSettings } from "../api";
import type { ExternalUrlOpenResult } from "../lib/install-bridge";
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
  onOpenLoginFallback?: (url: string) => Promise<ExternalUrlOpenResult>;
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
  const portalTarget = typeof document !== "undefined" ? document.body : null;

  return (
    <div>
      {announcement && view === "browse" ? (
        <section
          className="mb-3 flex items-center gap-2.25 rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-2.25 text-sm text-accent-strong"
          aria-label="站点公告"
        >
          <Megaphone className="size-4 flex-none" aria-hidden="true" />
          <span>{announcement}</span>
        </section>
      ) : null}
      {pendingPolicyUser ? (
        <div
          className="mb-3 flex items-center justify-between gap-2.5 rounded-lg border border-accent/25 bg-accent/9 px-3 py-2.25 text-sm text-[#ddcfb9]"
          role="status"
        >
          <span className="flex items-center gap-2">
            <ShieldAlert className="size-4 flex-none" aria-hidden="true" />
            <span>
              当前以游客身份只读浏览（账号：{pendingPolicyUser.globalName || pendingPolicyUser.username}
              ）。完成使用政策确认与 3 道简短问答后即可点赞、订阅、安装与投稿。
            </span>
          </span>
          {onOpenPolicy ? (
            <button
              type="button"
              className="flex-none rounded-md border border-accent/45 bg-accent/18 px-3 py-1.25 text-compact font-semibold text-ink hover:bg-accent/28"
              onClick={onOpenPolicy}
            >
              立即完成确认
            </button>
          ) : null}
        </div>
      ) : null}
      {portalTarget && hasFloating
        ? createPortal(
            <div
              className="pointer-events-none fixed bottom-[calc(20px_+_env(safe-area-inset-bottom))] left-1/2 z-[125] grid w-[min(760px,calc(100vw_-_32px))] -translate-x-1/2 grid-cols-[minmax(0,1fr)] gap-2"
              aria-live="polite"
              data-workshop-floating-layer=""
            >
              {error ? (
                <div
                  className="pointer-events-auto m-0 flex items-center justify-between gap-2.5 rounded-lg border border-danger/50 bg-[#2a1111]/96 px-3 py-2.25 text-sm text-[#f1c4bf] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md"
                  role="alert"
                >
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
                    <span>{error}</span>
                    {errorDetail ? (
                      <details>
                        <summary className="cursor-pointer">错误详情</summary>
                        <code>{errorDetail}</code>
                      </details>
                    ) : null}
                    {authInviteHint ? (
                      <a
                        className="font-semibold text-accent-strong underline underline-offset-3"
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
                    className="border-0 bg-transparent text-md text-inherit"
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
                <p
                  className="pointer-events-auto m-0 flex items-center justify-between gap-2.5 rounded-lg border border-danger/50 bg-[#2a1111]/96 px-3 py-2.25 text-sm text-[#f1c4bf] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md"
                  role="alert"
                >
                  无法恢复登录状态，请检查网络后重试。
                  <button type="button" className="border-0 bg-transparent text-md text-inherit" onClick={retrySession}>
                    重试
                  </button>
                </p>
              ) : null}
              {loginFallback ? (
                <div className="pointer-events-auto m-0 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent/45 bg-[#1c1914]/96 px-3 py-2.25 text-sm text-[#ddcfb9] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md">
                  <a
                    href={loginFallback}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={
                      onOpenLoginFallback
                        ? (event) => {
                            event.preventDefault();
                            void onOpenLoginFallback(loginFallback)
                              .catch(() => "failed" as const)
                              .then((result) => {
                                if (result === "unsupported") {
                                  window.open(loginFallback, "_blank");
                                } else if (result === "failed") {
                                  setNotice("无法自动打开系统浏览器，请点击「复制链接」后在系统浏览器中打开完成登录。");
                                }
                              });
                          }
                        : undefined
                    }
                  >
                    打开 Discord 登录页
                  </a>
                  <button
                    type="button"
                    className="flex-none cursor-pointer rounded-md border border-accent/45 bg-accent/16 px-2.5 py-1 text-compact text-ink hover:bg-accent/28"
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
                <div
                  className="pointer-events-auto m-0 flex w-auto max-w-full min-w-0 items-center gap-5 justify-self-center rounded-md border border-border-strong bg-surface-raised px-4 py-3 text-sm text-ink shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md"
                  role="status"
                  aria-live="polite"
                >
                  <span>{notice}</span>
                  <button
                    type="button"
                    className="border-0 bg-transparent text-inherit"
                    aria-label="关闭通知"
                    onClick={() => setNotice(null)}
                  >
                    <X className="size-4.5" aria-hidden="true" />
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
