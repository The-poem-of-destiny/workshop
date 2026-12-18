import { clsx } from "clsx";
import { ArrowLeft, Eye } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { Badge } from "../../../components/ui/badge";
import { handleTabListKeyDown, TabButton } from "../../../components/ui/tabs";
import type { Recovery } from "./draftWrite";

export { handleTabListKeyDown };

export type EditorTabId = "profile" | "release" | "visuals" | "advanced" | "manage";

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
  "flex flex-col gap-[18px] rounded-[10px] border border-white/[0.09] bg-surface px-[22px] py-5";

export const EDITOR_PRIMARY_BTN_CLASS =
  "inline-flex h-9 items-center rounded-[7px] border border-[#e4c791] bg-[linear-gradient(180deg,#dcba80_0%,#c69d5f_100%)] px-3.5 text-[13px] font-semibold text-[#151619] transition-colors hover:border-[#f0d7a8] hover:bg-[linear-gradient(180deg,#e5c68f_0%,#cfa76a_100%)] disabled:opacity-50";

export const EDITOR_HEADER_CLASS =
  "sticky top-header-height z-20 -mx-[var(--workshop-main-px)] -mt-[var(--workshop-main-pt)] border-b border-white/[0.16] bg-[#14171e]/92 backdrop-blur-[10px]";

export const EDITOR_HEADER_INNER_CLASS =
  "mx-auto flex w-full max-w-[calc(1220px+2*var(--workshop-main-px))] flex-wrap items-center justify-between gap-4 px-[var(--workshop-main-px)] py-3";

export const EDITOR_BACK_BTN_CLASS =
  "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[7px] border border-white/[0.09] bg-transparent px-[11px] text-xs font-medium text-muted transition-colors hover:border-white/[0.16] hover:bg-white/[0.055] hover:text-ink disabled:opacity-50";

export const EDITOR_MOBILE_TABLIST_CLASS =
  "flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.09] bg-[#14171f] px-4 py-2 lg:hidden";

export const EDITOR_SHELL_GRID_CLASS =
  "mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]";

export const EDITOR_SIDEBAR_CLASS = "sticky top-[calc(var(--header-height)+80px)] hidden flex-col gap-5 lg:flex";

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
          <Badge size="xs" tone={scopeTone === "live" ? "warning" : scopeTone === "accent" ? "accent" : "neutral"}>
            {scopeLabel}
          </Badge>
        ) : null}
      </div>
      <p className="m-0 mt-1.5 text-[13px] text-muted">{description}</p>
    </header>
  );
}

export function EditorTopBar({
  title,
  badges,
  statusTone,
  statusText,
  hasError = false,
  onLocateError,
  draftVersionLabel,
  activeTab,
  dirtyTabs,
  canAuthor,
  readOnly,
  workingVersionId,
  anyBusy,
  saveDisabled,
  hasUnsavedDraftChanges,
  canCreateNewVersion,
  canSubmitAction,
  canCreateFirstVersion,
  showPreview,
  onBack,
  onPreview,
  onSave,
  onNewVersion,
  onCreateFirstVersion,
  onSubmit,
  onSelectTab,
}: {
  title: string;
  badges?: ReactNode;
  statusTone: string;
  statusText: string;
  hasError?: boolean;
  onLocateError?: () => void;
  draftVersionLabel: string;
  activeTab: EditorTabId;
  dirtyTabs: ReadonlySet<EditorTabId>;
  canAuthor: boolean;
  readOnly: boolean;
  workingVersionId: string | null;
  anyBusy: boolean;
  saveDisabled: boolean;
  hasUnsavedDraftChanges: boolean;
  canCreateNewVersion: boolean;
  canSubmitAction: boolean;
  canCreateFirstVersion: boolean;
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
    <header className={EDITOR_HEADER_CLASS}>
      <div className={EDITOR_HEADER_INNER_CLASS}>
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={onBack} className={EDITOR_BACK_BTN_CLASS}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>返回我的项目</span>
          </button>
          <span className="hidden h-[22px] w-px bg-white/[0.16] sm:block" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="m-0 max-w-[360px] truncate text-base font-semibold tracking-normal text-ink">{title}</h2>
              {badges}
              <span
                role="status"
                className={clsx(
                  "inline-flex max-w-[360px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
                  hasError
                    ? "border-danger/45 bg-danger/12 text-danger"
                    : "border-white/[0.16] bg-surface-raised text-ink",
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
                  className="inline-flex h-6 items-center rounded-full border border-danger/45 bg-danger/10 px-2.5 text-xs font-medium text-danger transition-colors hover:border-danger hover:bg-danger/20 disabled:opacity-50"
                >
                  去修改
                </button>
              ) : null}
            </div>
            <p className="m-0 mt-0.5 hidden text-xs text-muted sm:block">
              送审前的草稿修改不会影响已公开版本 · 当前草稿{" "}
              <span className="font-mono text-xs text-ink">{draftVersionLabel}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showPreview && onPreview ? (
            <button
              type="button"
              title="以读者视角预览线上公开页"
              onClick={(event) => onPreview(event.currentTarget)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-white/[0.09] bg-transparent px-3.5 text-[13px] font-medium text-muted transition-colors hover:border-white/[0.16] hover:bg-white/[0.055] hover:text-ink"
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
                "inline-flex h-9 items-center rounded-[7px] border px-3.5 text-[13px] font-medium transition-colors disabled:opacity-50",
                hasUnsavedDraftChanges
                  ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] text-accent-strong hover:border-accent"
                  : "border-white/[0.16] bg-surface-raised text-ink hover:border-white/[0.26] hover:bg-[#2a303f]",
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
        </div>
      </div>

      {/* 移动端横向分页 Tab */}
      <div role="tablist" aria-label="编辑分页" className={EDITOR_MOBILE_TABLIST_CLASS}>
        {ALL_EDITOR_TABS.map((tab) => {
          const active = activeTab === tab.id;
          const isDirty = dirtyTabs.has(tab.id);
          return (
            <TabButton
              key={tab.id}
              id={`editor-mobile-tab-${tab.id}`}
              panelId={`editor-panel-${tab.id}`}
              variant="pill"
              active={active}
              onClick={() => onSelectTab(tab.id)}
              onKeyDown={(event) =>
                handleTabListKeyDown(event, ALL_EDITOR_TABS, tab.id, onSelectTab, "horizontal", "editor-mobile-tab")
              }
            >
              {isDirty ? <span aria-hidden="true">• </span> : null}
              {tab.label}
            </TabButton>
          );
        })}
      </div>
    </header>
  );
}

function SidebarNavButton({
  id,
  panelId,
  label,
  active,
  dirty,
  badge,
  onClick,
  onKeyDown,
}: {
  id: string;
  panelId: string;
  label: string;
  active: boolean;
  dirty: boolean;
  badge: string | null;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <TabButton id={id} panelId={panelId} variant="rail" active={active} onClick={onClick} onKeyDown={onKeyDown}>
      <span className="flex min-w-0 items-center gap-2">
        {dirty ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" /> : null}
        <span className="truncate">{label}</span>
      </span>
      {badge ? (
        <span
          className={clsx(
            "shrink-0 rounded-full px-[7px] py-[1px] text-[11px] font-normal",
            active ? "bg-[rgba(207,169,110,0.18)] text-accent-strong" : "bg-white/[0.06] text-muted",
          )}
        >
          {badge}
        </span>
      ) : null}
    </TabButton>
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
    <aside className={EDITOR_SIDEBAR_CLASS}>
      <nav aria-label="编辑分页导航" className="flex flex-col gap-4">
        <div role="tablist" aria-orientation="vertical" aria-label="编辑分页导航" className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
              <span className="font-semibold text-ink">当前草稿</span>
              <span className="text-[11px] text-dim">送审后生效</span>
            </div>
            {DRAFT_TABS.map((tab) => (
              <SidebarNavButton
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
              <span className="font-semibold text-ink">项目设置</span>
              <span className="text-[11px] text-warning">立即生效</span>
            </div>
            {LIVE_TABS.map((tab) => (
              <SidebarNavButton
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

      <div className="flex flex-col gap-2.5 rounded-[10px] border border-white/[0.09] bg-surface p-4 text-xs">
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
    <footer className="sticky bottom-0 z-20 -mx-[var(--workshop-main-px)] border-t border-warning/40 bg-[#14171e]/95 backdrop-blur-[10px]">
      <div className="mx-auto flex w-full max-w-[calc(1220px+2*var(--workshop-main-px))] flex-wrap items-center justify-between gap-3 px-[var(--workshop-main-px)] py-3">
        <div role="status" className="flex min-w-0 items-center gap-2.5 text-[13px] text-warning">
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
              className="inline-flex h-9 items-center rounded-[7px] border border-white/[0.16] bg-surface-raised px-3.5 text-[13px] font-medium text-ink transition-colors hover:border-white/[0.26] hover:bg-[#2a303f] disabled:opacity-50"
            >
              {recovery.submit ? "重试送审" : "重试上传"}
            </button>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
