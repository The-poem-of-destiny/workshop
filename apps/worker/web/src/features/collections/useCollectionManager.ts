import { COLLECTION_LIMITS } from "@workshop/domain";
import { useReducer, useRef, useState } from "react";
import { ApiError, type AuthorCollection, api, type ReportRequiredError, type UserFacingError } from "../../api";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useReportDirtyState } from "../../hooks/useReportDirtyState";
import { outcomeUnknown } from "../../lib/api-errors";
import { closedEditor, collectionEditor, hasCollectionEdits } from "./collectionEditor";

export type CollectionManagerOptions = {
  accountIsCurrent: () => boolean;
  canAuthor?: boolean;
  collections: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  projectsError?: UserFacingError | null;
  loading: boolean;
  stale: boolean;
  onReload: (scope?: "collection" | "collectionWrite" | { collection: AuthorCollection }) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (message: string) => void;
  onError: ReportRequiredError;
};

export function useCollectionManager({
  accountIsCurrent,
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
  const { busy, run } = useAsyncAction(onError, accountIsCurrent);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [deleting, setDeleting] = useState<AuthorCollection | null>(null);

  const original = editing === "create" ? null : editing;
  const latest = conflict === "ready" ? collections.find((item) => item.id === original?.id) : undefined;
  const dirty = hasCollectionEdits(draft);
  // The write is complete once the dialog closes, even while the list refreshes.
  const protectChanges = dirty || (busy && (editing !== null || deleting !== null));
  useReportDirtyState(protectChanges, onDirtyChange, [draft, busy, deleting]);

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
    (!conflict || (editing === "create" && conflict === "ready")) &&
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

  async function readLatest(isCurrent: () => boolean): Promise<void> {
    dispatch({ type: "conflict", status: "loading" });
    try {
      await onReload("collection");
      if (isCurrent()) dispatch({ type: "conflict", status: "ready" });
    } catch {
      if (isCurrent()) dispatch({ type: "conflict", status: "failed" });
    }
  }

  function loadLatest(target = latest): void {
    if (!target || busy) return;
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
      if (ok && !busyRef.current) openEdit(target);
    });
  }

  function toggleProject(projectId: string): void {
    dispatch({ type: "toggle", id: projectId });
  }

  async function saveCollection(): Promise<void> {
    if (!canSave || !editing) return;
    const input = { title: title.trim(), description: description.trim(), projectIds: selectedIds };
    await run(async (isCurrent) => {
      if (conflict) {
        const again = await confirm({
          title: "仍要另建一份合集？",
          description: "上次创建可能已经成功。继续会新建一份，可能产生重复合集。",
          confirmLabel: "仍然另建",
          tone: "danger",
        });
        if (!again || !isCurrent()) return;
      }
      let collection: AuthorCollection;
      try {
        collection =
          editing === "create"
            ? await api.createCollection(input)
            : await api.patchCollection(editing.id, {
                ...input,
                expected: { title: editing.title, description: editing.description, projectIds: editing.projectIds },
              });
        if (!collection?.id || (editing !== "create" && collection.id !== editing.id))
          throw new Error("无法确认合集保存结果。");
      } catch (reason) {
        if (!outcomeUnknown(reason) && !(reason instanceof ApiError && reason.status === 412)) throw reason;
        if (isCurrent()) await readLatest(isCurrent);
        return;
      }
      if (!isCurrent()) return;
      onNotice(editing === "create" ? "作品合集已创建。" : "作品合集已更新。");
      dispatch({ type: "close" });
      await onReload({ collection });
    });
  }

  async function confirmDelete(): Promise<void> {
    if (!deleting || busy) return;
    await run(async (isCurrent) => {
      try {
        await api.deleteCollection(deleting.id);
      } catch (reason) {
        if (!outcomeUnknown(reason)) throw reason;
        if (!isCurrent()) return;
        setDeleting(null);
        onError("无法确认是否已删除合集，请核对刷新后的列表。合集内的作品不会被删除。");
        await onReload("collectionWrite");
        return;
      }
      if (!isCurrent()) return;
      setDeleting(null);
      onNotice("作品合集已删除（合集内的作品本身不受影响）。");
      await onReload("collectionWrite");
    });
  }

  return {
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
    readLatest: () => run(readLatest),
    loadLatest,
    toggleProject,
    saveCollection,
    confirmDelete,
  };
}
