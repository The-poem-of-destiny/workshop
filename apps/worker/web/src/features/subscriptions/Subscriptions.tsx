import { clsx } from "clsx";
import { Image as ImageIcon } from "lucide-react";
import { useLayoutEffect, useMemo, useState } from "react";
import { formatUserError, type ProjectSummary } from "../../api";
import { projectTypeBadgeClass } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  WorkspaceActions,
  WorkspaceHeading,
  WS_BTN,
  WS_EMPTY,
  WS_INPUT,
  WS_MUTED,
  WS_PRIMARY_BTN,
  WS_STATE,
} from "../../components/ui/workspace-styles";
import { useBatchTask } from "../installed/BatchResults";
import type { useInstallation } from "../installed/useInstallation";
import { projectCoverStyle } from "../projects/projectCoverStyle";
import { projectDate } from "../projects/projectDate";
import { BatchInstallDialog } from "./BatchInstallDialog";
import {
  filterSubscriptions,
  SUBSCRIPTION_SORT_OPTIONS,
  type SubscriptionSortKey,
  sortSubscriptions,
  summarizeSubscriptionTypes,
} from "./subscriptionList";
import type { useSubscribedProjects } from "./subscriptionUpdates";

const FIELD_LABEL = "grid gap-1.5 text-compact text-muted";

export function Subscriptions({
  onOpen,
  onError,
  subscriptions,
  ...install
}: {
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
  onError: (message: string) => void;
  subscriptions: ReturnType<typeof useSubscribedProjects>;
} & ReturnType<typeof useInstallation>["subscriptions"]) {
  const { installedAvailable, installBlock, batchCharacter, installing } = install;
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SubscriptionSortKey>("updated");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [onlyUpdated, setOnlyUpdated] = useState(false);
  const {
    pendingWrites,
    writeRelation,
    loadSubscriptions,
    items,
    updatedSubscriptionIds: updatedIds,
    readError,
    readStatus,
    markAllSubscriptionsSeen,
    markSubscriptionSeen,
  } = subscriptions;
  const loading = readStatus === "loading";
  const error = readError?.message;

  // Request a fresh view before displaying a snapshot left by an earlier visit.
  useLayoutEffect(() => {
    void loadSubscriptions();
  }, [loadSubscriptions]);

  const subscribedItems = useMemo(
    () => (loading || error ? [] : items.filter((project) => pendingWrites.get(project.id) !== "remove-row")),
    [items, pendingWrites, loading, error],
  );
  const sortedSubscribedItems = useMemo(() => sortSubscriptions(subscribedItems, sort), [subscribedItems, sort]);
  const source = useMemo(() => ({ sortedSubscribedItems, batchCharacter }), [sortedSubscribedItems, batchCharacter]);
  const batch = useBatchTask(installBlock ? null : source);
  const typeOptions = useMemo(() => summarizeSubscriptionTypes(subscribedItems), [subscribedItems]);
  const visibleTypeOptions = useMemo(() => {
    if (!selectedType || typeOptions.some((option) => option.type === selectedType)) return typeOptions;
    return [...typeOptions, { type: selectedType, count: 0 }];
  }, [selectedType, typeOptions]);
  const visibleItems = useMemo(
    () =>
      filterSubscriptions(sortedSubscribedItems, {
        search,
        projectType: selectedType,
        onlyUpdated,
        updatedIds,
      }),
    [sortedSubscribedItems, search, selectedType, onlyUpdated, updatedIds],
  );
  const hasActiveFilter = search.trim().length > 0 || selectedType !== null || onlyUpdated;

  function resetFilters(): void {
    setSearch("");
    setSelectedType(null);
    setOnlyUpdated(false);
  }

  const unreadCount = useMemo(
    () => subscribedItems.filter((project) => updatedIds.has(project.id)).length,
    [subscribedItems, updatedIds],
  );
  const showTypeFilters = typeOptions.length > 1 || selectedType !== null;
  const showUpdatedFilter = unreadCount > 0 || onlyUpdated;
  const showQuickFilters = showTypeFilters || showUpdatedFilter;

  function openProject(project: ProjectSummary, opener: HTMLElement): void {
    markSubscriptionSeen(project);
    onOpen(project, opener);
  }

  return (
    <section className="mx-auto min-w-0 max-w-[1080px] text-sm text-ink">
      <WorkspaceHeading
        tabIndex={-1}
        data-detail-return
        kicker="阅读清单"
        title="我的订阅"
        description="项目有新版本时，可以从这里回到详情继续阅读。"
      >
        {unreadCount > 0 || (installedAvailable && subscribedItems.length > 0) ? (
          <WorkspaceActions>
            {unreadCount > 0 ? (
              <button
                type="button"
                className="inline-flex items-center justify-center rounded-lg border border-border-strong bg-transparent px-3 py-2 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-ink"
                onClick={markAllSubscriptionsSeen}
              >
                全部标为已读（{unreadCount}）
              </button>
            ) : null}
            {installedAvailable && subscribedItems.length > 0 ? (
              <button
                type="button"
                className={WS_PRIMARY_BTN}
                disabled={visibleItems.length === 0 || Boolean(installBlock) || installing || batch.running}
                title={installBlock ?? undefined}
                onClick={() => batch.show()}
              >
                一键批量安装
              </button>
            ) : null}
          </WorkspaceActions>
        ) : null}
      </WorkspaceHeading>
      {subscribedItems.length > 0 || hasActiveFilter ? (
        <section className="mb-4.5 grid gap-2.5" aria-label="订阅筛选与排序">
          <div className="flex flex-wrap items-end gap-2.5">
            <label className={`${FIELD_LABEL} min-w-[220px] flex-1 max-w-[480px]`} htmlFor="subscription-search">
              <span>搜索订阅</span>
              <input
                id="subscription-search"
                type="search"
                className={WS_INPUT}
                value={search}
                placeholder="标题、作者、标签或类型"
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <label className={`${FIELD_LABEL} flex-none max-[560px]:w-full`} htmlFor="subscription-sort">
              <span>排序方式</span>
              <select
                id="subscription-sort"
                className={`${WS_INPUT} min-w-[136px] cursor-pointer pr-7`}
                value={sort}
                onChange={(event) => setSort(event.target.value as SubscriptionSortKey)}
              >
                {SUBSCRIPTION_SORT_OPTIONS.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {showQuickFilters || hasActiveFilter ? (
            <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0" aria-label="快捷筛选">
              {showTypeFilters ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedType === null ? "default" : "secondary"}
                    aria-pressed={selectedType === null}
                    onClick={() => setSelectedType(null)}
                  >
                    全部（{subscribedItems.length}）
                  </Button>
                  {visibleTypeOptions.map(({ type, count }) => (
                    <Button
                      key={type}
                      type="button"
                      size="sm"
                      variant={selectedType === type ? "default" : "secondary"}
                      aria-pressed={selectedType === type}
                      onClick={() => setSelectedType((current) => (current === type ? null : type))}
                    >
                      {type}（{count}）
                    </Button>
                  ))}
                </>
              ) : null}
              {showUpdatedFilter ? (
                <Button
                  type="button"
                  size="sm"
                  variant={onlyUpdated ? "default" : "secondary"}
                  aria-pressed={onlyUpdated}
                  onClick={() => setOnlyUpdated((current) => !current)}
                >
                  <i
                    className={clsx("block size-1.5 shrink-0 rounded-full", onlyUpdated ? "bg-current" : "bg-accent")}
                    aria-hidden="true"
                  />
                  仅看有更新（{unreadCount}）
                </Button>
              ) : null}
              {hasActiveFilter ? (
                <div className="ml-auto flex items-center gap-2 text-xs text-muted max-[560px]:ml-0">
                  <span className="tabular-nums">
                    显示 {visibleItems.length} / {subscribedItems.length}
                  </span>
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 text-xs text-accent-strong underline-offset-2 hover:underline"
                    onClick={resetFilters}
                  >
                    重置筛选
                  </button>
                </div>
              ) : null}
            </fieldset>
          ) : null}
        </section>
      ) : null}
      {loading ? (
        <p className={WS_STATE} role="status">
          正在加载订阅…
        </p>
      ) : null}
      {!loading && error ? (
        <div className={`${WS_STATE} space-y-2`} role="alert">
          <p className="m-0 text-danger">订阅加载失败：{error}</p>
          <button type="button" className={WS_BTN} onClick={() => void loadSubscriptions()}>
            重试
          </button>
        </div>
      ) : null}
      {!loading && !error && subscribedItems.length === 0 ? <p className={WS_EMPTY}>还没有订阅项目。</p> : null}
      {!loading && !error && subscribedItems.length > 0 && visibleItems.length === 0 ? (
        <div className={`${WS_STATE} flex flex-wrap items-center gap-3`}>
          <span>没有符合筛选条件的订阅项目。</span>
          {hasActiveFilter ? (
            <button type="button" className={WS_BTN} onClick={resetFilters}>
              清空筛选
            </button>
          ) : null}
        </div>
      ) : null}
      {!loading && !error && visibleItems.length > 0 ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-0 border-t border-border">
          {visibleItems.map((project) => {
            const hasUpdate = Boolean(updatedIds.has(project.id));
            return (
              <article
                key={project.id}
                className="subscription-row grid min-w-0 grid-cols-[148px_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3.5 border-b border-border py-4 max-[900px]:grid-cols-[120px_minmax(0,1fr)] max-[900px]:gap-x-3.5 max-[900px]:gap-y-3 max-[560px]:grid-cols-[minmax(0,1fr)]"
              >
                <button
                  type="button"
                  className="subscription-cover relative block aspect-video w-[148px] cursor-pointer overflow-hidden rounded-lg border border-border bg-surface-raised p-0 max-[900px]:w-[120px] max-[560px]:aspect-[4/3] max-[560px]:w-full"
                  aria-label={`查看 ${project.title} 详情`}
                  onClick={(event) => openProject(project, event.currentTarget)}
                >
                  {project.coverUrl ? (
                    <span className="relative block size-full overflow-hidden max-[560px]:absolute max-[560px]:top-0 max-[560px]:left-1/2 max-[560px]:h-full max-[560px]:w-[calc(100%*4/3)] max-[560px]:-translate-x-1/2">
                      <img
                        src={project.coverUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="block size-full object-cover"
                        style={projectCoverStyle(project)}
                      />
                    </span>
                  ) : (
                    <span
                      className="grid size-full place-items-center bg-[linear-gradient(145deg,var(--surface-muted),var(--surface-raised))] text-muted"
                      aria-hidden="true"
                    >
                      <ImageIcon className="size-6 opacity-55" />
                    </span>
                  )}
                </button>
                <div className="min-w-0">
                  <h3 className="m-0 flex flex-wrap items-center gap-2 overflow-hidden text-ellipsis whitespace-nowrap text-base font-semibold text-ink max-[560px]:whitespace-normal max-[560px]:[overflow-wrap:anywhere]">
                    <button
                      type="button"
                      className="max-w-full cursor-pointer border-0 bg-transparent p-0 text-left font-inherit text-ink hover:text-accent-strong"
                      onClick={(event) => openProject(project, event.currentTarget)}
                    >
                      {project.title}
                    </button>
                    {hasUpdate ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent/20 px-2 py-0.5 text-[11px] font-medium leading-none text-accent-strong">
                        <i className="block size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                        有更新
                      </span>
                    ) : null}
                  </h3>
                  <p className={`${WS_MUTED} mt-1.5`}>
                    {project.author.name} · v{project.versionLabel ?? "未标注"}
                    {project.includedTypes.length ? ` · ${project.includedTypes.join("、")}` : ""}
                  </p>
                  <p className="mb-0 mt-1.5 text-compact text-dim">
                    最近更新 {projectDate(project.updatedAt).full}
                    {project.publishedAt ? ` · 发布于 ${projectDate(project.publishedAt).full}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className={projectTypeBadgeClass(project.projectType)} data-type={project.projectType}>
                      {project.projectType}
                    </span>
                    {project.tags
                      .filter((tag) => tag !== project.projectType)
                      .slice(0, 8)
                      .map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-surface-hover px-2 py-0.5 text-xs leading-snug text-muted"
                        >
                          {tag}
                        </span>
                      ))}
                  </div>
                </div>
                <div className="flex flex-none flex-wrap items-center justify-end gap-2 max-[900px]:col-span-full max-[560px]:w-full max-[560px]:[&>button]:flex-auto">
                  <button
                    type="button"
                    className={WS_PRIMARY_BTN}
                    onClick={(event) => openProject(project, event.currentTarget)}
                  >
                    打开详情
                  </button>
                  <button
                    type="button"
                    className={WS_BTN}
                    disabled={pendingWrites.has(project.id)}
                    onClick={() =>
                      void writeRelation("subscribed", project, false, { hideSubscriptionRow: true }).catch((reason) =>
                        onError(formatUserError(reason)),
                      )
                    }
                  >
                    取消订阅
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {batch.open ? (
        <BatchInstallDialog
          task={batch}
          subscribedItems={sortedSubscribedItems}
          visible={visibleItems}
          install={install}
        />
      ) : null}
    </section>
  );
}
