import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import { type ProjectType, summarizeVariableUsage, type VariableUsageSummary } from "@workshop/domain";
import { clsx } from "clsx";
import { ArrowLeft, Layers, Link2, Maximize2, RefreshCcw, Variable } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectDetail } from "../../api";
import { Badge } from "../../components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useSheetScrollBodyRef,
} from "../../components/ui/dialog";
import { LongcatScrollArea } from "../../components/ui/longcat-scrollbar";
import { useMediaQuery } from "../../components/ui/use-sheet-pull-dismiss";
import {
  DETAIL_SECTION_BADGE_CLASS,
  DETAIL_SECTION_CLASS,
  DETAIL_SECTION_HEAD_CLASS,
  DETAIL_STATE_ERROR_CLASS,
  DETAIL_SUBTLE_BTN_CLASS,
} from "./detailStyles";
import { externalLinkHighestRiskBadge } from "./externalLinkRiskLabels";
import { ProjectExternalLinks } from "./ProjectExternalLinks";
import {
  PREVIEW_ENTRY_BTN_BASE,
  PreviewKindIcon,
  PreviewReadingPane,
  WorldbookEntryList,
} from "./ProjectSourcePreviewParts";
import { ProjectVariableUsage } from "./ProjectVariableUsage";
import type { ProjectExternalLinksSummary } from "./project-external-links";
import { type PreviewTab, useProjectPreview } from "./useProjectPreview";
import { variableHighestRiskBadge } from "./variableRiskLabels";
import {
  buildWorldbookGroups,
  defaultPreviewKind,
  filterWorldbookGroups,
  findWorldbookTokenEstimate,
  formatPreviewEntryName,
  PREVIEW_KIND_META,
  PREVIEW_KINDS,
  VERSION_DRIFT_ERROR,
} from "./worldbookPreview";

const TAB_ACTIVE: Record<PreviewTab, string> = {
  worldbook: "border-b-kind-worldbook text-kind-worldbook",
  regex: "border-b-kind-regex text-kind-regex",
  start: "border-b-kind-start text-kind-start",
  links: "border-b-accent text-accent-strong",
  variables: "border-b-accent text-accent-strong",
};
type PreviewProps = {
  project: ProjectDetail;
  projectType?: ProjectType;
  projectTitle?: string;
  versionLabel: string | null;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
};

function PreviewSheetBody({ children }: { children: ReactNode }) {
  const registerScrollBody = useSheetScrollBodyRef();
  return (
    <div ref={registerScrollBody} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {children}
    </div>
  );
}

export function ProjectSourcePreview({ loggedIn, ...props }: PreviewProps & { loggedIn: boolean }) {
  if (!loggedIn) return <p className="m-0 text-compact text-muted">登录后可查看条目内容预览。</p>;
  return <MemberPreview {...props} />;
}

function MemberPreview({ project, projectType, projectTitle, versionLabel, authorTokenEstimate }: PreviewProps) {
  const resolvedProjectType = projectType ?? project.projectType;
  const resolvedProjectTitle = projectTitle ?? project.title;
  const formatContext = useMemo(
    () => ({ projectType: resolvedProjectType, projectTitle: resolvedProjectTitle }),
    [resolvedProjectType, resolvedProjectTitle],
  );
  const [modalOpen, setModalOpen] = useState(false);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const [selectedTab, setTab] = useState<PreviewTab>(() => defaultPreviewKind(project.entries));
  const previewKind =
    selectedTab === "links" || selectedTab === "variables" ? defaultPreviewKind(project.entries) : selectedTab;
  const { previewData, previewLoading, previewError, summary, linksSummary, linksScanning, variables, retry } =
    useProjectPreview(project, selectedTab, modalOpen);
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewEntryKey, setPreviewEntryKey] = useState<string | null>(null);
  const [mobileReading, setMobileReading] = useState(false);
  const [behaviorOpen, setBehaviorOpen] = useState(false);
  const isCompactPreview = useMediaQuery("(max-width: 900px)", modalOpen);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each tab or dialog transition starts a fresh reading position.
  useEffect(() => {
    setPreviewSearch("");
    setPreviewEntryKey(null);
    setMobileReading(false);
  }, [selectedTab, modalOpen]);

  const formattedVersion = versionLabel ? `v${versionLabel.replace(/^v/i, "")}` : null;

  const handleTabChange = (kind: PreviewTab) => {
    setTab(kind);
    setMobileReading(false);
  };

  const handleOpenChange = (open: boolean) => {
    setModalOpen(open);
    if (!open) setMobileReading(false);
  };

  const totalLoaded = previewData?.entries.length ?? 0;
  const allWorldbookGroups = useMemo(
    () => (previewKind === "worldbook" && previewData ? buildWorldbookGroups(previewData.entries) : []),
    [previewKind, previewData],
  );

  const filteredEntries = useMemo(() => {
    if (previewKind === "worldbook") return [];
    const query = previewSearch.trim().toLocaleLowerCase();
    return (previewData?.entries ?? []).filter((entry) => {
      if (!query) return true;
      const formattedName = formatPreviewEntryName(entry, previewKind, formatContext);
      return `${formattedName} ${entry.name} ${entry.key}`.toLocaleLowerCase().includes(query);
    });
  }, [previewData, previewSearch, previewKind, formatContext]);

  const worldbookGroups = useMemo(
    () => (previewKind === "worldbook" ? filterWorldbookGroups(allWorldbookGroups, previewSearch, formatContext) : []),
    [previewKind, allWorldbookGroups, previewSearch, formatContext],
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
    () => (previewKind === "worldbook" ? findWorldbookTokenEstimate(worldbookGroups, selectedPreview?.key) : null),
    [previewKind, worldbookGroups, selectedPreview?.key],
  );
  const variableSummary = useMemo(
    () =>
      variables !== undefined ? summarizeVariableUsage(variables.variableUsage) : (project.variableSummary ?? null),
    [variables, project.variableSummary],
  );
  const variableRiskBadge = variableSummary ? variableHighestRiskBadge(variableSummary.highestRisk) : null;

  return (
    <section className={DETAIL_SECTION_CLASS}>
      <div className={DETAIL_SECTION_HEAD_CLASS}>
        <h3>
          <Layers aria-hidden="true" />
          <span>条目内容预览</span>
        </h3>
        {formattedVersion ? <span className={DETAIL_SECTION_BADGE_CLASS}>{formattedVersion}</span> : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="m-0 text-sm text-ink">
              {[
                ...PREVIEW_KINDS.map(
                  (kind) => `${PREVIEW_KIND_META[kind].label} ${project.entries[kind]} ${PREVIEW_KIND_META[kind].unit}`,
                ),
                variableSummary ? `变量影响 ${variableSummary.total} 项` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {variableRiskBadge ? (
              <Badge tone={variableRiskBadge.tone} size="xs" title={variableRiskBadge.description}>
                变量写入{variableRiskBadge.label}
              </Badge>
            ) : null}
          </div>
          <p className="m-0 text-compact text-muted">安装前请核对条目内容、外部链接和变量影响。</p>
        </div>
        <button
          type="button"
          className="inline-flex max-preview:w-full min-h-9.5 items-center justify-center gap-2 rounded-md border border-accent/45 bg-accent/15 px-4 py-1.5 text-sm font-medium text-accent-strong transition-colors hover:border-accent hover:bg-accent/20 [&_svg]:size-3.5 [&_svg]:flex-none"
          ref={previewOpener}
          aria-haspopup="dialog"
          onClick={() => {
            if (selectedTab !== "links" && selectedTab !== "variables" && !project.entries[selectedTab])
              setTab(defaultPreviewKind(project.entries));
            setModalOpen(true);
          }}
        >
          <Maximize2 aria-hidden="true" />
          <span>打开内容预览窗口</span>
        </button>
      </div>
      <Dialog open={modalOpen} onOpenChange={handleOpenChange}>
        <DialogContent
          maxWidth="max-w-[1120px]"
          mobileSheet="dismissible"
          onSheetDismiss={() => handleOpenChange(false)}
          layout="stack"
          heightLimit="preview"
          className="preview-modal h-[min(86dvh,840px)] bg-bg p-0 min-[769px]:max-preview:inset-0 min-[769px]:max-preview:left-0 min-[769px]:max-preview:top-0 min-[769px]:max-preview:h-dvh min-[769px]:max-preview:max-h-dvh min-[769px]:max-preview:w-full min-[769px]:max-preview:max-w-none min-[769px]:max-preview:translate-x-0 min-[769px]:max-preview:translate-y-0 min-[769px]:max-preview:rounded-none min-[769px]:max-preview:border-0 [&>button.close]:z-[4]"
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            previewOpener.current?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader
            className={clsx(
              "relative z-[3] flex flex-none flex-col gap-2.5 border-b border-border-strong bg-surface pb-0 pl-5 pr-13 pt-3.5 max-preview:px-3.5 max-preview:pt-3 max-sheet:pt-1.5",
              mobileReading && "max-preview:pb-3 max-sheet:pb-2.5",
            )}
          >
            <div className="flex min-h-7.5 min-w-0 items-center gap-2.5 min-[769px]:max-preview:pr-11">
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
            <DialogDescription className="sr-only">
              浏览作品的世界书、正则、开局设定、外部链接与变量影响
            </DialogDescription>
            <PreviewTabs
              entries={project.entries}
              variableSummary={variableSummary}
              linksSummary={linksSummary}
              linksScanning={linksScanning}
              selectedTab={selectedTab}
              mobileReading={mobileReading}
              handleTabChange={handleTabChange}
            />
          </DialogHeader>

          <PreviewSheetBody>
            {variables ? (
              <LongcatScrollArea
                className="min-h-0 min-w-0 flex-1"
                viewportClassName="overscroll-contain [&>*]:overflow-visible"
                scrollbarLabel="变量影响滚动条"
              >
                <ProjectVariableUsage value={variables.variableUsage} />
              </LongcatScrollArea>
            ) : null}
            {previewLoading ? (
              <div className="grid flex-1 place-items-center p-6">
                <p className="m-0 text-compact text-muted">
                  {selectedTab === "links"
                    ? "正在异步汇总外部链接…"
                    : selectedTab === "variables"
                      ? "正在读取变量影响…"
                      : `正在读取${PREVIEW_KIND_META[previewKind].label}条目…`}
                </p>
              </div>
            ) : null}
            {summary ? (
              <LongcatScrollArea
                className="min-h-0 min-w-0 flex-1"
                viewportClassName="overscroll-contain [&>*]:overflow-visible"
                scrollbarLabel="外部链接滚动条"
              >
                <ProjectExternalLinks summary={summary} error={previewError} retry={retry} />
              </LongcatScrollArea>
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
                        className="min-h-9 w-full rounded-md border border-border-strong bg-surface-raised px-2.5 py-1.5 text-compact pointer-coarse:text-base text-ink"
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
                  mobileReading={isCompactPreview && mobileReading}
                  onMobileBack={() => setMobileReading(false)}
                />
              </div>
            ) : null}
          </PreviewSheetBody>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function PreviewTabs({
  entries,
  variableSummary,
  linksSummary,
  linksScanning,
  selectedTab,
  mobileReading,
  handleTabChange,
}: {
  entries: ProjectDetail["entries"];
  variableSummary: VariableUsageSummary | null;
  linksSummary: ProjectExternalLinksSummary | null;
  linksScanning: boolean;
  selectedTab: PreviewTab;
  mobileReading: boolean;
  handleTabChange: (tab: PreviewTab) => void;
}) {
  const tabs: PreviewTab[] = [...PREVIEW_KINDS, "links", "variables"];
  const variableRiskBadge = variableSummary ? variableHighestRiskBadge(variableSummary.highestRisk) : null;
  const linksRiskBadge = linksSummary ? externalLinkHighestRiskBadge(linksSummary.highestRisk) : null;
  const variableTabTitle = variableSummary
    ? `变量影响：共 ${variableSummary.total} 项（${variableSummary.writeCount} 项修改，${variableSummary.readCount} 项读取）${variableRiskBadge ? ` · ${variableRiskBadge.description}` : ""}`
    : undefined;
  const linksTabTitle = linksSummary
    ? `外部链接：共 ${linksSummary.totalLinks} 条（${linksSummary.hostCount} 个域名${linksSummary.untrustedCount > 0 ? `，${linksSummary.untrustedCount} 条非可信` : ""}）${linksRiskBadge ? ` · ${linksRiskBadge.description}` : ""}`
    : linksScanning
      ? "正在异步汇总外部链接…"
      : undefined;
  return (
    <div
      className={clsx(
        "flex max-w-full gap-1 overflow-x-auto [scrollbar-width:none] max-preview:gap-1.5",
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
          title={kind === "variables" ? variableTabTitle : kind === "links" ? linksTabTitle : undefined}
          className={clsx(
            "inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap border-0 border-b-2 border-transparent bg-transparent px-3 py-2 text-sm text-muted hover:text-ink max-preview:flex-auto max-preview:gap-1 max-preview:px-1 max-[360px]:text-xs max-preview:text-compact [&_svg]:size-3.5 max-preview:[&_svg]:hidden",
            selectedTab === kind && TAB_ACTIVE[kind],
          )}
          onClick={() => handleTabChange(kind)}
        >
          {kind === "variables" ? (
            <>
              <Variable aria-hidden="true" />
              <span>
                变量影响
                {variableSummary ? <span className="max-preview:hidden">（{variableSummary.total}）</span> : null}
              </span>
              {variableRiskBadge ? (
                <Badge
                  tone={variableRiskBadge.tone}
                  size="xs"
                  className="max-preview:px-1.5 max-preview:py-0 max-preview:text-[10px]"
                >
                  {variableRiskBadge.label}
                </Badge>
              ) : null}
            </>
          ) : kind === "links" ? (
            <>
              <Link2 aria-hidden="true" />
              <span>
                外部链接
                {linksSummary ? <span className="max-preview:hidden">（{linksSummary.totalLinks}）</span> : null}
              </span>
              {linksRiskBadge ? (
                <Badge
                  tone={linksRiskBadge.tone}
                  size="xs"
                  className="max-preview:px-1.5 max-preview:py-0 max-preview:text-[10px]"
                >
                  <span className="max-preview:hidden">{linksRiskBadge.label}</span>
                  <span className="hidden max-preview:inline">{linksRiskBadge.compactLabel}</span>
                </Badge>
              ) : null}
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
