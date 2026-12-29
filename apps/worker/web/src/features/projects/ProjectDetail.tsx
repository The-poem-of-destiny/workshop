import type { ProjectType } from "@workshop/domain";
import { clsx } from "clsx";
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Code2,
  Compass,
  Download,
  FileText,
  FolderOpen,
  GitBranch,
  Heart,
  History,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type {
  MeResponse,
  ProjectDetail as ProjectDetailResponse,
  ProjectSummary,
  ReportRequiredError,
} from "../../api";
import { projectTypeBadgeClass } from "../../components/ui/badge";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { LoadErrorPanel } from "../../components/ui/error-state";
import { LongcatScrollbar } from "../../components/ui/longcat-scrollbar";
import { Markdown } from "../../lib/markdown";
import { prefetchTurnstileToken } from "../../lib/turnstile";
import { ManualContentProjectEntry } from "../installed/ManualContent";
import {
  canInstallToNewLocation,
  type InstallScanRegexScope,
  type InstallState,
} from "../installed/projectInstallState";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import {
  contentKindBadgeClass,
  DETAIL_ACTION_BTN_CLASS,
  DETAIL_PRIMARY_BTN_CLASS,
  DETAIL_SECTION_BADGE_CLASS,
  DETAIL_SECTION_CLASS,
  DETAIL_SECTION_HEAD_CLASS,
  DETAIL_SUBTLE_BTN_CLASS,
  RAIL_SECTION_CLASS,
} from "./detailStyles";
import { ProjectCommunity } from "./ProjectCommunity";
import { ProjectExperienceNotes } from "./ProjectExperienceNotes";
import { ProjectMedia } from "./ProjectMedia";
import { ProjectRequirements } from "./ProjectRequirements";
import { ProjectSourcePreview } from "./ProjectSourcePreview";
import { projectDate } from "./projectDate";
import { UploadDateIcon } from "./projectDateIcons";
import type { SubscriptionMutations } from "./subscriptionUpdates";
import { TokenEstimateRailSection } from "./TokenEstimateRailSection";
import type { ReportDetailExitState } from "./useDetailExitState";
import { type ProjectInteractions, withInteractionCounts } from "./useProjectInteractions";
import type { PublishedDetail } from "./usePublishedDetail";

const installLabels: Record<InstallState, string> = {
  notInstalled: "安装",
  upToDate: "已是最新",
  updateAvailable: "更新",
  localChanged: "更新（覆盖本地修改）",
  scanIncomplete: "修复安装",
  needsRepair: "修复并重新安装",
  versionUnknown: "预览应用当前版",
};

const DESCRIPTION_COLLAPSE_HEIGHT = 380;
const CHANGELOG_COLLAPSE_HEIGHT = 240;
const INSTALLED_STATUS_CLASS =
  "m-0 border-l-2 border-l-accent bg-accent-soft px-2.5 py-2 text-compact leading-normal text-[#ddcfb9]";

function CollapsibleMarkdown({
  text,
  maxHeight,
  maxHeightClass,
  fadeHeightClass,
  markdownClassName,
  expandLabel,
  collapseLabel,
}: {
  text: string;
  maxHeight: number;
  maxHeightClass: string;
  fadeHeightClass: string;
  markdownClassName: string;
  expandLabel: string;
  collapseLabel: string;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [collapsible, setCollapsible] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const measure = () => {
      setCollapsible(node.scrollHeight > maxHeight + 24);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [maxHeight]);

  const collapsed = collapsible && !expanded;

  return (
    <div className="flex flex-col gap-2.5">
      <div ref={contentRef} className={clsx("relative", collapsed && maxHeightClass, collapsed && "overflow-hidden")}>
        <Markdown text={text} className={markdownClassName} />
        {collapsed ? (
          <div
            className={clsx(
              "pointer-events-none absolute inset-x-0 bottom-0 bg-[linear-gradient(to_bottom,transparent,var(--surface)_88%)]",
              fadeHeightClass,
            )}
            aria-hidden="true"
          />
        ) : null}
      </div>
      {collapsible ? (
        <button
          type="button"
          className={DETAIL_SUBTLE_BTN_CLASS}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          <span>{expanded ? collapseLabel : expandLabel}</span>
        </button>
      ) : null}
    </div>
  );
}

function CollapsibleDescription({ text }: { text: string }) {
  return (
    <CollapsibleMarkdown
      text={text}
      maxHeight={DESCRIPTION_COLLAPSE_HEIGHT}
      maxHeightClass="max-h-[380px]"
      fadeHeightClass="h-24"
      markdownClassName="m-0 text-base leading-[1.75] text-ink [&_blockquote]:text-[inherit] [&_li]:text-[inherit] [&_p]:text-[inherit]"
      expandLabel="展开全部简介"
      collapseLabel="收起简介"
    />
  );
}

function DetailChangelogSection({ changelog, versionLabel }: { changelog: string; versionLabel: string | null }) {
  if (!changelog) return null;
  return (
    <section
      className={`${DETAIL_SECTION_CLASS} border-accent/25 bg-[linear-gradient(180deg,rgba(207,169,110,0.05),var(--surface)_72px)]`}
      aria-label="更新日志"
    >
      <div className={DETAIL_SECTION_HEAD_CLASS}>
        <h3>
          <History aria-hidden="true" />
          <span>更新日志</span>
        </h3>
        {versionLabel ? <span className={DETAIL_SECTION_BADGE_CLASS}>v{versionLabel.replace(/^v/i, "")}</span> : null}
      </div>
      <CollapsibleMarkdown
        text={changelog}
        maxHeight={CHANGELOG_COLLAPSE_HEIGHT}
        maxHeightClass="max-h-[240px]"
        fadeHeightClass="h-20"
        markdownClassName="text-sm text-ink"
        expandLabel="展开全部更新日志"
        collapseLabel="收起更新日志"
      />
    </section>
  );
}

function DetailRailCollections({
  collections,
  onCollection,
}: {
  collections: NonNullable<ProjectDetailResponse["collections"]>;
  onCollection?: (collection: { id: string; title: string }) => void;
}) {
  const [collectionsOpen, setCollectionsOpen] = useState(true);
  if (collections.length === 0) return null;
  return (
    <section className={`${RAIL_SECTION_CLASS} gap-0 overflow-hidden p-0`} aria-label="所属合集">
      <button
        type="button"
        className="flex w-full items-center gap-2 border-0 bg-transparent px-3.5 py-2.5 text-left text-compact font-semibold text-ink hover:bg-white/5"
        aria-expanded={collectionsOpen}
        onClick={() => setCollectionsOpen((prev) => !prev)}
      >
        <FolderOpen className="size-3.5 flex-none text-accent" aria-hidden="true" />
        <span>所属合集</span>
        <span className="text-xs font-medium tabular-nums text-dim">{collections.length}</span>
        <span className="ml-auto inline-flex text-muted [&_svg]:size-3.5" aria-hidden="true">
          {collectionsOpen ? <ChevronUp /> : <ChevronDown />}
        </span>
      </button>
      {collectionsOpen ? (
        <div className="flex flex-col border-t border-border">
          {collections.map((col) => (
            <button
              key={col.id}
              type="button"
              className="group flex w-full flex-col gap-1 border-0 border-b border-l-2 border-b-border border-l-transparent bg-transparent px-3.5 py-2.5 text-left text-ink transition-colors last:border-b-0 hover:border-l-accent hover:bg-accent-soft"
              title={col.description || `查看合集「${col.title}」内的全部作品`}
              onClick={() => onCollection?.({ id: col.id, title: col.title })}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <strong className="min-w-0 truncate text-sm font-semibold text-ink group-hover:text-accent-strong">
                  {col.title}
                </strong>
                <span className="inline-flex flex-none items-center gap-0.5 text-xs tabular-nums text-muted">
                  {col.projectCount} 个作品
                  <ChevronRight className="size-3.5 opacity-75" aria-hidden="true" />
                </span>
              </div>
              {col.description ? <p className="m-0 truncate text-xs leading-snug text-dim">{col.description}</p> : null}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ArchivedProjectBanner({ archivedAt }: { archivedAt?: string | null }) {
  if (!archivedAt) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-lg border border-accent-border bg-accent-soft px-3.5 py-2 text-compact leading-normal text-ink"
      role="status"
    >
      <strong className="text-accent-strong">已归档</strong>
      <span>作者已将本作品归档（{archivedAt.slice(0, 10)}）。</span>
    </div>
  );
}

function DetailDialog({
  opener,
  onClose,
  children,
}: {
  opener: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        maxWidth="max-w-[1320px]"
        mobileSheet="dismissible"
        onSheetDismiss={onClose}
        layout="stack"
        heightLimit="detail"
        className="detail h-[min(92dvh,980px)] p-0 min-[769px]:max-preview:h-[calc(100dvh_-_16px)] min-[769px]:max-preview:max-h-[calc(100dvh_-_16px)] min-[769px]:max-preview:w-[calc(100vw_-_16px)]"
        aria-modal="true"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = opener.current?.isConnected
            ? opener.current
            : document.querySelector<HTMLElement>("[data-detail-return], .list-range");
          target?.focus({ preventScroll: true });
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

type DetailInstallation = {
  onInstall: (p: ProjectSummary) => void;
  onUpdate: (p: ProjectSummary) => void;
  onUninstall: (p: ProjectSummary) => void;
  installationState: (project: ProjectSummary) => InstallState;
  installationScan?: InstallScanRegexScope | null;
  installing: boolean;
  installBlock: string | null;
  installedWorldbook: string | null;
};

export function DetailInstallCard({
  project,
  loggedIn,
  onLogin,
  onInstall,
  onUpdate,
  onUninstall,
  installationState,
  installationScan,
  installing,
  installBlock,
  installedWorldbook,
}: DetailInstallation & { project: ProjectSummary; loggedIn: boolean; onLogin: () => void }) {
  const installState = installationState(project);
  const showInstallButton = canInstallToNewLocation(project, installState, installationScan);
  const hasInstalledInstance = installationScan
    ? installationScan.instances.some((instance) => instance.projectId === project.id)
    : installState !== "notInstalled" && installState !== "needsRepair";
  return (
    <section
      className={`${RAIL_SECTION_CLASS} border-accent/30 bg-[linear-gradient(160deg,rgba(207,169,110,0.08),var(--surface)_65%)]`}
      aria-label="安装与状态"
    >
      {installedWorldbook ? <p className={INSTALLED_STATUS_CLASS}>已安装至：{installedWorldbook}</p> : null}
      {installState === "upToDate" ? (
        <p className={INSTALLED_STATUS_CLASS}>当前已是最新版本</p>
      ) : installState === "updateAvailable" ? (
        <p className={INSTALLED_STATUS_CLASS}>有新版本可更新</p>
      ) : installState === "localChanged" ? (
        <p className={INSTALLED_STATUS_CLASS}>本地条目有改动，预览后可选择替换更新</p>
      ) : installState === "versionUnknown" ? (
        <p className={INSTALLED_STATUS_CLASS}>已安装，本地版本未知</p>
      ) : installState === "needsRepair" ? (
        <p className={INSTALLED_STATUS_CLASS}>检测到该作品存在异常或残留内容，可直接修复并重新安装</p>
      ) : installState === "scanIncomplete" ? (
        <p className={INSTALLED_STATUS_CLASS}>已安装（需重新核对内容）</p>
      ) : null}
      {installBlock ? (
        <p className="m-0 text-compact leading-normal text-accent-strong" role="status">
          {installBlock}
        </p>
      ) : !loggedIn ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${DETAIL_PRIMARY_BTN_CLASS} min-h-9.5 flex-auto`} onClick={onLogin}>
            使用 Discord 登录后安装
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {installState !== "notInstalled" ? (
            <button
              type="button"
              className={`${DETAIL_PRIMARY_BTN_CLASS} min-h-9.5 flex-auto`}
              disabled={installing || installState === "upToDate"}
              onClick={() => (installState === "needsRepair" ? onInstall(project) : onUpdate(project))}
            >
              {installing ? "处理中…" : installLabels[installState]}
            </button>
          ) : null}
          {showInstallButton ? (
            <button
              type="button"
              className={`${installState === "notInstalled" ? DETAIL_PRIMARY_BTN_CLASS : DETAIL_ACTION_BTN_CLASS} min-h-9.5 flex-auto`}
              disabled={installing}
              onClick={() => onInstall(project)}
            >
              {installState === "notInstalled" ? "安装到角色卡 / 世界书" : "安装到新位置"}
            </button>
          ) : null}
          {import.meta.env.VITE_WORKSHOP_MANUAL_ASSOCIATION === "1" ? (
            <ManualContentProjectEntry project={project} disabled={installing} />
          ) : null}
          {installState !== "notInstalled" && hasInstalledInstance ? (
            <button
              type="button"
              className={`${DETAIL_ACTION_BTN_CLASS} min-h-9.5 flex-auto`}
              disabled={installing}
              onClick={() => onUninstall(project)}
            >
              卸载
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

export function ProjectDetail({
  published,
  onClose,
  onAuthor,
  onCollection,
  onDiscordPrompt,
  onTag,
  onProjectType,
  onLogin,
  onError,
  subscriptionMutations,
  interactions,
  loggedIn,
  currentUser,
  opener,
  reportDetailExitState,
  ...installation
}: DetailInstallation & {
  published: PublishedDetail;
  onClose: () => void;
  onAuthor: (author: { id: string; name: string }) => void;
  onCollection?: (collection: { id: string; title: string }) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
  onTag: (tag: string) => void;
  onProjectType: (type: ProjectType) => void;
  onLogin: () => void;
  onError: ReportRequiredError;
  subscriptionMutations: SubscriptionMutations;
  interactions: ProjectInteractions;
  loggedIn: boolean;
  currentUser?: MeResponse["user"] | null;
  opener: RefObject<HTMLElement | null>;
  reportDetailExitState: ReportDetailExitState;
}) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const scrollContentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (loggedIn) {
      void prefetchTurnstileToken();
    }
  }, [loggedIn]);

  const { detail, error, retry } = published;
  const project = detail && withInteractionCounts(detail, interactions.interaction?.counts);
  const updatedDate = projectDate(detail?.updatedAt).full;
  const publishedDate = projectDate(detail?.publishedAt).full;
  const versionLabel = detail?.versionLabel ?? null;
  const description = detail?.description?.trim() ?? "";
  const changelog = detail?.changelog?.trim() ?? "";

  return (
    <DetailDialog opener={opener} onClose={onClose}>
      <DialogHeader className="flex-none border-b border-border bg-surface/95 py-3 pl-6 pr-13 max-sheet:px-3.5 max-sheet:pb-2.5 max-sheet:pt-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <DialogTitle className="m-0 min-w-0 pr-0 font-serif text-md font-semibold leading-tight tracking-[0.02em] text-ink [overflow-wrap:anywhere]">
            {project?.title ?? "作品详情"}
          </DialogTitle>
          {project ? (
            <button
              type="button"
              className="ml-auto inline-flex min-h-9 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 text-compact leading-none text-muted transition-colors hover:border-accent/45 hover:text-ink max-[900px]:hidden [&_svg]:size-3.5 [&_svg]:flex-none"
              aria-expanded={!railCollapsed}
              aria-controls="detail-summary-rail"
              title={railCollapsed ? "展开右侧信息栏" : "收起右侧信息栏"}
              onClick={() => setRailCollapsed((value) => !value)}
            >
              {railCollapsed ? <PanelRightOpen aria-hidden="true" /> : <PanelRightClose aria-hidden="true" />}
              <span>{railCollapsed ? "展开信息栏" : "收起信息栏"}</span>
            </button>
          ) : null}
        </div>
        <DialogDescription className="sr-only">项目详情</DialogDescription>
      </DialogHeader>
      {detail && project ? (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <DialogBody
            ref={scrollBodyRef}
            className="flex flex-col px-6 pb-7 pt-5 max-[900px]:p-3 max-sm:overflow-x-hidden max-sm:px-3.5 max-sm:pb-6 max-sm:pt-3 data-[longcat-scroll-host=enabled]:pr-15"
          >
            <div ref={scrollContentRef} className="flex min-w-0 flex-col gap-3.5">
              <div className="m-0 flex flex-col gap-1.5">
                <ArchivedProjectBanner archivedAt={project.archivedAt} />
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <section className="m-0 inline-flex flex-wrap items-center gap-1.5" aria-label="项目分类">
                    <button
                      type="button"
                      className={projectTypeBadgeClass(
                        project.projectType,
                        "rounded-full border border-border px-2.5 py-0.5 leading-relaxed hover:border-accent-border",
                      )}
                      data-type={project.projectType}
                      title={`查看主要分类「${project.projectType}」的全部项目`}
                      onClick={() => onProjectType(project.projectType)}
                    >
                      {project.projectType}
                    </button>
                  </section>
                  {project.includedTypes.length > 0 ? (
                    <section
                      className="detail-included-types m-0 inline-flex flex-wrap items-center gap-1.5"
                      aria-label="次要分类"
                    >
                      {project.includedTypes.map((type) => (
                        <span
                          key={type}
                          className="inline-flex max-w-full items-center rounded-full border border-border bg-white/5 px-2.5 py-0.5 text-xs leading-relaxed text-[#c6c3bb] [overflow-wrap:anywhere]"
                        >
                          {type}
                        </span>
                      ))}
                    </section>
                  ) : null}
                </div>
                {project.tags.length ? (
                  <fieldset className="detail-tags m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0">
                    <legend className="sr-only">项目标签</legend>
                    {project.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="detail-tag rounded-full border border-border bg-transparent px-2.5 py-0.5 text-xs leading-relaxed text-muted [overflow-wrap:anywhere] hover:border-accent-border hover:text-ink"
                        onClick={() => onTag(tag)}
                      >
                        #{tag}
                      </button>
                    ))}
                  </fieldset>
                ) : null}
              </div>
              <div
                className={clsx(
                  "grid min-w-0 items-start gap-x-6 gap-y-5 max-[900px]:grid-cols-1 max-sm:gap-3",
                  railCollapsed
                    ? "grid-cols-1"
                    : "grid-cols-[minmax(0,1.85fr)_minmax(300px,360px)] grid-rows-[auto_1fr]",
                )}
              >
                <ProjectMedia key={project.id} project={project} gallery={detail.gallery} />
                <aside
                  id="detail-summary-rail"
                  className={clsx(
                    "sticky top-0 col-start-2 row-span-2 row-start-1 flex max-h-[calc(100dvh_-_140px)] min-w-0 flex-col gap-3 overflow-y-auto [scrollbar-width:thin] max-[900px]:static max-[900px]:col-start-1 max-[900px]:row-span-1 max-[900px]:row-start-2 max-[900px]:flex max-[900px]:max-h-none max-[900px]:overflow-y-visible",
                    railCollapsed && "hidden",
                  )}
                  aria-label="项目信息与操作"
                >
                  <DetailInstallCard {...installation} project={project} loggedIn={loggedIn} onLogin={onLogin} />

                  <section className={RAIL_SECTION_CLASS} aria-label="作者与项目资料">
                    <div className="m-0 flex flex-wrap items-center justify-between gap-2">
                      <button
                        className="author link m-0 inline-flex items-center gap-2 border-0 bg-transparent p-0 text-sm text-ink hover:text-accent"
                        type="button"
                        onClick={() => onAuthor(project.author)}
                      >
                        {project.author.avatarUrl && project.author.avatarUrl !== failedAvatarUrl ? (
                          <img
                            src={project.author.avatarUrl}
                            alt=""
                            className="size-7 rounded-full object-cover"
                            onError={() => setFailedAvatarUrl(project.author.avatarUrl)}
                          />
                        ) : (
                          <span className="grid size-7 place-items-center rounded-full bg-border text-compact text-ink">
                            {project.author.name.slice(0, 1)}
                          </span>
                        )}
                        <span>{project.author.name}</span>
                      </button>
                      <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-compact text-muted empty:hidden [&_svg]:size-3.5 [&_svg]:flex-none">
                        {versionLabel ? (
                          <span className="inline-flex items-center gap-1.5">
                            <GitBranch aria-hidden="true" />v{versionLabel.replace(/^v/i, "")}
                          </span>
                        ) : null}
                        {project.schemaVersion ? <span>适配 {project.schemaVersion}</span> : null}
                      </p>
                    </div>
                    <dl
                      className="m-0 grid grid-cols-2 gap-x-3.5 gap-y-1.5 [&_svg]:size-3.5 [&_svg]:flex-none"
                      aria-label="项目数据"
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <dt className={contentKindBadgeClass("worldbook", "px-1.5 py-0.5")} data-kind="worldbook">
                          <BookOpen aria-hidden="true" />
                          世界书
                        </dt>
                        <dd className="m-0 text-compact text-ink">{project.entries.worldbook} 条</dd>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <dt className={contentKindBadgeClass("regex", "px-1.5 py-0.5")} data-kind="regex">
                          <Code2 aria-hidden="true" />
                          正则
                        </dt>
                        <dd className="m-0 text-compact text-ink">{project.entries.regex} 条</dd>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <dt className={contentKindBadgeClass("start", "px-1.5 py-0.5")} data-kind="start">
                          <Compass aria-hidden="true" />
                          开局设定
                        </dt>
                        <dd className="m-0 text-compact text-ink">{project.entries.start} 项</dd>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <dt className="inline-flex items-center gap-1.5 text-compact text-muted">
                          <Download aria-hidden="true" />
                          下载
                        </dt>
                        <dd className="m-0 text-compact text-ink">{project.counts.downloads}</dd>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <dt className="inline-flex items-center gap-1.5 text-compact text-muted">
                          <Heart aria-hidden="true" />
                          点赞
                        </dt>
                        <dd className="m-0 text-compact text-ink">{project.counts.likes}</dd>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <dt className="inline-flex items-center gap-1.5 text-compact text-muted">
                          <Bookmark aria-hidden="true" />
                          订阅
                        </dt>
                        <dd className="m-0 text-compact text-ink">{project.counts.subscriptions}</dd>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <dt className="inline-flex items-center gap-1.5 whitespace-nowrap text-compact text-muted">
                          <History aria-hidden="true" />
                          更新
                        </dt>
                        <dd className="m-0 whitespace-nowrap text-compact text-ink">{updatedDate}</dd>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <dt className="inline-flex items-center gap-1.5 whitespace-nowrap text-compact text-muted">
                          <UploadDateIcon />
                          首发
                        </dt>
                        <dd className="m-0 whitespace-nowrap text-compact text-ink">{publishedDate}</dd>
                      </div>
                    </dl>
                  </section>

                  <TokenEstimateRailSection
                    tokenEstimate={detail.tokenEstimate}
                    authorTokenEstimate={detail.authorTokenEstimate}
                  />

                  {detail.collections ? (
                    <DetailRailCollections collections={detail.collections} onCollection={onCollection} />
                  ) : null}

                  <ProjectCommunity
                    project={project}
                    discordThreadUrl={detail.discordThreadUrl}
                    loggedIn={loggedIn}
                    currentUser={currentUser}
                    onLogin={onLogin}
                    onError={onError}
                    subscriptionMutations={subscriptionMutations}
                    interactions={interactions}
                    reportDetailExitState={reportDetailExitState}
                    onDiscordPrompt={onDiscordPrompt}
                  />
                  <ProjectExperienceNotes
                    key={`${detail.id}:${detail.publishedVersionId}:${loggedIn}`}
                    projectId={detail.id}
                    reportDetailExitState={reportDetailExitState}
                    loggedIn={loggedIn}
                    onLogin={onLogin}
                  />
                </aside>
                <section className="col-start-1 row-start-2 flex min-w-0 flex-col gap-5 max-[900px]:row-start-3">
                  <section className={DETAIL_SECTION_CLASS}>
                    <div className={DETAIL_SECTION_HEAD_CLASS}>
                      <h3>
                        <FileText aria-hidden="true" />
                        <span>作品介绍</span>
                      </h3>
                    </div>
                    {description ? (
                      <CollapsibleDescription
                        key={`${detail.id}:${detail.publishedVersionId ?? ""}`}
                        text={description}
                      />
                    ) : (
                      <p className="m-0 text-sm leading-[1.75] text-muted">暂无作品介绍。</p>
                    )}
                  </section>
                  <DetailChangelogSection
                    key={`${detail.id}:${detail.publishedVersionId ?? ""}`}
                    changelog={changelog}
                    versionLabel={versionLabel}
                  />
                  {detail.requirements ? <ProjectRequirements value={detail.requirements} /> : null}
                  <ProjectSourcePreview
                    key={`${detail.id}:${detail.publishedVersionId ?? ""}`}
                    project={detail}
                    projectType={project.projectType}
                    projectTitle={detail.title}
                    versionLabel={versionLabel}
                    loggedIn={loggedIn}
                    authorTokenEstimate={detail.authorTokenEstimate}
                  />
                </section>
              </div>
            </div>
          </DialogBody>
          <LongcatScrollbar targetRef={scrollBodyRef} contentRef={scrollContentRef} />
        </div>
      ) : (
        <DialogBody className="flex flex-col gap-3.5 px-6 pb-7 pt-5 max-[900px]:p-3">
          {error ? (
            <LoadErrorPanel title="无法加载作品详情" error={error} onRetry={retry} />
          ) : (
            <p className="m-0 text-compact text-muted" role="status">
              正在加载详情…
            </p>
          )}
        </DialogBody>
      )}
    </DetailDialog>
  );
}
