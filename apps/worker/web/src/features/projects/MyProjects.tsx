import { clsx } from "clsx";
import { Plus, RefreshCcw } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  type AuthorCollection,
  type AuthorProject,
  api,
  formatUserError,
  getSessionGeneration,
  type ProjectSummary,
} from "../../api";
import {
  AuthorProjectRow,
  PROGRESS_LABELS,
  type Progress,
  ProjectBadges,
  projectState,
  usePrivateCoverUrls,
  type Visibility,
} from "./AuthorProjectRow";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { type EditorRefresh, needsDraftRead, noteWrite, readDraft } from "./authoring/draftWrite";
import type { EditorTabId } from "./authoring/EditorWorkspaceChrome";
import { useArchiveReload } from "./authoring/useArchiveReload";
import { type CoverWrite, coverListItem, type useCoverWrites } from "./authoring/useCoverWrites";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import { CollectionsManager } from "./CollectionsManager";
import { ProjectEditor } from "./ProjectEditor";
import { metadataPayload, projectForm } from "./projectMetadata";
import { refreshedProjects, verifyProjectWrite } from "./projectRefresh";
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

function publicPublicationSignature(items: readonly AuthorProject[]): string {
  return items
    .filter((item) => item.project.publishedVersionId && item.project.visibility === "public")
    .map((item) => `${item.project.id}:${item.project.publishedVersionId}:${item.project.archivedAt ?? ""}`)
    .sort()
    .join("\n");
}

function useProjectCoverRows(
  listed: AuthorProject[],
  coverWrites: ReturnType<typeof useCoverWrites>,
  initialSelectedId: string | null,
  initialSelectedTab: EditorTabId,
  onError: (message: string) => void,
  onRead: (draft: AuthorProject) => void,
) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [initialTab, setInitialTab] = useState<EditorTabId>("profile");
  const initialSelection = useRef(initialSelectedId);
  const initialSelectionTab = useRef(initialSelectedTab);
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
    if (initialSelectedId) {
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
    if (selectedIdRef.current && selectedIdRef.current !== item.project.id && dirtyRef.current) {
      if (!window.confirm("还有未保存的修改或未上传的文件，确定放弃并切换项目？")) return;
      setDirty(false);
    }
    setInitialTab(initialSelectionTab.current);
    setSelectedId(item.project.id);
  }, [initialSelectedId, initialSelectedTab, items, session, writes]);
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
        if (status === "pending") return;
        initialSelection.current = null;
        const request = ++openingRequest.current;
        if (status === "read" && write) {
          void coverWrites.reconcile(id, write).then((snapshot) => {
            if (openingRequest.current !== request || session !== getSessionGeneration()) return;
            if (snapshot) {
              setInitialTab("profile");
              setSelectedId(id);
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
              setInitialTab("profile");
              setSelectedId(id);
            })
            .catch(() => {
              if (openingRequest.current === request && session === getSessionGeneration())
                onError("读取草稿失败，请稍后重试。");
            });
        } else {
          setInitialTab("profile");
          setSelectedId(id);
        }
      },
    };
  }
  useEffect(() => {
    if (!selectedId) setInitialTab("profile");
  }, [selectedId]);
  const selectedWrite = selectedId ? writes.get(selectedId) : undefined;
  return {
    items,
    controls,
    selectedId,
    setSelectedId,
    dirty,
    setDirty,
    initialTab,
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

function useProjectRefresh(
  onPublication: () => void,
  onError: (message: string) => void,
  onProjectsLoaded: ((items: readonly AuthorProject[]) => void) | undefined,
  setItems: React.Dispatch<React.SetStateAction<AuthorProject[]>>,
  setHasLoaded: React.Dispatch<React.SetStateAction<boolean>>,
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>,
  setCollections: React.Dispatch<React.SetStateAction<AuthorCollection[]>>,
  setCollectionsStale: React.Dispatch<React.SetStateAction<boolean>>,
  setStaleVisibility: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
  setLoading: React.Dispatch<React.SetStateAction<boolean>>,
  refreshGeneration: React.RefObject<number>,
) {
  const reportError = useRef(onError);
  useEffect(() => {
    reportError.current = onError;
  }, [onError]);
  const reportProjectsLoaded = useRef(onProjectsLoaded);
  useEffect(() => {
    reportProjectsLoaded.current = onProjectsLoaded;
  }, [onProjectsLoaded]);

  const refresh = useCallback(
    async (scope?: "visibility" | "collection" | "collectionWrite" | EditorRefresh): Promise<void> => {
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
        setSelectedId((current) => (current === deleted.deleted ? null : current));
      }
      if (scope === "publication" || deleted?.publication) onPublication();
      const generation = ++refreshGeneration.current;
      const sessionGeneration = getSessionGeneration();
      const isCurrent = () => generation === refreshGeneration.current && sessionGeneration === getSessionGeneration();
      // Invalidate before reading so a superseding refresh must also obtain a fresh list.
      if (scope === "collectionWrite") setCollectionsStale(true);
      setLoading(true);
      try {
        const [projectResult, collectionResult] = await Promise.all([
          api.myProjects(),
          scope === "collection" ? api.myCollections() : api.myCollections().catch(() => null),
        ]);
        if (!isCurrent()) return;
        if (receipt) {
          const status = verifyProjectWrite(projectResult.items, receipt);
          if (status !== "confirmed") {
            noteWrite(receipt.id, receipt.rowVersion);
            reportError.current(
              status === "superseded"
                ? "原版本的操作已成功，项目已有新版。请保留未保存的文字，返回「我的项目」刷新后查看。"
                : receipt.written + "列表还没同步，请稍后刷新，不用重复操作。",
            );
            return;
          }
        }
        const nextItems = refreshedProjects(projectResult.items, deleted?.deleted);
        setItems(nextItems);
        setHasLoaded(true);
        reportProjectsLoaded.current?.(nextItems);
        setStaleVisibility(new Set());
        if (collectionResult) {
          setCollections(collectionResult.items);
          setCollectionsStale(false);
        }
        setSelectedId((current) =>
          current && !projectResult.items.some((item) => item.project.id === current) ? null : current,
        );
      } catch (reason) {
        if (!isCurrent()) return;
        if (scope === "collectionWrite") return;
        if (deleted || receipt) {
          if (receipt) noteWrite(receipt.id, receipt.rowVersion);
          reportError.current(
            (deleted ? "项目已删除。" : receipt?.written) + "列表刷新失败，请稍后点击「刷新」，不用重复操作。",
          );
          return;
        }
        if (scope && scope !== "publication") throw reason;
        reportError.current(formatUserError(reason));
      } finally {
        if (isCurrent()) {
          setLoading(false);
        }
      }
    },
    [
      onPublication,
      setSelectedId,
      setItems,
      setHasLoaded,
      setCollections,
      setCollectionsStale,
      setStaleVisibility,
      setLoading,
      refreshGeneration,
    ],
  );

  return refresh;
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
  onProjectsLoaded: ((items: readonly AuthorProject[]) => void) | undefined,
) {
  const notifyProjectsLoaded = useEffectEvent((next: readonly AuthorProject[]) => onProjectsLoaded?.(next));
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
          notifyProjectsLoaded(result.items);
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

export function MyProjects({
  coverWrites,
  canAuthor = true,
  communityInviteUrl,
  onCreate,
  onPreview,
  onError,
  onNotice,
  initialSelectedId,
  initialSelectedTab = "profile",
  onDirtyChange,
  onPublication,
  onInitialSelectionConsumed,
  onProjectsLoaded,
}: {
  coverWrites: ReturnType<typeof useCoverWrites>;
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  onCreate: () => void;
  onPreview?: (project: ProjectSummary, opener: HTMLElement) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  initialSelectedId?: string | null;
  initialSelectedTab?: EditorTabId;
  onDirtyChange?: (dirty: boolean) => void;
  onPublication: () => void;
  onInitialSelectionConsumed?: () => void;
  onProjectsLoaded?: (items: readonly AuthorProject[]) => void;
}) {
  const [listedItems, setItems] = useState<AuthorProject[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [collectionsStale, setCollectionsStale] = useState(false);
  const [collections, setCollections] = useState<AuthorCollection[]>([]);
  const { survivingItems, removeDraft, heading } = useRemovedDrafts(listedItems, setCollections, onNotice);
  const {
    items,
    controls: coverControls,
    selectedId,
    setSelectedId,
    dirty,
    setDirty,
    initialTab,
    checkCover,
  } = useProjectCoverRows(
    survivingItems,
    coverWrites,
    initialSelectedId ?? null,
    initialSelectedTab,
    onError,
    (draft) => {
      void refresh({ confirmed: draft });
      if (needsDraftRead(draft)) onError("仍读到原版本，上次请求可能还在处理。请先核对文件和送审状态。");
    },
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Progress>("all");
  const [staleVisibility, setStaleVisibility] = useState<ReadonlySet<string>>(new Set());
  const [visibilityFilter, setVisibilityFilter] = useState<"all" | Visibility>("all");
  const [returnedId, setReturnedId] = useState<string | null>(null);
  const [collectionDirty, setCollectionDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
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
  const refreshGeneration = useRef(0);
  const refresh = useProjectRefresh(
    onPublication,
    onError,
    onProjectsLoaded,
    setItems,
    setHasLoaded,
    setSelectedId,
    setCollections,
    setCollectionsStale,
    setStaleVisibility,
    setLoading,
    refreshGeneration,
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
    const { items: updatedCollections } = await api.myCollections();
    if (generation !== refreshGeneration.current || sessionGeneration !== getSessionGeneration()) {
      throw new Error("合集中途刷新，请重新读取。");
    }
    const collectionIds = updatedCollections
      .filter((item) => item.projectIds.includes(projectId))
      .map((item) => item.id);
    setCollections(updatedCollections);
    setItems((current) => current.map((item) => (item.project.id === projectId ? { ...item, collectionIds } : item)));
  }

  const consumeInitialSelection = useEffectEvent(() => onInitialSelectionConsumed?.());
  useEffect(() => {
    void refresh();
    return () => {
      refreshGeneration.current += 1;
    };
  }, [refresh]);
  useEffect(() => {
    if (initialSelectedId) consumeInitialSelection();
  }, [initialSelectedId]);

  useEffect(() => {
    onDirtyChange?.(dirty || collectionDirty);
    return () => onDirtyChange?.(false);
  }, [dirty, collectionDirty, onDirtyChange]);

  function closeEditor(): void {
    if (dirty && !window.confirm("还有未保存的修改或未上传的文件，确定放弃并返回项目列表？")) return;
    if (selected && !visibleItems.includes(selected)) {
      setStatusFilter("all");
      setVisibilityFilter("all");
      setSearch("");
    }
    setReturnedId(selectedId);
    setDirty(false);
    setSelectedId(null);
  }

  async function createVersion(entry: AuthorProject): Promise<void> {
    if (busy) return;
    if (dirty && !window.confirm("有尚未保存的资料或未上传的文件，确定放弃并新建版本？")) return;
    setBusy(true);
    try {
      await api.createVersion(entry.project.id, entry.rowVersion, metadataPayload(projectForm(entry.project, entry)));
      onNotice("已创建新版本，现在可以修改资料与上传文件。");
      await refresh();
    } catch (reason) {
      onError(formatUserError(reason));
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
          onError(`审核已撤回，请点击「新建版本」继续修改：${formatUserError(versionError)}`);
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

  const statusCounts = useMemo(() => {
    const counts: Record<Progress | Visibility, number> = {
      public: 0,
      hidden: 0,
      draft: 0,
      review: 0,
      approved: 0,
      rejected: 0,
      withdrawn: 0,
      superseded: 0,
    };
    for (const item of items) {
      const { progress, visibility } = projectState(item);
      counts[visibility] += 1;
      if (visibilityFilter === "all" || visibilityFilter === visibility) {
        for (const key of progress) counts[key] += 1;
      }
    }
    return counts;
  }, [items, visibilityFilter]);

  const visibleItems = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return items.filter((item) => {
      const { progress, visibility } = projectState(item);
      if (visibilityFilter !== "all" && visibility !== visibilityFilter) return false;
      if (statusFilter !== "all" && !progress.includes(statusFilter)) return false;
      if (!needle) return true;
      return [
        item.project.title,
        item.project.description ?? "",
        item.project.projectType,
        ...item.project.includedTypes,
        ...item.project.tags,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [items, search, statusFilter, visibilityFilter]);
  const selected = items.find((item) => item.project.id === selectedId) ?? null;

  const returned = !selectedId && items.find((item) => item.project.id === returnedId);
  const pendingId =
    returned && projectState(returned).progress.includes("review") ? returned.latestSubmission?.id : null;
  usePendingSubmissionPoll(pendingId, loading, refreshGeneration, setItems, onProjectsLoaded);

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
            badges={<ProjectBadges entry={selected} />}
            collections={collections}
            onBack={closeEditor}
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
            visibilityRecovery={{
              stale: staleVisibility.has(selected.project.id),
              invalidate: () => setStaleVisibility((ids) => new Set(ids).add(selected.project.id)),
              reload: reloadProject,
              reloadArchive: reloadArchiveProject,
            }}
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
                <button type="button" className={WS_BTN} onClick={() => void refresh()} disabled={loading}>
                  <RefreshCcw aria-hidden="true" />
                  {loading ? "刷新中…" : "刷新"}
                </button>
              </div>
            </div>

            {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}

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

            {loading && items.length === 0 ? <p className={WS_STATE}>正在加载项目…</p> : null}
            {!loading && items.length === 0 ? (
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
                      if (collectionDirty && !window.confirm("合集有尚未保存的修改，确定放弃并打开项目编辑？")) {
                        return;
                      }
                      if (collectionDirty) setCollectionDirty(false);
                      baseCover.activate();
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
            collections={collections}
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
