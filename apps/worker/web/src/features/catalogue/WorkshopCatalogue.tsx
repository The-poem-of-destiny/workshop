import { ArrowUp, FoldVertical, LayoutGrid, List, SlidersHorizontal, X } from "lucide-react";
import { type FocusEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, formatUserError, type MeResponse, type ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import type { ToastInput } from "../../components/ui/toast";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import { CollectionAuthorBanner } from "../projects/CollectionAuthorBanner";
import { type DiscoveryPool, ProjectCard } from "../projects/ProjectCard";
import type { InstallState } from "../projects/ProjectDetail";
import { CatalogueLoadMoreFooter } from "./CatalogueLoadMore";
import { CatalogueSkeletonCards } from "./CatalogueSkeleton";
import type { CatalogueState } from "./useCatalogue";
import { SORTS } from "./useCatalogueFilters";

async function findAdminProjectRowVersion(projectId: string, search: string): Promise<number | null> {
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await api.adminProjects(search, cursor);
    const match = result.items.find((item) => item.id === projectId);
    if (match) return match.rowVersion;
    if (!result.nextCursor) return null;
    cursor = result.nextCursor;
  }
  return null;
}

async function resolveProjectRowVersion(project: ProjectSummary, me: MeResponse["user"]): Promise<number> {
  if (me.id === project.author.id) {
    const mine = await api.myProjects();
    const match = mine.items.find((item) => item.project.id === project.id);
    if (match) return match.rowVersion;
  }
  if (me.role === "owner" || me.role === "reviewer") {
    const byTitle = await findAdminProjectRowVersion(project.id, project.title);
    if (byTitle !== null) return byTitle;
    const byAuthor = await findAdminProjectRowVersion(project.id, project.author.name);
    if (byAuthor !== null) return byAuthor;
  }
  throw new Error("未找到项目最新状态，请刷新页面后重试。");
}

function revealCardFocus({ currentTarget, relatedTarget, target }: FocusEvent<HTMLDivElement>) {
  // Only adjust keyboard moves within the grid, not focus restored from a dialog or browser Back.
  if (!currentTarget.contains(relatedTarget) || !target.matches(":focus-visible")) return;
  if (target.closest(".card-more[open]")) return;
  const header = document.querySelector(".site-header");
  if (!header) return;
  const delta = target.getBoundingClientRect().top - header.getBoundingClientRect().bottom - 8;
  if (delta < 0) window.scrollBy({ top: Math.floor(delta), behavior: "instant" });
}

function CatalogueBackToTop({ toolbarRef }: { toolbarRef: RefObject<HTMLDivElement | null> }) {
  const [visible, setVisible] = useState(false);

  const getScrollTarget = useCallback(() => {
    const { scrollY, innerHeight } = window;
    if (scrollY <= Math.max(480, innerHeight * 0.8)) return null;
    const toolbar = toolbarRef.current;
    if (!toolbar) return 0;
    const headerHeight =
      Number.parseFloat(getComputedStyle(toolbar).getPropertyValue("--header-height")) ||
      document.querySelector<HTMLElement>(".workshop-header")?.getBoundingClientRect().height ||
      0;
    const top = Math.max(0, scrollY + toolbar.getBoundingClientRect().top - headerHeight - 12);
    // The toolbar can sit below the fold. Allow for fractional pixels when scrolling settles.
    return scrollY - top > 1 ? top : null;
  }, [toolbarRef]);

  useEffect(() => {
    function updateVisibility(): void {
      setVisible(getScrollTarget() !== null);
    }
    updateVisibility();
    // Discovery can move the toolbar without a scroll. Read after the header's resize observer updates its height.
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
    <button type="button" className="back-to-top-btn" aria-label="回到顶部" title="回到顶部" onClick={scrollToToolbar}>
      <ArrowUp aria-hidden="true" />
      <span>顶部</span>
    </button>
  );
}

function catalogueGridClassName(layout: "cards" | "list", compact: boolean): string {
  if (!compact) return `grid catalogue-grid${layout === "list" ? " catalogue-list" : ""}`;
  return layout === "list" ? "catalogue-grid compact-catalogue-list" : "catalogue-grid compact-catalogue-grid";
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
    <div className="catalogue-view-actions">
      {isMobile ? (
        <button
          type="button"
          className={`mobile-filter-btn${hasFilters ? " is-active" : ""}`}
          aria-label="筛选条件"
          onClick={onOpenMobileFilters}
        >
          <SlidersHorizontal aria-hidden="true" />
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
      <fieldset className="layout-switch" aria-label="浏览布局">
        {(["cards", "list"] as const).map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={layout === mode}
            title={mode === "cards" ? "卡片式" : "列表式"}
            aria-label={mode === "cards" ? "卡片式" : "列表式"}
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
  onSubscriptionChange,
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
  onSubscriptionChange: (projectId: string, subscribed: boolean, project?: ProjectSummary) => void;
  installationState: (project: ProjectSummary) => InstallState;
  installing: boolean;
  onInstall: (project: ProjectSummary) => void;
  installGuidance: string | null;
  onUpdate: (project: ProjectSummary) => void;
  onUninstall: (project: ProjectSummary) => void;
  onLogin: () => void;
  onEditProject: (project: ProjectSummary) => void;
  setError: (message: string | null, detail?: string | null) => void;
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
    loadedQuery,
    queryKey,
    projects,
    setListRetry,
    loadMore,
    nextCursor,
  } = catalogue;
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
  const [subscribingIds, setSubscribingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hideTarget, setHideTarget] = useState<ProjectSummary | null>(null);
  const [hideBusy, setHideBusy] = useState(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const pendingViewAnchorRef = useRef<{ viewKey: string; top: number } | null>(null);
  const viewKey = `${layout}:${compact ? "1" : "0"}`;

  const anchorViewChange = useCallback(
    (nextLayout: "cards" | "list", nextCompact: boolean) => {
      const nextKey = `${nextLayout}:${nextCompact ? "1" : "0"}`;
      if (nextKey === viewKey) return;
      const toolbarTop = toolbarRef.current?.getBoundingClientRect().top ?? null;
      if (toolbarTop !== null) pendingViewAnchorRef.current = { viewKey: nextKey, top: toolbarTop };
    },
    [viewKey],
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
      window.scrollBy({ top: delta, behavior: "instant" as ScrollBehavior });
    }
  }, [viewKey]);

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
          void reloadSubscriptions().catch((reason) => setError(formatUserError(reason)));
        return;
      }
      if (subscribingIds.has(project.id)) return;
      const next = !subscribedIds.has(project.id);
      setSubscribingIds((previous) => {
        const updated = new Set(previous);
        updated.add(project.id);
        return updated;
      });
      void api
        .setSubscription(project.id, next)
        .then(() => {
          onSubscriptionChange(project.id, next, project);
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
        .catch((reason) => setError(formatUserError(reason)))
        .finally(() => {
          setSubscribingIds((previous) => {
            const updated = new Set(previous);
            updated.delete(project.id);
            return updated;
          });
        });
    },
    [
      me,
      onLogin,
      subscriptionRead,
      reloadSubscriptions,
      subscribingIds,
      subscribedIds,
      onSubscriptionChange,
      pushToast,
      setError,
    ],
  );

  async function confirmHideProject(): Promise<void> {
    if (!hideTarget || !me || hideBusy) return;
    setHideBusy(true);
    setError(null);
    try {
      const rowVersion = await resolveProjectRowVersion(hideTarget, me);
      await api.setVisibility(hideTarget.id, rowVersion, "private");
      const hiddenTitle = hideTarget.title;
      setHideTarget(null);
      setListRetry((value) => value + 1);
      pushToast({ tone: "success", message: `已将「${hiddenTitle}」设为私有并从公开目录隐藏。` });
    } catch (reason) {
      setError(formatUserError(reason));
    } finally {
      setHideBusy(false);
    }
  }
  return (
    <section className="catalogue-section" aria-label="作品目录">
      <CollectionAuthorBanner
        author={author}
        collection={collection}
        total={total}
        onSelectAuthor={setAuthor}
        onSelectCollection={setCollection}
        onClearScope={() => {
          setAuthor(null);
          setCollection(null);
        }}
      />

      {hasFilters ? (
        <section className="active-filters" aria-label="当前筛选条件">
          <span className="active-filters-label">当前筛选</span>
          {searchTerm ? (
            <button
              type="button"
              className="filter-chip active search-chip"
              onClick={() => setSearch("")}
              aria-label={`移除搜索：${searchTerm}`}
              title={searchTerm}
            >
              <span>搜索：{searchTerm}</span>
              <X aria-hidden="true" />
            </button>
          ) : null}
          {projectTypes.map((type) => (
            <button
              key={type}
              type="button"
              className="filter-chip active"
              onClick={() => setProjectTypes(projectTypes.filter((value) => value !== type))}
              title={`移除主要分类 ${type}`}
            >
              主要分类：{type}
              <X aria-hidden="true" />
            </button>
          ))}
          {includeContained ? (
            <button type="button" className="filter-chip active" onClick={() => setIncludeContained(false)}>
              同时满足多个主要分类
              <X aria-hidden="true" />
            </button>
          ) : null}
          {collection ? (
            <button
              type="button"
              className="filter-chip active"
              onClick={() => setCollection(null)}
              title="退出合集筛选"
            >
              合集：{collection.title}
              <X aria-hidden="true" />
            </button>
          ) : null}
          {author ? (
            <button type="button" className="filter-chip active" onClick={() => setAuthor(null)} title="移除作者筛选">
              作者：{author.name}
              <X aria-hidden="true" />
            </button>
          ) : null}
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className="filter-chip active"
              onClick={() => removeTag(tag)}
              title={`移除标签 ${tag}`}
            >
              标签：{tag}
              <X aria-hidden="true" />
            </button>
          ))}
          <button type="button" className="active-filters-clear" onClick={clearFilters}>
            清除全部
          </button>
        </section>
      ) : null}

      {tagLimitMessage ? (
        <p className="catalogue-filter-message" role="status">
          {tagLimitMessage}
        </p>
      ) : null}

      <div className="catalogue-toolbar" ref={toolbarRef}>
        <div className="catalogue-toolbar-lead">
          <h2 className="catalogue-heading">
            {collection ? "合集内作品" : author ? "该作者的作品" : hasFilters ? "筛选结果" : "全部作品"}
          </h2>
          <p className="list-range" tabIndex={-1}>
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
                  <span className="list-range-detail"> · 已显示 {projects.length} 个</span>
                ) : null}
              </>
            )}
          </p>
        </div>
        <div className="catalogue-sort-group">
          <nav className="sorts" aria-label="排序">
            {SORTS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={sort === value ? "active" : ""}
                onClick={() => setSort(value)}
              >
                {label}
              </button>
            ))}
          </nav>
          {sort === "downloads" || sort === "likes" ? (
            <select
              className="period-select"
              aria-label="统计周期"
              value={period}
              onChange={(event) => setPeriod(event.target.value as typeof period)}
            >
              <option value="all">全部时间</option>
              <option value="7d">最近 7 天</option>
              <option value="15d">最近 15 天</option>
              <option value="30d">最近 30 天</option>
              <option value="90d">最近 90 天</option>
            </select>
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
        <div className="catalogue-load-error" role="alert">
          <p>作品目录加载失败，请稍后重试。</p>
          <button type="button" className="catalogue-retry-btn" onClick={() => setListRetry((value) => value + 1)}>
            重新加载
          </button>
        </div>
      ) : null}

      <div
        className={catalogueGridClassName(layout, compact)}
        aria-busy={listLoading || refreshingPublications}
        onFocusCapture={revealCardFocus}
      >
        {listLoading ? (
          <CatalogueSkeletonCards layout={layout} compact={compact} count={layout === "list" ? 6 : 8} />
        ) : (
          (loadedQuery === queryKey ? projects : []).map((project) => {
            const isAuthor = me?.id === project.author.id;
            const canHide = isAuthor || me?.role === "owner" || me?.role === "reviewer";
            return (
              <ProjectCard
                key={project.id}
                project={project}
                layout={layout}
                compact={compact}
                subscribed={me && subscriptionRead !== "ready" ? subscriptionRead : subscribedIds.has(project.id)}
                subscribing={subscribingIds.has(project.id)}
                installState={installationState(project)}
                installing={installing}
                discoveryPool={discoveryPoolById.get(project.id)}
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
                onHide={setHideTarget}
              />
            );
          })
        )}
        {loadingMore ? (
          <CatalogueSkeletonCards layout={layout} compact={compact} count={layout === "list" ? 3 : 4} />
        ) : null}
      </div>

      {!listLoading && loadedQuery === queryKey && projects.length === 0 ? (
        <div className="catalogue-empty">
          <p className="catalogue-empty-title">{hasFilters ? "没有符合条件的项目" : "暂无项目"}</p>
          <p className="catalogue-empty-hint">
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

      <CatalogueBackToTop toolbarRef={toolbarRef} />
      <ConfirmDialog
        open={hideTarget !== null}
        title="隐藏项目"
        description={
          hideTarget
            ? `将把「${hideTarget.title}」设为私有并从公开目录中移除，可随时在「我的项目」或管理面板中恢复公开。`
            : undefined
        }
        confirmLabel="确认隐藏"
        danger
        busy={hideBusy}
        onConfirm={() => void confirmHideProject()}
        onCancel={() => setHideTarget(null)}
      />
    </section>
  );
}
