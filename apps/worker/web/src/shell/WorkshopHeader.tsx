import { WORKSHOP_LIMITS } from "@workshop/domain";
import { clsx } from "clsx";
import {
  BookOpen,
  ChevronDown,
  CircleHelp,
  Inbox,
  KeyRound,
  Link2,
  Link2Off,
  LogOut,
  Menu,
  PanelLeftOpen,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { Component, lazy, type ReactNode, Suspense, useEffect, useId, useState } from "react";

import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import type { useCatalogue } from "../features/catalogue/useCatalogue";
import type { useHostConnection } from "../features/installed/useHostConnection";
import { formatUnreadBadge } from "../features/notifications/notificationModel";
import { webBuildLabel } from "../lib/web-build";
import type { useWorkshopNavigation, WorkshopView } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

const SubmissionTokenDialog = lazy(() =>
  import("../features/account/SubmissionTokenDialog").then((module) => ({
    default: module.SubmissionTokenDialog,
  })),
);

class SubmissionTokenDialogErrorBoundary extends Component<
  { onClose: () => void; returnFocusSelector?: string; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <Dialog open onOpenChange={(open) => !open && this.props.onClose()}>
          <DialogContent
            mobileSheet
            layout="stack"
            heightLimit="workflow"
            compactGutter
            maxWidth="max-w-[560px]"
            onCloseAutoFocus={
              this.props.returnFocusSelector
                ? (event) => {
                    event.preventDefault();
                    document.querySelector<HTMLElement>(this.props.returnFocusSelector ?? "")?.focus({
                      preventScroll: true,
                    });
                  }
                : undefined
            }
          >
            <DialogHeader>
              <DialogTitle>投稿令牌暂时无法显示</DialogTitle>
              <DialogDescription>请检查网络连接后刷新页面重试。</DialogDescription>
            </DialogHeader>
            <div className="px-5 py-4 text-sm text-muted" role="alert">
              弹窗模块加载失败，请刷新页面后重试。
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
              <Button type="button" variant="secondary" onClick={this.props.onClose}>
                关闭
              </Button>
              <Button type="button" onClick={() => window.location.reload()}>
                刷新页面
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      );
    }
    return this.props.children;
  }
}

function SubmissionTokenDialogFallback({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent mobileSheet layout="stack" heightLimit="workflow" compactGutter maxWidth="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>投稿令牌</DialogTitle>
          <DialogDescription>正在准备弹窗内容…</DialogDescription>
        </DialogHeader>
        <div className="px-5 py-6 text-sm text-muted" role="status" aria-live="polite">
          正在加载投稿令牌…
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { WorkshopRouteLinks } from "./WorkshopRouteLinks";

const HEADER_TWO_ROW_GRID = {
  embeddedAuth:
    "max-[1680px]:grid-cols-[minmax(0,1fr)_auto] max-[1680px]:gap-x-3.5 max-[1680px]:gap-y-2 max-[820px]:min-h-0 max-[820px]:gap-2 max-[820px]:px-3 max-[820px]:py-2",
  auth: "max-[1380px]:grid-cols-[minmax(0,1fr)_auto] max-[1380px]:gap-x-3.5 max-[1380px]:gap-y-2 max-[820px]:min-h-0 max-[820px]:gap-2 max-[820px]:px-3 max-[820px]:py-2",
  embedded:
    "max-[1180px]:grid-cols-[minmax(0,1fr)_auto] max-[1180px]:gap-x-3.5 max-[1180px]:gap-y-2 max-[820px]:min-h-0 max-[820px]:gap-2 max-[820px]:px-3 max-[820px]:py-2",
  default:
    "max-[820px]:grid-cols-[minmax(0,1fr)_auto] max-[820px]:min-h-0 max-[820px]:gap-2 max-[820px]:px-3 max-[820px]:py-2",
} as const;

const CENTER_TWO_ROW = {
  embeddedAuth:
    "max-[1680px]:col-span-full max-[1680px]:row-start-2 max-[1680px]:flex-wrap max-[1680px]:justify-between max-[1680px]:gap-x-3 max-[1680px]:gap-y-2 max-[820px]:flex-col max-[820px]:items-stretch max-[820px]:gap-1.5",
  auth: "max-[1380px]:col-span-full max-[1380px]:row-start-2 max-[1380px]:flex-wrap max-[1380px]:justify-between max-[1380px]:gap-x-3 max-[1380px]:gap-y-2 max-[820px]:flex-col max-[820px]:items-stretch max-[820px]:gap-1.5",
  embedded:
    "max-[1180px]:col-span-full max-[1180px]:row-start-2 max-[1180px]:flex-wrap max-[1180px]:justify-between max-[1180px]:gap-x-3 max-[1180px]:gap-y-2 max-[820px]:flex-col max-[820px]:items-stretch max-[820px]:gap-1.5",
  default:
    "max-[820px]:col-span-full max-[820px]:row-start-2 max-[820px]:flex-col max-[820px]:items-stretch max-[820px]:gap-1.5",
} as const;

const SEARCH_TWO_ROW = {
  embeddedAuth: "max-[1680px]:flex-[1_1_220px] max-[1680px]:max-w-[360px] max-[1680px]:min-w-[180px]",
  auth: "max-[1380px]:flex-[1_1_220px] max-[1380px]:max-w-[360px] max-[1380px]:min-w-[180px]",
  embedded: "max-[1180px]:flex-[1_1_220px] max-[1180px]:max-w-[360px] max-[1180px]:min-w-[180px]",
  default: "",
} as const;

const NAV_TWO_ROW = {
  embeddedAuth: "max-[1680px]:flex-wrap",
  auth: "max-[1380px]:flex-wrap",
  embedded: "max-[1180px]:flex-wrap",
  default: "",
} as const;

const ACCOUNT_TWO_ROW = {
  embeddedAuth: "max-[1680px]:col-start-2",
  auth: "max-[1380px]:col-start-2",
  embedded: "max-[1180px]:col-start-2",
  default: "max-[820px]:col-start-2",
} as const;

const TAVERN_STATUS_CLASSES = {
  connected: "border-[#a5ddc4]/30 bg-[#a5ddc4]/8 text-[#a5ddc4]",
  connecting: "border-warning/35 bg-warning/10 text-warning",
  error: "border-danger/40 bg-danger/10 text-danger",
  disconnected: "border-border bg-white/3 text-dim",
} as const;

type HeaderLayoutTier = keyof typeof HEADER_TWO_ROW_GRID;

function HeaderDesktopNav({
  layoutTier,
  view,
  setView,
  me,
  reviewer,
  installedAvailable,
  installedUpdateCount,
  subscriptionUpdateCount,
}: {
  layoutTier: HeaderLayoutTier;
  view: WorkshopView;
  setView: (view: WorkshopView) => boolean;
  me: ReturnType<typeof useWorkshopSession>["me"];
  reviewer: boolean;
  installedAvailable: boolean;
  installedUpdateCount: number | null;
  subscriptionUpdateCount: number;
}) {
  if (!me && !installedAvailable) return null;
  return (
    <nav
      className={clsx("flex flex-none flex-nowrap items-center gap-0.5 max-[820px]:hidden", NAV_TWO_ROW[layoutTier])}
      aria-label="个人导航"
    >
      <WorkshopRouteLinks
        placement="header"
        view={view}
        signedIn={Boolean(me)}
        reviewer={reviewer}
        installedAvailable={installedAvailable}
        installedUpdateCount={installedUpdateCount}
        subscriptionUpdateCount={subscriptionUpdateCount}
        onNavigate={setView}
      />
    </nav>
  );
}

function HeaderAccountControls({
  accountId,
  me,
  unreadNotificationsCount,
  onOpenInbox,
  tokenDialogOpen,
  tokenDialogReturnFocusSelector,
  onOpenSubmissionToken,
  onCloseSubmissionToken,
  pendingPolicyUser,
  avatarFailed,
  setAvatarFailed,
  embedded,
  isMobile,
  onOpenPolicy,
  logout,
  login,
}: {
  accountId: string;
  me: ReturnType<typeof useWorkshopSession>["me"];
  unreadNotificationsCount: number;
  onOpenInbox: () => void;
  tokenDialogOpen: boolean;
  tokenDialogReturnFocusSelector?: string;
  onOpenSubmissionToken: (returnFocusSelector?: string) => void;
  onCloseSubmissionToken: () => void;
  pendingPolicyUser: ReturnType<typeof useWorkshopSession>["pendingPolicyUser"];
  avatarFailed: boolean;
  setAvatarFailed: (failed: boolean) => void;
  embedded: boolean;
  isMobile: boolean;
  onOpenPolicy: () => void;
  logout: () => void;
  login: () => void;
}) {
  if (me) {
    const displayName = me.globalName || me.username;
    const unreadBadge = formatUnreadBadge(unreadNotificationsCount);
    return (
      <fieldset
        aria-label="账号"
        className="m-0 border-0 p-0"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
            event.currentTarget.querySelector<HTMLElement>(":popover-open")?.hidePopover();
          }
        }}
      >
        <button
          type="button"
          data-account-trigger="true"
          className={clsx(
            "inline-flex min-h-[var(--header-control-height)] min-w-0 items-center gap-2 rounded-3xl border border-border bg-surface p-1 text-sm text-ink hover:border-accent has-[+:popover-open]:border-accent max-[820px]:gap-0.75 max-sm:gap-1.25",
            embedded && "max-sm:gap-1",
          )}
          aria-label={
            unreadBadge ? `账号菜单：${displayName}（有 ${unreadBadge} 条未读消息）` : `账号菜单：${displayName}`
          }
          popoverTarget={accountId}
        >
          <span className="relative inline-flex flex-none">
            {me.avatarUrl && !avatarFailed ? (
              <img
                className={clsx("size-7.5 flex-none rounded-full object-cover", embedded && "max-sm:size-6.5")}
                src={me.avatarUrl}
                alt=""
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <span
                className={clsx(
                  "inline-grid size-7.5 flex-none place-items-center rounded-full bg-surface-raised text-accent-strong",
                  embedded && "max-sm:size-6.5",
                )}
              >
                {Array.from(displayName)[0]}
              </span>
            )}
            {unreadBadge ? (
              <span
                className="pointer-events-none absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent ring-2 ring-surface"
                aria-hidden="true"
              />
            ) : null}
          </span>
          <span className="max-w-35 truncate max-[820px]:hidden">{displayName}</span>
          <ChevronDown aria-hidden="true" size={14} />
        </button>
        <div
          id={accountId}
          popover="auto"
          className="account-popover fixed top-15.5 right-[max(12px,calc((100vw_-_2320px)_/_2_+_20px))] bottom-auto left-auto m-0 max-h-[calc(100dvh_-_70px)] w-[min(224px,90vw)] rounded-xl border border-border-strong bg-surface-raised p-1.5 text-ink shadow-[0_12px_32px_#0006] max-[820px]:top-13.5"
        >
          <strong className="block border-b border-border px-3 py-2 [overflow-wrap:anywhere]">{displayName}</strong>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full justify-start"
            popoverTarget={accountId}
            popoverTargetAction="hide"
            onClick={onOpenInbox}
          >
            <Inbox aria-hidden="true" />
            <span>收件箱</span>
            {unreadBadge ? (
              <span className="ml-auto rounded-full border border-accent/45 bg-accent/18 px-1.75 py-0.5 text-xs leading-none font-medium text-accent-strong">
                {unreadBadge}
              </span>
            ) : null}
          </Button>
          {!me.banned ? (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 w-full justify-start"
              popoverTarget={accountId}
              popoverTargetAction="hide"
              onClick={() => onOpenSubmissionToken('[data-account-trigger="true"]')}
            >
              <KeyRound aria-hidden="true" />
              <span>投稿令牌</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full justify-start"
            popoverTarget={accountId}
            popoverTargetAction="hide"
            onClick={logout}
          >
            <LogOut aria-hidden="true" />
            退出登录
          </Button>
        </div>
        {!me.banned && tokenDialogOpen ? (
          <SubmissionTokenDialogErrorBoundary
            key={me.id}
            onClose={onCloseSubmissionToken}
            returnFocusSelector={tokenDialogReturnFocusSelector}
          >
            <Suspense fallback={<SubmissionTokenDialogFallback onClose={onCloseSubmissionToken} />}>
              <SubmissionTokenDialog
                open={tokenDialogOpen}
                onOpenChange={(nextOpen) => {
                  if (!nextOpen) onCloseSubmissionToken();
                }}
                returnFocusSelector={tokenDialogReturnFocusSelector}
              />
            </Suspense>
          </SubmissionTokenDialogErrorBoundary>
        ) : null}
      </fieldset>
    );
  }
  if (pendingPolicyUser) {
    return (
      <div className="inline-flex min-w-0 items-center gap-2 text-sm text-ink max-sm:gap-1">
        <button
          type="button"
          className="inline-flex min-h-[var(--header-control-height)] items-center gap-1.5 whitespace-nowrap rounded-full border border-[#dfb86b]/45 bg-[#dfb86b]/14 px-3 py-1 text-sm font-medium text-[#f0d59c] max-sm:gap-1 max-sm:px-2.25 max-sm:py-0 max-sm:text-compact max-[480px]:px-2 [&_svg]:size-3.75 max-[480px]:[&_svg]:hidden"
          onClick={onOpenPolicy}
        >
          <ShieldAlert aria-hidden="true" />
          <span>完成确认</span>
        </button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={clsx(
            "min-h-[var(--header-control-height)] whitespace-nowrap max-[480px]:px-1.5",
            embedded && "max-sm:px-1.75 max-sm:text-xs",
          )}
          onClick={logout}
        >
          退出登录
        </Button>
      </div>
    );
  }
  return (
    <Button
      type="button"
      className="min-h-[var(--header-control-height)] rounded-lg border border-white/16 bg-[#4752c4] px-3.5 py-1 text-sm text-white hover:bg-[#5865f2] max-sm:px-2.5 max-sm:py-0 max-sm:text-compact"
      onClick={login}
    >
      <img className="size-4.5 brightness-0 invert" src="/discord.svg" alt="" />
      <span>{isMobile ? "登录" : "Discord 登录"}</span>
    </Button>
  );
}

export function WorkshopHeader({
  headerRef,
  isMobile,
  sidebarOpen,
  search,
  setSearch,
  setListRetry,
  setView,
  onBrandHome,
  connectionStatus,
  connectionLabel,
  connectionTitle,
  embedded,
  hostToolbar = false,
  hostBuildStamp = false,
  me,
  unreadNotificationsCount,
  onOpenInbox,
  tokenDialogOpen,
  tokenDialogReturnFocusSelector,
  onOpenSubmissionToken,
  onCloseSubmissionToken,
  pendingPolicyUser,
  onOpenPolicy,
  onOpenHelpDialog,
  hasUnreadChangelog,
  avatarFailed,
  setAvatarFailed,
  logout,
  login,
  drawerToggle,
  setSidebarOpen,
  hasFilters,
  view,
  reviewer,
  installedAvailable,
  installedUpdateCount,
  subscriptionUpdateCount,
  showDesktopSidebar,
  sidebarCollapsed,
  onToggleDesktopSidebar,
}: {
  headerRef: ReturnType<typeof useWorkshopNavigation>["headerRef"];
  isMobile: ReturnType<typeof useWorkshopNavigation>["isMobile"];
  sidebarOpen: ReturnType<typeof useWorkshopNavigation>["sidebarOpen"];
  search: ReturnType<typeof useCatalogue>["search"];
  setSearch: ReturnType<typeof useCatalogue>["setSearch"];
  setListRetry: ReturnType<typeof useCatalogue>["setListRetry"];
  setView: (view: WorkshopView) => boolean;
  onBrandHome: () => void;
  connectionStatus: ReturnType<typeof useHostConnection>["connectionStatus"];
  connectionLabel: ReturnType<typeof useHostConnection>["connectionLabel"];
  connectionTitle: ReturnType<typeof useHostConnection>["connectionTitle"];
  embedded: boolean;
  hostToolbar?: boolean;
  hostBuildStamp?: boolean;
  me: ReturnType<typeof useWorkshopSession>["me"];
  unreadNotificationsCount: number;
  onOpenInbox: () => void;
  tokenDialogOpen: boolean;
  tokenDialogReturnFocusSelector?: string;
  onOpenSubmissionToken: (returnFocusSelector?: string) => void;
  onCloseSubmissionToken: () => void;
  pendingPolicyUser: ReturnType<typeof useWorkshopSession>["pendingPolicyUser"];
  onOpenPolicy: () => void;
  onOpenHelpDialog: (dialog: "faq" | "migration") => void;
  hasUnreadChangelog: boolean;
  avatarFailed: boolean;
  setAvatarFailed: (failed: boolean) => void;
  logout: ReturnType<typeof useWorkshopSession>["logout"];
  login: ReturnType<typeof useWorkshopSession>["login"];
  drawerToggle: ReturnType<typeof useWorkshopNavigation>["drawerToggle"];
  setSidebarOpen: ReturnType<typeof useWorkshopNavigation>["setSidebarOpen"];
  hasFilters: boolean;
  view: ReturnType<typeof useWorkshopNavigation>["view"];
  reviewer: boolean;
  installedAvailable: boolean;
  installedUpdateCount: number | null;
  subscriptionUpdateCount: number;
  showDesktopSidebar: boolean;
  sidebarCollapsed: boolean;
  onToggleDesktopSidebar: () => void;
}) {
  const accountId = useId();
  const searchErrorId = useId();
  const [searchDraft, setSearchDraft] = useState(search);
  const searchTooLong = searchDraft.trim().length > WORKSHOP_LIMITS.projectTitleMaxLength;
  useEffect(() => {
    setSearchDraft(search);
  }, [search]);

  const layoutTier = embedded && me ? "embeddedAuth" : me ? "auth" : embedded ? "embedded" : "default";
  const hasPendingPolicy = Boolean(!me && pendingPolicyUser);
  const showSearch = !isMobile || view === "browse";

  return (
    <header
      ref={headerRef}
      className={clsx(
        "site-header sticky top-0 z-40 isolate grid min-h-[var(--header-height)] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2 overflow-hidden border-b border-border-strong bg-bg px-5 py-2 lg:px-[max(20px,calc((100vw_-_2320px)_/_2_+_20px))]",
        "before:pointer-events-none before:absolute before:-top-25.5 before:left-[max(-24px,calc((100vw_-_2320px)_/_2_-_24px))] before:-z-1 before:size-70 before:-rotate-10 before:bg-[linear-gradient(135deg,rgba(250,226,163,0.2)_0%,rgba(157,182,213,0.13)_100%)] before:[mask:url('/brand-icon.svg')_center/contain_no-repeat] before:content-[''] [html[data-watermark-mode='off']_&]:before:hidden",
        HEADER_TWO_ROW_GRID[layoutTier],
        embedded &&
          !hostToolbar &&
          "pr-13 lg:pr-[max(52px,calc((100vw_-_2320px)_/_2_+_20px))] max-sm:[--header-control-height:2.125rem] max-sm:gap-1.5 max-sm:pr-13 max-sm:pl-2.5",
        embedded && hostToolbar && "pr-[max(12px,calc((100vw_-_2320px)_/_2_+_20px))]",
        hasPendingPolicy && "max-[480px]:gap-1.5 max-[480px]:px-2.5",
        hasPendingPolicy && embedded && !hostToolbar && "max-[480px]:pr-13",
        "max-[390px]:gap-x-2 max-[390px]:gap-y-1.5 max-[390px]:px-2.5",
      )}
      inert={isMobile && sidebarOpen}
    >
      <div
        className={clsx(
          "header-brand col-start-1 row-start-1 flex min-w-0 items-center gap-2 max-[820px]:overflow-hidden max-[390px]:gap-1.5",
          embedded && "max-sm:gap-1.5",
          hasPendingPolicy && "max-[480px]:gap-1.5",
        )}
      >
        <button
          ref={drawerToggle}
          type="button"
          className="relative grid size-[var(--header-control-height)] flex-none place-items-center rounded-[7px] border border-border-strong bg-white/3 text-accent-strong hover:border-accent lg:hidden"
          aria-expanded={sidebarOpen}
          aria-controls="workshop-sidebar"
          aria-label="打开导航与筛选"
          onClick={() => setSidebarOpen(true)}
        >
          <Menu className="size-4.5" aria-hidden="true" />
          {hasFilters || subscriptionUpdateCount > 0 || (installedUpdateCount !== null && installedUpdateCount > 0) ? (
            <span className="absolute top-1.75 right-1.75 size-1.5 rounded-full bg-accent" aria-hidden="true" />
          ) : null}
        </button>
        {showDesktopSidebar && sidebarCollapsed ? (
          <button
            type="button"
            className="relative hidden size-[var(--header-control-height)] flex-none place-items-center rounded-[7px] border border-border-strong bg-white/3 text-muted hover:border-accent/45 hover:bg-accent/10 hover:text-accent-strong lg:grid"
            aria-expanded={false}
            aria-controls="workshop-sidebar"
            aria-label="展开筛选栏"
            title="展开筛选栏"
            onClick={onToggleDesktopSidebar}
          >
            <PanelLeftOpen className="size-4.25" aria-hidden="true" />
            {hasFilters ? (
              <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent" aria-hidden="true" />
            ) : null}
          </button>
        ) : null}
        <button
          type="button"
          className={clsx(
            "flex min-w-0 flex-[0_1_auto] flex-row items-center gap-2.5 border-0 bg-transparent py-0.5 text-left max-[820px]:gap-2 max-[820px]:p-0 max-[390px]:gap-1.5",
            embedded && "max-sm:gap-1.5",
          )}
          onClick={() => {
            setSearchDraft("");
            onBrandHome();
          }}
          title="返回创意工坊首页"
        >
          <img
            className={clsx(
              "size-12 flex-none max-[820px]:size-9.5 max-[390px]:size-7 max-[350px]:hidden",
              embedded && "max-sm:size-7.5",
              hasPendingPolicy && "max-[480px]:size-7.5",
              embedded && me && "max-[380px]:hidden",
            )}
            src="/brand-icon.svg"
            alt=""
            width="48"
            height="48"
          />
          <span
            className={clsx(
              "flex min-w-0 flex-col items-start gap-0.5 max-[820px]:gap-px",
              hasPendingPolicy && "max-[480px]:min-w-max",
            )}
          >
            <span
              className={clsx(
                "m-0 whitespace-nowrap font-serif text-compact font-semibold leading-tight tracking-[0.11em] text-accent max-[820px]:max-w-full max-[820px]:truncate max-[820px]:text-[0.6875rem] max-[820px]:leading-[1.15] max-[820px]:tracking-[0.05em]",
                embedded && "max-sm:text-[0.625rem] max-sm:tracking-[0.03em]",
                me && "max-[380px]:hidden",
                hasPendingPolicy && "max-[480px]:hidden",
              )}
            >
              命定之诗与黄昏之歌
            </span>
            <h1
              className={clsx(
                "m-0 whitespace-nowrap text-display font-semibold leading-[1.15] tracking-[0.04em] text-ink max-[820px]:text-md max-[820px]:leading-[1.15]",
                embedded && "max-sm:text-base max-sm:tracking-[0.02em]",
              )}
            >
              创意工坊
            </h1>
          </span>
        </button>
      </div>

      <div
        className={clsx(
          "col-start-2 row-start-1 flex min-w-0 items-center justify-center gap-2.5 empty:hidden",
          CENTER_TWO_ROW[layoutTier],
          !showSearch && "max-[820px]:hidden",
        )}
      >
        {showSearch ? (
          <form
            className={clsx(
              "flex min-h-[var(--header-control-height)] w-full flex-wrap items-center gap-x-1.5 rounded-lg border border-border-strong bg-[#0c0e12]/80 pr-2 pl-1.5 text-muted focus-within:border-accent focus-within:shadow-[0_0_0_2px_rgba(200,174,130,0.22)]",
              me ? "min-w-32.5 max-w-65 flex-[1_1_170px]" : "min-w-40 max-w-105 flex-[0_1_380px]",
              SEARCH_TWO_ROW[layoutTier],
              "max-[820px]:h-auto max-[820px]:w-full max-[820px]:max-w-none max-[820px]:min-w-0 max-[820px]:flex-none",
            )}
            onSubmit={(event) => {
              event.preventDefault();
              if (searchTooLong) return;
              if (!setView("browse")) return;
              const next = searchDraft.trim();
              if (next && next === search) setListRetry((value) => value + 1);
              else setSearch(next);
            }}
          >
            <button
              type="submit"
              className="grid size-6.5 flex-none cursor-pointer place-items-center rounded border-0 bg-transparent p-0 text-muted hover:bg-white/8 hover:text-ink"
              aria-label="执行搜索"
              title="搜索"
            >
              <Search className="size-4 flex-none" aria-hidden="true" />
            </button>
            <Input
              type="search"
              className="min-h-[var(--header-control-height)] min-w-0 flex-1 rounded-none border-0 bg-transparent py-0 pr-1 pl-0 text-sm shadow-none focus-visible:ring-0 aria-invalid:min-h-6.5 aria-invalid:py-0 [&::-webkit-search-cancel-button]:hidden"
              value={searchDraft}
              onChange={(event) => {
                const next = event.target.value;
                setSearchDraft(next);
                if (!next.trim() && search) {
                  if (!setView("browse")) return;
                  setSearch("");
                }
              }}
              placeholder="搜索作品、作者、标签或 ID…"
              aria-label="搜索"
              aria-invalid={searchTooLong}
              aria-describedby={searchTooLong ? searchErrorId : undefined}
            />
            {searchDraft ? (
              <button
                type="button"
                className="grid size-6.5 flex-none cursor-pointer place-items-center rounded border-0 bg-transparent p-0 text-muted hover:bg-white/8 hover:text-ink"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchDraft("");
                  if (search && setView("browse")) setSearch("");
                }}
              >
                <X className="size-3.5 flex-none" aria-hidden="true" />
              </button>
            ) : null}
            {searchTooLong ? (
              <span
                className="basis-full text-center text-xs leading-tight text-danger"
                role="alert"
                id={searchErrorId}
              >
                请缩短到 {WORKSHOP_LIMITS.projectTitleMaxLength} 字以内
              </span>
            ) : null}
          </form>
        ) : null}
        <HeaderDesktopNav
          layoutTier={layoutTier}
          view={view}
          setView={setView}
          me={me}
          reviewer={reviewer}
          installedAvailable={installedAvailable}
          installedUpdateCount={installedUpdateCount}
          subscriptionUpdateCount={subscriptionUpdateCount}
        />
      </div>

      <div
        className={clsx(
          "col-start-3 row-start-1 flex min-w-0 items-center justify-end gap-2 max-[820px]:gap-1.5 max-[390px]:gap-1",
          ACCOUNT_TWO_ROW[layoutTier],
          embedded && "max-sm:gap-1",
          hasPendingPolicy && "max-[480px]:gap-1",
        )}
      >
        <button
          type="button"
          className="header-help-button header-guide-button inline-flex min-h-[var(--header-control-height)] items-center justify-center gap-1.25 whitespace-nowrap rounded-full border border-accent/42 bg-accent/10 px-2.75 py-1 text-sm text-accent-strong hover:border-accent/72 hover:bg-accent/18 hover:text-ink max-[820px]:w-[var(--header-control-height)] max-[820px]:p-0 max-[390px]:min-h-7.5 max-[390px]:w-7.5 [&_svg]:size-3.75"
          onClick={() => onOpenHelpDialog("migration")}
          title="换站与 v4.3 兼容过渡指南"
          aria-label="换站与 v4.3 兼容过渡指南"
        >
          <BookOpen aria-hidden="true" />
          <span className="max-[820px]:hidden">换站指南</span>
        </button>
        <button
          type="button"
          className="header-help-button relative inline-flex min-h-[var(--header-control-height)] items-center justify-center gap-1.25 whitespace-nowrap rounded-full border border-border bg-white/3 px-2.75 py-1 text-sm text-muted hover:border-border-strong hover:text-ink max-[820px]:w-[var(--header-control-height)] max-[820px]:p-0 max-[390px]:min-h-7.5 max-[390px]:w-7.5 [&_svg]:size-3.75"
          onClick={() => onOpenHelpDialog("faq")}
          title={hasUnreadChangelog ? "使用帮助、常见问题与更新日志（有新更新）" : "使用帮助、常见问题与更新日志"}
          aria-label={hasUnreadChangelog ? "使用帮助、常见问题与更新日志（有新更新）" : "使用帮助、常见问题与更新日志"}
        >
          <CircleHelp aria-hidden="true" />
          <span className="max-[820px]:hidden">帮助</span>
          {hasUnreadChangelog ? (
            <i className="block size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
          ) : null}
        </button>
        {embedded || connectionStatus === "connected" || connectionStatus === "connecting" ? (
          <span
            role="status"
            className={clsx(
              "m-0 inline-flex min-h-[var(--header-control-height)] items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-compact leading-none max-[820px]:w-[var(--header-control-height)] max-[820px]:p-0 [&_svg]:size-3.75 [&_svg]:flex-none",
              TAVERN_STATUS_CLASSES[connectionStatus],
            )}
            aria-label={`SillyTavern ${connectionLabel}`}
            title={connectionTitle}
          >
            {connectionStatus === "connected" || connectionStatus === "connecting" ? (
              <Link2 aria-hidden="true" />
            ) : (
              <Link2Off aria-hidden="true" />
            )}
            <span className="max-[820px]:hidden">{connectionLabel}</span>
          </span>
        ) : null}
        <HeaderAccountControls
          accountId={accountId}
          me={me}
          unreadNotificationsCount={unreadNotificationsCount}
          onOpenInbox={onOpenInbox}
          tokenDialogOpen={tokenDialogOpen}
          tokenDialogReturnFocusSelector={tokenDialogReturnFocusSelector}
          onOpenSubmissionToken={onOpenSubmissionToken}
          onCloseSubmissionToken={onCloseSubmissionToken}
          pendingPolicyUser={pendingPolicyUser}
          avatarFailed={avatarFailed}
          setAvatarFailed={setAvatarFailed}
          embedded={embedded}
          isMobile={isMobile}
          onOpenPolicy={onOpenPolicy}
          logout={logout}
          login={login}
        />
      </div>
      {!hostBuildStamp ? (
        <span className="pointer-events-none absolute right-3.25 bottom-0 whitespace-nowrap text-[9px]/[9px] text-muted">
          网页 {webBuildLabel}
        </span>
      ) : null}
    </header>
  );
}
