import { COLLECTION_LIMITS } from "@workshop/domain";
import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useLayoutEffect } from "react";
import type { AuthorProject, UserFacingError } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { InlineErrorBanner, LoadErrorPanel, RequestIdBadge } from "../../components/ui/error-state";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import {
  WorkspaceActions,
  WorkspaceHeading,
  WS_BTN,
  WS_DANGER_BTN,
  WS_MUTED,
  WS_PRIMARY_BTN,
  WS_STATE,
} from "../../components/ui/workspace-styles";
import { CollectionChoice, CollectionConflict } from "./CollectionFields";
import { type CollectionManagerOptions, useCollectionManager } from "./useCollectionManager";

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
            <CollectionChoice
              key={item.project.id}
              title={item.project.title}
              info={item.project.visibility === "public" && item.project.publishedVersionId ? "公开" : "未公开"}
              checked={selectedIds.includes(item.project.id)}
              disabled={saving}
              full={projectsFull}
              onChange={() => onToggleProject(item.project.id)}
            />
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function CollectionsManager({
  projects,
  onDialogOpenChange,
  ...options
}: CollectionManagerOptions & { projects: AuthorProject[]; onDialogOpenChange: (open: boolean) => void }) {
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
  const checkingCreate = editing === "create" && !!conflict;
  const dialogOpen = editing !== null || deleting !== null;
  useLayoutEffect(() => {
    if (!dialogOpen) return;
    onDialogOpenChange(true);
    return () => onDialogOpenChange(false);
  }, [dialogOpen, onDialogOpenChange]);
  const staleError = collectionsError ?? projectsError;
  return (
    <section className="min-w-0 text-sm text-ink" aria-labelledby="author-collections-heading">
      <WorkspaceHeading
        id="author-collections-heading"
        kicker="系列整理"
        title="我的作品合集"
        description="将同世界观或同系列作品归入合集，公开作品详情页会自动展示所属合集。"
      >
        <WorkspaceActions>
          {canAuthor ? (
            <button type="button" className={WS_PRIMARY_BTN} disabled={createBlocked} onClick={openCreate}>
              <FolderPlus aria-hidden="true" />
              新建合集
            </button>
          ) : null}
        </WorkspaceActions>
      </WorkspaceHeading>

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
              <CollectionConflict key={conflict} className="wrap-anywhere">
                {checkingCreate
                  ? "未收到创建回执。请核对已有合集，即使列表中没有，上次创建也可能已成功。"
                  : "未能确认本次保存，可能已在其他地方更新。下方仍是你的草稿。"}
                <br />
                {conflict === "loading"
                  ? "正在读取最新版…"
                  : conflict === "failed"
                    ? "读取失败，请重试。"
                    : checkingCreate
                      ? collections.map((item) => (
                          <Button
                            key={item.id}
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => loadLatest(item)}
                          >
                            核对《{item.title}》 · {item.projectIds.length} 个项目
                          </Button>
                        ))
                      : latest
                        ? `最新版：《${latest.title}》，共 ${latest.projectIds.length} 个项目。请载入后重新核对。`
                        : "该合集已不可用，请先复制需要保留的内容。"}
              </CollectionConflict>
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
                disabled={busy || checkingCreate}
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
                disabled={busy || checkingCreate}
                placeholder="简要说明本合集包含的内容脉络或推荐搭配顺序"
                onChange={(event) => dispatch({ type: "description", value: event.target.value })}
              />
            </label>
            <CollectionProjectsFieldset
              projects={projects}
              projectsError={projectsError}
              loading={loading}
              selectedIds={selectedIds}
              saving={busy || checkingCreate}
              projectsFull={projectsFull}
              onToggleProject={toggleProject}
              onReload={() => void onReload()}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3.5">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => (conflict ? dismissEditor(false) : dispatch({ type: "close" }))}
            >
              取消
            </Button>
            {conflict && !(checkingCreate && conflict === "ready") ? (
              <Button
                type="button"
                variant="default"
                disabled={busy || (conflict === "ready" && !latest)}
                onClick={() => (conflict === "failed" ? void readLatest() : loadLatest())}
              >
                {conflict === "loading" ? "读取中…" : conflict === "failed" ? "重试读取" : "载入最新版"}
              </Button>
            ) : (
              <Button type="button" variant="default" disabled={!canSave} onClick={() => void saveCollection()}>
                {busy ? "保存中…" : checkingCreate ? "另建一份…" : "保存合集"}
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
