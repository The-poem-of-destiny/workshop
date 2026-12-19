import { COLLECTION_LIMITS } from "@workshop/domain";
import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useEffect, useReducer, useState } from "react";
import { ApiError, type AuthorCollection, type AuthorProject, api, formatUserError } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { closedEditor, collectionEditor, hasCollectionEdits } from "./collectionEditor";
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

function sameMembers(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

export function CollectionsManager({
  canAuthor = true,
  projects,
  collections,
  loading,
  stale,
  onReload,
  onDirtyChange,
  onNotice,
  onError,
}: {
  canAuthor?: boolean;
  projects: AuthorProject[];
  collections: AuthorCollection[];
  loading: boolean;
  stale: boolean;
  onReload: (scope: "collection" | "collectionWrite") => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [draft, dispatch] = useReducer(collectionEditor, closedEditor);
  const { editing, title, description, selectedIds, conflict } = draft;
  const [saving, setSaving] = useState(false);
  const deleteAction = useAsyncAction(onError);
  const busy = saving || deleteAction.busy;
  const [deleting, setDeleting] = useState<AuthorCollection | null>(null);

  const original = editing === "create" ? null : editing;
  const latest = conflict === "ready" ? collections.find((item) => item.id === original?.id) : undefined;
  const dirty = hasCollectionEdits(draft);
  // The write is complete once the dialog closes, even while the list refreshes.
  const protectChanges = dirty || (busy && (editing !== null || deleting !== null));
  useEffect(() => {
    onDirtyChange(protectChanges);
    return () => onDirtyChange(false);
  }, [protectChanges, onDirtyChange]);

  function dismissEditor(open: boolean): void {
    if (open || busy) return;
    if (!dirty || window.confirm("合集修改尚未保存，确定放弃并关闭？")) dispatch({ type: "close" });
  }

  const collectionsFull = collections.length >= COLLECTION_LIMITS.maxCollectionsPerAuthor;
  const projectsFull = selectedIds.length >= COLLECTION_LIMITS.maxProjectsPerCollection;
  const createBlocked = loading || stale || busy || collectionsFull;
  const canSave =
    canAuthor &&
    !busy &&
    !conflict &&
    !!title.trim() &&
    (editing !== "create" || !createBlocked) &&
    selectedIds.length <= COLLECTION_LIMITS.maxProjectsPerCollection;

  function openCreate(): void {
    if (createBlocked) return;
    dispatch({ type: "open", collection: "create" });
  }
  function openEdit(collection: AuthorCollection): void {
    dispatch({ type: "open", collection });
  }

  async function readLatest(): Promise<void> {
    setSaving(true);
    dispatch({ type: "conflict", status: "loading" });
    try {
      await onReload("collection");
      dispatch({ type: "conflict", status: "ready" });
    } catch {
      dispatch({ type: "conflict", status: "failed" });
    } finally {
      setSaving(false);
    }
  }

  function loadLatest(): void {
    if (!latest || saving) return;
    if (dirty && !window.confirm("载入最新版会放弃当前未保存的修改，确定继续吗？")) return;
    openEdit(latest);
  }

  function toggleProject(projectId: string): void {
    dispatch({ type: "toggle", id: projectId });
  }

  async function saveCollection(): Promise<void> {
    if (!canSave) return;
    setSaving(true);
    try {
      if (editing === "create") {
        await api.createCollection({
          title: title.trim(),
          description: description.trim(),
          projectIds: selectedIds,
        });
        onNotice("作品合集已创建。");
      } else if (editing) {
        await api.patchCollection(editing.id, {
          expected: { title: editing.title, description: editing.description, projectIds: editing.projectIds },
          title: title.trim(),
          description: description.trim(),
          projectIds: selectedIds,
        });
        onNotice("作品合集已更新。");
      }
      dispatch({ type: "close" });
      await onReload("collectionWrite");
    } catch (reason) {
      if (original && reason instanceof ApiError && reason.status === 412) {
        await readLatest();
      } else {
        onError(formatUserError(reason));
      }
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleting || busy) return;
    await deleteAction.run(async () => {
      await api.deleteCollection(deleting.id);
      setDeleting(null);
      onNotice("作品合集已删除（合集内的作品本身不受影响）。");
      await onReload("collectionWrite");
    });
  }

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
        <Alert role="alert" tone="warning">
          合集修改已生效，但列表刷新失败。请重新读取，无需重复操作。
          <button type="button" className={WS_BTN} disabled={busy} onClick={() => void onReload("collectionWrite")}>
            重新读取合集
          </button>
        </Alert>
      ) : null}
      {canAuthor && collectionsFull ? (
        <p className={WS_MUTED}>
          最多可创建 {COLLECTION_LIMITS.maxCollectionsPerAuthor} 个合集。如需新建，请先删除一个合集。
        </p>
      ) : null}
      {loading && collections.length === 0 ? <p className={WS_STATE}>正在加载合集…</p> : null}
      {!loading && !stale && collections.length === 0 ? (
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
        <DialogContent className="flex h-auto max-h-[90dvh] flex-col content-start p-0" maxWidth="max-w-[560px]">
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
            <fieldset className="m-0 rounded-lg border border-border px-3 py-2.5">
              <legend className="px-1 text-compact text-muted">
                选择收录的本人作品（已选 {selectedIds.length} 个）
              </legend>
              {projectsFull ? (
                <p className="mb-1.5 mt-0 text-compact text-warning" role="status">
                  每个合集最多收录 {COLLECTION_LIMITS.maxProjectsPerCollection} 个作品。要换作品，请先取消勾选。
                </p>
              ) : null}
              {projects.length === 0 ? (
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
                        onChange={() => toggleProject(item.project.id)}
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
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: () => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [edits, setEdits] = useState(() => new Map<string, boolean>());
  const [selectionRemoved, setSelectionRemoved] = useState(false);
  const [conflict, setConflict] = useState<"stale" | "read-failed" | null>(null);
  const [reloaded, setReloaded] = useState(false);
  useEffect(() => {
    if (!edits.size) return;
    const remaining = new Map(edits);
    for (const [id, checked] of edits) {
      if (!collections.some((collection) => collection.id === id)) {
        remaining.delete(id);
        if (checked) setSelectionRemoved(true);
      } else if (initialCollectionIds.includes(id) === checked) {
        remaining.delete(id);
      }
    }
    if (remaining.size !== edits.size) setEdits(remaining);
  }, [collections, edits, initialCollectionIds]);
  const selected = new Set(initialCollectionIds);
  for (const { id } of collections) {
    if (edits.get(id) === true) selected.add(id);
    else if (edits.get(id) === false) selected.delete(id);
  }
  const changed = !sameMembers([...selected], initialCollectionIds);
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

  const unavailable = new Set(
    collections
      .filter(
        (collection) =>
          collection.projectIds.length >= COLLECTION_LIMITS.maxProjectsPerCollection &&
          !collection.projectIds.includes(projectId),
      )
      .map((collection) => collection.id),
  );
  const canSave = canAuthor && !busy && !conflict && changed && ![...selected].some((id) => unavailable.has(id));

  async function readLatestMemberships(): Promise<void> {
    if (!conflict || busy) return;
    setBusy(true);
    try {
      await onReloadMemberships();
      setConflict(null);
      setReloaded(true);
    } catch {
      setConflict("read-failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveMembership(): Promise<void> {
    if (!canSave) return;
    setBusy(true);
    try {
      await api.setProjectCollections(projectId, [...selected], initialCollectionIds);
      setSelectionRemoved(false);
      setReloaded(false);
      onNotice("项目所属合集已更新。");
      await onSaved();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 412) {
        setReloaded(false);
        setConflict("stale");
      } else {
        onError(formatUserError(reason));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid min-w-0 gap-3 text-sm text-ink">
      <h3 className="m-0 text-base font-semibold text-ink">所属作品合集</h3>
      {conflict ? (
        <div key={conflict} role="alert" tabIndex={-1} ref={focusConflict}>
          <Alert tone="warning">
            项目的合集归属已在其他地方更新。本次未保存，仍保留你的勾选修改。
            <br />
            {conflict === "read-failed" ? "未能读取最新归属，请重试。" : "请先读取最新归属，再核对并保存。"}
          </Alert>
        </div>
      ) : reloaded ? (
        <p className="m-0 text-compact text-muted" role="status">
          已读取最新归属。{changed ? "已保留可用的勾选修改，请核对后再保存。" : "没有需要保存的修改。"}
        </p>
      ) : null}
      {selectionRemoved ? (
        <p className="m-0 text-compact text-warning" role="status">
          有勾选的合集已不可用，已从本次选择中移除。
        </p>
      ) : null}
      {collections.length === 0 ? (
        <p className={WS_MUTED}>暂无合集，可在「我的项目」页面新建系列合集。</p>
      ) : (
        <>
          <p className={WS_MUTED}>勾选所属合集，保存后立即生效：</p>
          <div className="grid max-h-[200px] gap-1.5 overflow-y-auto">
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
      {canAuthor && (collections.length > 0 || conflict) ? (
        <div className="flex flex-wrap gap-2">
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
