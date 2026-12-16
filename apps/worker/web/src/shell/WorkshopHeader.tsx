import { WORKSHOP_LIMITS } from "@workshop/domain";
import {
  BookOpen,
  ChevronDown,
  CircleHelp,
  CircleUserRound,
  Compass,
  FolderKanban,
  Link2,
  Link2Off,
  LogOut,
  Menu,
  PanelLeftOpen,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import type { useCatalogue } from "../features/catalogue/useCatalogue";
import type { useHostConnection } from "../features/installed/useHostConnection";
import type { useWorkshopNavigation, WorkshopView } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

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
  me,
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
  me: ReturnType<typeof useWorkshopSession>["me"];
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

  return (
    <header ref={headerRef} className="site-header" inert={isMobile && sidebarOpen}>
      <div className="header-brand">
        <button
          ref={drawerToggle}
          type="button"
          className="drawer-toggle"
          aria-expanded={sidebarOpen}
          aria-controls="workshop-sidebar"
          aria-label="打开导航与筛选"
          onClick={() => setSidebarOpen(true)}
        >
          <Menu aria-hidden="true" />
          {hasFilters || subscriptionUpdateCount > 0 || (installedUpdateCount !== null && installedUpdateCount > 0) ? (
            <span className="drawer-toggle-dot" aria-hidden="true" />
          ) : null}
        </button>
        {showDesktopSidebar && sidebarCollapsed ? (
          <button
            type="button"
            className="desktop-sidebar-toggle"
            aria-expanded={false}
            aria-controls="workshop-sidebar"
            aria-label="展开筛选栏"
            title="展开筛选栏"
            onClick={onToggleDesktopSidebar}
          >
            <PanelLeftOpen aria-hidden="true" />
            {hasFilters ? <span className="drawer-toggle-dot" aria-hidden="true" /> : null}
          </button>
        ) : null}
        <button
          type="button"
          className="brand-lockup brand-home-button"
          onClick={() => {
            setSearchDraft("");
            onBrandHome();
          }}
          title="返回创意工坊首页"
        >
          <img className="brand-icon" src="/brand-icon.svg" alt="" width="48" height="48" />
          <span className="brand-text">
            <span className="eyebrow">命定之诗与黄昏之歌</span>
            <h1>创意工坊</h1>
          </span>
        </button>
      </div>

      <div className="header-center">
        {!isMobile || view === "browse" ? (
          <form
            className="header-search"
            onSubmit={(event) => {
              event.preventDefault();
              if (searchTooLong) return;
              if (!setView("browse")) return;
              const next = searchDraft.trim();
              if (next && next === search) setListRetry((value) => value + 1);
              else setSearch(next);
            }}
          >
            <button type="submit" className="header-search-submit" aria-label="执行搜索" title="搜索">
              <Search aria-hidden="true" />
            </button>
            <Input
              type="search"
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
                className="header-search-clear"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchDraft("");
                  if (search && setView("browse")) setSearch("");
                }}
              >
                <X aria-hidden="true" />
              </button>
            ) : null}
            {searchTooLong ? (
              <span className="header-search-error" role="alert" id={searchErrorId}>
                请缩短到 {WORKSHOP_LIMITS.projectTitleMaxLength} 字以内
              </span>
            ) : null}
          </form>
        ) : null}
        {me || installedAvailable ? (
          <nav className="personal-nav" aria-label="个人导航">
            {(
              [
                ["browse", Compass, "浏览工坊", true],
                ["subs", CircleUserRound, "我的订阅", Boolean(me)],
                ["installed", BookOpen, "已安装", installedAvailable],
                ["projects", FolderKanban, "我的项目", Boolean(me)],
                ["create", Plus, "创建项目", Boolean(me)],
                ["admin", ShieldCheck, "审核台", Boolean(me) && reviewer],
                ["tools", SlidersHorizontal, "管理", Boolean(me) && reviewer],
              ] as const
            ).map(([target, Icon, label, show]) =>
              show ? (
                <button
                  key={target}
                  type="button"
                  aria-current={view === target ? "page" : undefined}
                  onClick={() => setView(target)}
                >
                  <Icon aria-hidden="true" />
                  {label}
                  {target === "subs" && subscriptionUpdateCount > 0 ? (
                    <>
                      <span className="nav-badge" aria-hidden="true">
                        {subscriptionUpdateCount}
                      </span>
                      <span className="sr-only">{subscriptionUpdateCount} 个订阅有更新</span>
                    </>
                  ) : null}
                  {target === "installed" && installedUpdateCount !== null && installedUpdateCount > 0 ? (
                    <>
                      <span className="nav-badge" aria-hidden="true">
                        {installedUpdateCount}
                      </span>
                      <span className="sr-only">{installedUpdateCount} 个可更新</span>
                    </>
                  ) : null}
                </button>
              ) : null,
            )}
          </nav>
        ) : null}
      </div>

      <div className="header-account">
        <button
          type="button"
          className="header-help-button header-guide-button"
          onClick={() => onOpenHelpDialog("migration")}
          title="换站与 v4.3 兼容过渡指南"
          aria-label="换站与 v4.3 兼容过渡指南"
        >
          <BookOpen aria-hidden="true" />
          <span>换站指南</span>
        </button>
        <button
          type="button"
          className="header-help-button relative"
          onClick={() => onOpenHelpDialog("faq")}
          title={hasUnreadChangelog ? "使用帮助、常见问题与更新日志（有新更新）" : "使用帮助、常见问题与更新日志"}
          aria-label={hasUnreadChangelog ? "使用帮助、常见问题与更新日志（有新更新）" : "使用帮助、常见问题与更新日志"}
        >
          <CircleHelp aria-hidden="true" />
          <span>帮助</span>
          {hasUnreadChangelog ? (
            <i className="block size-1.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden="true" />
          ) : null}
        </button>
        {embedded || connectionStatus === "connected" || connectionStatus === "connecting" ? (
          <span
            role="status"
            className={`tavern-status ${connectionStatus}`}
            aria-label={`SillyTavern ${connectionLabel}`}
            title={connectionTitle}
          >
            {connectionStatus === "connected" || connectionStatus === "connecting" ? (
              <Link2 aria-hidden="true" />
            ) : (
              <Link2Off aria-hidden="true" />
            )}
            <span>{connectionLabel}</span>
          </span>
        ) : null}
        {me ? (
          <fieldset
            aria-label="账号"
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                event.currentTarget.querySelector<HTMLElement>(":popover-open")?.hidePopover();
              }
            }}
          >
            <button
              type="button"
              className="account account-trigger"
              aria-label={`账号菜单：${me.globalName || me.username}`}
              popoverTarget={accountId}
            >
              {me.avatarUrl && !avatarFailed ? (
                <img className="account-avatar" src={me.avatarUrl} alt="" onError={() => setAvatarFailed(true)} />
              ) : (
                <span className="account-avatar account-initial">{Array.from(me.globalName || me.username)[0]}</span>
              )}
              <span>{me.globalName || me.username}</span>
              <ChevronDown aria-hidden="true" size={14} />
            </button>
            <div id={accountId} popover="auto" className="account-popover">
              <strong>{me.globalName || me.username}</strong>
              <Button
                type="button"
                variant="ghost"
                popoverTarget={accountId}
                popoverTargetAction="hide"
                onClick={logout}
              >
                <LogOut aria-hidden="true" />
                退出登录
              </Button>
            </div>
          </fieldset>
        ) : pendingPolicyUser ? (
          <div className="account account-pending-policy">
            <button type="button" className="policy-pending-trigger" onClick={onOpenPolicy}>
              <ShieldAlert aria-hidden="true" />
              <span>完成确认</span>
            </button>
            <Button type="button" size="sm" variant="ghost" onClick={logout}>
              退出登录
            </Button>
          </div>
        ) : (
          <Button type="button" className="login" onClick={login}>
            <img className="discord-icon" src="/discord.svg" alt="" />
            <span>{isMobile ? "登录" : "Discord 登录"}</span>
          </Button>
        )}
      </div>
    </header>
  );
}
