import { clsx } from "clsx";
import { ArrowUp, ChevronDown, LayoutGrid, List, SlidersHorizontal, X } from "lucide-react";
import { type FocusEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, formatUserError, type MeResponse, type ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { type SuccessNotice, SuccessToast } from "../../components/ui/success-toast";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import { CATALOGUE_HEADING_CLASS } from "../projects/CardMetaParts";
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
    <button
      type="button"
      className="back-to-top-btn fixed right-5 bottom-[max(20px,calc(env(safe-area-inset-bottom,0px)_+_12px))] z-30 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-accent/38 bg-[#14171f]/88 px-3.5 text-compact font-medium text-ink shadow-[0_8px_24px_rgba(0,0,0,0.36)] backdrop-blur-sm transition-all duration-150 hover:-translate-y-px hover:border-accent/65 hover:bg-[#1c202b]/96 hover:text-accent-strong motion-reduce:hover:translate-y-0 max-sm:right-3 max-sm:bottom-[max(14px,calc(env(safe-area-inset-bottom,0px)_+_10px))] max-sm:px-3"
      aria-label="回到顶部"
      title="回到顶部"
      onClick={scrollToToolbar}
    >
      <ArrowUp className="size-3.75" aria-hidden="true" />
      <span>顶部</span>
    </button>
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
  setNotice,
  blockSuccessToast,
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
  setNotice: (message: string | null) => void;
  blockSuccessToast: boolean;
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
  const installHintScope = JSON.stringify([queryKey, layout, installGuidance]);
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
  const [success, setSuccess] = useState<SuccessNotice | null>(null);
  const noticeId = useRef(0);
  const successBlocked = blockSuccessToast || hideTarget !== null;
  const dismissSuccess = useCallback((id: number) => {
    setSuccess((current) => (current?.id === id ? null : current));
  }, []);
  useEffect(() => {
    if (successBlocked && success) dismissSuccess(success.id);
  }, [dismissSuccess, success, successBlocked]);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const pendingLayoutAnchorRef = useRef<{ layout: "cards" | "list"; top: number } | null>(null);

  const handleLayoutChange = useCallback(
    (mode: "cards" | "list") => {
      if (mode === layout) return;
      const toolbarTop = toolbarRef.current?.getBoundingClientRect().top ?? null;
      if (toolbarTop !== null) pendingLayoutAnchorRef.current = { layout: mode, top: toolbarTop };
      setLayout(mode);
    },
    [layout, setLayout],
  );

  useLayoutEffect(() => {
    const anchor = pendingLayoutAnchorRef.current;
    if (!anchor || anchor.layout !== layout) return;
    pendingLayoutAnchorRef.current = null;
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const nextTop = toolbar.getBoundingClientRect().top;
    const delta = nextTop - anchor.top;
    if (Math.abs(delta) > 1) {
      window.scrollBy({ top: delta, behavior: "instant" as ScrollBehavior });
    }
  }, [layout]);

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
          setSuccess({
            id: ++noticeId.current,
            text: next ? "已订阅" : "已取消订阅",
            subject: project.title,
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
    [me, onLogin, subscriptionRead, reloadSubscriptions, subscribingIds, subscribedIds, onSubscriptionChange, setError],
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
      setNotice(`已将「${hiddenTitle}」设为私有并从公开目录隐藏。`);
    } catch (reason) {
      setError(formatUserError(reason));
    } finally {
      setHideBusy(false);
    }
  }
  return (
    <section className="catalogue-section flex min-w-0 flex-col" aria-label="作品目录">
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

      <div
        className="mb-5.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border pb-3.5 max-sm:mb-2.5 max-sm:gap-x-2 max-sm:gap-y-1.5 max-sm:pb-2"
        ref={toolbarRef}
      >
        <div className="mr-auto flex flex-wrap items-baseline gap-x-3.5 gap-y-1.5">
          <h2 className={CATALOGUE_HEADING_CLASS}>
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
          <nav className="sorts !m-0 !border-0 !p-0" aria-label="排序">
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
            <div className="relative inline-flex items-center max-sm:ml-auto">
              <select
                className="min-h-[var(--toolbar-control-height)] cursor-pointer appearance-none rounded-md border border-accent/28 bg-accent/8 py-1 pr-6.5 pl-2.5 text-compact leading-tight text-[#e2d1b3] hover:border-accent/50 hover:bg-accent/14 max-sm:pr-5.5 max-sm:pl-2 max-sm:text-xs"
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
          <fieldset className="m-0 flex items-center gap-1.5 border-0 p-0" aria-label="浏览布局">
            {(["cards", "list"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={layout === mode}
                title={mode === "cards" ? "卡片式" : "列表式"}
                aria-label={mode === "cards" ? "卡片式" : "列表式"}
                className="grid size-[var(--toolbar-control-height)] flex-none place-items-center rounded-md border border-border bg-transparent text-muted aria-pressed:border-accent/45 aria-pressed:bg-accent/14 aria-pressed:text-accent-strong [&_svg]:size-3.75"
                onClick={() => handleLayoutChange(mode)}
              >
                {mode === "cards" ? <LayoutGrid aria-hidden="true" /> : <List aria-hidden="true" />}
              </button>
            ))}
          </fieldset>
        </div>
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
        className={clsx(
          "catalogue-grid lg:px-[clamp(8px,2vw,40px)]",
          layout === "list"
            ? "catalogue-list flex flex-col gap-3.5 max-sm:gap-2.5"
            : "grid grid-cols-[repeat(auto-fill,minmax(min(clamp(256px,14.5vw,294px),calc(50%_-_var(--catalogue-gap)_/_2)),1fr))] gap-[var(--catalogue-gap)] [--catalogue-gap:clamp(16px,1.25vw,22px)] max-sm:[--catalogue-gap:9px]",
        )}
        aria-busy={listLoading || refreshingPublications}
        onFocusCapture={revealCardFocus}
      >
        {listLoading ? (
          <CatalogueSkeletonCards layout={layout} count={layout === "list" ? 6 : 8} />
        ) : (
          (loadedQuery === queryKey ? projects : []).map((project) => {
            const isAuthor = me?.id === project.author.id;
            const canHide = isAuthor || me?.role === "owner" || me?.role === "reviewer";
            return (
              <ProjectCard
                key={project.id}
                project={project}
                layout={layout}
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
        {loadingMore ? <CatalogueSkeletonCards layout={layout} count={layout === "list" ? 3 : 4} /> : null}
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
      <SuccessToast notice={successBlocked ? null : success} onDismiss={dismissSuccess} />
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
