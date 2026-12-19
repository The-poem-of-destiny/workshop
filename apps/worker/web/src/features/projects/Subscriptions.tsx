import { clsx } from "clsx";
import { Image as ImageIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, formatUserError, type ProjectSummary } from "../../api";
import { projectTypeBadgeClass } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { BatchResults } from "../installed/BatchResults";
import type { BatchInstallTargetOptions, BatchOperationProgress, BatchOperationSummary } from "../installed/batchQueue";
import {
  BATCH_ITEM_ROW_CLASS,
  BATCH_LIST_CLASS,
  BATCH_PROGRESS_BLOCK_CLASS,
  INSTALL_ACTIONS_CLASS,
  INSTALL_BODY_CLASS,
  INSTALL_BOUND_NOTE_CLASS,
  INSTALL_HEADER_CLASS,
  INSTALL_LEGEND_CLASS,
  INSTALL_OPTION_CLASS,
  INSTALL_SELECT_CLASS,
  INSTALL_TARGETS_CLASS,
} from "../installed/InstallDialogSteps";
import type { HostWorldbooks } from "../installed/Installed";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";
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

function categorizeWorldbooks(worldbooks: HostWorldbooks | null | undefined) {
  const primary = worldbooks?.primary ?? null;
  const additional = new Set(worldbooks?.additional ?? []);
  const chat = worldbooks?.chat ?? null;
  const available = [...new Set(worldbooks?.available ?? [])];
  const bound: Array<{ name: string; label: string }> = [];
  const unbound: Array<{ name: string; label: string }> = [];

  for (const name of available) {
    const tags: string[] = [];
    if (name === primary) tags.push("主世界书");
    if (additional.has(name)) tags.push("附加世界书");
    if (chat && name === chat) tags.push("聊天世界书");
    if (tags.length > 0) {
      bound.push({ name, label: `${name}（${tags.join(" / ")}）` });
    } else {
      unbound.push({ name, label: `${name}（未绑定）` });
    }
  }
  return { primary, additional, bound, unbound, available };
}

function BatchInstallDialog({
  subscribedItems,
  selectedIds,
  selectedCount,
  bookGroups,
  characterName,
  targetWorldbook,
  createWorldbook,
  isTargetAlreadyBound,
  effectiveBind,
  installBlock,
  batchRunning,
  batchProgress,
  batchSummary,
  batchError,
  onTargetWorldbookChange,
  onCreateWorldbookChange,
  onBindWorldbookChange,
  onToggleSelection,
  onSelectAll,
  onClearSelection,
  onInspect,
  onStart,
  onStop,
  onClose,
}: {
  subscribedItems: ProjectSummary[];
  selectedIds: Set<string>;
  selectedCount: number;
  bookGroups: ReturnType<typeof categorizeWorldbooks>;
  characterName: string | null;
  targetWorldbook: string;
  createWorldbook: boolean;
  isTargetAlreadyBound: boolean;
  effectiveBind: boolean;
  installBlock: string | null;
  batchRunning: boolean;
  batchProgress: BatchOperationProgress | null;
  batchSummary: BatchOperationSummary | null;
  batchError: string | null;
  onTargetWorldbookChange: (value: string) => void;
  onCreateWorldbookChange: (value: boolean) => void;
  onBindWorldbookChange: (value: boolean) => void;
  onToggleSelection: (projectId: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onInspect: () => void;
  onStart: () => void;
  onStop: () => void;
  onClose: () => void;
}) {
  const pct =
    batchProgress && batchProgress.total > 0 ? Math.round((batchProgress.current / batchProgress.total) * 100) : 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        mobileSheet
        layout="stack"
        heightLimit="workflow"
        compactGutter
        maxWidth="max-w-[720px]"
        onEscapeKeyDown={(event) => {
          if (batchRunning) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (batchRunning) event.preventDefault();
        }}
      >
        <DialogHeader className={INSTALL_HEADER_CLASS}>
          <DialogTitle>一键批量安装订阅项目</DialogTitle>
          <DialogDescription>
            {batchRunning
              ? "正在依次下载并安装已选项目，请勿关闭酒馆或切换角色卡。"
              : batchSummary?.uncertain
                ? "批量安装已暂停，不会自动继续。请在原角色卡中勾选涉及的世界书并重新扫描。"
                : batchSummary
                  ? "批量安装已结束，以下为执行结果汇总。"
                  : "选择要安装的项目与目标世界书，系统将按顺序自动装入酒馆。"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className={INSTALL_BODY_CLASS} role="region" aria-label="操作详情">
          {!batchRunning && !batchSummary ? (
            <>
              <fieldset className={INSTALL_TARGETS_CLASS}>
                <legend className={INSTALL_LEGEND_CLASS}>目标世界书（用于包含世界书条目的项目）</legend>
                <label className={INSTALL_OPTION_CLASS}>
                  <input
                    type="checkbox"
                    checked={createWorldbook}
                    onChange={(event) => onCreateWorldbookChange(event.target.checked)}
                  />
                  新建世界书（名称不能与现有世界书重复）
                </label>
                {createWorldbook ? (
                  <Input
                    aria-label="新世界书名称"
                    value={targetWorldbook}
                    onChange={(event) => onTargetWorldbookChange(event.target.value)}
                    placeholder="输入新世界书名称"
                  />
                ) : (
                  <select
                    className={INSTALL_SELECT_CLASS}
                    aria-label="目标世界书"
                    value={targetWorldbook}
                    onChange={(event) => onTargetWorldbookChange(event.target.value)}
                  >
                    <option value="">请选择世界书</option>
                    {bookGroups.bound.length > 0 ? (
                      <optgroup label="当前角色卡 / 聊天世界书">
                        {bookGroups.bound.map((option) => (
                          <option key={option.name} value={option.name}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {bookGroups.unbound.length > 0 ? (
                      <optgroup label="未绑定世界书">
                        {bookGroups.unbound.map((option) => (
                          <option key={option.name} value={option.name}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                )}
                <label
                  className={clsx(
                    INSTALL_OPTION_CLASS,
                    (!characterName || isTargetAlreadyBound) && "text-dim opacity-78",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={effectiveBind}
                    disabled={!characterName || isTargetAlreadyBound}
                    onChange={(event) => onBindWorldbookChange(event.target.checked)}
                  />
                  <span>
                    将目标世界书绑定到当前角色卡
                    {characterName ? `「${characterName}」` : "（未选择角色卡，不可绑定）"}
                  </span>
                </label>
                {isTargetAlreadyBound ? (
                  <p className={INSTALL_BOUND_NOTE_CLASS}>
                    该世界书已绑定到当前角色卡「{characterName}」，无需重复绑定。
                  </p>
                ) : null}
              </fieldset>

              <div className="flex flex-wrap items-center justify-between gap-2 text-compact">
                <strong>
                  选择项目（已选 {selectedCount} / {subscribedItems.length}）
                </strong>
                <div className="flex gap-1.5">
                  <Button type="button" size="sm" variant="secondary" onClick={onSelectAll}>
                    全选（{subscribedItems.length}）
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={onClearSelection}>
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
                        onChange={() => onToggleSelection(project.id)}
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
            </>
          ) : null}
          {batchRunning && batchProgress ? (
            <div className={BATCH_PROGRESS_BLOCK_CLASS} role="status" aria-live="polite">
              <p className="m-0 text-compact font-medium text-ink">
                正在安装 {batchProgress.current}/{batchProgress.total}：{batchProgress.currentTitle}
              </p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/8" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          ) : null}
          <BatchResults summary={batchSummary} progress={batchProgress} error={batchError} />
        </DialogBody>
        <DialogFooter className={INSTALL_ACTIONS_CLASS}>
          {batchRunning ? (
            <Button type="button" variant="secondary" onClick={onStop}>
              停止剩余任务
            </Button>
          ) : batchSummary?.uncertain ? (
            <>
              <Button variant="ghost" type="button" onClick={onClose}>
                关闭
              </Button>
              <Button type="button" onClick={onInspect}>
                前往扫描范围
              </Button>
            </>
          ) : batchSummary ? (
            <Button type="button" onClick={onClose}>
              关闭
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                取消
              </Button>
              <Button type="button" disabled={selectedCount === 0 || Boolean(installBlock)} onClick={onStart}>
                开始安装（{selectedCount}）
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  onSubscriptionChange,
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
  onSubscriptionChange: (projectId: string, subscribed: boolean) => void;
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
  const [completedReload, setCompletedReload] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const loading = completedReload !== reload;
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());

  const [batchOpen, setBatchOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [targetWorldbook, setTargetWorldbook] = useState("");
  const [createWorldbook, setCreateWorldbook] = useState(false);
  const [bindWorldbook, setBindWorldbook] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchOperationProgress | null>(null);
  const [batchSummary, setBatchSummary] = useState<BatchOperationSummary | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort();
    };
  }, []);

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
    () => items.filter((project) => subscriptionOverrides[project.id] !== false && !removed.has(project.id)),
    [items, removed, subscriptionOverrides],
  );
  const visibleItems = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return subscribedItems.filter((project) => {
      if (!needle) return true;
      return [
        project.title,
        project.description ?? "",
        project.author.name,
        project.projectType,
        ...project.includedTypes,
        ...project.tags,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [subscribedItems, search]);

  const bookGroups = useMemo(() => categorizeWorldbooks(worldbooks), [worldbooks]);
  const trimmedTarget = targetWorldbook.trim();
  const isTargetAlreadyBound =
    !createWorldbook &&
    Boolean(trimmedTarget) &&
    Boolean(characterName) &&
    (trimmedTarget === bookGroups.primary || bookGroups.additional.has(trimmedTarget));
  const effectiveBind = Boolean(characterName) && !isTargetAlreadyBound && bindWorldbook;
  const selectedProjects = useMemo(
    () => subscribedItems.filter((project) => selectedIds.has(project.id)),
    [subscribedItems, selectedIds],
  );

  function openBatchInstallDialog(): void {
    setSelectedIds(new Set(visibleItems.map((project) => project.id)));
    setTargetWorldbook(bookGroups.primary ?? bookGroups.available[0] ?? "");
    setCreateWorldbook(false);
    setBindWorldbook(false);
    setBatchProgress(null);
    setBatchSummary(null);
    setBatchError(null);
    setBatchOpen(true);
  }

  function closeBatchInstallDialog(): void {
    if (batchRunning) return;
    setBatchOpen(false);
  }

  function toggleBatchSelection(projectId: string): void {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  async function startBatchInstall(): Promise<void> {
    if (!onBatchInstall || batchRunning || selectedProjects.length === 0) return;
    if (bindWorldbook && !characterName) {
      setBatchError("未选择角色卡，无法绑定。请取消后重新选择安装目标。");
      return;
    }
    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatchRunning(true);
    setBatchError(null);
    setBatchSummary(null);
    setBatchProgress({
      current: 0,
      total: selectedProjects.length,
      currentTitle: selectedProjects[0]?.title ?? "",
      outcomes: [],
    });
    try {
      const summary = await onBatchInstall(selectedProjects, {
        targetWorldbook: trimmedTarget,
        createWorldbook,
        bindWorldbook: effectiveBind,
        signal: controller.signal,
        onProgress: (progress) => setBatchProgress(progress),
      });
      setBatchSummary(summary);
    } catch (reason) {
      setBatchError(formatUserError(reason));
    } finally {
      batchAbortRef.current = null;
      setBatchRunning(false);
    }
  }

  async function unsubscribe(project: ProjectSummary): Promise<void> {
    setRemoved((previous) => new Set(previous).add(project.id));
    try {
      await api.setSubscription(project.id, false);
      onSubscriptionChange(project.id, false);
    } catch (reason) {
      setRemoved((previous) => {
        const next = new Set(previous);
        next.delete(project.id);
        return next;
      });
      onError(formatUserError(reason));
    }
  }

  const unreadCount = useMemo(
    () => (updatedIds ? subscribedItems.filter((project) => updatedIds.has(project.id)).length : 0),
    [subscribedItems, updatedIds],
  );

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
                disabled={visibleItems.length === 0 || Boolean(installBlock) || installing || batchRunning}
                title={installBlock ?? undefined}
                onClick={openBatchInstallDialog}
              >
                一键批量安装
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {subscribedItems.length > 0 || search.trim().length > 0 ? (
        <label className={`${WS_FIELD_LABEL} mb-4.5 max-w-[480px]`} htmlFor="subscription-search">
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
        <p className={WS_STATE}>没有符合搜索条件的订阅项目。</p>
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
                  className="subscription-cover block aspect-video w-[148px] cursor-pointer overflow-hidden rounded-lg border border-border bg-surface-raised p-0 max-[900px]:w-[120px] max-[560px]:w-full"
                  aria-label={`查看 ${project.title} 详情`}
                  onClick={(event) => openProject(project, event.currentTarget)}
                >
                  {project.coverUrl ? (
                    <img
                      src={project.coverUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="block size-full object-cover"
                      style={projectCoverStyle(project)}
                    />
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
                  <button type="button" className={WS_BTN} onClick={() => void unsubscribe(project)}>
                    取消订阅
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {batchOpen ? (
        <BatchInstallDialog
          subscribedItems={subscribedItems}
          selectedIds={selectedIds}
          selectedCount={selectedProjects.length}
          bookGroups={bookGroups}
          characterName={characterName}
          targetWorldbook={targetWorldbook}
          createWorldbook={createWorldbook}
          isTargetAlreadyBound={isTargetAlreadyBound}
          effectiveBind={effectiveBind}
          installBlock={installBlock}
          batchRunning={batchRunning}
          batchProgress={batchProgress}
          batchSummary={batchSummary}
          batchError={batchError}
          onTargetWorldbookChange={setTargetWorldbook}
          onCreateWorldbookChange={setCreateWorldbook}
          onBindWorldbookChange={setBindWorldbook}
          onToggleSelection={toggleBatchSelection}
          onSelectAll={() => setSelectedIds(new Set(subscribedItems.map((project) => project.id)))}
          onClearSelection={() => setSelectedIds(new Set())}
          onStart={() => void startBatchInstall()}
          onStop={() => batchAbortRef.current?.abort()}
          onInspect={() => {
            closeBatchInstallDialog();
            onInspect();
          }}
          onClose={closeBatchInstallDialog}
        />
      ) : null}
    </section>
  );
}
