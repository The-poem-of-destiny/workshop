import { clsx } from "clsx";
import { Image as ImageIcon } from "lucide-react";
import { type Dispatch, useEffect, useMemo, useReducer, useState } from "react";
import { formatUserError, type ProjectSummary } from "../../api";
import { projectTypeBadgeClass } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { BatchTaskDialog, useBatchTask } from "../installed/BatchResults";
import type { BatchInstallTargetOptions, BatchOperationProgress, BatchOperationSummary } from "../installed/batchQueue";
import {
  BATCH_ITEM_ROW_CLASS,
  BATCH_LIST_CLASS,
  buildWorldbookGroups,
  INSTALL_BOUND_NOTE_CLASS,
  INSTALL_LEGEND_CLASS,
  INSTALL_OPTION_CLASS,
  INSTALL_SELECT_CLASS,
  INSTALL_TARGETS_CLASS,
} from "../installed/InstallDialogSteps";
import type { HostWorldbooks } from "../installed/scanScope";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";
import {
  type BatchAction,
  emptyBatch,
  type SubscriptionBatch,
  selectedSubscriptions,
  subscriptionBatch,
  subscriptionTarget,
} from "./subscriptionBatch";
import {
  filterAndSortSubscriptions,
  SUBSCRIPTION_SORT_OPTIONS,
  type SubscriptionSortKey,
  sortSubscriptions,
  summarizeSubscriptionTypes,
} from "./subscriptionList";
import type { SubscriptionMutations } from "./subscriptionUpdates";
import {
  WS_ACTIONS,
  WS_BTN,
  WS_EMPTY,
  WS_FIELD_LABEL,
  WS_HEADING,
  WS_INPUT,
  WS_KICKER,
  WS_MUTED,
  WS_PRIMARY_BTN,
  WS_STATE,
  WS_TITLE,
} from "./workspaceStyles";

function BatchInstallDialog({
  subscribedItems,
  form,
  dispatch,
  selectedCount,
  bookGroups,
  characterName,
  target,
  allowOverwriteAnomalies,
  onAllowOverwriteAnomaliesChange,
  installBlock,
  task,
  onInspect,
  onStart,
}: {
  subscribedItems: ProjectSummary[];
  form: SubscriptionBatch;
  dispatch: Dispatch<BatchAction>;
  selectedCount: number;
  bookGroups: ReturnType<typeof buildWorldbookGroups>;
  characterName: string | null;
  target: ReturnType<typeof subscriptionTarget>;
  allowOverwriteAnomalies: boolean;
  onAllowOverwriteAnomaliesChange: (checked: boolean) => void;
  installBlock: string | null;
  task: ReturnType<typeof useBatchTask>;
  onInspect: () => void;
  onStart: () => void;
}) {
  const { selectedIds, targetWorldbook, createWorldbook } = form;
  return (
    <BatchTaskDialog
      task={task}
      action="安装"
      title="一键批量安装订阅项目"
      runningDescription="正在依次下载并安装已选项目，请勿关闭酒馆或切换角色卡。"
      prepareDescription="选择要安装的项目与目标世界书，系统将按顺序自动装入酒馆。"
      canStart={selectedCount > 0 && !installBlock}
      total={selectedCount}
      onStart={onStart}
      onInspect={onInspect}
    >
      <fieldset className={INSTALL_TARGETS_CLASS}>
        <legend className={INSTALL_LEGEND_CLASS}>目标世界书（用于包含世界书条目的项目）</legend>
        <label className={INSTALL_OPTION_CLASS}>
          <input
            type="checkbox"
            checked={createWorldbook}
            onChange={(event) => dispatch({ type: "create", checked: event.target.checked })}
          />
          新建世界书（名称不能与现有世界书重复）
        </label>
        {createWorldbook ? (
          <Input
            aria-label="新世界书名称"
            value={targetWorldbook}
            onChange={(event) => dispatch({ type: "target", name: event.target.value })}
            placeholder="输入新世界书名称"
          />
        ) : (
          <select
            className={INSTALL_SELECT_CLASS}
            aria-label="目标世界书"
            value={targetWorldbook}
            onChange={(event) => dispatch({ type: "target", name: event.target.value })}
          >
            <option value="">请选择世界书</option>
            {bookGroups.bound.length > 0 ? (
              <optgroup label="当前生效世界书">
                {bookGroups.bound.map((option) => (
                  <option key={option.name} value={option.name}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {bookGroups.unbound.length > 0 ? (
              <optgroup label="其他世界书（未生效）">
                {bookGroups.unbound.map((option) => (
                  <option key={option.name} value={option.name}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        )}
        {target.alreadyBound ? (
          <p className={INSTALL_BOUND_NOTE_CLASS}>该世界书已绑定到当前角色卡「{characterName}」，无需重复绑定。</p>
        ) : !createWorldbook && bookGroups.bound.some((book) => book.name === target.options.targetWorldbook) ? (
          <p className={INSTALL_BOUND_NOTE_CLASS}>该世界书当前已生效，无需另行绑定到角色卡。</p>
        ) : (
          <p className={INSTALL_BOUND_NOTE_CLASS}>
            如需绑定，安装后请在酒馆角色管理的「更多 → 链接到世界书」中附加目标书。
          </p>
        )}
      </fieldset>

      <label
        className={clsx(
          INSTALL_OPTION_CLASS,
          "cursor-pointer rounded-lg border px-3 py-2.5 transition-colors",
          allowOverwriteAnomalies ? "border-warning/45 bg-warning/8" : "border-border bg-surface/60",
        )}
      >
        <input
          type="checkbox"
          checked={allowOverwriteAnomalies}
          onChange={(event) => onAllowOverwriteAnomaliesChange(event.target.checked)}
        />
        <span>目标位置已有同作品内容或残留时，清理旧内容并覆盖安装</span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2 text-compact">
        <strong>
          选择项目（已选 {selectedCount} / {subscribedItems.length}）
        </strong>
        <div className="flex gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => dispatch({ type: "selectAll", subscribed: subscribedItems })}
          >
            全选（{subscribedItems.length}）
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => dispatch({ type: "clear" })}>
            清空
          </Button>
        </div>
      </div>
      <ul className={BATCH_LIST_CLASS}>
        {subscribedItems.map((project) => (
          <li key={project.id} className={BATCH_ITEM_ROW_CLASS}>
            <label className="inline-flex min-w-0 cursor-pointer items-center gap-2 [&_input]:accent-[var(--accent)]">
              <input
                type="checkbox"
                checked={selectedIds.has(project.id)}
                onChange={() => dispatch({ type: "toggle", id: project.id })}
              />
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{project.title}</span>
            </label>
            <span className="text-xs text-dim">
              {project.author.name}
              {project.includedTypes.length ? ` · ${project.includedTypes.join("、")}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </BatchTaskDialog>
  );
}

export function Subscriptions({
  onOpen,
  onError,
  subscriptionOverrides,
  updatedIds,
  loadSubscriptions,
  onMarkSeen,
  onMarkAllSeen,
  subscriptionMutations,
  installedAvailable = false,
  installBlock = null,
  worldbooks = null,
  characterName = null,
  installing = false,
  onInspect,
  onBatchInstall,
}: {
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
  onError: (message: string) => void;
  subscriptionOverrides: Record<string, boolean>;
  updatedIds?: ReadonlySet<string>;
  loadSubscriptions: () => Promise<ProjectSummary[]>;
  onMarkSeen?: (project: ProjectSummary) => void;
  onMarkAllSeen?: () => void;
  subscriptionMutations: SubscriptionMutations;
  installedAvailable?: boolean;
  installBlock?: string | null;
  worldbooks?: HostWorldbooks | null;
  characterName?: string | null;
  installing?: boolean;
  onInspect: () => void;
  onBatchInstall?: (
    projects: ProjectSummary[],
    options: BatchInstallTargetOptions & {
      onProgress?: (progress: BatchOperationProgress) => void;
      signal?: AbortSignal;
    },
  ) => Promise<BatchOperationSummary>;
}) {
  const [items, setItems] = useState<ProjectSummary[]>([]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SubscriptionSortKey>("updated");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [onlyUpdated, setOnlyUpdated] = useState(false);
  const [completedReload, setCompletedReload] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const loading = completedReload !== reload;
  const { pendingWrites, writeSubscription } = subscriptionMutations;

  const batch = useBatchTask();
  const [form, dispatch] = useReducer(subscriptionBatch, emptyBatch);
  const [allowOverwriteAnomalies, setAllowOverwriteAnomalies] = useState(false);
  useEffect(() => {
    let active = true;
    setError(null);
    loadSubscriptions()
      .then((items) => {
        if (active) setItems(items);
      })
      .catch((reason) => {
        if (active) {
          setError(formatUserError(reason));
        }
      })
      .finally(() => {
        if (active) setCompletedReload(reload);
      });
    return () => {
      active = false;
    };
  }, [reload, loadSubscriptions]);

  const subscribedItems = useMemo(
    () =>
      items.filter(
        (project) => subscriptionOverrides[project.id] !== false && pendingWrites.get(project.id) !== "remove-row",
      ),
    [items, pendingWrites, subscriptionOverrides],
  );
  const sortedSubscribedItems = useMemo(() => sortSubscriptions(subscribedItems, sort), [subscribedItems, sort]);
  const typeOptions = useMemo(() => summarizeSubscriptionTypes(subscribedItems), [subscribedItems]);
  const visibleTypeOptions = useMemo(() => {
    if (!selectedType || typeOptions.some((option) => option.type === selectedType)) return typeOptions;
    return [...typeOptions, { type: selectedType, count: 0 }];
  }, [selectedType, typeOptions]);
  const visibleItems = useMemo(
    () =>
      filterAndSortSubscriptions(subscribedItems, {
        search,
        projectType: selectedType,
        onlyUpdated,
        sort,
        updatedIds,
      }),
    [subscribedItems, search, selectedType, onlyUpdated, sort, updatedIds],
  );
  const hasActiveFilter = search.trim().length > 0 || selectedType !== null || onlyUpdated;

  function resetFilters(): void {
    setSearch("");
    setSelectedType(null);
    setOnlyUpdated(false);
  }

  const bookGroups = useMemo(() => buildWorldbookGroups(worldbooks), [worldbooks]);
  const target = subscriptionTarget(form, bookGroups, characterName);
  const selectedProjects = useMemo(
    () => selectedSubscriptions(sortedSubscribedItems, form.selectedIds),
    [sortedSubscribedItems, form.selectedIds],
  );

  function openBatchInstallDialog(): void {
    dispatch({ type: "open", visible: visibleItems, books: bookGroups });
    setAllowOverwriteAnomalies(false);
    batch.show();
  }

  function startBatchInstall(): void {
    if (!onBatchInstall || batch.running || selectedProjects.length === 0) return;
    void batch.start(selectedProjects.length, selectedProjects[0]?.title ?? "", (options) =>
      onBatchInstall(selectedProjects, {
        ...options,
        ...target.options,
        allowOverwriteAnomalies,
      }),
    );
  }

  const unreadCount = useMemo(
    () => (updatedIds ? subscribedItems.filter((project) => updatedIds.has(project.id)).length : 0),
    [subscribedItems, updatedIds],
  );
  const showTypeFilters = typeOptions.length > 1 || selectedType !== null;
  const showUpdatedFilter = unreadCount > 0 || onlyUpdated;
  const showQuickFilters = showTypeFilters || showUpdatedFilter;

  function openProject(project: ProjectSummary, opener: HTMLElement): void {
    onMarkSeen?.(project);
    onOpen(project, opener);
  }

  return (
    <section className="mx-auto min-w-0 max-w-[1080px] text-sm text-ink">
      <div className={WS_HEADING}>
        <div>
          <p className={WS_KICKER}>阅读清单</p>
          <h2 tabIndex={-1} data-detail-return className={WS_TITLE}>
            我的订阅
          </h2>
          <p className={WS_MUTED}>项目有新版本时，可以从这里回到详情继续阅读。</p>
        </div>
        {unreadCount > 0 || (installedAvailable && onBatchInstall && subscribedItems.length > 0) ? (
          <div className={WS_ACTIONS}>
            {unreadCount > 0 && onMarkAllSeen ? (
              <button
                type="button"
                className="inline-flex items-center justify-center rounded-lg border border-border-strong bg-transparent px-3 py-2 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-ink"
                onClick={onMarkAllSeen}
              >
                全部标为已读（{unreadCount}）
              </button>
            ) : null}
            {installedAvailable && onBatchInstall && subscribedItems.length > 0 ? (
              <button
                type="button"
                className={WS_PRIMARY_BTN}
                disabled={visibleItems.length === 0 || Boolean(installBlock) || installing || batch.running}
                title={installBlock ?? undefined}
                onClick={openBatchInstallDialog}
              >
                一键批量安装
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {subscribedItems.length > 0 || hasActiveFilter ? (
        <section className="mb-4.5 grid gap-2.5" aria-label="订阅筛选与排序">
          <div className="flex flex-wrap items-end gap-2.5">
            <label className={`${WS_FIELD_LABEL} min-w-[220px] flex-1 max-w-[480px]`} htmlFor="subscription-search">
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
            <label className={`${WS_FIELD_LABEL} flex-none max-[560px]:w-full`} htmlFor="subscription-sort">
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
          <button type="button" className={WS_BTN} onClick={() => setReload((value) => value + 1)}>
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
            const hasUpdate = Boolean(updatedIds?.has(project.id));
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
                    onClick={() =>
                      void writeSubscription(project, false, { hideSubscriptionRow: true }).catch((reason) =>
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
          subscribedItems={sortedSubscribedItems}
          form={form}
          dispatch={dispatch}
          selectedCount={selectedProjects.length}
          bookGroups={bookGroups}
          characterName={characterName}
          target={target}
          allowOverwriteAnomalies={allowOverwriteAnomalies}
          onAllowOverwriteAnomaliesChange={setAllowOverwriteAnomalies}
          installBlock={installBlock}
          task={batch}
          onStart={startBatchInstall}
          onInspect={onInspect}
        />
      ) : null}
    </section>
  );
}
