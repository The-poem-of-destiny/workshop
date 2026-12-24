import { COLLECTION_LIMITS } from "@workshop/domain";
import { useEffect, useReducer, useRef, useState } from "react";
import {
  ApiError,
  type AuthorCollection,
  api,
  formatUserErrorDetail,
  type ReportRequiredError,
  type UserFacingError,
} from "../../api";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { closedEditor, collectionEditor, hasCollectionEdits } from "./collectionEditor";

export type CollectionManagerOptions = {
  canAuthor?: boolean;
  collections: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  projectsError?: UserFacingError | null;
  loading: boolean;
  stale: boolean;
  onReload: (scope?: "collection" | "collectionWrite") => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (message: string) => void;
  onError: ReportRequiredError;
};

export function useCollectionManager({
  canAuthor = true,
  collections,
  collectionsError = null,
  loading,
  stale,
  onReload,
  onDirtyChange,
  onNotice,
  onError,
}: CollectionManagerOptions) {
  const confirm = useConfirm();
  const [draft, dispatch] = useReducer(collectionEditor, closedEditor);
  const { editing, title, description, selectedIds, conflict } = draft;
  const [saving, setSaving] = useState(false);
  const deleteAction = useAsyncAction(onError);
  const busy = saving || deleteAction.busy;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const savingRef = useRef(saving);
  savingRef.current = saving;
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
    if (!dirty) {
      dispatch({ type: "close" });
      return;
    }
    void confirm({
      title: "放弃合集修改？",
      description: "合集修改尚未保存，关闭后这些修改会丢失。",
      confirmLabel: "放弃并关闭",
      tone: "danger",
      dedupeKey: "collection-editor-dismiss",
    }).then((ok) => {
      if (ok && !busyRef.current) dispatch({ type: "close" });
    });
  }

  const collectionsFull = collections.length >= COLLECTION_LIMITS.maxCollectionsPerAuthor;
  const projectsFull = selectedIds.length >= COLLECTION_LIMITS.maxProjectsPerCollection;
  const createBlocked = loading || stale || Boolean(collectionsError) || busy || collectionsFull;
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
    const target = latest;
    if (!dirty) {
      openEdit(target);
      return;
    }
    void confirm({
      title: "载入最新版并放弃当前修改？",
      description: "载入最新版会放弃当前未保存的修改，确定继续吗？",
      confirmLabel: "载入最新版",
      tone: "danger",
      dedupeKey: "collection-editor-load-latest",
    }).then((ok) => {
      if (ok && !savingRef.current) openEdit(target);
    });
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
        onError(formatUserErrorDetail(reason));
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

  return {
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
  };
}
