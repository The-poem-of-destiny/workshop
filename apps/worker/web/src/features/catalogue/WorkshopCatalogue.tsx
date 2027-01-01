import { clsx } from "clsx";
import { ArrowUp, ChevronDown, FoldVertical, LayoutGrid, List, SlidersHorizontal, X } from "lucide-react";
import { type FocusEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatUserErrorDetail, type MeResponse, type ProjectSummary, type ReportError } from "../../api";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { LoadErrorPanel } from "../../components/ui/error-state";
import type { ToastInput } from "../../components/ui/toast";
import type { InstallState } from "../installed/projectInstallState";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import { CATALOGUE_HEADING_CLASS } from "../projects/CardMetaParts";
import { CollectionAuthorBanner } from "../projects/CollectionAuthorBanner";
import { type DiscoveryPool, ProjectCard } from "../projects/ProjectCard";
import type { SubscriptionMutations } from "../projects/subscriptionUpdates";
import { useExpiryTick } from "../projects/useDiscoveryPresentationTime";
import { CatalogueLoadMoreFooter } from "./CatalogueLoadMore";
import { CatalogueSkeletonCards } from "./CatalogueSkeleton";
import {
  type CatalogueAnchor,
  captureCatalogueAnchor,
  catalogueCardFocusTarget,
  catalogueHeaderBottom,
  restoreCatalogueAnchor,
} from "./catalogueViewport";
import { canHideProject } from "./hideProject";
import type { CatalogueState } from "./useCatalogue";
import { SORTS } from "./useCatalogueFilters";
import { useHideProject } from "./useHideProject";

const ACTIVE_FILTER_CHIP_CLASS =
  "inline-flex max-w-full min-h-7.5 items-center gap-1.25 rounded-md border border-accent/45 bg-accent/14 px-2.25 py-0.5 text-left text-compact font-medium text-[#e9d7b7] [overflow-wrap:anywhere] transition-colors hover:border-accent/72 hover:bg-accent/22 hover:text-[#f8eed9] max-sm:min-h-9.5 [&_svg]:size-3 [&_svg]:flex-none [&_svg]:opacity-70";

function revealCardFocus({ currentTarget, relatedTarget, target }: FocusEvent<HTMLDivElement>) {
  // Only adjust keyboard moves within the grid, not focus restored from a dialog or browser Back.
  if (!currentTarget.contains(relatedTarget) || !target.matches(":focus-visible")) return;
  if (target.closest(".card-more[open]")) return;
  const delta = target.getBoundingClientRect().top - catalogueHeaderBottom(currentTarget) - 8;
  if (delta < 0) window.scrollBy({ top: Math.floor(delta), behavior: "auto" });
}

function CatalogueUpdateNotice({
  available,
  loadingMore,
  onUpdate,
}: {
  available: boolean;
  loadingMore: boolean;
  onUpdate: (trigger: HTMLButtonElement) => void;
}) {
  const [focused, setFocused] = useState(false);
  // If the update is withdrawn while its button has keyboard focus, keep that focus until it moves.
  if (!available && !focused) return null;
  const inactive = !available || loadingMore;
  return (
    <div className="fixed bottom-[max(20px,calc(env(safe-area-inset-bottom,0px)_+_12px))] left-5 z-30 inline-flex items-center gap-2 rounded-full border border-accent/38 bg-[#14171f]/96 p-1 pl-3 text-compact text-ink shadow-lg max-sm:left-3 max-sm:bottom-[max(14px,calc(env(safe-area-inset-bottom,0px)_+_10px))]">
      <span role="status">{available ? "目录有更新" : "当前没有待查看的更新"}</span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="rounded-full aria-disabled:cursor-default aria-disabled:opacity-60"
        aria-disabled={inactive}
        tabIndex={available ? undefined : -1}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={(event) => {
          if (!inactive) onUpdate(event.currentTarget);
        }}
      >
        查看更新
      </Button>
    </div>
  );
}

function CatalogueBackToTop({ toolbarRef }: { toolbarRef: RefObject<HTMLDivElement | null> }) {
  const [visible, setVisible] = useState(false);

  const getScrollTarget = useCallback(() => {
    const { scrollY, innerHeight } = window;
    if (scrollY <= Math.max(480, innerHeight * 0.8)) return null;
    const toolbar = toolbarRef.current;
    if (!toolbar) return 0;
    const top = Math.max(0, scrollY + toolbar.getBoundingClientRect().top - catalogueHeaderBottom(toolbar) - 12);
    // The toolbar can sit below the fold. Allow for fractional pixels when scrolling settles.
    return scrollY - top > 1 ? top : null;
  }, [toolbarRef]);

  useEffect(() => {
    function updateVisibility(): void {
      setVisible(getScrollTarget() !== null);
    }
    updateVisibility();
    // Discovery, header wrapping and host toolbar insets can move the target without a scroll.
    let frame = 0;
    function scheduleUpdate(): void {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateVisibility);
    }
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(document.body);
    window.addEventListener("scroll", updateVisibility, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateVisibility);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [getScrollTarget]);

  if (!visible) return null;

  function scrollToToolbar(): void {
    const top = getScrollTarget();
    if (top === null) {
      setVisible(false);
      return;
    }
    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const behavior: ScrollBehavior = prefersReducedMotion ? "auto" : "smooth";
    window.scrollTo({ top, behavior });
  }

  return (
    <button
      type="button"
      className="back-to-top-btn fixed right-[calc(20px_+_var(--longcat-viewport-gutter,0px))] bottom-[max(20px,calc(env(safe-area-inset-bottom,0px)_+_12px))] z-30 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-accent/38 bg-[#14171f]/88 px-3.5 text-compact font-medium text-ink shadow-[0_8px_24px_rgba(0,0,0,0.36)] backdrop-blur-sm transition-all duration-150 hover:-translate-y-px hover:border-accent/65 hover:bg-[#1c202b]/96 hover:text-accent-strong motion-reduce:hover:translate-y-0 max-sm:right-3 max-sm:bottom-[max(14px,calc(env(safe-area-inset-bottom,0px)_+_10px))] max-sm:px-3"
      aria-label="回到顶部"
      title="回到顶部"
      onClick={scrollToToolbar}
    >
      <ArrowUp className="size-3.75" aria-hidden="true" />
      <span>顶部</span>
    </button>
  );
}

function catalogueGridClassName(layout: "cards" | "list", compact: boolean): string {
  if (compact) {
    return clsx(
      "catalogue-grid lg:px-[clamp(8px,2vw,40px)]",
      layout === "list" ? "compact-catalogue-list" : "compact-catalogue-grid",
    );
  }
  return clsx(
    "catalogue-grid lg:px-[clamp(8px,2vw,40px)]",
    layout === "list"
      ? "catalogue-list flex flex-col gap-3.5 max-sm:gap-2.5"
      : "grid grid-cols-[repeat(auto-fill,minmax(min(clamp(256px,14.5vw,294px),calc(50%_-_var(--catalogue-gap)_/_2)),1fr))] gap-[var(--catalogue-gap)] [--catalogue-gap:clamp(16px,1.25vw,22px)] max-sm:[--catalogue-gap:9px]",
  );
}

function CatalogueViewActions({
  isMobile,
  hasFilters,
  onOpenMobileFilters,
  layout,
  compact,
  onLayoutChange,
  onCompactToggle,
}: {
  isMobile: boolean;
  hasFilters: boolean;
  onOpenMobileFilters: () => void;
  layout: "cards" | "list";
  compact: boolean;
  onLayoutChange: (mode: "cards" | "list") => void;
  onCompactToggle: () => void;
}) {
  return (
    <div className="flex items-center gap-2 max-sm:gap-1.5">
      {isMobile ? (
        <button
          type="button"
          className={clsx(
            "inline-flex min-h-[var(--toolbar-control-height)] items-center gap-1.25 whitespace-nowrap rounded-md border px-2.5 py-1 text-compact transition-colors hover:border-accent/45 hover:bg-accent/12 hover:text-accent-strong",
            hasFilters
              ? "border-accent/45 bg-accent/12 text-accent-strong"
              : "border-border-strong bg-white/3 text-muted",
          )}
          aria-label="筛选条件"
          onClick={onOpenMobileFilters}
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          <span>筛选</span>
        </button>
      ) : null}
      <button
        type="button"
        aria-pressed={compact}
        aria-label="简约模式"
        title="切换简约模式：精简简介与次要标签，浏览更紧凑"
        onClick={onCompactToggle}
        className={`compact-toggle ${compact ? "compact-toggle-active" : "compact-toggle-inactive"}`}
      >
        <FoldVertical className="size-[15px] shrink-0" aria-hidden="true" />
        <span>简约</span>
      </button>
      <fieldset className="m-0 flex items-center gap-1.5 border-0 p-0" aria-label="浏览布局">
        {(["cards", "list"] as const).map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={layout === mode}
            title={mode === "cards" ? "卡片式" : "列表式"}
            aria-label={mode === "cards" ? "卡片式" : "列表式"}
            className="grid size-[var(--toolbar-control-height)] flex-none place-items-center rounded-md border border-border bg-transparent text-muted aria-pressed:border-accent/45 aria-pressed:bg-accent/14 aria-pressed:text-accent-strong [&_svg]:size-3.75"
            onClick={() => onLayoutChange(mode)}
          >
            {mode === "cards" ? <LayoutGrid aria-hidden="true" /> : <List aria-hidden="true" />}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

export function WorkshopCatalogue({
  catalogue,
  isMobile,
  onOpenMobileFilters,
  me,
  discoveryPoolById,
  subscribedIds,
  subscriptionRead,
  reloadSubscriptions,
  subscriptionMutations,
  installationState,
  installing,
  onInstall,
  installGuidance,
  onUpdate,
  onUninstall,
  onLogin,
  onEditProject,
  setError,
  pushToast,
  detailOpener,
  setSelected,
  onDiscordPrompt,
}: {
  catalogue: CatalogueState;
  isMobile: boolean;
  onOpenMobileFilters: () => void;
  me: MeResponse["user"] | null;
  discoveryPoolById: ReadonlyMap<string, DiscoveryPool | null>;
  subscribedIds: ReadonlySet<string>;
  subscriptionRead: "loading" | "ready" | "failed";
  reloadSubscriptions: () => Promise<ProjectSummary[]>;
  subscriptionMutations: SubscriptionMutations;
  installationState: (project: ProjectSummary) => InstallState;
  installing: boolean;
  onInstall: (project: ProjectSummary) => void;
  installGuidance: string | null;
  onUpdate: (project: ProjectSummary) => void;
  onUninstall: (project: ProjectSummary) => void;
  onLogin: () => void;
  onEditProject: (project: ProjectSummary) => void;
  setError: ReportError;
  pushToast: (input: ToastInput) => void;
  detailOpener: RefObject<HTMLElement | null>;
  setSelected: (project: ProjectSummary | null) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
}) {
  const {
    hasFilters,
    total,
    period,
    setPeriod,
    search,
    setSearch,
    projectTypes,
    setProjectTypes,
    includeContained,
    setIncludeContained,
    author,
    setAuthor,
    collection,
    setCollection,
    tags,
    removeTag,
    tagLimitMessage,
    clearFilters,
    sort,
    setSort,
    layout,
    setLayout,
    compact,
    setCompact,
    listLoading,
    refreshingPublications,
    loadingMore,
    loadMoreError,
    listError,
    loadedQuery,
    queryKey,
    projects,
    setListRetry,
    loadMore,
    nextCursor,
    toolbarRef,
    gridRef,
    hasUpdate,
    applyUpdate,
  } = catalogue;
  const now = Date.now();
  const newWorkWindow = 7 * 24 * 60 * 60 * 1000;
  let nextExpiry = Number.POSITIVE_INFINITY;
  const cards = !listLoading && loadedQuery === queryKey ? projects : [];
  function catalogueBadge(project: ProjectSummary) {
    if (compact) return null;
    const pool = discoveryPoolById.get(project.id);
    if (pool) return pool;
    if (pool === undefined && project.editorialRecommended) return "recommended";
    if (sort === "published" || !project.publishedAt) return null;
    const published = Date.parse(project.publishedAt);
    if (published <= now && now < published + newWorkWindow) {
      nextExpiry = Math.min(nextExpiry, published + newWorkWindow);
      return "recent";
    }
    return null;
  }
  const searchTerm = search.trim();
  const installHintScope = JSON.stringify([queryKey, layout, compact, installGuidance]);
  const [installHint, setInstallHint] = useState<{ projectId: string; message: string; scope: string } | null>(null);
  useEffect(() => {
    setInstallHint((current) => (current?.scope === installHintScope ? current : null));
  }, [installHintScope]);
  const handleInstall = useCallback(
    (project: ProjectSummary) => {
      if (installGuidance) {
        setInstallHint({ projectId: project.id, message: installGuidance, scope: installHintScope });
      } else {
        onInstall(project);
      }
    },
    [installGuidance, installHintScope, onInstall],
  );
  const hide = useHideProject(me, setError, (project) => {
    setListRetry((value) => value + 1);
    pushToast({ tone: "success", message: `已将「${project.title}」设为私有并从公开目录隐藏。` });
  });
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const refreshAnchor = useRef<{ anchor: CatalogueAnchor; focusTrigger: HTMLButtonElement | null } | null>(null);
  const pendingViewAnchorRef = useRef<{ viewKey: string; top: number } | null>(null);
  const viewKey = `${layout}:${compact ? "1" : "0"}`;

  const anchorViewChange = useCallback(
    (nextLayout: "cards" | "list", nextCompact: boolean) => {
      const nextKey = `${nextLayout}:${nextCompact ? "1" : "0"}`;
      if (nextKey === viewKey) return;
      const toolbarTop = toolbarRef.current?.getBoundingClientRect().top ?? null;
      if (toolbarTop !== null) pendingViewAnchorRef.current = { viewKey: nextKey, top: toolbarTop };
    },
    [viewKey, toolbarRef],
  );

  const handleLayoutChange = useCallback(
    (mode: "cards" | "list") => {
      if (mode === layout) return;
      anchorViewChange(mode, compact);
      setLayout(mode);
    },
    [anchorViewChange, compact, layout, setLayout],
  );

  const handleCompactToggle = useCallback(() => {
    anchorViewChange(layout, !compact);
    setCompact((value) => !value);
  }, [anchorViewChange, compact, layout, setCompact]);

  useLayoutEffect(() => {
    const anchor = pendingViewAnchorRef.current;
    if (!anchor || anchor.viewKey !== viewKey) return;
    pendingViewAnchorRef.current = null;
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const nextTop = toolbar.getBoundingClientRect().top;
    const delta = nextTop - anchor.top;
    if (Math.abs(delta) > 1) {
      window.scrollBy({ top: delta, behavior: "auto" });
    }
  }, [viewKey, toolbarRef]);

  useLayoutEffect(() => {
    const pending = refreshAnchor.current;
    const toolbar = toolbarRef.current;
    if (hasUpdate || !pending || !toolbar) return;
    refreshAnchor.current = null;
    const grid = gridRef.current;
    const card = restoreCatalogueAnchor(toolbar, grid, pending.anchor);
    const { activeElement, body } = toolbar.ownerDocument;
    const trigger = pending.focusTrigger;
    if (!trigger || (activeElement !== trigger && (trigger.isConnected || activeElement !== body))) return;
    const target = card ? catalogueCardFocusTarget(toolbar, grid, card) : headingRef.current;
    target?.focus({ preventScroll: true });
  }, [hasUpdate, toolbarRef, gridRef]);

  const handleOpenProject = useCallback(
    (item: ProjectSummary, opener: HTMLElement) => {
      detailOpener.current = opener;
      setSelected(item);
    },
    [detailOpener, setSelected],
  );

  const handleToggleSubscription = useCallback(
    (project: ProjectSummary, trigger: HTMLElement | null) => {
      if (!me) {
        onLogin();
        return;
      }
      if (subscriptionRead !== "ready") {
        if (subscriptionRead === "failed")
          void reloadSubscriptions().catch((reason) => setError(formatUserErrorDetail(reason)));
        return;
      }
      const next = !subscribedIds.has(project.id);
      void subscriptionMutations
        .writeSubscription(project, next)
        .then((applied) => {
          if (!applied) return;
          const label = next ? "已订阅" : "已取消订阅";
          pushToast({
            tone: "success",
            message: label,
            description: project.title,
            announcement: `${label}：${project.title}`,
            dedupeKey: `subscription:${project.id}`,
            returnFocus: trigger,
          });
        })
        .catch((reason) => setError(formatUserErrorDetail(reason)));
    },
    [me, onLogin, subscriptionRead, reloadSubscriptions, subscribedIds, subscriptionMutations, pushToast, setError],
  );

  const section = (
    <section className="catalogue-section flex min-w-0 flex-col" aria-label="作品目录">
      <CollectionAuthorBanner
        author={author}
        collection={collection}
        total={loadedQuery === queryKey ? total : null}
        onSelectAuthor={setAuthor}
        onSelectCollection={setCollection}
        onClearScope={() => {
          setAuthor(null);
          setCollection(null);
        }}
      />

      {hasFilters ? (
        <section className="mb-3.5 flex flex-wrap items-center gap-1.5 max-sm:mb-2.5" aria-label="当前筛选条件">
          <span className="text-xs text-dim max-sm:hidden">当前筛选</span>
          {searchTerm ? (
            <button
              type="button"
              className={clsx(ACTIVE_FILTER_CHIP_CLASS, "max-w-[75%] max-sm:max-w-full")}
              onClick={() => setSearch("")}
              aria-label={`移除搜索：${searchTerm}`}
              title={searchTerm}
            >
              <span className="min-w-0 truncate">搜索：{searchTerm}</span>
              <X aria-hidden="true" />
            </button>
          ) : null}
          {projectTypes.map((type) => (
            <button
              key={type}
              type="button"
              className={ACTIVE_FILTER_CHIP_CLASS}
              onClick={() => setProjectTypes(projectTypes.filter((value) => value !== type))}
              title={`移除主要分类 ${type}`}
            >
              主要分类：{type}
              <X aria-hidden="true" />
            </button>
          ))}
          {includeContained ? (
            <button type="button" className={ACTIVE_FILTER_CHIP_CLASS} onClick={() => setIncludeContained(false)}>
              同时满足多个主要分类
              <X aria-hidden="true" />
            </button>
          ) : null}
          {collection ? (
            <button
              type="button"
              className={ACTIVE_FILTER_CHIP_CLASS}
              onClick={() => setCollection(null)}
              title="退出合集筛选"
            >
              合集：{collection.title}
              <X aria-hidden="true" />
            </button>
          ) : null}
          {author ? (
            <button
              type="button"
              className={ACTIVE_FILTER_CHIP_CLASS}
              onClick={() => setAuthor(null)}
              title="移除作者筛选"
            >
              作者：{author.name}
              <X aria-hidden="true" />
            </button>
          ) : null}
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={ACTIVE_FILTER_CHIP_CLASS}
              onClick={() => removeTag(tag)}
              title={`移除标签 ${tag}`}
            >
              标签：{tag}
              <X aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            className="rounded border-0 bg-transparent px-1.75 py-0.75 text-xs text-accent hover:text-accent-strong hover:underline"
            onClick={clearFilters}
          >
            清除全部
          </button>
        </section>
      ) : null}

      {tagLimitMessage ? (
        <p className="text-compact text-warning" role="status">
          {tagLimitMessage}
        </p>
      ) : null}

      <div
        className="mb-5.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border pb-3.5 max-sm:mb-2.5 max-sm:gap-x-2 max-sm:gap-y-1.5 max-sm:pb-2"
        ref={toolbarRef}
      >
        <div className="mr-auto flex flex-wrap items-baseline gap-x-3.5 gap-y-1.5">
          <h2 ref={headingRef} tabIndex={-1} className={CATALOGUE_HEADING_CLASS}>
            {collection ? "合集内作品" : author ? "该作者的作品" : hasFilters ? "筛选结果" : "全部作品"}
          </h2>
          <p className="list-range m-0 text-sm leading-[1.55] text-muted max-sm:text-xs" tabIndex={-1}>
            {listLoading ? (
              "加载中…"
            ) : loadedQuery !== queryKey ? (
              "加载失败"
            ) : projects.length === 0 ? (
              `共 ${total} 个项目`
            ) : (
              <>
                共 {total} 个项目
                {nextCursor || projects.length < total ? (
                  <span className="max-sm:hidden"> · 已显示 {projects.length} 个</span>
                ) : null}
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 max-sm:order-3 max-sm:w-full max-sm:justify-between max-sm:gap-1.5">
          <nav
            className="sorts m-0 flex flex-wrap items-center gap-1 border-0 bg-transparent p-0 max-sm:gap-0.5 max-sm:py-0.5"
            aria-label="排序"
          >
            {SORTS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={clsx(
                  "inline-flex min-h-[var(--toolbar-control-height)] items-center rounded border px-2.5 py-1 text-sm transition-colors max-sm:px-2 max-sm:py-0 max-sm:text-compact",
                  sort === value
                    ? "border-accent/42 bg-accent/14 text-[#e8d5b5]"
                    : "border-border bg-transparent text-muted hover:border-border-strong hover:bg-white/[0.045] hover:text-ink",
                )}
                onClick={() => setSort(value)}
              >
                {label}
              </button>
            ))}
          </nav>
          {sort === "downloads" || sort === "likes" ? (
            <div className="relative inline-flex items-center max-sm:ml-auto">
              <select
                className="min-h-[var(--toolbar-control-height)] cursor-pointer appearance-none rounded-md border border-accent/28 bg-accent/8 py-1 pr-6.5 pl-2.5 text-compact leading-tight text-[#e2d1b3] hover:border-accent/50 hover:bg-accent/14 max-sm:pr-5.5 max-sm:pl-2 max-sm:text-xs pointer-coarse:text-base max-sm:pointer-coarse:text-base"
                aria-label="统计周期"
                value={period}
                onChange={(event) => setPeriod(event.target.value as typeof period)}
              >
                <option value="all" className="bg-[#1b1e26] text-ink">
                  全部时间
                </option>
                <option value="7d" className="bg-[#1b1e26] text-ink">
                  最近 7 天
                </option>
                <option value="15d" className="bg-[#1b1e26] text-ink">
                  最近 15 天
                </option>
                <option value="30d" className="bg-[#1b1e26] text-ink">
                  最近 30 天
                </option>
                <option value="90d" className="bg-[#1b1e26] text-ink">
                  最近 90 天
                </option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 size-3 text-accent" aria-hidden="true" />
            </div>
          ) : null}
        </div>
        <CatalogueViewActions
          isMobile={isMobile}
          hasFilters={hasFilters}
          onOpenMobileFilters={onOpenMobileFilters}
          layout={layout}
          compact={compact}
          onLayoutChange={handleLayoutChange}
          onCompactToggle={handleCompactToggle}
        />
      </div>

      {!listLoading && loadedQuery !== queryKey ? (
        <LoadErrorPanel
          className="mx-auto my-9 w-[min(480px,100%)]"
          title="作品目录加载失败"
          description="这只是暂时读取失败，重新加载后即可恢复浏览。"
          error={listError}
          onRetry={() => setListRetry((value) => value + 1)}
        />
      ) : null}

      <div
        className={catalogueGridClassName(layout, compact)}
        ref={gridRef}
        aria-busy={listLoading || refreshingPublications}
        onFocusCapture={revealCardFocus}
      >
        {listLoading ? (
          <CatalogueSkeletonCards layout={layout} compact={compact} count={layout === "list" ? 6 : 8} />
        ) : (
          cards.map((project) => {
            const isAuthor = me?.id === project.author.id;
            const canHide = canHideProject(project, me);
            return (
              <ProjectCard
                key={project.id}
                project={project}
                layout={layout}
                compact={compact}
                subscribed={me && subscriptionRead !== "ready" ? subscriptionRead : subscribedIds.has(project.id)}
                subscribing={subscriptionMutations.pendingWrites.has(project.id)}
                installState={installationState(project)}
                installing={installing}
                catalogueBadge={catalogueBadge(project)}
                canEdit={isAuthor}
                canHide={canHide}
                onOpen={handleOpenProject}
                onAuthor={setAuthor}
                onDiscordPrompt={onDiscordPrompt}
                onInstall={handleInstall}
                installHint={
                  installHint?.scope === installHintScope && installHint.projectId === project.id ? installHint : null
                }
                onUpdate={onUpdate}
                onUninstall={onUninstall}
                onToggleSubscription={handleToggleSubscription}
                onEdit={onEditProject}
                onHide={hide.request}
              />
            );
          })
        )}
        {loadingMore ? (
          <CatalogueSkeletonCards layout={layout} compact={compact} count={layout === "list" ? 3 : 4} />
        ) : null}
      </div>

      {!listLoading && loadedQuery === queryKey && projects.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 rounded-[10px] border border-dashed border-border px-5 py-14 text-center text-muted">
          <p className="m-0 text-base text-ink">{hasFilters ? "没有符合条件的项目" : "暂无项目"}</p>
          <p className="mb-2 mt-0 text-sm text-dim">
            {hasFilters
              ? "试试减少筛选条件，或清除后重新浏览。"
              : "稍后再来看看，或者从 SillyTavern 内打开工坊安装项目。"}
          </p>
          {hasFilters ? (
            <Button type="button" variant="secondary" onClick={clearFilters}>
              清除筛选
            </Button>
          ) : null}
        </div>
      ) : null}

      <CatalogueLoadMoreFooter
        visible={!listLoading && loadedQuery === queryKey && projects.length > 0}
        loadedCount={projects.length}
        total={total}
        nextCursor={nextCursor}
        loadingMore={loadingMore || refreshingPublications}
        loadMoreError={loadMoreError}
        onLoadMore={loadMore}
      />

      <CatalogueUpdateNotice
        key={queryKey}
        available={hasUpdate}
        loadingMore={loadingMore}
        onUpdate={(trigger) =>
          applyUpdate((ids) => {
            const toolbar = toolbarRef.current;
            if (toolbar) {
              refreshAnchor.current = {
                anchor: captureCatalogueAnchor(toolbar, gridRef.current, ids),
                focusTrigger: trigger.ownerDocument.activeElement === trigger ? trigger : null,
              };
            }
          })
        }
      />
      <CatalogueBackToTop toolbarRef={toolbarRef} />
      <ConfirmDialog
        open={hide.target !== null}
        title="隐藏项目"
        description={
          hide.target
            ? `将把「${hide.target.title}」设为私有并从公开目录中移除，可随时在「我的项目」或管理面板中恢复公开。`
            : undefined
        }
        confirmLabel="确认隐藏"
        danger
        busy={hide.busy}
        onConfirm={() => void hide.confirm()}
        onCancel={hide.cancel}
      />
    </section>
  );
  useExpiryTick(nextExpiry);
  return section;
}
