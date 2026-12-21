import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import { estimateWorldbookEntryTokens, type ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import { ArrowLeft, Layers, Link2, Maximize2, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ProjectDetail } from "../../api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import {
  DETAIL_SECTION_BADGE_CLASS,
  DETAIL_SECTION_CLASS,
  DETAIL_SECTION_HEAD_CLASS,
  DETAIL_STATE_ERROR_CLASS,
  DETAIL_SUBTLE_BTN_CLASS,
} from "./detailStyles";
import { ProjectExternalLinks } from "./ProjectExternalLinks";
import {
  PREVIEW_ENTRY_BTN_BASE,
  PreviewKindIcon,
  PreviewReadingPane,
  WorldbookEntryList,
} from "./ProjectSourcePreviewParts";
import { type PreviewTab, useProjectPreview } from "./useProjectPreview";
import {
  buildWorldbookGroups,
  defaultPreviewKind,
  formatPreviewEntryName,
  PREVIEW_KIND_META,
  PREVIEW_KINDS,
  type PreviewKind,
  VERSION_DRIFT_ERROR,
} from "./worldbookPreview";

const TRIGGER_KIND_STYLE: Record<PreviewKind, { hover: string; icon: string; action: string; tabActive: string }> = {
  worldbook: {
    hover: "hover:enabled:border-kind-worldbook-border hover:enabled:bg-kind-worldbook-bg",
    icon: "border border-kind-worldbook-border bg-kind-worldbook-bg text-kind-worldbook",
    action: "text-kind-worldbook",
    tabActive: "border-b-kind-worldbook text-kind-worldbook",
  },
  regex: {
    hover: "hover:enabled:border-kind-regex-border hover:enabled:bg-kind-regex-bg",
    icon: "border border-kind-regex-border bg-kind-regex-bg text-kind-regex",
    action: "text-kind-regex",
    tabActive: "border-b-kind-regex text-kind-regex",
  },
  start: {
    hover: "hover:enabled:border-kind-start-border hover:enabled:bg-kind-start-bg",
    icon: "border border-kind-start-border bg-kind-start-bg text-kind-start",
    action: "text-kind-start",
    tabActive: "border-b-kind-start text-kind-start",
  },
};

export function ProjectSourcePreview({
  project,
  projectType,
  projectTitle,
  versionLabel,
  loggedIn,
  authorTokenEstimate,
}: {
  project: ProjectDetail;
  projectType?: ProjectType;
  projectTitle?: string;
  versionLabel: string | null;
  loggedIn: boolean;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
}) {
  const resolvedProjectType = projectType ?? project.projectType;
  const resolvedProjectTitle = projectTitle ?? project.title;
  const formatContext = useMemo(
    () => ({ projectType: resolvedProjectType, projectTitle: resolvedProjectTitle }),
    [resolvedProjectType, resolvedProjectTitle],
  );
  const [modalOpen, setModalOpen] = useState(false);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const [tab, setTab] = useState<PreviewTab>(() => (loggedIn ? defaultPreviewKind(project.entries) : "links"));
  const selectedTab = loggedIn ? tab : "links";
  const previewKind = selectedTab === "links" ? defaultPreviewKind(project.entries) : selectedTab;
  const { previewData, previewLoading, previewError, summary, retry } = useProjectPreview(
    project,
    selectedTab,
    loggedIn,
    modalOpen,
  );
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewEntryKey, setPreviewEntryKey] = useState<string | null>(null);
  const [mobileReading, setMobileReading] = useState(false);
  const [behaviorOpen, setBehaviorOpen] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each tab, session or dialog transition starts a fresh reading position.
  useEffect(() => {
    setPreviewSearch("");
    setPreviewEntryKey(null);
    setMobileReading(false);
  }, [selectedTab, loggedIn, modalOpen]);

  const totalEntries = project.entries.worldbook + project.entries.regex + project.entries.start;
  const formattedVersion = versionLabel ? `v${versionLabel.replace(/^v/i, "")}` : null;

  const openPreview = (kind: PreviewTab, opener: HTMLButtonElement) => {
    previewOpener.current = opener;
    setTab(kind);
    setMobileReading(false);
    setModalOpen(true);
  };

  const handleTabChange = (kind: PreviewTab) => {
    setTab(kind);
    setMobileReading(false);
  };

  const handleOpenChange = (open: boolean) => {
    setModalOpen(open);
    if (!open) setMobileReading(false);
  };

  const totalLoaded = previewData?.entries.length ?? 0;
  const filteredEntries = useMemo(() => {
    const query = previewSearch.trim().toLocaleLowerCase();
    return (previewData?.entries ?? []).filter((entry) => {
      if (!query) return true;
      const formattedName = formatPreviewEntryName(entry, previewKind, formatContext);
      return `${formattedName} ${entry.name} ${entry.key}`.toLocaleLowerCase().includes(query);
    });
  }, [previewData, previewSearch, previewKind, formatContext]);

  const worldbookGroups = useMemo(
    () => (previewKind === "worldbook" ? buildWorldbookGroups(filteredEntries) : []),
    [previewKind, filteredEntries],
  );

  const orderedEntries = useMemo(
    () =>
      previewKind === "worldbook" ? worldbookGroups.flatMap((g) => g.items.map((item) => item.entry)) : filteredEntries,
    [previewKind, worldbookGroups, filteredEntries],
  );

  const selectedPreview = orderedEntries.find((entry) => entry.key === previewEntryKey) ?? orderedEntries[0] ?? null;
  const selectedPreviewIndex = selectedPreview
    ? orderedEntries.findIndex((entry) => entry.key === selectedPreview.key)
    : -1;
  const selectedTokenEstimate = useMemo(
    () =>
      previewKind === "worldbook" && selectedPreview ? estimateWorldbookEntryTokens(selectedPreview.content) : null,
    [previewKind, selectedPreview],
  );

  return (
    <section className={DETAIL_SECTION_CLASS}>
      <div className={DETAIL_SECTION_HEAD_CLASS}>
        <h3>
          <Layers aria-hidden="true" />
          <span>条目内容预览</span>
        </h3>
        {formattedVersion ? <span className={DETAIL_SECTION_BADGE_CLASS}>{formattedVersion}</span> : null}
      </div>

      <div className="grid grid-cols-3 gap-2.5 max-preview:grid-cols-1">
        {PREVIEW_KINDS.map((kind) => {
          const count = project.entries[kind];
          const meta = PREVIEW_KIND_META[kind];
          const styles = TRIGGER_KIND_STYLE[kind];
          const inner = (
            <>
              <span className={`grid size-8 flex-none place-items-center rounded-md [&_svg]:size-4 ${styles.icon}`}>
                <PreviewKindIcon kind={kind} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <strong className="text-sm font-semibold leading-tight text-ink">{meta.label}</strong>
                <span className="text-xs leading-tight tabular-nums text-muted">
                  {count > 0 ? `${count} ${meta.unit}` : "暂无"}
                </span>
              </span>
            </>
          );
          if (!loggedIn) {
            return (
              <div
                key={kind}
                data-kind={kind}
                className={clsx(
                  "flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface-muted px-3 py-2.5 text-left text-ink",
                  count === 0 && "opacity-50",
                )}
              >
                {inner}
              </div>
            );
          }
          return (
            <button
              key={kind}
              type="button"
              data-kind={kind}
              className={clsx(
                "flex min-w-0 items-center gap-2.5 rounded-lg border border-border-strong bg-surface-raised px-3 py-2.5 text-left text-ink transition-colors disabled:cursor-default disabled:opacity-50",
                styles.hover,
              )}
              disabled={count === 0}
              onClick={(event) => openPreview(kind, event.currentTarget)}
            >
              {inner}
              {count > 0 ? <span className={`flex-none text-xs font-medium ${styles.action}`}>查看</span> : null}
            </button>
          );
        })}
      </div>

      {!loggedIn ? (
        <p className="m-0 text-compact text-muted">登录后可在线翻阅世界书、正则与开局设定条目。</p>
      ) : totalEntries === 0 ? (
        <p className="m-0 text-compact text-muted">当前版本暂无可预览条目。</p>
      ) : null}
      <div className="flex items-center">
        <button
          type="button"
          className="inline-flex min-h-9.5 items-center justify-center gap-2 rounded-md border border-accent/45 bg-accent/15 px-4 py-1.5 text-sm font-medium text-accent-strong transition-colors hover:border-accent hover:bg-accent/20 [&_svg]:size-3.5 [&_svg]:flex-none"
          onClick={(event) =>
            openPreview(
              selectedTab === "links" || project.entries[selectedTab]
                ? selectedTab
                : defaultPreviewKind(project.entries),
              event.currentTarget,
            )
          }
        >
          <Maximize2 aria-hidden="true" />
          <span>打开内容预览窗口</span>
        </button>
      </div>
      <Dialog open={modalOpen} onOpenChange={handleOpenChange}>
        <DialogContent
          maxWidth="max-w-[1120px]"
          mobileSheet
          layout="stack"
          heightLimit="preview"
          className="preview-modal h-[min(86dvh,840px)] bg-bg p-0 max-preview:inset-0 max-preview:left-0 max-preview:top-0 max-preview:h-dvh max-preview:max-h-dvh max-preview:w-full max-preview:max-w-none max-preview:translate-x-0 max-preview:translate-y-0 max-preview:rounded-none max-preview:border-0 [&>button.close]:z-[4]"
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            previewOpener.current?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader
            className={clsx(
              "relative z-[3] flex flex-none flex-col gap-2.5 border-b border-border-strong bg-surface pb-0 pl-5 pr-13 pt-3.5 max-preview:px-3.5 max-preview:pt-3",
              mobileReading && "max-preview:pb-3",
            )}
          >
            <div className="flex min-h-7.5 min-w-0 items-center gap-2.5 max-preview:pr-11">
              <button
                type="button"
                className={clsx(
                  "hidden min-h-9 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-3 py-1.5 text-sm font-medium text-ink [&_svg]:size-3.5 [&_svg]:flex-none",
                  mobileReading && "max-preview:inline-flex",
                )}
                onClick={() => setMobileReading(false)}
              >
                <ArrowLeft aria-hidden="true" />
                <span>返回条目列表</span>
              </button>
              <div className={clsx("flex min-w-0 flex-1 items-center gap-2", mobileReading && "max-preview:hidden")}>
                <DialogTitle className="m-0 min-w-0 truncate pr-0 font-serif text-md font-semibold text-ink">
                  {project.title} · 条目预览
                </DialogTitle>
                {formattedVersion ? <span className={DETAIL_SECTION_BADGE_CLASS}>{formattedVersion}</span> : null}
              </div>
            </div>
            <DialogDescription className="sr-only">浏览作品的世界书、正则、开局设定与外部链接</DialogDescription>
            <PreviewTabs
              entries={project.entries}
              loggedIn={loggedIn}
              selectedTab={selectedTab}
              mobileReading={mobileReading}
              handleTabChange={handleTabChange}
            />
          </DialogHeader>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {previewLoading ? (
              <div className="grid flex-1 place-items-center p-6">
                <p className="m-0 text-compact text-muted">
                  {selectedTab === "links"
                    ? "正在汇总外部链接…"
                    : `正在读取${PREVIEW_KIND_META[previewKind].label}条目…`}
                </p>
              </div>
            ) : null}
            {summary ? (
              <ProjectExternalLinks summary={summary} loggedIn={loggedIn} error={previewError} retry={retry} />
            ) : previewError ? (
              <div className="grid flex-1 place-items-center p-6">
                <div className={DETAIL_STATE_ERROR_CLASS} role="alert">
                  <p>{previewError}</p>
                  {previewError === VERSION_DRIFT_ERROR ? (
                    <button type="button" className={DETAIL_SUBTLE_BTN_CLASS} onClick={() => setModalOpen(false)}>
                      关闭预览
                    </button>
                  ) : (
                    <button type="button" className={DETAIL_SUBTLE_BTN_CLASS} onClick={retry}>
                      <RefreshCcw aria-hidden="true" />
                      重试
                    </button>
                  )}
                </div>
              </div>
            ) : null}
            {previewData ? (
              <div className="grid h-full min-h-0 min-w-0 flex-1 grid-cols-[minmax(260px,320px)_minmax(0,1fr)] items-stretch overflow-hidden max-preview:grid-cols-1">
                <div
                  className={clsx(
                    "flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-r border-border bg-surface-muted max-preview:border-r-0",
                    mobileReading && "max-preview:hidden",
                  )}
                >
                  <div className="flex flex-none flex-col gap-2 border-b border-border bg-surface p-3">
                    <label className="block">
                      <span className="sr-only">搜索条目</span>
                      <input
                        type="search"
                        className="min-h-9 w-full rounded-md border border-border-strong bg-surface-raised px-2.5 py-1.5 text-compact text-ink"
                        value={previewSearch}
                        placeholder="筛选条目名称…"
                        onChange={(event) => setPreviewSearch(event.target.value)}
                      />
                    </label>
                    <div className="flex items-center justify-between gap-2">
                      {previewKind === "worldbook" ? (
                        <span className="truncate text-xs text-muted">按插入位置与顺序排列</span>
                      ) : null}
                      <span className="ml-auto flex-none whitespace-nowrap text-xs tabular-nums text-dim">
                        {previewSearch.trim() ? `${orderedEntries.length} / ${totalLoaded} 条` : `共 ${totalLoaded} 条`}
                      </span>
                    </div>
                  </div>
                  <div
                    className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
                    role="listbox"
                    aria-label="条目列表"
                  >
                    {previewKind === "worldbook" ? (
                      <WorldbookEntryList
                        groups={worldbookGroups}
                        selectedKey={selectedPreview?.key ?? null}
                        searchQuery={previewSearch}
                        formatContext={formatContext}
                        authorEntries={authorTokenEstimate?.entries}
                        onSelect={(key) => {
                          setPreviewEntryKey(key);
                          setMobileReading(true);
                        }}
                      />
                    ) : orderedEntries.length ? (
                      orderedEntries.map((entry) => (
                        <button
                          key={entry.key}
                          type="button"
                          role="option"
                          aria-selected={selectedPreview?.key === entry.key}
                          className={clsx(
                            PREVIEW_ENTRY_BTN_BASE,
                            selectedPreview?.key === entry.key && "border-l-accent bg-accent-soft text-ink",
                          )}
                          onClick={() => {
                            setPreviewEntryKey(entry.key);
                            setMobileReading(true);
                          }}
                        >
                          <strong className="block truncate text-sm text-ink">{entry.name || "未命名条目"}</strong>
                          <span className="mt-0.5 block truncate text-xs text-muted">{entry.content.length} 字</span>
                        </button>
                      ))
                    ) : (
                      <p className="m-0 p-3 text-compact text-muted">
                        {previewSearch.trim() ? "没有匹配的条目。" : "暂无条目。"}
                      </p>
                    )}
                  </div>
                </div>

                <PreviewReadingPane
                  previewKind={previewKind}
                  entry={selectedPreview}
                  index={selectedPreviewIndex}
                  total={orderedEntries.length}
                  tokenEstimate={selectedTokenEstimate}
                  authorOverride={selectedPreview ? authorTokenEstimate?.entries?.[selectedPreview.key] : undefined}
                  formatContext={formatContext}
                  behaviorOpen={behaviorOpen}
                  onToggleBehavior={() => setBehaviorOpen((prev) => !prev)}
                  mobileHidden={!mobileReading}
                />
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function PreviewTabs({
  entries,
  loggedIn,
  selectedTab,
  mobileReading,
  handleTabChange,
}: {
  entries: ProjectDetail["entries"];
  loggedIn: boolean;
  selectedTab: PreviewTab;
  mobileReading: boolean;
  handleTabChange: (tab: PreviewTab) => void;
}) {
  const tabs: PreviewTab[] = loggedIn ? [...PREVIEW_KINDS, "links"] : ["links"];
  return (
    <div
      className={clsx(
        "flex max-w-full gap-1 overflow-x-auto [scrollbar-width:none] max-preview:gap-0.5",
        mobileReading && "max-preview:hidden",
      )}
      role="tablist"
      aria-label="内容类型"
    >
      {tabs.map((kind) => (
        <button
          key={kind}
          type="button"
          role="tab"
          data-kind={kind}
          aria-selected={selectedTab === kind}
          className={clsx(
            "inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap border-0 border-b-2 border-transparent bg-transparent px-3 py-2 text-sm text-muted hover:text-ink max-preview:flex-1 max-preview:px-0 max-preview:text-compact [&_svg]:size-3.5 max-preview:[&_svg]:hidden",
            selectedTab === kind &&
              (kind === "links" ? "border-b-accent text-accent-strong" : TRIGGER_KIND_STYLE[kind].tabActive),
          )}
          onClick={() => handleTabChange(kind)}
        >
          {kind === "links" ? (
            <>
              <Link2 aria-hidden="true" />
              外部链接
            </>
          ) : (
            <>
              <PreviewKindIcon kind={kind} />
              <span>
                {PREVIEW_KIND_META[kind].label}
                <span className="max-preview:hidden">（{entries[kind]}）</span>
              </span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}
