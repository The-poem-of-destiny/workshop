import { COLLECTION_LIMITS } from "@workshop/domain";
import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  type AuthorCollection,
  type AuthorProject,
  api,
  formatUserErrorDetail,
  type ReportRequiredError,
  type UserFacingError,
} from "../../api";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { InlineErrorBanner, LoadErrorPanel, RequestIdBadge } from "../../components/ui/error-state";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { collectionMembership } from "./collectionMembership";
import { type CollectionManagerOptions, useCollectionManager } from "./useCollectionManager";
import {
  WS_ACTIONS,
  WS_BTN,
  WS_CHECK_ROW,
  WS_CHECKBOX,
  WS_DANGER_BTN,
  WS_HEADING,
  WS_KICKER,
  WS_MUTED,
  WS_PRIMARY_BTN,
  WS_STATE,
  WS_TITLE,
} from "./workspaceStyles";

function focusConflict(element: HTMLDivElement | null) {
  element?.focus();
}

export function CollectionProjectsFieldset({
  projects,
  projectsError = null,
  loading = false,
  selectedIds,
  saving,
  projectsFull,
  onToggleProject,
  onReload,
}: {
  projects: AuthorProject[];
  projectsError?: UserFacingError | null;
  loading?: boolean;
  selectedIds: readonly string[];
  saving: boolean;
  projectsFull: boolean;
  onToggleProject: (projectId: string) => void;
  onReload: () => void;
}) {
  return (
    <fieldset className="m-0 rounded-lg border border-border px-3 py-2.5">
      <legend className="px-1 text-compact text-muted">选择收录的本人作品（已选 {selectedIds.length} 个）</legend>
      {projectsFull ? (
        <p className="mb-1.5 mt-0 text-compact text-warning" role="status">
          每个合集最多收录 {COLLECTION_LIMITS.maxProjectsPerCollection} 个作品。要换作品，请先取消勾选。
        </p>
      ) : null}
      {loading && projects.length === 0 ? (
        <p className={WS_STATE} role="status">
          正在加载作品列表…
        </p>
      ) : projects.length === 0 && projectsError ? (
        <InlineErrorBanner title="无法加载本人作品列表" error={projectsError} onRetry={onReload} retrying={loading} />
      ) : projects.length === 0 ? (
        <p className={WS_MUTED}>你还没有创建任何项目，可先保存空合集。</p>
      ) : (
        <div className="grid max-h-[200px] gap-1.5 overflow-y-auto">
          {projects.map((item) => (
            <label key={item.project.id} className={WS_CHECK_ROW}>
              <input
                type="checkbox"
                className={WS_CHECKBOX}
                checked={selectedIds.includes(item.project.id)}
                disabled={saving || (projectsFull && !selectedIds.includes(item.project.id))}
                onChange={() => onToggleProject(item.project.id)}
              />
              <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{item.project.title}</span>
              <small className="ml-auto shrink-0 whitespace-nowrap text-dim">
                {item.project.visibility === "public" && item.project.publishedVersionId ? "公开" : "未公开"}
              </small>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function CollectionsManager({ projects, ...options }: CollectionManagerOptions & { projects: AuthorProject[] }) {
  const {
    canAuthor = true,
    collections,
    collectionsError = null,
    projectsError = null,
    loading,
    stale,
    onReload,
  } = options;
  const {
    draft,
    dispatch,
    saving,
    busy,
    deleting,
    setDeleting,
    latest,
    collectionsFull,
    projectsFull,
    createBlocked,
    canSave,
    dismissEditor,
    openCreate,
    openEdit,
    readLatest,
    loadLatest,
    toggleProject,
    saveCollection,
    confirmDelete,
  } = useCollectionManager(options);
  const { editing, title, description, selectedIds, conflict } = draft;
  const staleError = collectionsError ?? projectsError;
  return (
    <section className="min-w-0 text-sm text-ink" aria-labelledby="author-collections-heading">
      <div className={WS_HEADING}>
        <div>
          <p className={WS_KICKER}>系列整理</p>
          <h2 id="author-collections-heading" className={WS_TITLE}>
            我的作品合集
          </h2>
          <p className={WS_MUTED}>将同世界观或同系列作品归入合集，公开作品详情页会自动展示所属合集。</p>
        </div>
        <div className={WS_ACTIONS}>
          {canAuthor ? (
            <button type="button" className={WS_PRIMARY_BTN} disabled={createBlocked} onClick={openCreate}>
              <FolderPlus aria-hidden="true" />
              新建合集
            </button>
          ) : null}
        </div>
      </div>

      {stale && !loading ? (
        <Alert role="alert" tone="warning" className="mb-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>合集修改已生效，但列表刷新失败。请重新读取，无需重复操作。</span>
            <button type="button" className={WS_BTN} disabled={busy} onClick={() => void onReload("collectionWrite")}>
              重新读取合集
            </button>
          </div>
          <RequestIdBadge requestId={staleError?.requestId} tone="warning" className="mt-0 self-start" />
          <DiagnosticDetails detail={staleError?.detail} tone="warning" className="mt-0.5" />
        </Alert>
      ) : null}
      {!stale && !loading && collectionsError && collections.length > 0 ? (
        <InlineErrorBanner
          title="刷新合集列表失败"
          error={collectionsError}
          onRetry={() => void onReload()}
          retrying={loading}
          className="mb-3"
        />
      ) : null}
      {canAuthor && !collectionsError && collectionsFull ? (
        <p className={WS_MUTED}>
          最多可创建 {COLLECTION_LIMITS.maxCollectionsPerAuthor} 个合集。如需新建，请先删除一个合集。
        </p>
      ) : null}
      {loading && collections.length === 0 ? <p className={WS_STATE}>正在加载合集…</p> : null}
      {!loading && !stale && collectionsError && collections.length === 0 ? (
        <LoadErrorPanel
          title="无法加载作品合集"
          description="这只是暂时读取失败，您已创建的合集与作品不会因此丢失。"
          error={collectionsError}
          retrying={loading}
          onRetry={() => void onReload()}
        />
      ) : null}
      {!loading && !stale && !collectionsError && collections.length === 0 ? (
        <p className={WS_MUTED}>
          {canAuthor
            ? "还没有合集，点击右上角「新建合集」即可串联多个作品。"
            : "暂无合集，加入社区 Discord 服务器并重新登录后可创建或编辑合集。"}
        </p>
      ) : null}

      {collections.length > 0 ? (
        <div className="grid gap-2.5">
          {collections.map((collection) => (
            <article
              key={collection.id}
              className="author-collection-card flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3.5 py-3"
            >
              <div className="grid min-w-0 gap-1">
                <strong className="text-ink">{collection.title}</strong>
                {collection.description ? (
                  <p className="m-0 text-compact text-muted">{collection.description}</p>
                ) : null}
                <small className="text-compact text-dim">
                  共收录 {collection.projectIds.length} 个项目 · 其中 {collection.publicProjectCount} 个公开展示中
                </small>
              </div>
              <div className="flex gap-2">
                {canAuthor ? (
                  <button
                    type="button"
                    className={WS_BTN}
                    disabled={busy || stale}
                    onClick={() => openEdit(collection)}
                  >
                    <Pencil aria-hidden="true" />
                    编辑
                  </button>
                ) : null}
                <button
                  type="button"
                  className={WS_DANGER_BTN}
                  disabled={busy || stale}
                  onClick={() => setDeleting(collection)}
                >
                  <Trash2 aria-hidden="true" />
                  删除
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={dismissEditor}>
        <DialogContent layout="stack" heightLimit="collection" maxWidth="max-w-[560px]" className="p-0">
          <DialogHeader>
            <DialogTitle>{editing === "create" ? "新建作品合集" : "编辑作品合集"}</DialogTitle>
            <DialogDescription>勾选要收入本合集的作品（未公开草稿不会对外显示）。</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[65dvh] min-h-0 flex-[0_1_auto] content-start gap-3 overflow-y-auto px-5 py-4 max-md:max-h-none max-md:flex-1">
            {conflict ? (
              <div key={conflict} role="alert" tabIndex={-1} ref={focusConflict}>
                <Alert tone="warning" className="wrap-anywhere">
                  合集已在其他地方更新。本次未保存，下方仍是你的草稿。
                  <br />
                  {conflict === "loading"
                    ? "正在读取最新版…"
                    : conflict === "failed"
                      ? "读取失败，请重试。"
                      : latest
                        ? `最新版：《${latest.title}》，共 ${latest.projectIds.length} 个项目。请载入后重新核对。`
                        : "该合集已不可用，请先复制需要保留的内容。"}
                </Alert>
              </div>
            ) : null}
            {editing === "create" && collectionsFull ? (
              <p className="m-0 text-compact text-warning" role="status">
                合集数量已达上限，请先删除一个合集再新建。
              </p>
            ) : null}
            <label htmlFor="collection-editor-title" className="grid content-start gap-1.5 text-compact text-muted">
              <span>合集名称（必填）</span>
              <Input
                id="collection-editor-title"
                type="text"
                className="bg-bg"
                maxLength={COLLECTION_LIMITS.title}
                value={title}
                disabled={saving}
                placeholder="例如：北境编年史系列"
                onChange={(event) => dispatch({ type: "title", value: event.target.value })}
              />
            </label>
            <label htmlFor="collection-editor-desc" className="grid content-start gap-1.5 text-compact text-muted">
              <span>合集简介（可选）</span>
              <Textarea
                id="collection-editor-desc"
                className="bg-bg"
                rows={3}
                maxLength={COLLECTION_LIMITS.description}
                value={description}
                disabled={saving}
                placeholder="简要说明本合集包含的内容脉络或推荐搭配顺序"
                onChange={(event) => dispatch({ type: "description", value: event.target.value })}
              />
            </label>
            <CollectionProjectsFieldset
              projects={projects}
              projectsError={projectsError}
              loading={loading}
              selectedIds={selectedIds}
              saving={saving}
              projectsFull={projectsFull}
              onToggleProject={toggleProject}
              onReload={() => void onReload()}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3.5">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => (conflict ? dismissEditor(false) : dispatch({ type: "close" }))}
            >
              取消
            </Button>
            {conflict ? (
              <Button
                type="button"
                variant="default"
                disabled={saving || (conflict === "ready" && !latest)}
                onClick={() => (conflict === "failed" ? void readLatest() : loadLatest())}
              >
                {conflict === "loading" ? "读取中…" : conflict === "failed" ? "重试读取" : "载入最新版"}
              </Button>
            ) : (
              <Button type="button" variant="default" disabled={!canSave} onClick={() => void saveCollection()}>
                {saving ? "保存中…" : "保存合集"}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        title="删除作品合集"
        description={
          deleting
            ? `确定删除合集《${deleting.title}》吗？这只会移除合集分组关系，合集内的各个作品本身不会被删除。`
            : undefined
        }
        confirmLabel="确认删除合集"
        danger
        busy={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}

export function ProjectCollectionsField({
  canAuthor = true,
  projectId,
  initialCollectionIds,
  collections,
  collectionsError = null,
  collectionsLoading = false,
  busy,
  setBusy,
  onSaved,
  onReloadMemberships,
  onDirtyChange,
  onNotice,
  onError,
}: {
  canAuthor?: boolean;
  projectId: string;
  initialCollectionIds: string[];
  collections: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  collectionsLoading?: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: (collectionIds: string[]) => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (message: string) => void;
  onError: ReportRequiredError;
}) {
  const [edits, setEdits] = useState(() => new Map<string, boolean>());
  const [selectionRemoved, setSelectionRemoved] = useState(false);
  const [recovery, setRecovery] = useState<"stale" | "read-failed" | "reloaded" | null>(null);
  const conflict = recovery === "reloaded" ? null : recovery;
  const { selected, unavailable, remaining, removed, changed, canApply } = useMemo(
    () => collectionMembership(projectId, initialCollectionIds, collections, edits),
    [projectId, initialCollectionIds, collections, edits],
  );
  useEffect(() => {
    if (removed) setSelectionRemoved(true);
    if (remaining.size !== edits.size) setEdits(remaining);
  }, [edits, remaining, removed]);
  useEffect(() => {
    onDirtyChange(changed);
    return () => onDirtyChange(false);
  }, [changed, onDirtyChange]);

  function toggle(id: string, checked: boolean): void {
    setSelectionRemoved(false);
    const next = new Map(edits);
    if (checked === initialCollectionIds.includes(id)) next.delete(id);
    else next.set(id, checked);
    setEdits(next);
  }

  const canSave = canAuthor && !busy && !conflict && canApply;

  async function readLatestMemberships(): Promise<void> {
    if (!conflict || busy) return;
    setBusy(true);
    try {
      await onReloadMemberships();
      setRecovery("reloaded");
    } catch {
      setRecovery("read-failed");
    } finally {
      setBusy(false);
    }
  }

  async function retryCollectionsLoad(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      await onReloadMemberships();
    } catch {
      // collectionsError is updated by onReloadMemberships.
    } finally {
      setBusy(false);
    }
  }

  async function saveMembership(): Promise<void> {
    if (!canSave) return;
    setBusy(true);
    try {
      const { collectionIds } = await api.setProjectCollections(projectId, [...selected], initialCollectionIds);
      setSelectionRemoved(false);
      setRecovery(null);
      onNotice("项目所属合集已更新。");
      await onSaved(collectionIds);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 412) {
        setRecovery("stale");
      } else {
        onError(formatUserErrorDetail(reason));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 text-sm text-ink">
      <h3 className="m-0 shrink-0 text-base font-semibold text-ink">所属作品合集</h3>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1 pb-0.5">
        {conflict ? (
          <div key={conflict} role="alert" tabIndex={-1} ref={focusConflict}>
            <Alert tone="warning" className="flex flex-col gap-1.5">
              <span>
                项目的合集归属已在其他地方更新。本次未保存，仍保留你的勾选修改。
                <br />
                {conflict === "read-failed" ? "未能读取最新归属，请重试。" : "请先读取最新归属，再核对并保存。"}
              </span>
              {conflict === "read-failed" ? (
                <>
                  <RequestIdBadge requestId={collectionsError?.requestId} tone="warning" className="mt-0 self-start" />
                  <DiagnosticDetails detail={collectionsError?.detail} tone="warning" className="mt-0.5" />
                </>
              ) : null}
            </Alert>
          </div>
        ) : recovery === "reloaded" ? (
          <p className="m-0 text-compact text-muted" role="status">
            已读取最新归属。{changed ? "已保留可用的勾选修改，请核对后再保存。" : "没有需要保存的修改。"}
          </p>
        ) : null}
        {selectionRemoved ? (
          <p className="m-0 text-compact text-warning" role="status">
            有勾选的合集已不可用，已从本次选择中移除。
          </p>
        ) : null}
        {!conflict && !collectionsLoading && collectionsError && collections.length > 0 ? (
          <InlineErrorBanner
            title="合集列表刷新失败"
            error={collectionsError}
            onRetry={() => void retryCollectionsLoad()}
            retrying={busy}
          />
        ) : null}
        {collectionsLoading && collections.length === 0 ? (
          <p className={WS_STATE} role="status">
            正在加载合集…
          </p>
        ) : collectionsError && collections.length === 0 ? (
          <LoadErrorPanel
            title="无法加载作品合集"
            description="暂时无法读取您的合集列表，当前作品的合集归属不会丢失。"
            error={collectionsError}
            retrying={busy}
            onRetry={() => void retryCollectionsLoad()}
          />
        ) : collections.length === 0 ? (
          <p className={WS_MUTED}>暂无合集，可在「我的项目」页面新建系列合集。</p>
        ) : (
          <>
            <p className={WS_MUTED}>勾选所属合集，保存后立即生效：</p>
            <div className="grid auto-rows-max content-start gap-1.5">
              {collections.map((collection) => (
                <label key={collection.id} className={WS_CHECK_ROW}>
                  <input
                    type="checkbox"
                    className={WS_CHECKBOX}
                    checked={selected.has(collection.id)}
                    disabled={busy || !canAuthor || (unavailable.has(collection.id) && !selected.has(collection.id))}
                    onChange={(event) => toggle(collection.id, event.target.checked)}
                  />
                  <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{collection.title}</span>
                  {unavailable.has(collection.id) ? (
                    <small className="ml-auto shrink-0 whitespace-nowrap text-dim">
                      已满，最多收录 {COLLECTION_LIMITS.maxProjectsPerCollection} 个作品
                    </small>
                  ) : null}
                </label>
              ))}
            </div>
          </>
        )}
      </div>
      {canAuthor && (collections.length > 0 || conflict) ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          {conflict ? (
            <Button type="button" disabled={busy} onClick={() => void readLatestMemberships()}>
              {busy ? "读取中…" : "读取最新归属"}
            </Button>
          ) : (
            <Button type="button" disabled={!canSave} onClick={() => void saveMembership()}>
              保存合集归属
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}
