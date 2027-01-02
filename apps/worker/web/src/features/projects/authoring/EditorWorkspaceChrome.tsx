import * as DialogPrimitive from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import { ArrowLeft, ChevronDown, ChevronRight, Eye, Menu, ShieldCheck } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { handleTabListKeyDown, TabButton } from "../../../components/ui/tabs";
import type { Recovery } from "./draftWrite";
import type { EditorActions, EditorTabId } from "./editorState";
import type { SubmissionReadiness } from "./submissionReadiness";

export const EDITOR_GROUPS: ReadonlyArray<{
  label: string;
  hint?: string;
  tabs: ReadonlyArray<{ id: EditorTabId; label: string }>;
}> = [
  {
    label: "作品信息",
    tabs: [
      { id: "profile", label: "基本资料" },
      { id: "classification", label: "分类与标签" },
      { id: "visuals", label: "作品封面" },
    ],
  },
  {
    label: "内容文件",
    hint: "至少一种",
    tabs: [
      { id: "worldbook", label: "世界书" },
      { id: "regex", label: "正则" },
      { id: "start", label: "开局设定" },
    ],
  },
  {
    label: "发布前",
    tabs: [
      { id: "requirements", label: "搭配与冲突" },
      { id: "advanced", label: "变量与 Token" },
      { id: "release", label: "版本说明" },
      { id: "check", label: "核对送审" },
    ],
  },
  {
    label: "项目管理",
    hint: "立即生效",
    tabs: [
      { id: "gallery", label: "详情展示图" },
      { id: "manage", label: "合集、记录与管理" },
    ],
  },
];
export const DRAFT_TABS = EDITOR_GROUPS.slice(0, 3).flatMap((group) => group.tabs);
const ALL_EDITOR_TABS = EDITOR_GROUPS.flatMap((group) => group.tabs);

export const EDITOR_INPUT_CLASS =
  "rounded-[7px] border-white/[0.16] bg-[#12151c] placeholder:text-[#6e7382] focus-visible:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/16";

export const EDITOR_CARD_CLASS =
  "flex min-w-0 flex-col gap-4 rounded-lg border border-border/60 bg-surface px-3 py-3 sm:gap-5 sm:p-5";

export const EDITOR_PRIMARY_BTN_CLASS =
  "inline-flex h-8 sm:h-9 shrink-0 items-center justify-center rounded-[7px] border border-[#e4c791] bg-[#e5c58a] px-3 sm:px-3.5 text-compact font-semibold text-[#151619] transition-colors hover:border-[#f0d7a8] hover:bg-[#efd39f] disabled:opacity-50";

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
  description?: string;
}) {
  return (
    <header className="border-b border-border/70 pb-2.5 lg:pb-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="m-0 text-[22px] font-semibold leading-[1.25] tracking-tight text-ink lg:text-2xl">{title}</h3>
        {scopeLabel ? (
          <span
            className={clsx(
              "text-xs font-normal",
              scopeTone === "live" ? "text-warning" : scopeTone === "accent" ? "text-accent-strong" : "text-muted",
            )}
          >
            {scopeLabel}
          </span>
        ) : null}
      </div>
      {description ? <p className="m-0 mt-1.5 text-xs leading-relaxed text-muted sm:text-sm">{description}</p> : null}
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
  editor = false,
}: {
  headerRef?: RefObject<HTMLElement | null>;
  title: string;
  backDisabled?: boolean;
  onBack: () => void;
  titleMeta: ReactNode;
  subtitle: ReactNode;
  actions: ReactNode;
  mobileTabs: ReactNode;
  editor?: boolean;
}) {
  return (
    <header
      ref={headerRef}
      className="sticky top-[var(--header-height)] z-20 -mx-[var(--workshop-main-px)] -mt-[var(--workshop-main-pt)] border-b border-white/[0.16] bg-[#14171e] lg:backdrop-blur-[10px]"
    >
      <div
        className={clsx(
          "mx-auto flex w-full max-w-[calc(1220px_+_2_*_var(--workshop-main-px))] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[var(--workshop-main-px)] py-2 sm:py-2.5 lg:gap-4 lg:py-2",
          editor && "max-lg:py-1.5 lg:py-2.5",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:basis-full sm:gap-3">
          <button
            type="button"
            disabled={backDisabled}
            onClick={onBack}
            className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-raised hover:text-ink disabled:opacity-50 sm:px-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">返回我的项目</span>
            <span className="sr-only sm:hidden">返回我的项目</span>
          </button>
          <span className="hidden h-[22px] w-px shrink-0 bg-white/[0.16] sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className={clsx("flex items-center gap-x-2 gap-y-1 sm:gap-x-2.5", editor ? "min-w-0" : "flex-wrap")}>
              <h2 className="m-0 min-w-0 flex-initial truncate text-[15px] font-semibold tracking-normal text-ink sm:max-w-[360px] sm:text-base">
                {title}
              </h2>
              {titleMeta}
            </div>
            <p className="m-0 mt-0.5 hidden truncate text-[11px] leading-4 text-dim lg:block">{subtitle}</p>
          </div>
        </div>

        <div
          className={clsx(
            "flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end",
            editor &&
              "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:justify-center max-lg:border-t max-lg:border-border max-lg:bg-surface max-lg:px-2 max-lg:py-2 max-lg:pb-[max(8px,env(safe-area-inset-bottom))] max-lg:gap-1.5",
          )}
        >
          {actions}
        </div>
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
    const summary = badgeFor(tab);
    const badge = mode === "editor" && (summary === "选填" || summary === "选填标签") ? null : summary;
    return (
      <TabButton
        key={tab.id}
        id={`${idPrefix}-${tab.id}`}
        active={active}
        variant={mobile && mode === "create" ? "pill" : "rail"}
        className={mode === "editor" ? "border-0 border-l-2 px-3 py-2 text-[13px]" : undefined}
        panelId={`${mode}-panel-${tab.id}`}
        onClick={() => onSelect(tab.id)}
        onKeyDown={(event) =>
          handleTabListKeyDown(
            event,
            keyboardTabs,
            tab.id,
            onSelect,
            mobile && mode === "create" ? "horizontal" : "vertical",
            idPrefix,
          )
        }
      >
        {mobile && mode === "create" ? (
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
              mobile ? "rounded-full px-1.5 py-px text-[10px] font-normal" : "shrink-0 px-1 text-[11px] font-normal",
              mobile ? (active ? "text-accent-strong" : "text-dim") : active ? "text-accent-strong" : "text-muted",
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
  compact = false,
  onLocate,
}: {
  tone: string;
  text: string;
  error: boolean;
  dirty?: boolean;
  announce?: boolean;
  compact?: boolean;
  onLocate?: () => void;
}) {
  const className = clsx(
    "inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs sm:max-w-[360px]",
    compact ? "max-w-[46%] shrink-0 text-muted lg:max-w-[220px]" : "rounded-full border px-2.5 py-0.5",
    error ? "text-danger" : !compact && "border-white/[0.16] bg-surface-raised text-ink",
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
          dirty && !error && !compact && "shadow-[0_0_0_3px_rgba(230,186,101,0.22)]",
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

export function isOnlyMissingContent(readiness: SubmissionReadiness | null | undefined): boolean {
  if (readiness?.outcome !== "cannot_submit") return false;
  const missing = readiness.requirements.filter((requirement) => requirement.kind === "cannot_submit");
  return missing.length === 1 && missing[0]?.id === "no-content";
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
  firstFileTab = "worldbook",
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
  firstFileTab?: "worldbook" | "start";
}) {
  const missing = readiness?.requirements.filter((req) => req.kind === "cannot_submit").length ?? 0;
  const mobileReadinessLabel =
    readiness?.outcome === "cannot_submit" ? (missing ? `缺 ${missing} 项` : "有待处理项") : "核对";
  const activeIndex = DRAFT_TABS.findIndex((tab) => tab.id === activeTab);
  const nextTab = activeIndex >= 0 ? DRAFT_TABS[activeIndex + 1] : undefined;
  const needsFiles = isOnlyMissingContent(readiness);
  const onFileTab = activeTab === "worldbook" || activeTab === "regex" || activeTab === "start";
  const management = activeTab === "gallery" || activeTab === "manage";
  const guideToFiles = actions.kind === "draft" && needsFiles && !onFileTab && !management;
  const reviewPrimary = actions.kind === "draft" && !needsFiles && !management;
  const secondaryAction =
    "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-muted transition-colors hover:border-accent/55 hover:text-ink disabled:opacity-50 sm:px-3";

  return (
    <AuthoringHeaderFrame
      headerRef={headerRef}
      title={title}
      onBack={onBack}
      subtitle={subtitle}
      titleMeta={
        <>
          {activeTab === "check" ? <span className="hidden items-center gap-1 lg:flex">{badges}</span> : null}
          <AuthoringStatusPill
            tone={statusTone}
            text={statusText}
            error={hasError}
            dirty={hasUnsavedDraftChanges}
            compact
            announce
          />
          {!readOnly && hasError && onLocateError ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={onLocateError}
              className="inline-flex h-6 shrink-0 items-center px-1 text-xs font-medium text-danger transition-colors hover:underline disabled:opacity-50"
            >
              去修改
            </button>
          ) : null}
          {!readOnly &&
          readiness &&
          onOpenReadiness &&
          (activeTab === "check" || (readiness.outcome === "cannot_submit" && (missing > 1 || !needsFiles))) ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={onOpenReadiness}
              title="查看过审预判与待处理项（不会提交审核）"
              className={clsx(
                "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors disabled:opacity-50",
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
              <span className="hidden lg:inline">{readiness.pillLabel}</span>
              <span className="lg:hidden">{mobileReadinessLabel}</span>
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
              className={secondaryAction}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">预览公开页</span>
              <span className="sr-only lg:hidden">预览公开页</span>
            </button>
          ) : null}

          {actions.kind === "draft" ? (
            <button type="button" disabled={actions.saveDisabled} onClick={onSave} className={secondaryAction}>
              保存草稿
            </button>
          ) : null}

          {actions.kind === "draft" && nextTab && !guideToFiles ? (
            <button
              type="button"
              onClick={() => onSelectTab(nextTab.id)}
              className={clsx(secondaryAction, "lg:hidden")}
              aria-label={`下一项：${nextTab.label}`}
            >
              下一项 ›
            </button>
          ) : null}
          {actions.kind === "new" ? (
            <button
              type="button"
              disabled={actions.disabled}
              onClick={onNewVersion}
              className={EDITOR_PRIMARY_BTN_CLASS}
            >
              新建版本
            </button>
          ) : actions.kind === "first" ? (
            <button
              type="button"
              disabled={actions.disabled}
              title={actions.missingProjectType ? "请先在「分类与标签」中选择主要分类" : undefined}
              onClick={onCreateFirstVersion}
              className={EDITOR_PRIMARY_BTN_CLASS}
            >
              创建首个版本
            </button>
          ) : actions.kind === "draft" ? (
            <button
              type="button"
              disabled={actions.reviewDisabled}
              onClick={onSubmit}
              className={reviewPrimary ? EDITOR_PRIMARY_BTN_CLASS : secondaryAction}
            >
              核对送审
            </button>
          ) : null}
          {guideToFiles ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={() => onSelectTab(firstFileTab)}
              className={EDITOR_PRIMARY_BTN_CLASS}
            >
              添加内容文件 <ChevronRight size={14} aria-hidden="true" />
            </button>
          ) : null}
        </>
      }
      editor
      mobileTabs={
        <MobileEditorDirectory
          activeTab={activeTab}
          dirtyTabs={dirtyTabs}
          tabBadge={tabBadge}
          onSelectTab={onSelectTab}
        />
      }
    />
  );
}

type DirectoryProps = {
  activeTab: EditorTabId;
  dirtyTabs: ReadonlySet<EditorTabId>;
  tabBadge: (id: EditorTabId) => string | null;
  onSelectTab: (id: EditorTabId) => void;
};

function EditorDirectory({
  activeTab,
  dirtyTabs,
  tabBadge,
  onSelectTab,
  mobile = false,
}: DirectoryProps & { mobile?: boolean }) {
  return (
    <nav aria-label="编辑分页导航">
      <div role="tablist" aria-orientation="vertical" aria-label="编辑分页导航" className="flex flex-col gap-5">
        {EDITOR_GROUPS.map((group) => (
          <div
            key={group.label}
            className={clsx("flex flex-col gap-1", group.label === "项目管理" && "border-t border-border pt-4")}
          >
            <div className="mb-0.5 flex justify-between px-3 text-[11px] text-dim">
              <span className="font-semibold tracking-[.025em] text-muted">{group.label}</span>
              {group.hint ? <span>{group.hint}</span> : null}
            </div>
            <AuthoringTabButtons
              mode="editor"
              mobile={mobile}
              tabs={group.tabs}
              keyboardTabs={ALL_EDITOR_TABS}
              activeTab={activeTab}
              onSelect={onSelectTab}
              dirtyTabs={dirtyTabs}
              badgeFor={(tab) => tabBadge(tab.id)}
            />
          </div>
        ))}
      </div>
    </nav>
  );
}

function MobileEditorDirectory(props: DirectoryProps) {
  const [open, setOpen] = useState(false);
  const activeLabel = ALL_EDITOR_TABS.find((tab) => tab.id === props.activeTab)?.label;
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const close = () => {
      if (media.matches) setOpen(false);
    };
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", close);
      return () => media.removeEventListener("change", close);
    }
    media.addListener(close);
    return () => media.removeListener(close);
  }, []);
  return (
    <div className="border-t border-border/60 px-[var(--workshop-main-px)] py-1 lg:hidden">
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger asChild>
          <button
            type="button"
            className="flex min-h-8 w-full items-center gap-2 rounded-md px-1.5 text-sm font-medium text-ink hover:bg-surface-raised"
          >
            <Menu size={14} aria-hidden="true" />
            <span className="text-xs font-normal text-muted">目录 ·</span> {activeLabel}
            <ChevronDown size={14} className="ml-auto text-muted" aria-hidden="true" />
          </button>
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/60" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-[61] flex w-[min(300px,85vw)] min-w-0 flex-col border-r border-border bg-surface shadow-xl">
            <header className="flex items-center justify-between border-b border-border px-4 py-3">
              <DialogPrimitive.Title className="text-sm font-semibold text-ink">当前草稿</DialogPrimitive.Title>
              <DialogPrimitive.Close className="rounded-md border border-border px-2.5 py-1.5 text-xs text-muted">
                关闭
              </DialogPrimitive.Close>
            </header>
            <DialogPrimitive.Description className="sr-only">选择需要编辑的部分。</DialogPrimitive.Description>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              <EditorDirectory
                {...props}
                mobile
                onSelectTab={(id) => {
                  props.onSelectTab(id);
                  setOpen(false);
                }}
              />
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}

export function EditorSidebar({
  publicStatusLabel,
  isPublicLive,
  draftVersionLabel,
  ...props
}: DirectoryProps & { publicStatusLabel: string; isPublicLive: boolean; draftVersionLabel: string }) {
  return (
    <aside
      className={clsx(
        EDITOR_SIDEBAR_STICKY_CLASS,
        "max-h-[calc(100dvh_-_var(--header-height)_-_var(--author-topbar-height,76px)_-_32px)] overflow-y-auto pr-3",
      )}
    >
      <div className="flex items-baseline justify-between gap-2 px-3 pt-0.5">
        <h3 className="m-0 text-sm font-semibold text-ink">当前草稿</h3>
        <span className="max-w-[100px] truncate text-xs text-dim" title={draftVersionLabel}>
          {draftVersionLabel}
        </span>
      </div>
      <EditorDirectory {...props} />
      <div className="flex flex-col gap-1 border-t border-border px-3 pt-3 text-xs text-muted">
        <span className={isPublicLive ? "text-ink" : undefined}>线上公开 · {publicStatusLabel}</span>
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
            {recovery.submit ? "核对送审结果" : "核对上传结果"}
          </button>
          {recovery.retry && retryAllowed ? (
            <button
              type="button"
              onClick={() => void recovery.retry?.()}
              disabled={writing}
              className="inline-flex h-9 items-center rounded-[7px] border border-white/[0.16] bg-surface-raised px-3.5 text-compact font-medium text-ink transition-colors hover:border-white/[0.26] hover:bg-[#2a303f] disabled:opacity-50"
            >
              {recovery.submit ? "重试送审" : "重试上传"}
            </button>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
