import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  type AuthorCollection,
  type AuthorProject,
  api,
  formatUserErrorDetail,
  getSessionGeneration,
  type ReportRequiredError,
  type UserFacingError,
} from "../../api";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { type EditorRefresh, needsDraftRead, noteWrite, readDraft } from "./authoring/draftWrite";
import type { EditorTabId } from "./authoring/editorState";
import { useArchiveReload } from "./authoring/useArchiveReload";
import { type CoverWrite, coverListItem, type useCoverWrites } from "./authoring/useCoverWrites";
import { projectState, publicPublicationSignature } from "./projectList";
import { refreshedProjects, verifyProjectWrite } from "./projectRefresh";

function useProjectCoverRows(
  listed: AuthorProject[],
  coverWrites: ReturnType<typeof useCoverWrites>,
  initialSelectedId: string | null,
  initialSelectedTab: EditorTabId,
  initialSelectedNonce: number | undefined,
  onError: ReportRequiredError,
  onRead: (draft: AuthorProject) => void,
) {
  const confirm = useConfirm();
  const [selection, select] = useState<{ id: string; tab: EditorTabId; nonce: number } | null>(null);
  const selectedId = selection?.id ?? null;
  const clearSelection = useCallback((keep?: (id: string) => boolean) => {
    select((current) => (current && keep?.(current.id) ? current : null));
  }, []);
  const [dirty, setDirty] = useState(false);

  const initialSelection = useRef(initialSelectedId);
  const initialSelectionTab = useRef(initialSelectedTab);
  const lastInitialNonce = useRef<number | undefined>(undefined);
  const selectionNonceRef = useRef(0);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const openingRequest = useRef(0);
  useEffect(
    () => () => {
      openingRequest.current += 1;
    },
    [],
  );
  const session = getSessionGeneration();
  const writes = coverWrites.writes;
  const items = useMemo(
    () =>
      listed.flatMap((item) => {
        const write = writes.get(item.project.id);
        if (write?.session !== session) return [item];
        return write.snapshot === null ? [] : [coverListItem(item, write)];
      }),
    [listed, writes, session],
  );
  useEffect(() => {
    if (
      initialSelectedId &&
      (initialSelectedNonce === undefined || initialSelectedNonce !== lastInitialNonce.current)
    ) {
      lastInitialNonce.current = initialSelectedNonce;
      initialSelection.current = initialSelectedId;
      initialSelectionTab.current = initialSelectedTab;
    }
    const targetId = initialSelection.current;
    if (!targetId) return;
    const item = items.find((entry) => entry.project.id === targetId);
    if (!item) return;
    const write = writes.get(item.project.id);
    if ((write?.session === session && coverRowStatus(item, write)) || needsDraftRead(item)) return;
    initialSelection.current = null;
    const targetTab = initialSelectionTab.current;
    if (selectedIdRef.current && selectedIdRef.current !== item.project.id && dirtyRef.current) {
      const request = ++openingRequest.current;
      void confirm({
        title: "放弃未保存的修改并切换项目？",
        description: "当前项目还有未保存的修改或未上传的文件，切换后这些内容会丢失。",
        confirmLabel: "放弃并切换",
        tone: "danger",
        dedupeKey: `switch-project:${item.project.id}`,
      }).then((ok) => {
        if (!ok || openingRequest.current !== request || session !== getSessionGeneration()) return;
        setDirty(false);
        selectionNonceRef.current += 1;
        select({ id: item.project.id, tab: targetTab, nonce: selectionNonceRef.current });
      });
      return;
    }
    openingRequest.current += 1;
    selectionNonceRef.current += 1;
    select({ id: item.project.id, tab: targetTab, nonce: selectionNonceRef.current });
  }, [confirm, initialSelectedId, initialSelectedTab, initialSelectedNonce, items, session, writes]);
  function controls(item: AuthorProject) {
    const id = item.project.id;
    const candidate = writes.get(id);
    const write = candidate?.session === session ? candidate : undefined;
    const status = write && coverRowStatus(item, write);
    const verify = needsDraftRead(item);
    return {
      uploading: status === "pending",
      status:
        status === "pending"
          ? "封面保存中…"
          : status === "read"
            ? "核对封面状态并打开"
            : verify
              ? "核对草稿并打开"
              : null,
      activate: () => {
        const entries = item.project.entries;
        const tab: EditorTabId = !item.project.publishedVersionId
          ? "profile"
          : entries?.worldbook
            ? "worldbook"
            : entries?.regex
              ? "regex"
              : entries?.start
                ? "start"
                : "worldbook";
        if (status === "pending") return;
        initialSelection.current = null;
        const request = ++openingRequest.current;
        if (status === "read" && write) {
          void coverWrites.reconcile(id, write).then((snapshot) => {
            if (openingRequest.current !== request || session !== getSessionGeneration()) return;
            if (snapshot) {
              selectionNonceRef.current += 1;
              select({ id, tab, nonce: selectionNonceRef.current });
            } else onError("无法读取已保存的封面状态，请重试。");
          });
        } else if (verify) {
          void readDraft(id)
            .then((snapshot) => {
              if (openingRequest.current !== request || session !== getSessionGeneration()) return;
              if (!snapshot || snapshot.rowVersion < item.rowVersion) {
                onError("暂时无法核对草稿，请稍后再试。");
                return;
              }
              onRead(snapshot);
              selectionNonceRef.current += 1;
              select({ id, tab, nonce: selectionNonceRef.current });
            })
            .catch(() => {
              if (openingRequest.current === request && session === getSessionGeneration())
                onError("读取草稿失败，请稍后重试。");
            });
        } else {
          selectionNonceRef.current += 1;
          select({ id, tab, nonce: selectionNonceRef.current });
        }
      },
    };
  }
  const selectedWrite = selectedId ? writes.get(selectedId) : undefined;
  return {
    items,
    controls,
    selectedId,
    clearSelection,
    dirty,
    setDirty,
    initialTab: selection?.tab ?? "profile",
    initialTabNonce: selection?.nonce ?? 0,
    checkCover: selectedWrite?.session === session && selectedWrite.state === "unverified",
  };
}

function coverRowStatus(item: AuthorProject, write: CoverWrite) {
  if (write.state === "uploading") return "pending";
  // An unchanged read cannot prove a timed-out PUT is done. Require a fresh,
  // explicit read every time this project is opened until the write lock moves.
  if (write.state === "unverified" && item.rowVersion <= write.before) return "read";
  if (write.snapshot === undefined && (!write.receipt || item.rowVersion < write.receipt.rowVersion)) return "read";
  return null;
}

function useRemovedDrafts(
  listedItems: AuthorProject[],
  setCollections: (update: (current: AuthorCollection[]) => AuthorCollection[]) => void,
  onNotice: (message: string) => void,
) {
  const [removedDrafts, setRemovedDrafts] = useState<{ session: number; ids: ReadonlySet<string> } | null>(null);
  const session = getSessionGeneration();
  const survivingItems = useMemo(
    () =>
      removedDrafts?.session === session
        ? listedItems.filter((item) => !removedDrafts.ids.has(item.project.id))
        : listedItems,
    [listedItems, removedDrafts, session],
  );
  const heading = useRef<HTMLHeadingElement>(null);
  function removeDraft(id: string, receipt: "deleted" | "absent") {
    setRemovedDrafts((current) => ({
      session,
      ids: new Set([...(current?.session === session ? current.ids : []), id]),
    }));
    setCollections((current) =>
      current.map((collection) => ({
        ...collection,
        projectIds: collection.projectIds.filter((projectId) => projectId !== id),
      })),
    );
    onNotice(receipt === "deleted" ? "草稿已删除。" : "项目列表里已没有这份草稿。");
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  return { survivingItems, removeDraft, heading };
}

function useObservedPublication(listedItems: readonly AuthorProject[], hasLoaded: boolean, onPublication: () => void) {
  const publicSnapshot = useRef<{ session: number; signature: string } | null>(null);
  const notifyPublication = useEffectEvent(onPublication);
  useEffect(() => {
    if (!hasLoaded) return;
    const session = getSessionGeneration();
    const signature = publicPublicationSignature(listedItems);
    if (publicSnapshot.current?.session === session && publicSnapshot.current.signature !== signature) {
      notifyPublication();
    }
    publicSnapshot.current = { session, signature };
  }, [hasLoaded, listedItems]);
}

function usePendingSubmissionPoll(
  pendingId: string | null | undefined,
  loading: boolean,
  refreshGeneration: React.RefObject<number>,
  setItems: React.Dispatch<React.SetStateAction<AuthorProject[]>>,
  onPendingSubmissionResolved: (() => void) | undefined,
) {
  const notifyResolved = useEffectEvent(() => onPendingSubmissionResolved?.());
  useEffect(() => {
    // A foreground refresh owns the list until it settles. Resume even if it
    // returns the same pending submission, rejecting older responses.
    if (!pendingId || loading) return;
    let cancelled = false;
    let timer: number;
    const session = getSessionGeneration();
    async function check(attempt: number) {
      if (cancelled || session !== getSessionGeneration()) return;
      const generation = refreshGeneration.current;
      try {
        const result = await api.myProjects();
        if (cancelled || session !== getSessionGeneration()) return;
        if (generation === refreshGeneration.current) {
          setItems(result.items);
          const resolved = result.items.some((item) => {
            const sub = item.latestSubmission;
            return sub !== null && sub.id === pendingId && (sub.status === "approved" || sub.status === "rejected");
          });
          if (resolved) notifyResolved();
        }
      } catch {
        // Background refresh is best effort; manual refresh still reports errors.
      }
      if (!cancelled && attempt < 4) timer = window.setTimeout(() => void check(attempt + 1), 1500 * 2 ** attempt);
    }
    timer = window.setTimeout(() => void check(0), 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loading, pendingId, refreshGeneration, setItems]);
}

type RefreshScope = "visibility" | "collection" | "collectionWrite" | EditorRefresh;
function confirmWrite(
  items: AuthorProject[],
  receipt: Extract<EditorRefresh, { written: string }>,
  report: ReportRequiredError,
) {
  const status = verifyProjectWrite(items, receipt);
  if (status === "confirmed") return true;
  noteWrite(receipt.id, receipt.rowVersion);
  report(
    status === "superseded"
      ? "原版本的操作已成功，项目已有新版。请保留未保存的文字，返回「我的项目」刷新后查看。"
      : receipt.written + "列表还没同步，请稍后刷新，不用重复操作。",
  );
  return false;
}

function handleRefreshFailure(scope: RefreshScope | undefined, reason: unknown, report: ReportRequiredError) {
  // Collection writes already invalidated the list. Its retry action only performs reads.
  if (scope === "collectionWrite" || (typeof scope === "object" && "membership" in scope)) return;
  if (scope === "collection" || scope === "visibility") throw reason;
  if (typeof scope === "object" && !("confirmed" in scope)) {
    if ("written" in scope) noteWrite(scope.id, scope.rowVersion);
    report(("deleted" in scope ? "项目已删除。" : scope.written) + "列表刷新失败，请稍后点击「刷新」，不用重复操作。");
    return;
  }
  report(formatUserErrorDetail(reason));
}

export function useProjectList({
  coverWrites,
  initialSelectedId,
  initialSelectedTab = "profile",
  initialSelectedNonce,
  onError,
  onNotice,
  onPublication,
  onPendingSubmissionResolved,
  onInitialSelectionConsumed,
}: {
  coverWrites: ReturnType<typeof useCoverWrites>;
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
  initialSelectedId?: string | null;
  initialSelectedTab?: EditorTabId;
  initialSelectedNonce?: number;
  onPublication: () => void;
  onInitialSelectionConsumed?: () => void;
  onPendingSubmissionResolved?: () => void;
}) {
  const [listedItems, setItems] = useState<AuthorProject[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<UserFacingError | null>(null);
  const [collectionsStale, setCollectionsStale] = useState(false);
  const [collections, setCollections] = useState<AuthorCollection[]>([]);
  const [collectionsError, setCollectionsError] = useState<UserFacingError | null>(null);
  const { survivingItems, removeDraft, heading } = useRemovedDrafts(listedItems, setCollections, onNotice);
  const {
    items,
    controls: coverControls,
    selectedId,
    clearSelection,
    dirty,
    setDirty,
    initialTab,
    initialTabNonce,
    checkCover,
  } = useProjectCoverRows(
    survivingItems,
    coverWrites,
    initialSelectedId ?? null,
    initialSelectedTab,
    initialSelectedNonce,
    onError,
    (draft) => {
      void refresh({ confirmed: draft });
      if (needsDraftRead(draft)) onError("仍读到原版本，上次请求可能还在处理。请先核对文件和送审状态。");
    },
  );
  const [staleVisibility, setStaleVisibility] = useState<ReadonlySet<string>>(new Set());
  const [returnedId, setReturnedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refreshGeneration = useRef(0);
  const reportError = useRef(onError);
  useEffect(() => {
    reportError.current = onError;
  }, [onError]);

  const refresh = useCallback(
    async (scope?: RefreshScope): Promise<void> => {
      if (typeof scope === "object" && "confirmed" in scope) {
        const draft = scope.confirmed;
        setItems((current) =>
          current.map((item) =>
            item.project.id === draft.project.id && item.rowVersion <= draft.rowVersion ? draft : item,
          ),
        );
        return;
      }
      const deleted = typeof scope === "object" && "deleted" in scope ? scope : null;
      const receipt = typeof scope === "object" && "written" in scope ? scope : null;
      if (deleted) {
        setItems((current) => current.filter((it) => it.project.id !== deleted.deleted));
        clearSelection((id) => id !== deleted.deleted);
      }
      if (scope === "publication" || deleted?.publication) onPublication();
      const generation = ++refreshGeneration.current;
      const sessionGeneration = getSessionGeneration();
      const isCurrent = () => generation === refreshGeneration.current && sessionGeneration === getSessionGeneration();
      // Invalidate before reading so a superseding refresh must also obtain a fresh list.
      if (typeof scope === "object" && "membership" in scope) {
        // The PUT receipt confirms membership even if either follow-up read fails.
        setItems((current) =>
          current.map((item) =>
            item.project.id === scope.membership ? { ...item, collectionIds: scope.collectionIds } : item,
          ),
        );
        setCollectionsStale(true);
      } else if (scope === "collectionWrite") setCollectionsStale(true);
      setLoading(true);
      setLoadError(null);
      setCollectionsError(null);
      try {
        const [projectsSettled, collectionsSettled] = await Promise.allSettled([api.myProjects(), api.myCollections()]);
        if (!isCurrent()) return;
        if (projectsSettled.status === "fulfilled") {
          const projectResult = projectsSettled.value;
          if (receipt && !confirmWrite(projectResult.items, receipt, reportError.current)) return;
          const nextItems = refreshedProjects(projectResult.items, deleted?.deleted);
          setItems(nextItems);
          setHasLoaded(true);
          setLoadError(null);
          setStaleVisibility(new Set());
          if (collectionsSettled.status === "fulfilled") {
            setCollections(collectionsSettled.value.items);
            setCollectionsStale(false);
            setCollectionsError(null);
          } else {
            setCollectionsError(formatUserErrorDetail(collectionsSettled.reason));
          }
          clearSelection((id) => nextItems.some((item) => item.project.id === id));
          if (collectionsSettled.status === "rejected" && scope === "collection") {
            throw collectionsSettled.reason;
          }
        } else {
          if (collectionsSettled.status === "fulfilled") {
            setCollections(collectionsSettled.value.items);
            setCollectionsError(null);
          } else {
            setCollectionsError(formatUserErrorDetail(collectionsSettled.reason));
          }
          setLoadError(formatUserErrorDetail(projectsSettled.reason));
          handleRefreshFailure(scope, projectsSettled.reason, reportError.current);
        }
      } finally {
        if (isCurrent()) {
          setLoading(false);
        }
      }
    },
    [onPublication, clearSelection],
  );

  useObservedPublication(listedItems, hasLoaded, onPublication);

  function updateCheckedDraft(latest: AuthorProject) {
    setItems((current) =>
      current.map((item) =>
        item.project.id === latest.project.id && item.rowVersion < latest.rowVersion ? latest : item,
      ),
    );
    onNotice("项目已更新，请核对后再操作。");
  }

  const { reloadedEditor, reloadArchiveProject, reloadProject } = useArchiveReload(
    { selectedId, checkCover, dirty },
    { refreshGeneration, setItems, setLoading, refresh },
  );

  async function reloadProjectCollections(projectId: string): Promise<void> {
    const generation = refreshGeneration.current;
    const sessionGeneration = getSessionGeneration();
    try {
      const { items: updatedCollections } = await api.myCollections();
      if (generation !== refreshGeneration.current || sessionGeneration !== getSessionGeneration()) {
        throw new Error("合集中途刷新，请重新读取。");
      }
      const collectionIds = updatedCollections
        .filter((item) => item.projectIds.includes(projectId))
        .map((item) => item.id);
      setCollections(updatedCollections);
      setCollectionsError(null);
      setItems((current) => current.map((item) => (item.project.id === projectId ? { ...item, collectionIds } : item)));
    } catch (reason) {
      if (generation === refreshGeneration.current && sessionGeneration === getSessionGeneration()) {
        setCollectionsError(formatUserErrorDetail(reason));
      }
      throw reason;
    }
  }

  const consumeInitialSelection = useEffectEvent(() => onInitialSelectionConsumed?.());
  const consumedSelectionNonce = useRef<number | undefined>(undefined);
  useEffect(() => {
    void refresh();
    return () => {
      refreshGeneration.current += 1;
    };
  }, [refresh]);
  useEffect(() => {
    if (
      initialSelectedId &&
      (initialSelectedNonce === undefined || initialSelectedNonce !== consumedSelectionNonce.current)
    ) {
      consumedSelectionNonce.current = initialSelectedNonce;
      consumeInitialSelection();
    }
  }, [initialSelectedId, initialSelectedNonce]);

  const selected = items.find((item) => item.project.id === selectedId) ?? null;

  const returned = !selectedId && items.find((item) => item.project.id === returnedId);
  const pendingId =
    returned && projectState(returned).progress.includes("review") ? returned.latestSubmission?.id : null;
  usePendingSubmissionPoll(pendingId, loading, refreshGeneration, setItems, onPendingSubmissionResolved);

  function recordWithdrawal(
    entry: AuthorProject,
    submission: NonNullable<AuthorProject["latestSubmission"]>,
    withdrawn: Awaited<ReturnType<typeof api.withdrawSubmission>>,
  ) {
    const receipt = {
      ...submission,
      status: withdrawn.status,
      withdrawnAt: withdrawn.withdrawnAt,
      resolvedAt: withdrawn.withdrawnAt,
    };
    setItems((current) =>
      current.map((item) =>
        item.project.id === entry.project.id &&
        item.rowVersion === entry.rowVersion &&
        item.latestSubmission?.id === submission.id
          ? { ...item, rowVersion: withdrawn.rowVersion, latestSubmission: receipt }
          : item,
      ),
    );
  }
  function returnToList() {
    setReturnedId(selectedId);
    setDirty(false);
    clearSelection();
  }
  return {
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
    visibilityRecovery: {
      stale: !!selectedId && staleVisibility.has(selectedId),
      invalidate: () => {
        if (selectedId) setStaleVisibility((ids) => new Set(ids).add(selectedId));
      },
      reload: reloadProject,
      reloadArchive: reloadArchiveProject,
    },
    recordWithdrawal,
  };
}
