import { useEffect, useId, useState } from "react";
import { ApiError, type AuthorProject, api, formatUserError, getSessionGeneration } from "../../../api";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input } from "../../../components/ui/input";
import { outcomeUnknown } from "../../../lib/api-errors";
import { type EditorRefresh, noteWrite, readDraft, sendDraftWrite } from "./draftWrite";
import type { EditorWriteState } from "./editorState";

import { useActionConflict } from "./useActionConflict";
import { useRowConfirmation } from "./useEditorSync";

export type VisibilityRecovery = {
  stale: boolean;
  invalidate: () => void;
  reload: () => Promise<boolean>;
  reloadArchive: (minimumVersion: number) => Promise<boolean>;
};

function archiveVersionFloor(reason: unknown, attemptedVersion: number) {
  if (!(reason instanceof ApiError) || reason.status !== 412) return attemptedVersion;
  const { details } = reason;
  const current = details && typeof details === "object" && "currentVersion" in details ? details.currentVersion : null;
  return Math.max(attemptedVersion + 1, typeof current === "number" && Number.isSafeInteger(current) ? current : 0);
}

function focusVisibilityError(element: HTMLDivElement | null) {
  element?.focus();
}

function deletePrompt(checking: boolean, published: boolean, canHide: boolean, scope: string) {
  if (checking)
    return {
      title: "核对项目状态",
      description: "只读核对，不会重新删除，也不会覆盖当前编辑内容。",
      confirmLabel: "核对项目状态",
    };
  return {
    title: published ? "删除整个项目" : "永久删除项目",
    description:
      (published ? scope : "") +
      (canHide ? "如果只是想暂时隐藏作品，请取消并使用「设为仅自己可见」。" : "") +
      "此操作不可在界面撤销。若确定永久删除，请在下方输入完整项目标题：",
    confirmLabel: published ? "确认永久删除整个项目" : "确认永久删除",
  };
}

function archivePrompt(conflict: string | null, archived: boolean, isPublic: boolean, projectTitle: string) {
  if (conflict) {
    return {
      buttonLabel: "刷新归档状态",
      title: "请先核对项目状态",
      description: "刷新只会读取最新状态，不会更改归档设置。",
      confirmLabel: "刷新项目",
    };
  }
  if (archived) {
    return {
      buttonLabel: "取消归档",
      title: "取消归档",
      description: isPublic
        ? `确定取消《${projectTitle}》的归档状态吗？取消后可继续创建和提交新版本。`
        : `确定取消《${projectTitle}》的归档状态吗？作品仍仅自己可见；如需继续创建和提交新版本，还需恢复公开展示。`,
      confirmLabel: "确认取消归档",
    };
  }
  return {
    buttonLabel: "归档作品",
    title: "归档作品",
    description:
      `确定将《${projectTitle}》归档吗？` +
      (isPublic
        ? "归档后作品仍可访问和安装，但不会出现在「发现」推荐中，且无法提交新版本。"
        : "归档后作品仍仅自己可见，且无法提交新版本。"),
    confirmLabel: "确认归档",
  };
}

// The exact title and publication warning belong to the list snapshot.
// Saving a draft alone cannot refresh those details.
function guardProjectActions(
  listed: number,
  rowVersion: number,
  { disabled: writeDisabled, inFlight }: EditorWriteState,
  onRefresh: () => Promise<void>,
) {
  const needsSnapshot = listed !== rowVersion;
  return {
    inFlight,
    disabled: writeDisabled || needsSnapshot,
    snapshotNotice:
      needsSnapshot && !inFlight ? (
        <div role="status" className="text-compact text-muted">
          {listed < rowVersion ? (
            <>
              项目状态还未同步，请先核对最新标题和发布状态。
              <Button type="button" variant="secondary" disabled={writeDisabled} onClick={() => void onRefresh()}>
                刷新项目状态
              </Button>
            </>
          ) : (
            "项目已有更新。请保留未保存的内容，返回「我的项目」重新打开后核对。"
          )}
        </div>
      ) : null,
  };
}

export function ProjectDangerZone({
  canAuthor = true,
  entry,
  rowVersion,
  visibilityRecovery,
  visibilityOpen,
  setVisibilityOpen,
  open,
  onOpenChange,
  writeState,
  setBusy,
  onRowVersionChange,
  onRefresh,
  onNotice,
  onError,
}: {
  canAuthor?: boolean;
  entry: AuthorProject;
  rowVersion: number;
  visibilityRecovery: VisibilityRecovery;
  visibilityOpen: boolean;
  setVisibilityOpen: (open: boolean) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  writeState: EditorWriteState;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [visibilityError, setVisibilityError] = useState<{ message: string; retryable: boolean } | null>(null);
  const [archiveOpen, setArchiveOpen] = useRowConfirmation(rowVersion, entry, onNotice);
  const [archiveMinimumVersion, setArchiveMinimumVersion] = useState(rowVersion);
  const archiveConflict = useActionConflict(
    async () => {
      const refreshed = await visibilityRecovery.reloadArchive(archiveMinimumVersion);
      if (refreshed) onNotice("项目已刷新，请核对最新状态后再操作。");
      return refreshed;
    },
    () => setArchiveOpen(false),
  );
  const [confirmTitle, setConfirmTitle] = useState("");
  const [deleteOpen, setDeleteOpen] = useRowConfirmation(rowVersion, entry, onNotice);
  const [deleteIssue, setDeleteIssue] = useState<string | null>(null);
  const confirmInputId = useId();
  useEffect(() => {
    if (!visibilityOpen) setVisibilityError(null);
    if (!deleteOpen) setConfirmTitle("");
  }, [visibilityOpen, deleteOpen]);

  const { disabled, inFlight, snapshotNotice } = guardProjectActions(
    entry.rowVersion,
    rowVersion,
    writeState,
    onRefresh,
  );
  const isPublic = entry.project.visibility === "public";
  const isArchived = Boolean(entry.project.archivedAt);
  const hasPublished = Boolean(entry.project.publishedVersionId);
  const deleteScope = hasPublished
    ? "这不是只删除当前草稿。整个项目都会被删除，玩家将无法再访问已发布的版本。"
    : "删除后项目将无法在「我的项目」或公开列表中继续访问，仅在确认不再需要此项目时使用。";
  const hasPendingSubmission = Boolean(
    entry.latestSubmission &&
      (entry.latestSubmission.status === "pending" || entry.latestSubmission.status === "checking"),
  );
  const nextVisibility = isPublic ? "private" : "public";
  const nextArchived = !isArchived;
  const { buttonLabel: archiveLabel, ...archiveDialog } = archivePrompt(
    archiveConflict.message,
    isArchived,
    isPublic,
    entry.project.title,
  );

  async function toggleArchive(): Promise<void> {
    if (!archiveOpen || disabled) return;
    if (archiveConflict.message) return archiveConflict.reload();
    setBusy(true);
    try {
      const result = await sendDraftWrite(entry.project.id, rowVersion, () =>
        api.setArchive(entry.project.id, rowVersion, nextArchived),
      );
      onRowVersionChange(result.rowVersion);
      setArchiveOpen(false);
      onNotice(nextArchived ? "作品已归档。" : "已取消归档。");
      await onRefresh(isPublic && hasPublished ? "publication" : undefined);
    } catch (reason) {
      if (archiveConflict.reject(reason)) setArchiveMinimumVersion(archiveVersionFloor(reason, rowVersion));
      else onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  const stale = visibilityRecovery.stale;
  const message =
    visibilityError?.message ?? (stale ? `本次${isPublic ? "隐藏" : "公开"}未生效，请先刷新项目。` : null);
  const blocked = Boolean(visibilityError && !visibilityError.retryable && !stale);

  function closeVisibility() {
    setVisibilityError(null);
    setVisibilityOpen(false);
  }

  async function toggleVisibility(): Promise<void> {
    if (!visibilityOpen || disabled || !canAuthor || !hasPublished || blocked) return;
    setBusy(true);
    setVisibilityError(null);
    try {
      if (stale) {
        if (await visibilityRecovery.reload()) {
          closeVisibility();
          onNotice("项目已刷新，请重新核对版本和公开状态。");
        }
        return;
      }
      const result = await sendDraftWrite(entry.project.id, rowVersion, () =>
        api.setVisibility(entry.project.id, rowVersion, nextVisibility),
      );
      onRowVersionChange(result.rowVersion);
      closeVisibility();
      onNotice(nextVisibility === "private" ? "已设为仅自己可见（已从公开列表隐藏）。" : "已公开展示。");
      await onRefresh("publication");
    } catch (reason) {
      if (stale) {
        setVisibilityError({ message: `刷新失败。${formatUserError(reason)}`, retryable: true });
      } else if (reason instanceof ApiError && (reason.status === 412 || reason.code === "precondition_failed")) {
        visibilityRecovery.invalidate();
      } else {
        // A 409 on this endpoint means public image cleanup is still pending.
        const retryable =
          reason instanceof TypeError ||
          (reason instanceof ApiError &&
            (reason.status >= 500 || reason.status === 408 || reason.status === 409 || reason.status === 429));
        setVisibilityError({ message: formatUserError(reason), retryable });
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteProject(): Promise<void> {
    if (!deleteOpen || disabled || (!deleteIssue && confirmTitle.trim() !== entry.project.title)) return;
    const session = getSessionGeneration();
    setBusy(true);
    try {
      if (deleteIssue) {
        // Read only: don't adopt a new write lock from a confirmation dialog
        // or replace other unsaved local fields. A new delete needs fresh consent.
        const draft = await readDraft(entry.project.id);
        if (session !== getSessionGeneration()) return;
        setDeleteIssue(
          !draft
            ? "当前列表中没有这个项目。请返回「我的项目」刷新核对，不要重复删除。"
            : draft.rowVersion <= rowVersion
              ? "仍读到原版本，未再次删除。请稍后再核对，或返回「我的项目」刷新。"
              : "项目已更新，当前标题为《" +
                draft.project.title +
                "》。请保留未保存的文字，返回「我的项目」重新打开，核对后再决定。",
        );
        return;
      }
      const settle = noteWrite(entry.project.id, rowVersion);
      await api.deleteProject(entry.project.id, rowVersion).catch((reason: unknown) => {
        if (!outcomeUnknown(reason)) settle();
        throw reason;
      });
      if (session !== getSessionGeneration()) return;
      setDeleteOpen(false);
      setConfirmTitle("");
      onNotice("项目已删除。");
      await onRefresh({ deleted: entry.project.id, publication: isPublic && hasPublished });
    } catch (reason) {
      if (session !== getSessionGeneration()) return;
      setConfirmTitle("");
      if (deleteIssue) {
        setDeleteIssue("暂时无法核对。请稍后再试，核对不会删除项目。");
        return;
      }
      setDeleteIssue(
        outcomeUnknown(reason)
          ? "未收到删除结果。请先核对项目，不要重复删除。"
          : reason instanceof ApiError && (reason.status === 409 || reason.status === 412)
            ? "项目状态已变化，本次没有删除。请先核对当前项目。"
            : "本次未删除。" + formatUserError(reason),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      open={open}
      onToggle={(event) => onOpenChange?.(event.currentTarget.open)}
      className="rounded-[10px] border border-[rgba(229,138,131,0.28)] bg-[rgba(151,50,43,0.06)] px-4 py-4 sm:px-[22px] sm:py-5"
    >
      <summary className="cursor-pointer text-sm font-semibold text-muted transition-colors hover:text-ink">
        项目可见性与危险操作
      </summary>
      <div className="mt-3.5 grid gap-3.5">
        {snapshotNotice}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3.5">
          <div className="min-w-0 flex-1">
            <strong className="text-sm font-semibold text-ink">
              {isPublic ? "暂时下架（设为仅自己可见）" : "公开展示设置"}
            </strong>
            <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">
              {hasPublished
                ? isPublic
                  ? "只想暂时隐藏作品或暂停公开下载时，设为「仅自己可见」即可，无需删除项目；随时可以恢复公开。"
                  : "作品尚未公开。公开后，读者可以查看和下载已通过审核的版本。"
                : "此项目尚未发布，当前仅你自己可见。审核通过后，可在这里管理公开展示。"}
            </p>
          </div>
          {hasPublished && canAuthor ? (
            <Button type="button" variant="secondary" disabled={disabled} onClick={() => setVisibilityOpen(true)}>
              {stale ? "刷新项目" : isPublic ? "设为仅自己可见" : "公开展示"}
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3.5">
          <div className="min-w-0 flex-1">
            <strong className="text-sm font-semibold text-ink">{isArchived ? "取消归档" : "归档此作品"}</strong>
            <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">
              {!hasPublished
                ? "仅已发布的作品支持归档。"
                : isArchived
                  ? isPublic
                    ? "此作品目前已归档，不会出现在「发现」推荐中，且已锁定新版本提交；取消归档后即可继续提交更新。"
                    : "此作品已归档且仅自己可见。取消归档并恢复公开后，才可继续提交更新。"
                  : hasPendingSubmission
                    ? "当前有审核中的版本，请先撤回或等待审核完成后再归档。"
                    : isPublic
                      ? "归档后作品仍可正常访问与安装，但不会出现在「发现」推荐中，并锁定新版本提交；随时可以取消归档。"
                      : "归档不改变可见性，作品仍仅自己可见，并锁定新版本提交；随时可以取消归档。"}
            </p>
          </div>
          {hasPublished && canAuthor ? (
            <Button
              type="button"
              variant="secondary"
              disabled={disabled || (!isArchived && hasPendingSubmission)}
              onClick={() => setArchiveOpen(true)}
            >
              {archiveLabel}
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[rgba(229,138,131,0.35)] bg-surface p-3.5">
          <div className="min-w-0 flex-1">
            <strong className="text-sm font-semibold text-ink">
              {hasPublished ? "永久删除整个项目" : "永久删除此项目"}
            </strong>
            <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">{deleteScope}</p>
          </div>
          <Button
            type="button"
            variant="destructive"
            disabled={disabled}
            onClick={() => {
              setConfirmTitle("");
              setDeleteOpen(true);
            }}
          >
            {hasPublished ? "删除整个项目…" : "删除项目…"}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={visibilityOpen && canAuthor && hasPublished}
        title={stale ? "项目已更新" : isPublic ? "设为仅自己可见" : "公开展示"}
        description={
          stale
            ? "刷新后请重新核对版本和公开状态。刷新不会更改可见性。"
            : isPublic
              ? `确定将《${entry.project.title}》设为仅自己可见吗？设置后公开列表与合集将暂时隐藏此作品，草稿与历史版本均完整保留。`
              : `确定公开展示《${entry.project.title}》吗？公开后，读者可以查看和下载已通过审核的版本。`
        }
        confirmLabel={
          stale ? "刷新项目" : `${visibilityError?.retryable ? "重试" : "确认"}${isPublic ? "隐藏" : "公开"}`
        }
        confirmDisabled={disabled || blocked}
        busy={inFlight}
        onConfirm={() => void writeState.begin(toggleVisibility)}
        onCancel={closeVisibility}
      >
        {message ? (
          <div key={message} className="visibility-error" role="alert" tabIndex={-1} ref={focusVisibilityError}>
            {message}
          </div>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={archiveOpen}
        {...archiveDialog}
        busy={inFlight || archiveConflict.loading}
        confirmDisabled={disabled}
        onConfirm={() => void writeState.begin(toggleArchive)}
        // Closing the modal keeps the known conflict. Reopening is still read-only.
        onCancel={() => setArchiveOpen(false)}
      >
        {archiveConflict.message ? (
          <div
            key={archiveConflict.message}
            className="visibility-error"
            role="alert"
            tabIndex={-1}
            ref={focusVisibilityError}
          >
            {archiveConflict.message}
          </div>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteOpen}
        {...deletePrompt(!!deleteIssue, hasPublished, canAuthor && isPublic, deleteScope)}
        danger={!deleteIssue}
        busy={inFlight}
        confirmDisabled={disabled || (!deleteIssue && confirmTitle.trim() !== entry.project.title)}
        onConfirm={() => void writeState.begin(confirmDeleteProject)}
        onCancel={() => {
          setDeleteOpen(false);
          setConfirmTitle("");
        }}
      >
        {deleteIssue ? (
          <div className="visibility-error" key={deleteIssue} role="alert" tabIndex={-1} ref={focusVisibilityError}>
            {deleteIssue}
          </div>
        ) : (
          <label htmlFor={confirmInputId} className="grid gap-1.5 text-compact text-muted">
            <span>
              请输入 <strong className="text-ink">{entry.project.title}</strong> 以确认删除
            </span>
            <Input
              id={confirmInputId}
              type="text"
              value={confirmTitle}
              placeholder={entry.project.title}
              disabled={disabled}
              onChange={(event) => setConfirmTitle(event.target.value)}
            />
          </label>
        )}
      </ConfirmDialog>
    </details>
  );
}
