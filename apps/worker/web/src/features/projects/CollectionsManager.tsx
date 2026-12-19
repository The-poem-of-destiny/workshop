import { COLLECTION_LIMITS } from "@workshop/domain";
import { FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, type AuthorCollection, type AuthorProject, api, formatUserError } from "../../api";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";

function focusConflict(element: HTMLDivElement | null) {
  element?.focus();
}

function sameMembers(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

function sameMemberOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function CollectionsManager({
  canAuthor = true,
  projects,
  collections,
  loading,
  onReload,
  onDirtyChange,
  onNotice,
  onError,
}: {
  canAuthor?: boolean;
  projects: AuthorProject[];
  collections: AuthorCollection[];
  loading: boolean;
  onReload: (scope?: "collection") => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState<"create" | AuthorCollection | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<"loading" | "failed" | "ready" | null>(null);
  const [deleting, setDeleting] = useState<AuthorCollection | null>(null);

  const original = editing === "create" ? null : editing;
  const latest = conflict === "ready" ? collections.find((item) => item.id === original?.id) : undefined;
  const dirty =
    editing !== null &&
    (title !== (original?.title ?? "") ||
      description !== (original?.description ?? "") ||
      !sameMemberOrder(selectedIds, original?.projectIds ?? []));
  // The write is complete once the dialog closes, even while the list refreshes.
  const protectChanges = dirty || (saving && (editing !== null || deleting !== null));
  useEffect(() => {
    onDirtyChange(protectChanges);
    return () => onDirtyChange(false);
  }, [protectChanges, onDirtyChange]);

  function dismissEditor(open: boolean): void {
    if (open || saving) return;
    if (!dirty || window.confirm("合集修改尚未保存，确定放弃并关闭？")) setEditing(null);
  }

  const collectionsFull = collections.length >= COLLECTION_LIMITS.maxCollectionsPerAuthor;
  const projectsFull = selectedIds.length >= COLLECTION_LIMITS.maxProjectsPerCollection;
  const createBlocked = loading || saving || collectionsFull;
  const canSave =
    canAuthor &&
    !saving &&
    !conflict &&
    !!title.trim() &&
    (editing !== "create" || !createBlocked) &&
    selectedIds.length <= COLLECTION_LIMITS.maxProjectsPerCollection;

  function openCreate(): void {
    if (createBlocked) return;
    setTitle("");
    setDescription("");
    setSelectedIds([]);
    setConflict(null);
    setEditing("create");
  }

  function openEdit(collection: AuthorCollection): void {
    setTitle(collection.title);
    setDescription(collection.description);
    setSelectedIds([...collection.projectIds]);
    setConflict(null);
    setEditing(collection);
  }

  async function readLatest(): Promise<void> {
    setSaving(true);
    setConflict("loading");
    try {
      // Refresh the list for comparison, but never replace the open draft or
      // advance its write precondition without an explicit discard.
      await onReload("collection");
      setConflict("ready");
    } catch {
      setConflict("failed");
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
    setSelectedIds((prev) => {
      if (prev.includes(projectId)) return prev.filter((id) => id !== projectId);
      return prev.length >= COLLECTION_LIMITS.maxProjectsPerCollection ? prev : [...prev, projectId];
    });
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
      setEditing(null);
      await onReload();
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
    if (!deleting || saving) return;
    setSaving(true);
    try {
      await api.deleteCollection(deleting.id);
      setDeleting(null);
      onNotice("作品合集已删除（合集内的作品本身不受影响）。");
      await onReload();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="workspace-section collections-manager" aria-labelledby="author-collections-heading">
      <div className="workspace-heading">
        <div>
          <p className="workspace-kicker">系列整理</p>
          <h2 id="author-collections-heading">我的作品合集</h2>
          <p className="workspace-muted">将同世界观或同系列作品归入合集，公开作品详情页会自动展示所属合集。</p>
        </div>
        <div className="workspace-actions">
          {canAuthor ? (
            <button type="button" className="workspace-primary" disabled={createBlocked} onClick={openCreate}>
              <FolderPlus aria-hidden="true" />
              新建合集
            </button>
          ) : null}
        </div>
      </div>

      {canAuthor && collectionsFull ? (
        <p className="workspace-muted">
          最多可创建 {COLLECTION_LIMITS.maxCollectionsPerAuthor} 个合集。如需新建，请先删除一个合集。
        </p>
      ) : null}
      {loading && collections.length === 0 ? <p className="workspace-state">正在加载合集…</p> : null}
      {!loading && collections.length === 0 ? (
        <p className="workspace-muted">
          {canAuthor
            ? "还没有合集，点击右上角「新建合集」即可串联多个作品。"
            : "暂无合集，加入社区 Discord 服务器并重新登录后可创建或编辑合集。"}
        </p>
      ) : null}

      {collections.length > 0 ? (
        <div className="author-collections-list">
          {collections.map((collection) => (
            <article key={collection.id} className="author-collection-card">
              <div className="author-collection-main">
                <strong>{collection.title}</strong>
                {collection.description ? <p>{collection.description}</p> : null}
                <small>
                  共收录 {collection.projectIds.length} 个项目 · 其中 {collection.publicProjectCount} 个公开展示中
                </small>
              </div>
              <div className="author-collection-actions">
                {canAuthor ? (
                  <button type="button" disabled={saving} onClick={() => openEdit(collection)}>
                    <Pencil aria-hidden="true" />
                    编辑
                  </button>
                ) : null}
                <button type="button" className="link-danger" disabled={saving} onClick={() => setDeleting(collection)}>
                  <Trash2 aria-hidden="true" />
                  删除
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={dismissEditor}>
        <DialogContent className="collection-editor-dialog" maxWidth="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{editing === "create" ? "新建作品合集" : "编辑作品合集"}</DialogTitle>
            <DialogDescription>勾选要收入本合集的作品（未公开草稿不会对外显示）。</DialogDescription>
          </DialogHeader>
          <div className="collection-editor-body">
            {conflict ? (
              <div key={conflict} className="detail-state-error" role="alert" tabIndex={-1} ref={focusConflict}>
                <p className="wrap-anywhere">
                  合集已在其他地方更新。本次未保存，下方仍是你的草稿。
                  <br />
                  {conflict === "loading"
                    ? "正在读取最新版…"
                    : conflict === "failed"
                      ? "读取失败，请重试。"
                      : latest
                        ? `最新版：《${latest.title}》，共 ${latest.projectIds.length} 个项目。请载入后重新核对。`
                        : "该合集已不可用，请先复制需要保留的内容。"}
                </p>
              </div>
            ) : null}
            {editing === "create" && collectionsFull ? (
              <p role="status">合集数量已达上限，请先删除一个合集再新建。</p>
            ) : null}
            <label>
              <span>合集名称（必填）</span>
              <input
                type="text"
                maxLength={COLLECTION_LIMITS.title}
                value={title}
                disabled={saving}
                placeholder="例如：北境编年史系列"
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label>
              <span>合集简介（可选）</span>
              <textarea
                rows={3}
                maxLength={COLLECTION_LIMITS.description}
                value={description}
                disabled={saving}
                placeholder="简要说明本合集包含的内容脉络或推荐搭配顺序"
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <fieldset className="collection-project-picker">
              <legend>选择收录的本人作品（已选 {selectedIds.length} 个）</legend>
              {projectsFull ? (
                <p role="status">
                  每个合集最多收录 {COLLECTION_LIMITS.maxProjectsPerCollection} 个作品。要换作品，请先取消勾选。
                </p>
              ) : null}
              {projects.length === 0 ? (
                <p className="workspace-muted">你还没有创建任何项目，可先保存空合集。</p>
              ) : (
                <div className="collection-project-checklist">
                  {projects.map((item) => (
                    <label key={item.project.id} className="collection-check-row">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(item.project.id)}
                        disabled={saving || (projectsFull && !selectedIds.includes(item.project.id))}
                        onChange={() => toggleProject(item.project.id)}
                      />
                      <span>{item.project.title}</span>
                      <small>
                        {item.project.visibility === "public" && item.project.publishedVersionId ? "公开" : "未公开"}
                      </small>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          </div>
          <div className="confirm-dialog-actions">
            <button
              type="button"
              disabled={saving}
              onClick={() => (conflict ? dismissEditor(false) : setEditing(null))}
            >
              取消
            </button>
            {conflict ? (
              <button
                type="button"
                className="confirm-primary"
                disabled={saving || (conflict === "ready" && !latest)}
                onClick={() => (conflict === "failed" ? void readLatest() : loadLatest())}
              >
                {conflict === "loading" ? "读取中…" : conflict === "failed" ? "重试读取" : "载入最新版"}
              </button>
            ) : (
              <button
                type="button"
                className="confirm-primary"
                disabled={!canSave}
                onClick={() => void saveCollection()}
              >
                {saving ? "保存中…" : "保存合集"}
              </button>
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
        busy={saving}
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
  // Metadata saves also refresh the project. Keep only local membership edits
  // so untouched collections still follow the latest server snapshot.
  const [edits, setEdits] = useState(() => new Map<string, boolean>());
  const [selectionRemoved, setSelectionRemoved] = useState(false);
  const [conflict, setConflict] = useState<"stale" | "read-failed" | null>(null);
  const [reloaded, setReloaded] = useState(false);
  useEffect(() => {
    if (!edits.size) return;
    const remaining = new Map(edits);
    for (const [id, checked] of edits) {
      // The collection may have been deleted in another tab while selected.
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
    <section className="grid gap-3">
      <h3 className="m-0 text-[15px] font-semibold text-[var(--text)]">所属作品合集</h3>
      {conflict ? (
        <div key={conflict} className="detail-state-error" role="alert" tabIndex={-1} ref={focusConflict}>
          <p>
            项目的合集归属已在其他地方更新。本次未保存，仍保留你的勾选修改。
            <br />
            {conflict === "read-failed" ? "未能读取最新归属，请重试。" : "请先读取最新归属，再核对并保存。"}
          </p>
        </div>
      ) : reloaded ? (
        <p className="m-0 text-xs text-[var(--muted)]" role="status">
          已读取最新归属。{changed ? "已保留可用的勾选修改，请核对后再保存。" : "没有需要保存的修改。"}
        </p>
      ) : null}
      {selectionRemoved ? (
        <p className="m-0 text-xs text-[var(--warning)]" role="status">
          有勾选的合集已不可用，已从本次选择中移除。
        </p>
      ) : null}
      {collections.length === 0 ? (
        <p className="m-0 text-[13px] text-[var(--muted)]">暂无合集，可在「我的项目」页面新建系列合集。</p>
      ) : (
        <>
          <p className="m-0 text-[13px] text-[var(--muted)]">勾选所属合集，保存后立即生效：</p>
          <div className="collection-project-checklist">
            {collections.map((collection) => (
              <label key={collection.id} className="collection-check-row">
                <input
                  type="checkbox"
                  checked={selected.has(collection.id)}
                  disabled={busy || !canAuthor || (unavailable.has(collection.id) && !selected.has(collection.id))}
                  onChange={(event) => toggle(collection.id, event.target.checked)}
                />
                <span>{collection.title}</span>
                {unavailable.has(collection.id) ? (
                  <small>已满，最多收录 {COLLECTION_LIMITS.maxProjectsPerCollection} 个作品</small>
                ) : null}
              </label>
            ))}
          </div>
        </>
      )}
      {canAuthor && (collections.length > 0 || conflict) ? (
        <div className="flex flex-wrap items-center gap-2">
          {conflict ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void readLatestMemberships()}
              className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
            >
              {busy ? "读取中…" : "读取最新归属"}
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSave}
              onClick={() => void saveMembership()}
              className="inline-flex h-9 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
            >
              保存合集归属
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
