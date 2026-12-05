import { ChevronLeft, ChevronRight, LayoutGrid, List, SlidersHorizontal, X } from "lucide-react";
import { type RefObject, useCallback, useState } from "react";
import { api, formatUserError, type MeResponse, type ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import { CollectionAuthorBanner } from "../projects/CollectionAuthorBanner";
import { type DiscoveryPool, ProjectCard } from "../projects/ProjectCard";
import type { InstallState } from "../projects/ProjectDetail";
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

export function WorkshopCatalogue({
  catalogue,
  isMobile,
  onOpenMobileFilters,
  me,
  discoveryPoolById,
  subscribedIds,
  onSubscriptionChange,
  installationState,
  installing,
  onInstall,
  onUpdate,
  onUninstall,
  onLogin,
  onEditProject,
  setError,
  setNotice,
  detailOpener,
  setSelected,
  onDiscordPrompt,
}: {
  catalogue: CatalogueState;
  isMobile: boolean;
  onOpenMobileFilters: () => void;
  me: MeResponse["user"] | null;
  discoveryPoolById: ReadonlyMap<string, DiscoveryPool>;
  subscribedIds: ReadonlySet<string>;
  onSubscriptionChange: (projectId: string, subscribed: boolean) => void;
  installationState: (project: ProjectSummary) => InstallState;
  installing: boolean;
  onInstall: (project: ProjectSummary) => void;
  onUpdate: (project: ProjectSummary) => void;
  onUninstall: (project: ProjectSummary) => void;
  onLogin: () => void;
  onEditProject: (project: ProjectSummary) => void;
  setError: (message: string | null, detail?: string | null) => void;
  setNotice: (message: string | null) => void;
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
    onlyRecommended,
    setOnlyRecommended,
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
    loadedQuery,
    queryKey,
    projects,
    pageIndex,
    pageSize,
    setListRetry,
    setPageSize,
    changePage,
    nextCursor,
  } = catalogue;
  const [subscribingIds, setSubscribingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hideTarget, setHideTarget] = useState<ProjectSummary | null>(null);
  const [hideBusy, setHideBusy] = useState(false);

  const handleOpenProject = useCallback(
    (item: ProjectSummary, opener: HTMLElement) => {
      detailOpener.current = opener;
      setSelected(item);
    },
    [detailOpener, setSelected],
  );

  const handleToggleSubscription = useCallback(
    (project: ProjectSummary) => {
      if (!me) {
        onLogin();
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
          onSubscriptionChange(project.id, next);
          setNotice(next ? `已订阅「${project.title}」` : `已取消订阅「${project.title}」`);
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
    [me, onLogin, subscribingIds, subscribedIds, onSubscriptionChange, setNotice, setError],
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
          {onlyRecommended ? (
            <button
              type="button"
              className="filter-chip active"
              onClick={() => setOnlyRecommended(false)}
              title="取消仅看编辑推荐"
            >
              仅看编辑推荐
              <X aria-hidden="true" />
            </button>
          ) : null}
          {search.trim() ? (
            <button type="button" className="filter-chip active" onClick={() => setSearch("")} title="移除搜索条件">
              搜索：{search.trim()}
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

      <div className="catalogue-toolbar">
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
                <span className="list-range-detail">
                  {" "}
                  · 显示 {pageIndex * pageSize + 1}–{pageIndex * pageSize + projects.length}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="catalogue-sort-group">
          <button
            type="button"
            className={`filter-chip${onlyRecommended ? " active" : ""}`}
            aria-pressed={onlyRecommended}
            onClick={() => setOnlyRecommended((prev) => !prev)}
          >
            仅看编辑推荐
          </button>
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
          <fieldset className="layout-switch" aria-label="浏览布局">
            {(["cards", "list"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={layout === mode}
                title={mode === "cards" ? "卡片式" : "列表式"}
                aria-label={mode === "cards" ? "卡片式" : "列表式"}
                onClick={() => setLayout(mode)}
              >
                {mode === "cards" ? <LayoutGrid aria-hidden="true" /> : <List aria-hidden="true" />}
              </button>
            ))}
          </fieldset>
        </div>
      </div>

      {!listLoading && loadedQuery !== queryKey ? (
        <button type="button" onClick={() => setListRetry((value) => value + 1)}>
          重新加载
        </button>
      ) : null}

      <div className={`grid catalogue-grid${layout === "list" ? " catalogue-list" : ""}`} aria-busy={listLoading}>
        {(loadedQuery === queryKey ? projects : []).map((project) => {
          const isAuthor = me?.id === project.author.id;
          const canHide = isAuthor || me?.role === "owner" || me?.role === "reviewer";
          return (
            <ProjectCard
              key={project.id}
              project={project}
              layout={layout}
              subscribed={subscribedIds.has(project.id)}
              subscribing={subscribingIds.has(project.id)}
              installState={installationState(project)}
              installing={installing}
              discoveryPool={discoveryPoolById.get(project.id)}
              canEdit={isAuthor}
              canHide={canHide}
              onOpen={handleOpenProject}
              onAuthor={setAuthor}
              onDiscordPrompt={onDiscordPrompt}
              onInstall={onInstall}
              onUpdate={onUpdate}
              onUninstall={onUninstall}
              onToggleSubscription={handleToggleSubscription}
              onEdit={onEditProject}
              onHide={setHideTarget}
            />
          );
        })}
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

      <nav className="pagination" aria-label="分页">
        <label>
          每页
          <select
            aria-label="每页项目数"
            value={pageSize}
            onChange={(event) => setPageSize(Number(event.target.value))}
          >
            {[25, 50].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-label="上一页"
          title="上一页"
          disabled={listLoading || pageIndex === 0}
          onClick={() => changePage(pageIndex - 1)}
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <span aria-live="polite">第 {pageIndex + 1} 页</span>
        <button
          type="button"
          aria-label="下一页"
          title="下一页"
          disabled={listLoading || loadedQuery !== queryKey || !nextCursor}
          onClick={() => changePage(pageIndex + 1)}
        >
          <ChevronRight aria-hidden="true" />
        </button>
      </nav>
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
