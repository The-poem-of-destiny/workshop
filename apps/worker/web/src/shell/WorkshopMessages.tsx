import { Megaphone, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MeResponse, SiteSettings, UserFacingError } from "../api";
import { DiagnosticDetails } from "../components/ui/diagnostic-details";
import { RequestIdBadge } from "../components/ui/error-state";
import { copyToClipboard } from "../lib/clipboard";
import { parseSiteContent } from "../lib/siteContent";
import { WorkshopLink } from "../lib/WorkshopLink";
import type { useWorkshopNavigation } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

export function WorkshopMessages({
  site: home,
  view,
  error,
  errorDetail,
  errorRequestId,
  dismissError,
  authInviteHint,
  pendingPolicyUser,
  onOpenPolicy,
  sessionError,
  retrySession,
  loginFallback,
  cancelLogin,
  setNotice,
}: {
  site: SiteSettings | null;
  view: ReturnType<typeof useWorkshopNavigation>["view"];
  error: string | null;
  errorDetail?: string | null;
  errorRequestId?: string | null;
  dismissError: () => void;
  authInviteHint?: boolean;
  pendingPolicyUser?: MeResponse["user"] | null;
  onOpenPolicy?: () => void;
  sessionError: UserFacingError | null;
  retrySession: () => void;
  cancelLogin: () => void;
  loginFallback: ReturnType<typeof useWorkshopSession>["loginFallback"];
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
  const hasFloating = Boolean(error || sessionError || loginFallback !== null);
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
              className="pointer-events-none fixed bottom-[calc(20px_+_env(safe-area-inset-bottom))] left-4 right-4 z-[125] grid grid-cols-[minmax(0,1fr)] gap-2 sm:right-auto sm:w-[min(460px,calc(100vw_-_32px))]"
              aria-live="polite"
              data-workshop-floating-layer=""
            >
              {error ? (
                <div
                  className="pointer-events-auto m-0 flex items-start justify-between gap-2.5 rounded-lg border border-danger/50 bg-[#2a1111]/96 px-3 py-2.25 text-sm text-[#f1c4bf] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md"
                  role="alert"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
                      <span className="[overflow-wrap:anywhere]">{error}</span>
                      {authInviteHint ? (
                        <WorkshopLink
                          className="font-semibold text-accent-strong underline underline-offset-3"
                          href={communityInviteUrl}
                        >
                          尚未加入社区服务器？前往 Discord 社区服务器 →
                        </WorkshopLink>
                      ) : null}
                    </div>
                    <RequestIdBadge requestId={errorRequestId} tone="danger" />
                    <DiagnosticDetails detail={errorDetail} tone="danger" />
                  </div>
                  <button
                    type="button"
                    className="flex-none border-0 bg-transparent text-md leading-none text-inherit"
                    onClick={dismissError}
                    aria-label="关闭提示"
                  >
                    ×
                  </button>
                </div>
              ) : null}
              {sessionError ? (
                <div
                  className="pointer-events-auto m-0 flex items-start justify-between gap-2.5 rounded-lg border border-danger/50 bg-[#2a1111]/96 px-3 py-2.25 text-sm text-[#f1c4bf] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md"
                  role="alert"
                >
                  <div className="min-w-0 flex-1">
                    <span className="[overflow-wrap:anywhere]">{sessionError.message}</span>
                    <RequestIdBadge requestId={sessionError.requestId} tone="danger" />
                    <DiagnosticDetails detail={sessionError.detail} tone="danger" />
                  </div>
                  <button
                    type="button"
                    className="flex-none cursor-pointer rounded border border-danger/45 bg-danger/15 px-2.5 py-1 text-compact font-medium text-inherit hover:bg-danger/25"
                    onClick={retrySession}
                  >
                    重试
                  </button>
                </div>
              ) : null}
              {loginFallback !== null ? (
                <div className="pointer-events-auto m-0 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent/45 bg-[#1c1914]/96 px-3 py-2.25 text-sm text-[#ddcfb9] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md">
                  {loginFallback ? (
                    <>
                      <WorkshopLink href={loginFallback}>打开 Discord 登录页</WorkshopLink>
                      <button
                        type="button"
                        className="flex-none cursor-pointer rounded-md border border-accent/45 bg-accent/16 px-2.5 py-1 text-compact text-ink hover:bg-accent/28"
                        onClick={() => {
                          void copyToClipboard(loginFallback).then((copied) => {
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
                    </>
                  ) : (
                    <span>正在等待 Discord 登录结果…</span>
                  )}
                  <button type="button" onClick={cancelLogin}>
                    取消本次登录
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
