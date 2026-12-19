import { clsx } from "clsx";
import { ArrowLeft, Eye } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";
import type { Recovery } from "./draftWrite";

export type EditorTabId = "profile" | "release" | "visuals" | "advanced" | "manage";

const DRAFT_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [
  { id: "profile", label: "作品资料" },
  { id: "release", label: "版本更新与文件" },
  { id: "visuals", label: "封面与展示图" },
  { id: "advanced", label: "进阶声明" },
];

const LIVE_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [{ id: "manage", label: "合集、记录与管理" }];
const ALL_EDITOR_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [...DRAFT_TABS, ...LIVE_TABS];

export function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  tabs: ReadonlyArray<{ id: T }>,
  currentId: T,
  onSelect: (id: T) => void,
  orientation: "horizontal" | "vertical",
  idPrefix: string,
): void {
  const prevKey = orientation === "horizontal" ? "ArrowLeft" : "ArrowUp";
  const nextKey = orientation === "horizontal" ? "ArrowRight" : "ArrowDown";
  const index = tabs.findIndex((tab) => tab.id === currentId);
  if (index < 0) return;
  let nextIndex = -1;
  if (event.key === nextKey) nextIndex = (index + 1) % tabs.length;
  else if (event.key === prevKey) nextIndex = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = tabs.length - 1;
  else return;
  event.preventDefault();
  const nextTab = tabs[nextIndex];
  if (!nextTab) return;
  onSelect(nextTab.id);
  document.getElementById(`${idPrefix}-${nextTab.id}`)?.focus();
}

export const EDITOR_INPUT_CLASS =
  "rounded-[7px] border-white/[0.16] bg-[#12151c] placeholder:text-[#6e7382] focus-visible:border-[var(--accent)] focus-visible:ring-[3px] focus-visible:ring-[var(--accent)]/16";

export const EDITOR_CARD_CLASS =
  "flex flex-col gap-[18px] rounded-[10px] border border-white/[0.09] bg-[var(--surface)] px-4 py-4 sm:px-[22px] sm:py-5";

export const EDITOR_PRIMARY_BTN_CLASS =
  "inline-flex h-8 sm:h-9 shrink-0 items-center justify-center rounded-[7px] border border-[#e4c791] bg-[linear-gradient(180deg,#dcba80_0%,#c69d5f_100%)] px-3 sm:px-3.5 text-[13px] font-semibold text-[#151619] transition-colors hover:border-[#f0d7a8] hover:bg-[linear-gradient(180deg,#e5c68f_0%,#cfa76a_100%)] disabled:opacity-50";

export const EDITOR_SCROLL_MARGIN_CLASS =
  "scroll-mt-[calc(var(--header-height)_+_var(--host-top,0px)_+_var(--author-topbar-height,76px)_+_20px)]";

export const EDITOR_SIDEBAR_STICKY_CLASS =
  "sticky top-[calc(var(--header-height)_+_var(--host-top,0px)_+_var(--author-topbar-height,76px)_+_16px)] hidden flex-col gap-5 lg:flex";

export function useSyncStickyTopBarHeight(wrapperRef: RefObject<HTMLElement | null>) {
  const topBarRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const bar = topBarRef.current;
    if (!wrapper || !bar) return;
    const sync = () => {
      wrapper.style.setProperty("--author-topbar-height", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [wrapperRef]);
  return topBarRef;
}

export function EditorSectionHeader({
  title,
  scopeLabel,
  scopeTone = "neutral",
  description,
}: {
  title: string;
  scopeLabel?: string;
  scopeTone?: "neutral" | "live" | "accent";
  description: string;
}) {
  return (
    <header className="border-b border-white/[0.09] pb-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <h3 className="m-0 text-[20px] font-semibold leading-[1.3] tracking-normal text-[var(--text)]">{title}</h3>
        {scopeLabel ? (
          <span
            className={clsx(
              "rounded-full border px-[9px] py-[2px] text-[11px]",
              scopeTone === "live"
                ? "border-[rgba(230,186,101,0.45)] bg-[rgba(230,186,101,0.13)] text-[var(--warning)]"
                : scopeTone === "accent"
                  ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] text-[var(--accent-strong)]"
                  : "border-white/[0.16] bg-[var(--surface-raised)] text-[var(--muted)]",
            )}
          >
            {scopeLabel}
          </span>
        ) : null}
      </div>
      <p className="m-0 mt-1.5 text-[13px] text-[var(--muted)]">{description}</p>
    </header>
  );
}

export function AuthoringHeaderFrame({
  headerRef,
  title,
  backDisabled = false,
  onBack,
  titleMeta,
  subtitle,
  actions,
  mobileTabs,
}: {
  headerRef?: RefObject<HTMLElement | null>;
  title: string;
  backDisabled?: boolean;
  onBack: () => void;
  titleMeta: ReactNode;
  subtitle: ReactNode;
  actions: ReactNode;
  mobileTabs: ReactNode;
}) {
  return (
    <header
      ref={headerRef}
      className="sticky top-[calc(var(--header-height)_+_var(--host-top,0px))] z-20 -mx-[var(--workshop-main-px)] -mt-[var(--workshop-main-pt)] border-b border-white/[0.16] bg-[#14171e]/94 backdrop-blur-[10px]"
    >
      <div className="mx-auto flex w-full max-w-[calc(1220px_+_2_*_var(--workshop-main-px))] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[var(--workshop-main-px)] py-2 sm:py-2.5 lg:gap-4 lg:py-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 max-sm:basis-full sm:items-center sm:gap-3">
          <button
            type="button"
            disabled={backDisabled}
            onClick={onBack}
            className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[7px] border border-white/[0.09] bg-transparent px-2.5 text-xs font-medium text-[var(--muted)] transition-colors hover:border-white/[0.16] hover:bg-white/[0.055] hover:text-[var(--text)] disabled:opacity-50 sm:px-[11px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>返回我的项目</span>
          </button>
          <span className="hidden h-[22px] w-px shrink-0 bg-white/[0.16] sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-2.5">
              <h2 className="m-0 max-w-full truncate text-[15px] font-semibold tracking-normal text-[var(--text)] sm:max-w-[360px] sm:text-base">
                {title}
              </h2>
              {titleMeta}
            </div>
            <p className="m-0 mt-0.5 hidden truncate text-xs text-[var(--muted)] lg:block">{subtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end">{actions}</div>
      </div>

      {mobileTabs}
    </header>
  );
}

export function AuthoringMobileTabButton({
  id,
  panelId,
  label,
  active,
  dirty = false,
  badge = null,
  onClick,
  onKeyDown,
}: {
  id: string;
  panelId: string;
  label: string;
  active: boolean;
  dirty?: boolean;
  badge?: string | null;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={clsx(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors",
        active
          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]"
          : "border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--text)]",
      )}
    >
      {dirty ? <span aria-hidden="true">• </span> : null}
      <span>{label}</span>
      {badge ? (
        <span
          className={clsx(
            "rounded-full px-1.5 py-px text-[10px] font-normal",
            active ? "bg-[rgba(207,169,110,0.2)] text-[var(--accent-strong)]" : "bg-white/[0.06] text-[var(--dim)]",
          )}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}

export function AuthoringDesktopTabButton({
  id,
  panelId,
  label,
  active,
  dirty = false,
  badge = null,
  onClick,
  onKeyDown,
}: {
  id: string;
  panelId: string;
  label: string;
  active: boolean;
  dirty?: boolean;
  badge?: string | null;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={clsx(
        "flex w-full items-center justify-between gap-2 rounded-[7px] border px-3 py-[9px] text-left text-[13px] leading-[1.35] transition-colors",
        active
          ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] font-semibold text-[var(--accent-strong)]"
          : "border-transparent bg-transparent font-normal text-[var(--muted)] hover:bg-white/[0.055] hover:text-[var(--text)]",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {dirty ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning)]" aria-hidden="true" /> : null}
        <span className="truncate">{label}</span>
      </span>
      {badge ? (
        <span
          className={clsx(
            "shrink-0 rounded-full px-[7px] py-[1px] text-[11px] font-normal",
            active ? "bg-[rgba(207,169,110,0.18)] text-[var(--accent-strong)]" : "bg-white/[0.06] text-[var(--muted)]",
          )}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}

export function EditorTopBar({
  headerRef,
  title,
  badges,
  statusTone,
  statusText,
  hasError = false,
  onLocateError,
  subtitle,
  activeTab,
  dirtyTabs,
  tabBadge,
  canAuthor,
  readOnly,
  workingVersionId,
  anyBusy,
  saveDisabled,
  hasUnsavedDraftChanges,
  canCreateNewVersion,
  canSubmitAction,
  canCreateFirstVersion,
  missingProjectType = false,
  showPreview,
  onBack,
  onPreview,
  onSave,
  onNewVersion,
  onCreateFirstVersion,
  onSubmit,
  onSelectTab,
}: {
  headerRef?: RefObject<HTMLElement | null>;
  title: string;
  badges?: ReactNode;
  statusTone: string;
  statusText: string;
  hasError?: boolean;
  onLocateError?: () => void;
  subtitle: string;
  activeTab: EditorTabId;
  dirtyTabs: ReadonlySet<EditorTabId>;
  tabBadge: (id: EditorTabId) => string | null;
  canAuthor: boolean;
  readOnly: boolean;
  workingVersionId: string | null;
  anyBusy: boolean;
  saveDisabled: boolean;
  hasUnsavedDraftChanges: boolean;
  canCreateNewVersion: boolean;
  canSubmitAction: boolean;
  canCreateFirstVersion: boolean;
  missingProjectType?: boolean;
  showPreview: boolean;
  onBack: () => void;
  onPreview?: (opener: HTMLElement) => void;
  onSave: () => void;
  onNewVersion?: () => void;
  onCreateFirstVersion: () => void;
  onSubmit: () => void;
  onSelectTab: (id: EditorTabId) => void;
}) {
  return (
    <AuthoringHeaderFrame
      headerRef={headerRef}
      title={title}
      onBack={onBack}
      subtitle={subtitle}
      titleMeta={
        <>
          {badges}
          <span
            role="status"
            className={clsx(
              "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs sm:max-w-[360px]",
              hasError
                ? "border-[var(--danger)]/45 bg-[var(--danger)]/12 text-[var(--danger)]"
                : "border-white/[0.16] bg-[var(--surface-raised)] text-[var(--text)]",
            )}
          >
            <span
              className={clsx(
                "h-[7px] w-[7px] shrink-0 rounded-full",
                statusTone,
                hasUnsavedDraftChanges && !hasError && "shadow-[0_0_0_3px_rgba(230,186,101,0.22)]",
              )}
              aria-hidden="true"
            />
            <span className="truncate">{statusText}</span>
          </span>
          {!readOnly && hasError && onLocateError ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={onLocateError}
              className="inline-flex h-6 items-center rounded-full border border-[var(--danger)]/45 bg-[var(--danger)]/10 px-2.5 text-xs font-medium text-[var(--danger)] transition-colors hover:border-[var(--danger)] hover:bg-[var(--danger)]/20 disabled:opacity-50"
            >
              去修改
            </button>
          ) : null}
        </>
      }
      actions={
        <>
          {showPreview && onPreview ? (
            <button
              type="button"
              title="以读者视角预览线上公开页"
              onClick={(event) => onPreview(event.currentTarget)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-white/[0.09] bg-transparent px-3 text-[13px] font-medium text-[var(--muted)] transition-colors hover:border-white/[0.16] hover:bg-white/[0.055] hover:text-[var(--text)] sm:h-9 sm:px-3.5"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>预览公开页</span>
            </button>
          ) : null}

          {canAuthor && !readOnly && workingVersionId ? (
            <button
              type="button"
              disabled={saveDisabled}
              onClick={onSave}
              className={clsx(
                "inline-flex h-8 shrink-0 items-center rounded-[7px] border px-3 text-[13px] font-medium transition-colors disabled:opacity-50 sm:h-9 sm:px-3.5",
                hasUnsavedDraftChanges
                  ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] text-[var(--accent-strong)] hover:border-[var(--accent)]"
                  : "border-white/[0.16] bg-[var(--surface-raised)] text-[var(--text)] hover:border-white/[0.26] hover:bg-[#2a303f]",
              )}
            >
              保存草稿
            </button>
          ) : null}

          {canAuthor ? (
            readOnly ? (
              canCreateNewVersion ? (
                <button type="button" disabled={anyBusy} onClick={onNewVersion} className={EDITOR_PRIMARY_BTN_CLASS}>
                  新建版本
                </button>
              ) : null
            ) : !workingVersionId ? (
              <button
                type="button"
                disabled={!canCreateFirstVersion}
                title={missingProjectType ? "请先在「作品资料」中选择主要分类" : undefined}
                onClick={onCreateFirstVersion}
                className={EDITOR_PRIMARY_BTN_CLASS}
              >
                创建首个版本
              </button>
            ) : (
              <button type="button" disabled={!canSubmitAction} onClick={onSubmit} className={EDITOR_PRIMARY_BTN_CLASS}>
                核对送审
              </button>
            )
          ) : null}
        </>
      }
      mobileTabs={
        <div
          role="tablist"
          aria-label="编辑分页"
          className="flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.09] bg-[#14171f] px-[var(--workshop-main-px)] py-1.5 lg:hidden"
        >
          {ALL_EDITOR_TABS.map((tab) => (
            <AuthoringMobileTabButton
              key={tab.id}
              id={`editor-mobile-tab-${tab.id}`}
              panelId={`editor-panel-${tab.id}`}
              label={tab.label}
              active={activeTab === tab.id}
              dirty={dirtyTabs.has(tab.id)}
              badge={tab.id === "release" ? tabBadge(tab.id) : null}
              onClick={() => onSelectTab(tab.id)}
              onKeyDown={(event) =>
                handleTabListKeyDown(event, ALL_EDITOR_TABS, tab.id, onSelectTab, "horizontal", "editor-mobile-tab")
              }
            />
          ))}
        </div>
      }
    />
  );
}

export function EditorSidebar({
  activeTab,
  dirtyTabs,
  tabBadge,
  publicStatusLabel,
  isPublicLive,
  draftVersionLabel,
  onSelectTab,
}: {
  activeTab: EditorTabId;
  dirtyTabs: ReadonlySet<EditorTabId>;
  tabBadge: (id: EditorTabId) => string | null;
  publicStatusLabel: string;
  isPublicLive: boolean;
  draftVersionLabel: string;
  onSelectTab: (id: EditorTabId) => void;
}) {
  return (
    <aside className={EDITOR_SIDEBAR_STICKY_CLASS}>
      <nav aria-label="编辑分页导航" className="flex flex-col gap-4">
        <div role="tablist" aria-orientation="vertical" aria-label="编辑分页导航" className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
              <span className="font-semibold text-[var(--text)]">当前草稿</span>
              <span className="text-[11px] text-[var(--dim)]">送审后生效</span>
            </div>
            {DRAFT_TABS.map((tab) => (
              <AuthoringDesktopTabButton
                key={tab.id}
                id={`editor-tab-${tab.id}`}
                panelId={`editor-panel-${tab.id}`}
                label={tab.label}
                active={activeTab === tab.id}
                dirty={dirtyTabs.has(tab.id)}
                badge={tabBadge(tab.id)}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(event) =>
                  handleTabListKeyDown(event, ALL_EDITOR_TABS, tab.id, onSelectTab, "vertical", "editor-tab")
                }
              />
            ))}
          </div>

          <div className="mx-1.5 h-px bg-white/[0.09]" />

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
              <span className="font-semibold text-[var(--text)]">项目设置</span>
              <span className="text-[11px] text-[var(--warning)]">立即生效</span>
            </div>
            {LIVE_TABS.map((tab) => (
              <AuthoringDesktopTabButton
                key={tab.id}
                id={`editor-tab-${tab.id}`}
                panelId={`editor-panel-${tab.id}`}
                label={tab.label}
                active={activeTab === tab.id}
                dirty={dirtyTabs.has(tab.id)}
                badge={null}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(event) =>
                  handleTabListKeyDown(event, ALL_EDITOR_TABS, tab.id, onSelectTab, "vertical", "editor-tab")
                }
              />
            ))}
          </div>
        </div>
      </nav>

      <div className="flex flex-col gap-2.5 rounded-[10px] border border-white/[0.09] bg-[var(--surface)] p-4 text-xs">
        <div className="font-semibold text-[var(--text)]">版本状态对照</div>
        <div className="flex items-center justify-between gap-2 text-[var(--muted)]">
          <span>线上公开</span>
          <span
            className={clsx(
              "rounded-[5px] border px-2 py-0.5 font-mono text-[11px]",
              isPublicLive
                ? "border-[rgba(121,201,133,0.3)] bg-[rgba(121,201,133,0.12)] text-[#79c985]"
                : "border-white/[0.16] bg-[var(--surface-raised)] text-[var(--muted)]",
            )}
          >
            {publicStatusLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[var(--muted)]">
          <span>当前草稿</span>
          <span className="rounded-[5px] border border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent-strong)]">
            {draftVersionLabel}
          </span>
        </div>
        <p className="m-0 border-t border-white/[0.09] pt-2.5 leading-[1.55] text-[var(--dim)]">
          上方「当前草稿」区的改动可随时保存，不会影响玩家正在使用的线上版本。
        </p>
      </div>
    </aside>
  );
}

export function RecoveryFooter({
  recovery,
  writing,
  retryAllowed,
}: {
  recovery: Recovery;
  writing: boolean;
  retryAllowed: boolean;
}) {
  return (
    <footer className="sticky bottom-0 z-30 -mx-[var(--workshop-main-px)] border-t border-[var(--warning)]/40 bg-[#14171e]/96 shadow-[0_-8px_24px_rgba(0,0,0,0.35)] backdrop-blur-[10px]">
      <div className="mx-auto flex w-full max-w-[calc(1220px_+_2_*_var(--workshop-main-px))] flex-wrap items-center justify-between gap-3 px-[var(--workshop-main-px)] py-3">
        <div role="status" className="flex min-w-0 items-center gap-2.5 text-[13px] text-[var(--warning)]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--warning)]" aria-hidden="true" />
          <span>{writing ? "正在处理…" : recovery.message}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={EDITOR_PRIMARY_BTN_CLASS}
            type="button"
            onClick={() => void recovery.verify()}
            disabled={writing}
          >
            {recovery.submit ? "核对送审结果" : "核对上传结果"}
          </button>
          {recovery.retry && retryAllowed ? (
            <button
              type="button"
              onClick={() => void recovery.retry?.()}
              disabled={writing}
              className="inline-flex h-9 items-center rounded-[7px] border border-white/[0.16] bg-[var(--surface-raised)] px-3.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-white/[0.26] hover:bg-[#2a303f] disabled:opacity-50"
            >
              {recovery.submit ? "重试送审" : "重试上传"}
            </button>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
