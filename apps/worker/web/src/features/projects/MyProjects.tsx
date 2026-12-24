import { clsx } from "clsx";
import { Bot, Plus, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AuthorProject,
  api,
  formatUserErrorDetail,
  type ProjectSummary,
  type ReportRequiredError,
  withErrorPrefix,
} from "../../api";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { InlineErrorBanner, LoadErrorPanel } from "../../components/ui/error-state";
import { AuthorProjectRow, PROGRESS_LABELS, ProjectBadges, usePrivateCoverUrls } from "./AuthorProjectRow";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import type { EditorTabId } from "./authoring/editorState";
import type { useCoverWrites } from "./authoring/useCoverWrites";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import { CollectionsManager } from "./CollectionsManager";
import { ProjectEditor } from "./ProjectEditor";
import { countProjects, filterProjects, type Progress, projectState, type Visibility } from "./projectList";
import { metadataPayload, projectForm } from "./projectMetadata";
import { useProjectList } from "./useProjectList";
import {
  WS_ACTIONS,
  WS_BTN,
  WS_EMPTY,
  WS_HEADING,
  WS_INPUT,
  WS_KICKER,
  WS_PRIMARY_BTN,
  WS_STATE,
  WS_TITLE,
} from "./workspaceStyles";

export function MyProjects({
  coverWrites,
  canAuthor = true,
  communityInviteUrl,
  onCreate,
  onOpenAgentSkill,
  onPreview,
  onError,
  onNotice,
  initialSelectedId,
  initialSelectedTab = "profile",
  initialSelectedNonce,
  onDirtyChange,
  onPublication,
  onInitialSelectionConsumed,
  onPendingSubmissionResolved,
}: {
  coverWrites: ReturnType<typeof useCoverWrites>;
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  onCreate: () => void;
  onOpenAgentSkill?: () => void;
  onPreview?: (project: ProjectSummary, opener: HTMLElement) => void;
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
  initialSelectedId?: string | null;
  initialSelectedTab?: EditorTabId;
  initialSelectedNonce?: number;
  onDirtyChange?: (dirty: boolean) => void;
  onPublication: () => void;
  onInitialSelectionConsumed?: () => void;
  onPendingSubmissionResolved?: () => void;
}) {
  const confirm = useConfirm();
  const {
    items,
    selected,
    selectedId,
    initialTab,
    initialTabNonce,
    checkCover,
    coverControls,
    dirty,
    setDirty,
    returnedId,
    returnToList,
    refresh,
    loading,
    hasLoaded,
    loadError,
    collections,
    collectionsStale,
    collectionsError,
    removeDraft,
    heading,
    reloadedEditor,
    reloadProject,
    reloadProjectCollections,
    updateCheckedDraft,
    visibilityRecovery,
    recordWithdrawal,
  } = useProjectList({
    coverWrites,
    initialSelectedId,
    initialSelectedTab,
    initialSelectedNonce,
    onError,
    onNotice,
    onPublication,
    onPendingSubmissionResolved,
    onInitialSelectionConsumed,
  });
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Progress>("all");
  const [visibilityFilter, setVisibilityFilter] = useState<"all" | Visibility>("all");
  const [collectionDirty, setCollectionDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});
  const privateCoverUrls = usePrivateCoverUrls(items);
  const [withdrawPrompt, setWithdrawPrompt] = useState<{
    entry: AuthorProject;
    action: "only" | "reuse" | "create";
  } | null>(null);
  const [acknowledgedWrite, setAcknowledgedWrite] = useState<{
    projectId: string;
    versionId: string | null;
    rowVersion: number;
  } | null>(null);
  const returnedRow = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    onDirtyChange?.(dirty || collectionDirty);
    return () => onDirtyChange?.(false);
  }, [dirty, collectionDirty, onDirtyChange]);

  async function closeEditor(): Promise<void> {
    if (dirty) {
      const ok = await confirm({
        title: "放弃未保存的修改？",
        description: "还有未保存的修改或未上传的文件，返回项目列表后这些内容会丢失。",
        confirmLabel: "放弃并返回",
        tone: "danger",
        dedupeKey: "projects-close-editor",
      });
      if (!ok) return;
    }
    if (selected && !visibleItems.includes(selected)) {
      setStatusFilter("all");
      setVisibilityFilter("all");
      setSearch("");
    }
    returnToList();
  }

  async function createVersion(entry: AuthorProject): Promise<void> {
    if (busy) return;
    if (dirty) {
      const ok = await confirm({
        title: "放弃未保存的内容并新建版本？",
        description: "有尚未保存的资料或未上传的文件，新建版本后这些内容不会保留。",
        confirmLabel: "放弃并新建版本",
        tone: "danger",
        dedupeKey: "projects-create-version",
      });
      if (!ok || busyRef.current) return;
    }
    setBusy(true);
    try {
      await api.createVersion(entry.project.id, entry.rowVersion, metadataPayload(projectForm(entry.project, entry)));
      onNotice("已创建新版本，现在可以修改资料与上传文件。");
      await refresh();
    } catch (reason) {
      onError(formatUserErrorDetail(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirmBannerWithdraw(): Promise<void> {
    if (!withdrawPrompt || busy) return;
    const { entry, action } = withdrawPrompt;
    const submission = entry.latestSubmission;
    if (!submission) {
      setWithdrawPrompt(null);
      return;
    }
    if (
      selected?.project.id !== entry.project.id ||
      selected.rowVersion !== entry.rowVersion ||
      selected.latestSubmission?.id !== submission.id ||
      selected.workingVersionId !== entry.workingVersionId
    ) {
      throw new Error("项目状态已变化，请取消后重新核对。");
    }
    setBusy(true);
    try {
      const withdrawn = await api.withdrawSubmission(entry.project.id, submission.id, entry.rowVersion);
      setWithdrawPrompt(null);
      recordWithdrawal(entry, submission, withdrawn);
      setAcknowledgedWrite({
        projectId: entry.project.id,
        versionId: entry.workingVersionId,
        rowVersion: withdrawn.rowVersion,
      });
      if (action === "create") {
        try {
          await api.createVersion(
            entry.project.id,
            withdrawn.rowVersion,
            metadataPayload(projectForm(entry.project, entry)),
          );
          onNotice("已撤回审核并创建新版本，可直接继续修改。");
        } catch (versionError) {
          onError(withErrorPrefix("审核已撤回，请点击「新建版本」继续修改：", versionError));
        }
      } else if (action === "reuse") {
        onNotice("已撤回上次提交，可继续编辑现有草稿。");
      } else {
        onNotice("本次提交已撤回，线上公开版本不受影响。");
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const statusCounts = useMemo(() => countProjects(items, visibilityFilter), [items, visibilityFilter]);
  const visibleItems = useMemo(
    () => filterProjects(items, search, statusFilter, visibilityFilter),
    [items, search, statusFilter, visibilityFilter],
  );
  useEffect(() => {
    if (selectedId || !returnedId) return;
    const frame = requestAnimationFrame(() => {
      returnedRow.current?.focus({ preventScroll: true });
      returnedRow.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId, returnedId]);

  return (
    <div
      className={
        selected
          ? "w-full"
          : "workspace-projects mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1.55fr)_minmax(320px,0.9fr)] items-start gap-6 max-lg:grid-cols-1"
      }
    >
      {selected ? (
        <section
          className="w-full font-editor text-[14px] leading-[1.55] tracking-normal"
          aria-label={`${selected.project.title} · 编辑项目`}
          data-editor-workspace="true"
        >
          <ProjectEditor
            key={`${selected.project.id}:${reloadedEditor?.projectId === selected.project.id ? reloadedEditor.serial : 0}`}
            canAuthor={canAuthor}
            communityInviteUrl={communityInviteUrl}
            entry={selected}
            initialTab={initialTab}
            initialTabNonce={initialTabNonce}
            badges={<ProjectBadges entry={selected} />}
            collections={collections}
            collectionsError={collectionsError}
            collectionsLoading={loading}
            onBack={() => void closeEditor()}
            onPreview={onPreview ? (opener) => onPreview(selected.project, opener) : undefined}
            onWithdrawAndEdit={
              canAuthor
                ? () =>
                    setWithdrawPrompt({
                      entry: selected,
                      action: projectState(selected).draft ? "reuse" : "create",
                    })
                : undefined
            }
            onWithdrawOnly={() => setWithdrawPrompt({ entry: selected, action: "only" })}
            visibilityRecovery={visibilityRecovery}
            versionBusy={busy}
            acknowledgedRowVersion={
              acknowledgedWrite?.projectId === selected.project.id &&
              acknowledgedWrite.versionId === selected.workingVersionId
                ? acknowledgedWrite.rowVersion
                : null
            }
            onNewVersion={() => void createVersion(selected)}
            onRefresh={refresh}
            uploadCoverFile={coverWrites.upload}
            checkCover={checkCover}
            onReloadMemberships={() => reloadProjectCollections(selected.project.id)}
            onError={onError}
            onNotice={onNotice}
            onDirtyChange={setDirty}
          />
        </section>
      ) : (
        <>
          <section className="min-w-0 text-sm text-ink">
            <div className={WS_HEADING}>
              <div>
                <p className={WS_KICKER}>创作者工作台</p>
                <h2 ref={heading} tabIndex={-1} className={WS_TITLE}>
                  我的项目
                </h2>
              </div>
              <div className={WS_ACTIONS}>
                {canAuthor ? (
                  <button type="button" onClick={onCreate} className={WS_PRIMARY_BTN}>
                    <Plus aria-hidden="true" />
                    新建项目
                  </button>
                ) : null}
                {onOpenAgentSkill ? (
                  <button type="button" className={WS_BTN} onClick={onOpenAgentSkill}>
                    <Bot aria-hidden="true" />
                    AI 创作助手
                  </button>
                ) : null}
                <button type="button" className={WS_BTN} onClick={() => void refresh()} disabled={loading}>
                  <RefreshCcw aria-hidden="true" />
                  {loading ? "刷新中…" : "刷新"}
                </button>
              </div>
            </div>

            {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}

            {items.length > 0 || (hasLoaded && !loadError) ? (
              <ProjectsFilterBar
                totalCount={items.length}
                statusCounts={statusCounts}
                statusFilter={statusFilter}
                visibilityFilter={visibilityFilter}
                search={search}
                onStatusFilterChange={setStatusFilter}
                onVisibilityFilterChange={setVisibilityFilter}
                onSearchChange={setSearch}
              />
            ) : null}

            {loadError && items.length > 0 ? (
              <InlineErrorBanner
                title="刷新项目列表失败"
                error={loadError}
                onRetry={() => void refresh()}
                retrying={loading}
                className="mb-3"
              />
            ) : null}

            {loading && items.length === 0 ? <p className={WS_STATE}>正在加载项目…</p> : null}
            {!loading && loadError && items.length === 0 ? (
              <LoadErrorPanel
                title="无法加载我的项目"
                description="这只是暂时读取失败，您已创建的作品与草稿不会因此丢失。"
                error={loadError}
                retrying={loading}
                onRetry={() => void refresh()}
              />
            ) : null}
            {!loading && !loadError && hasLoaded && items.length === 0 ? (
              <div className={WS_EMPTY}>
                <strong className="text-base text-ink">还没有发布或草稿项目</strong>
                <span>
                  {canAuthor
                    ? "新建项目并上传世界书、正则或开局设定文件，即可提交发布到创意工坊。"
                    : "加入社区 Discord 服务器并重新登录后，即可新建并发布作品。"}
                </span>
                {canAuthor ? (
                  <button type="button" className={WS_PRIMARY_BTN} onClick={onCreate}>
                    新建第一个项目
                  </button>
                ) : null}
              </div>
            ) : null}
            {!loading && items.length > 0 && visibleItems.length === 0 ? (
              <p className={WS_STATE}>没有匹配当前筛选条件的项目。</p>
            ) : null}
            {visibleItems.length > 0 ? (
              <div className="project-list grid gap-2.5">
                {visibleItems.map((item) => {
                  const p = item.project;
                  const baseCover = coverControls(item);
                  const cover = {
                    ...baseCover,
                    activate: () => {
                      if (baseCover.uploading) return;
                      if (!collectionDirty) {
                        baseCover.activate();
                        return;
                      }
                      void confirm({
                        title: "放弃合集未保存的修改？",
                        description: "合集有尚未保存的修改，打开项目编辑后这些修改会丢失。",
                        confirmLabel: "放弃并打开",
                        tone: "danger",
                        dedupeKey: "projects-discard-collection-open",
                      }).then((ok) => {
                        if (!ok) return;
                        setCollectionDirty(false);
                        baseCover.activate();
                      });
                    },
                  };
                  const resolvedCoverUrl = p.coverUrl ? privateCoverUrls[p.coverUrl] : null;
                  const hasCover = Boolean(resolvedCoverUrl && !failedCovers[p.coverUrl ?? ""]);
                  return (
                    <AuthorProjectRow
                      key={p.id}
                      item={item}
                      cover={cover}
                      coverUrl={hasCover ? resolvedCoverUrl : null}
                      rowRef={p.id === returnedId ? returnedRow : undefined}
                      selected={p.id === selectedId}
                      onCoverError={() => setFailedCovers((prev) => ({ ...prev, [p.coverUrl ?? ""]: true }))}
                      onRemoved={removeDraft}
                      onRefreshed={updateCheckedDraft}
                    />
                  );
                })}
              </div>
            ) : null}
          </section>

          <CollectionsManager
            onDirtyChange={setCollectionDirty}
            canAuthor={canAuthor}
            projects={items}
            projectsError={loadError}
            collections={collections}
            collectionsError={collectionsError}
            loading={loading}
            stale={collectionsStale}
            onReload={refresh}
            onNotice={onNotice}
            onError={onError}
          />
        </>
      )}

      <WithdrawalDialog
        open={withdrawPrompt !== null}
        title={
          withdrawPrompt?.action === "reuse"
            ? "撤回并继续编辑现有草稿"
            : withdrawPrompt?.action === "create"
              ? "撤回审核并继续修改"
              : "撤回本次审核"
        }
        description={
          withdrawPrompt?.action === "reuse"
            ? "只撤回上次提交。当前草稿、未保存的修改和已选文件都会保留，线上公开版本不受影响。"
            : withdrawPrompt?.action === "create"
              ? "撤回后系统将立即为你创建可编辑的新草稿版本，线上公开版本不受影响。"
              : "撤回后本次提交不再发布，线上公开版本不受影响。"
        }
        confirmLabel={withdrawPrompt?.action === "only" ? "确认撤回" : "确认撤回并修改"}
        busy={busy}
        onReload={reloadProject}
        onConfirm={confirmBannerWithdraw}
        onCancel={() => setWithdrawPrompt(null)}
      />
    </div>
  );
}

function ProjectsFilterBar({
  totalCount,
  statusCounts,
  statusFilter,
  visibilityFilter,
  search,
  onStatusFilterChange,
  onVisibilityFilterChange,
  onSearchChange,
}: {
  totalCount: number;
  statusCounts: Record<Progress | Visibility, number>;
  statusFilter: "all" | Progress;
  visibilityFilter: "all" | Visibility;
  search: string;
  onStatusFilterChange: (next: "all" | Progress) => void;
  onVisibilityFilterChange: (next: "all" | Visibility) => void;
  onSearchChange: (next: string) => void;
}) {
  return (
    <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2.5 border-b border-border pb-3">
      <fieldset
        className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0 max-[560px]:basis-full"
        aria-label="草稿与最近审核"
      >
        {(["all", "draft", "review", "approved", "rejected", "withdrawn", "superseded"] as const).map((key) => {
          const count =
            key === "all"
              ? visibilityFilter === "all"
                ? totalCount
                : statusCounts[visibilityFilter]
              : statusCounts[key];
          if ((key === "withdrawn" || key === "superseded") && !count && key !== statusFilter) return null;
          const active = statusFilter === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              className={clsx(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 py-1 text-compact transition-colors max-[560px]:flex-[1_0_calc(33.333%_-_5px)] max-[560px]:justify-center max-[560px]:gap-1 max-[560px]:px-1.5",
                active
                  ? "border-accent/50 bg-accent/15 text-accent-strong"
                  : "border-border bg-surface text-muted hover:border-accent hover:bg-accent-soft",
              )}
              onClick={() => onStatusFilterChange(key)}
            >
              <span>{key === "all" ? "全部" : PROGRESS_LABELS[key]}</span>
              <small
                className={clsx(
                  "rounded-full px-1.5 py-px text-xs tabular-nums",
                  active ? "bg-accent/20 text-accent-strong" : "bg-surface-hover text-dim",
                )}
              >
                {count}
              </small>
            </button>
          );
        })}
      </fieldset>
      <label className="min-w-0">
        <span className="sr-only">项目可见性</span>
        <select
          className={WS_INPUT}
          value={visibilityFilter}
          onChange={(event) => onVisibilityFilterChange(event.target.value as "all" | Visibility)}
        >
          <option value="all">全部可见性</option>
          <option value="public">公开展示（{statusCounts.public}）</option>
          <option value="hidden">未公开（{statusCounts.hidden}）</option>
        </select>
      </label>
      <label className="min-w-0 flex-[1_1_130px] max-[560px]:basis-full" htmlFor="project-search">
        <span className="sr-only">搜索项目</span>
        <input
          id="project-search"
          type="search"
          className={WS_INPUT}
          value={search}
          placeholder="搜索标题、分类或标签…"
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </label>
    </div>
  );
}
