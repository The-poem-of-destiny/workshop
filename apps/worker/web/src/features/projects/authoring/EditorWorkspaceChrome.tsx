import { clsx } from "clsx";
import { ArrowLeft, Eye, ShieldCheck } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { handleTabListKeyDown, TabButton } from "../../../components/ui/tabs";
import type { Recovery } from "./draftWrite";
import type { EditorActions, EditorTabId } from "./editorState";
import type { SubmissionReadiness } from "./submissionReadiness";

const DRAFT_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [
  { id: "profile", label: "作品资料" },
  { id: "release", label: "版本更新与文件" },
  { id: "visuals", label: "封面与展示图" },
  { id: "advanced", label: "进阶声明" },
];

const LIVE_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [{ id: "manage", label: "合集、记录与管理" }];
const ALL_EDITOR_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [...DRAFT_TABS, ...LIVE_TABS];

export const EDITOR_INPUT_CLASS =
  "rounded-[7px] border-white/[0.16] bg-[#12151c] placeholder:text-[#6e7382] focus-visible:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/16";

export const EDITOR_CARD_CLASS =
  "flex flex-col gap-[18px] rounded-[10px] border border-white/[0.09] bg-surface px-4 py-4 sm:px-[22px] sm:py-5";

export const EDITOR_PRIMARY_BTN_CLASS =
  "inline-flex h-8 sm:h-9 shrink-0 items-center justify-center rounded-[7px] border border-[#e4c791] bg-[linear-gradient(180deg,#dcba80_0%,#c69d5f_100%)] px-3 sm:px-3.5 text-compact font-semibold text-[#151619] transition-colors hover:border-[#f0d7a8] hover:bg-[linear-gradient(180deg,#e5c68f_0%,#cfa76a_100%)] disabled:opacity-50";

export const EDITOR_SCROLL_MARGIN_CLASS =
  "scroll-mt-[calc(var(--header-height)_+_var(--author-topbar-height,76px)_+_20px)]";

export const EDITOR_SIDEBAR_STICKY_CLASS =
  "sticky top-[calc(var(--header-height)_+_var(--author-topbar-height,76px)_+_16px)] hidden flex-col gap-5 lg:flex";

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
        <h3 className="m-0 text-[20px] font-semibold leading-[1.3] tracking-normal text-ink">{title}</h3>
        {scopeLabel ? (
          <span
            className={clsx(
              "rounded-full border px-[9px] py-[2px] text-[11px]",
              scopeTone === "live"
                ? "border-[rgba(230,186,101,0.45)] bg-[rgba(230,186,101,0.13)] text-warning"
                : scopeTone === "accent"
                  ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] text-accent-strong"
                  : "border-white/[0.16] bg-surface-raised text-muted",
            )}
          >
            {scopeLabel}
          </span>
        ) : null}
      </div>
      <p className="m-0 mt-1.5 text-compact text-muted">{description}</p>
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
      className="sticky top-[var(--header-height)] z-20 -mx-[var(--workshop-main-px)] -mt-[var(--workshop-main-pt)] border-b border-white/[0.16] bg-[#14171e]/94 backdrop-blur-[10px]"
    >
      <div className="mx-auto flex w-full max-w-[calc(1220px_+_2_*_var(--workshop-main-px))] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[var(--workshop-main-px)] py-2 sm:py-2.5 lg:gap-4 lg:py-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 max-sm:basis-full sm:items-center sm:gap-3">
          <button
            type="button"
            disabled={backDisabled}
            onClick={onBack}
            className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[7px] border border-[#f0c76e]/70 bg-[#f0c76e]/16 px-2.5 text-xs font-semibold text-[#ffd97d] transition-colors hover:border-[#ffd97d] hover:bg-[#f0c76e]/26 hover:text-[#ffebb5] disabled:opacity-50 sm:px-[11px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>返回我的项目</span>
          </button>
          <span className="hidden h-[22px] w-px shrink-0 bg-white/[0.16] sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-2.5">
              <h2 className="m-0 max-w-full truncate text-[15px] font-semibold tracking-normal text-ink sm:max-w-[360px] sm:text-base">
                {title}
              </h2>
              {titleMeta}
            </div>
            <p className="m-0 mt-0.5 hidden truncate text-xs text-muted lg:block">{subtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end">{actions}</div>
      </div>

      {mobileTabs}
    </header>
  );
}

type AuthoringTab<T extends string> = { id: T; label: string; badge?: string | null };

export function AuthoringTabButtons<T extends string>({
  mode,
  mobile = false,
  tabs,
  keyboardTabs = tabs,
  activeTab,
  onSelect,
  dirtyTabs,
  badgeFor = (tab) => tab.badge,
}: {
  mode: "create" | "editor";
  mobile?: boolean;
  tabs: readonly AuthoringTab<T>[];
  keyboardTabs?: readonly AuthoringTab<T>[];
  activeTab: T;
  onSelect: (id: T) => void;
  dirtyTabs?: ReadonlySet<T>;
  badgeFor?: (tab: AuthoringTab<T>) => string | null | undefined;
}) {
  const idPrefix = mobile ? `${mode}-mobile-tab` : `${mode}-tab`;
  return tabs.map((tab) => {
    const active = activeTab === tab.id;
    const dirty = dirtyTabs?.has(tab.id);
    const badge = badgeFor(tab);
    return (
      <TabButton
        key={tab.id}
        id={`${idPrefix}-${tab.id}`}
        active={active}
        variant={mobile ? "pill" : "rail"}
        panelId={`${mode}-panel-${tab.id}`}
        onClick={() => onSelect(tab.id)}
        onKeyDown={(event) =>
          handleTabListKeyDown(event, keyboardTabs, tab.id, onSelect, mobile ? "horizontal" : "vertical", idPrefix)
        }
      >
        {mobile ? (
          <>
            {dirty ? <span aria-hidden="true">•</span> : null}
            <span>{tab.label}</span>
          </>
        ) : (
          <span className="flex min-w-0 items-center gap-2">
            {dirty ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" /> : null}
            <span className="truncate">{tab.label}</span>
          </span>
        )}
        {badge ? (
          <span
            className={clsx(
              mobile
                ? "rounded-full px-1.5 py-px text-[10px] font-normal"
                : "shrink-0 rounded-full px-[7px] py-[1px] text-[11px] font-normal",
              mobile
                ? active
                  ? "bg-[rgba(207,169,110,0.2)] text-accent-strong"
                  : "bg-white/[0.06] text-dim"
                : active
                  ? "bg-[rgba(207,169,110,0.18)] text-accent-strong"
                  : "bg-white/[0.06] text-muted",
            )}
          >
            {badge}
          </span>
        ) : null}
      </TabButton>
    );
  });
}

export const AUTHORING_MOBILE_TABS_CLASS =
  "flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.09] bg-[#14171f] px-[var(--workshop-main-px)] py-1.5 lg:hidden";

export function AuthoringStatusPill({
  tone,
  text,
  error,
  dirty = false,
  announce = false,
  onLocate,
}: {
  tone: string;
  text: string;
  error: boolean;
  dirty?: boolean;
  announce?: boolean;
  onLocate?: () => void;
}) {
  const className = clsx(
    "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs sm:max-w-[360px]",
    error ? "border-danger/45 bg-danger/12 text-danger" : "border-white/[0.16] bg-surface-raised text-ink",
    onLocate &&
      (error
        ? "transition-colors hover:border-danger"
        : "transition-colors hover:border-accent hover:text-accent-strong"),
  );
  const content = (
    <>
      <span
        className={clsx(
          "h-[7px] w-[7px] shrink-0 rounded-full",
          tone,
          dirty && !error && "shadow-[0_0_0_3px_rgba(230,186,101,0.22)]",
        )}
        aria-hidden="true"
      />
      <span className="truncate">{text}</span>
    </>
  );
  return onLocate ? (
    <button type="button" onClick={onLocate} title="点击定位到对应填写项" className={className}>
      {content}
    </button>
  ) : (
    <span role={announce ? "status" : undefined} className={className}>
      {content}
    </span>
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
  readiness = null,
  onOpenReadiness,
  subtitle,
  activeTab,
  dirtyTabs,
  tabBadge,
  actions,
  readOnly,
  anyBusy,
  hasUnsavedDraftChanges,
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
  readiness?: SubmissionReadiness | null;
  onOpenReadiness?: () => void;
  subtitle: string;
  activeTab: EditorTabId;
  dirtyTabs: ReadonlySet<EditorTabId>;
  tabBadge: (id: EditorTabId) => string | null;
  actions: EditorActions;
  readOnly: boolean;
  anyBusy: boolean;
  hasUnsavedDraftChanges: boolean;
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
          <AuthoringStatusPill
            tone={statusTone}
            text={statusText}
            error={hasError}
            dirty={hasUnsavedDraftChanges}
            announce
          />
          {!readOnly && hasError && onLocateError ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={onLocateError}
              className="inline-flex h-6 items-center rounded-full border border-danger/45 bg-danger/10 px-2.5 text-xs font-medium text-danger transition-colors hover:border-danger hover:bg-danger/20 disabled:opacity-50"
            >
              去修改
            </button>
          ) : null}
          {!readOnly && readiness && onOpenReadiness ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={onOpenReadiness}
              title="查看过审预判与待处理项（不会提交审核）"
              className={clsx(
                "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-50",
                readiness.outcome === "cannot_submit"
                  ? "border-danger/50 bg-danger/12 text-danger hover:border-danger hover:bg-danger/20"
                  : readiness.outcome === "manual_review"
                    ? "border-warning/50 bg-warning/12 text-warning hover:border-warning hover:bg-warning/20"
                    : readiness.outcome === "auto_publish"
                      ? "border-[rgba(121,201,133,0.45)] bg-[rgba(121,201,133,0.12)] text-[#9ad9a2] hover:border-[#79c985]"
                      : "border-white/[0.16] bg-surface-raised text-muted hover:border-accent hover:text-ink",
              )}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{readiness.pillLabel}</span>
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
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-white/[0.09] bg-transparent px-3 text-compact font-medium text-muted transition-colors hover:border-white/[0.16] hover:bg-white/[0.055] hover:text-ink sm:h-9 sm:px-3.5"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>预览公开页</span>
            </button>
          ) : null}

          {actions.kind === "draft" ? (
            <button
              type="button"
              disabled={!hasUnsavedDraftChanges || actions.saveDisabled}
              onClick={onSave}
              className={clsx(
                "inline-flex h-8 shrink-0 items-center rounded-[7px] border px-3 text-compact font-medium transition-colors disabled:opacity-50 sm:h-9 sm:px-3.5",
                hasUnsavedDraftChanges
                  ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] text-accent-strong hover:border-accent"
                  : "border-white/[0.16] bg-surface-raised text-ink hover:border-white/[0.26] hover:bg-[#2a303f]",
              )}
            >
              保存草稿
            </button>
          ) : null}

          {actions.kind === "new" || actions.kind === "fork" ? (
            <button
              type="button"
              disabled={actions.kind === "new" ? actions.disabled : actions.saveDisabled}
              onClick={onNewVersion}
              className={EDITOR_PRIMARY_BTN_CLASS}
            >
              新建版本
            </button>
          ) : actions.kind === "first" ? (
            <button
              type="button"
              disabled={actions.disabled}
              title={actions.missingProjectType ? "请先在「作品资料」中选择主要分类" : undefined}
              onClick={onCreateFirstVersion}
              className={EDITOR_PRIMARY_BTN_CLASS}
            >
              创建首个版本
            </button>
          ) : null}
          {actions.kind === "draft" || actions.kind === "fork" ? (
            <button
              type="button"
              disabled={actions.reviewDisabled}
              onClick={onSubmit}
              className={EDITOR_PRIMARY_BTN_CLASS}
            >
              核对送审
            </button>
          ) : null}
        </>
      }
      mobileTabs={
        <div role="tablist" aria-label="编辑分页" className={AUTHORING_MOBILE_TABS_CLASS}>
          <AuthoringTabButtons
            mobile
            mode="editor"
            tabs={ALL_EDITOR_TABS}
            activeTab={activeTab}
            onSelect={onSelectTab}
            dirtyTabs={dirtyTabs}
            badgeFor={(tab) => (tab.id === "release" ? tabBadge(tab.id) : null)}
          />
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
  publicStatusLabel: string | null;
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
              <span className="font-semibold text-ink">当前草稿</span>
              <span className="text-[11px] text-dim">送审后生效</span>
            </div>
            <AuthoringTabButtons
              mode="editor"
              tabs={DRAFT_TABS}
              keyboardTabs={ALL_EDITOR_TABS}
              activeTab={activeTab}
              onSelect={onSelectTab}
              dirtyTabs={dirtyTabs}
              badgeFor={(tab) => tabBadge(tab.id)}
            />
          </div>

          <div className="mx-1.5 h-px bg-white/[0.09]" />

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
              <span className="font-semibold text-ink">项目设置</span>
              <span className="text-[11px] text-warning">立即生效</span>
            </div>
            <AuthoringTabButtons
              mode="editor"
              tabs={LIVE_TABS}
              keyboardTabs={ALL_EDITOR_TABS}
              activeTab={activeTab}
              onSelect={onSelectTab}
              dirtyTabs={dirtyTabs}
            />
          </div>
        </div>
      </nav>

      <div
        className={
          publicStatusLabel === null
            ? "hidden"
            : "flex flex-col gap-2.5 rounded-[10px] border border-white/[0.09] bg-surface p-4 text-xs"
        }
      >
        <div className="font-semibold text-ink">版本状态对照</div>
        <div className="flex items-center justify-between gap-2 text-muted">
          <span>线上公开</span>
          <span
            className={clsx(
              "rounded-[5px] border px-2 py-0.5 font-mono text-[11px]",
              isPublicLive
                ? "border-[rgba(121,201,133,0.3)] bg-[rgba(121,201,133,0.12)] text-[#79c985]"
                : "border-white/[0.16] bg-surface-raised text-muted",
            )}
          >
            {publicStatusLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-muted">
          <span>当前草稿</span>
          <span className="rounded-[5px] border border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] px-2 py-0.5 font-mono text-[11px] text-accent-strong">
            {draftVersionLabel}
          </span>
        </div>
        <p className="m-0 border-t border-white/[0.09] pt-2.5 leading-[1.55] text-dim">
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
    <footer className="sticky bottom-0 z-30 -mx-[var(--workshop-main-px)] border-t border-warning/40 bg-[#14171e]/96 shadow-[0_-8px_24px_rgba(0,0,0,0.35)] backdrop-blur-[10px]">
      <div className="mx-auto flex w-full max-w-[calc(1220px_+_2_*_var(--workshop-main-px))] flex-wrap items-center justify-between gap-3 px-[var(--workshop-main-px)] py-3">
        <div role="status" className="flex min-w-0 items-center gap-2.5 text-compact text-warning">
          <span className="h-2 w-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          <span>{writing ? "正在处理…" : recovery.message}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={EDITOR_PRIMARY_BTN_CLASS}
            type="button"
            onClick={() => void recovery.verify()}
            disabled={writing}
          >
            {recovery.verifyLabel}
          </button>
          {recovery.retry && retryAllowed ? (
            <button
              type="button"
              onClick={() => void recovery.retry?.()}
              disabled={writing}
              className="inline-flex h-9 items-center rounded-[7px] border border-white/[0.16] bg-surface-raised px-3.5 text-compact font-medium text-ink transition-colors hover:border-white/[0.26] hover:bg-[#2a303f] disabled:opacity-50"
            >
              {recovery.retryLabel}
            </button>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
