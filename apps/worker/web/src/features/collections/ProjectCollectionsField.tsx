import { COLLECTION_LIMITS } from "@workshop/domain";
import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  type AuthorCollection,
  api,
  formatUserErrorDetail,
  type ReportRequiredError,
  type UserFacingError,
} from "../../api";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { InlineErrorBanner, LoadErrorPanel, RequestIdBadge } from "../../components/ui/error-state";
import { WS_MUTED, WS_STATE } from "../../components/ui/workspace-styles";
import { useReportDirtyState } from "../../hooks/useReportDirtyState";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { outcomeUnknown } from "../../lib/api-errors";
import { CollectionChoice, CollectionConflict } from "./CollectionFields";
import { collectionMembership } from "./collectionMembership";

type MembershipOptions = {
  accountIsCurrent: () => boolean;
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
};

function useProjectMembership({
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
  accountIsCurrent,
  canAuthor = true,
}: MembershipOptions) {
  const { begin } = useSessionRequestGuard();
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
  useReportDirtyState(changed, onDirtyChange, [edits]);

  function toggle(id: string, checked: boolean): void {
    setSelectionRemoved(false);
    const next = new Map(edits);
    if (checked === initialCollectionIds.includes(id)) next.delete(id);
    else next.set(id, checked);
    setEdits(next);
  }

  const canSave = canAuthor && !busy && !conflict && canApply;

  async function reload(): Promise<void> {
    if (busy || !accountIsCurrent()) return;
    const request = begin();
    setBusy(true);
    try {
      await onReloadMemberships();
      if (request.isCurrent() && conflict) setRecovery("reloaded");
    } catch {
      // The owning list exposes ordinary read errors. A conflict keeps the local intent.
      if (request.isCurrent() && conflict) setRecovery("read-failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveMembership(): Promise<void> {
    if (!canSave || !accountIsCurrent()) return;
    const request = begin();
    setBusy(true);
    try {
      const { collectionIds } = await api.setProjectCollections(projectId, [...selected], initialCollectionIds);
      if (request.isCurrent()) {
        setSelectionRemoved(false);
        setRecovery(null);
        onNotice("项目所属合集已更新。");
      }
      // The author's list can outlive this editor and still needs the confirmed membership.
      if (accountIsCurrent()) await onSaved(collectionIds);
    } catch (reason) {
      if (!request.isCurrent()) return;
      if (outcomeUnknown(reason) || (reason instanceof ApiError && reason.status === 412)) {
        setRecovery("stale");
      } else {
        onError(formatUserErrorDetail(reason));
      }
    } finally {
      setBusy(false);
    }
  }

  return {
    canSave,
    conflict,
    recovery,
    changed,
    selectionRemoved,
    reload,
    selected,
    unavailable,
    toggle,
    saveMembership,
  };
}

export function ProjectCollectionsField(options: MembershipOptions) {
  const { canAuthor = true, collections, collectionsError, collectionsLoading, busy } = options;
  const {
    canSave,
    conflict,
    recovery,
    changed,
    selectionRemoved,
    reload,
    selected,
    unavailable,
    toggle,
    saveMembership,
  } = useProjectMembership(options);
  return (
    <section className="grid min-w-0 gap-3 text-sm text-ink">
      <h3 className="m-0 text-base font-semibold text-ink">所属作品合集</h3>
      {conflict ? (
        <CollectionConflict key={conflict} className="flex flex-col gap-1.5">
          <span>
            无法确认本次保存结果，归属可能已在其他地方更新。仍保留你的勾选修改。
            <br />
            {conflict === "read-failed" ? "未能读取最新归属，请重试。" : "请先读取最新归属，再核对并保存。"}
          </span>
          {conflict === "read-failed" ? (
            <>
              <RequestIdBadge requestId={collectionsError?.requestId} tone="warning" className="mt-0 self-start" />
              <DiagnosticDetails detail={collectionsError?.detail} tone="warning" className="mt-0.5" />
            </>
          ) : null}
        </CollectionConflict>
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
          onRetry={() => void reload()}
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
          onRetry={() => void reload()}
        />
      ) : collections.length === 0 ? (
        <p className={WS_MUTED}>暂无合集，可在「我的项目」页面新建系列合集。</p>
      ) : (
        <>
          <p className={WS_MUTED}>勾选所属合集，保存后立即生效：</p>
          <div className="grid max-h-[200px] gap-1.5 overflow-y-auto">
            {collections.map((collection) => (
              <CollectionChoice
                key={collection.id}
                title={collection.title}
                info={
                  unavailable.has(collection.id)
                    ? `已满，最多收录 ${COLLECTION_LIMITS.maxProjectsPerCollection} 个作品`
                    : undefined
                }
                checked={selected.has(collection.id)}
                disabled={busy || !canAuthor}
                full={unavailable.has(collection.id)}
                onChange={(checked) => toggle(collection.id, checked)}
              />
            ))}
          </div>
        </>
      )}
      {canAuthor && (collections.length > 0 || conflict) ? (
        <div className="flex flex-wrap gap-2">
          {conflict ? (
            <Button type="button" disabled={busy} onClick={() => void reload()}>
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
