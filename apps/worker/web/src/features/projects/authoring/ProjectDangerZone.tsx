import { useState } from "react";
import { type AuthorProject, api, formatUserError } from "../../../api";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";

export function ProjectDangerZone({
  canAuthor = true,
  entry,
  rowVersion,
  visibilityOpen,
  setVisibilityOpen,
  busy,
  setBusy,
  onRowVersionChange,
  onRefresh,
  onNotice,
  onError,
}: {
  canAuthor?: boolean;
  entry: AuthorProject;
  rowVersion: number;
  visibilityOpen: boolean;
  setVisibilityOpen: (open: boolean) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmTitle, setConfirmTitle] = useState("");

  const isPublic = entry.project.visibility === "public";
  const isArchived = Boolean(entry.project.archivedAt);
  const hasPublished = Boolean(entry.project.publishedVersionId);
  const hasPendingSubmission = Boolean(
    entry.latestSubmission &&
      (entry.latestSubmission.status === "pending" || entry.latestSubmission.status === "checking"),
  );
  const nextVisibility = isPublic ? "private" : "public";
  const nextArchived = !isArchived;

  async function toggleArchive(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.setArchive(entry.project.id, rowVersion, nextArchived);
      onRowVersionChange(result.rowVersion);
      setArchiveOpen(false);
      onNotice(nextArchived ? "作品已归档。" : "已取消归档。");
      await onRefresh();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function toggleVisibility(): Promise<void> {
    if (busy || !canAuthor || !hasPublished) return;
    setBusy(true);
    try {
      const result = await api.setVisibility(entry.project.id, rowVersion, nextVisibility);
      onRowVersionChange(result.rowVersion);
      setVisibilityOpen(false);
      onNotice(nextVisibility === "private" ? "已设为仅自己可见（已从公开列表隐藏）。" : "已公开展示。");
      await onRefresh();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteProject(): Promise<void> {
    if (busy || confirmTitle.trim() !== entry.project.title) return;
    setBusy(true);
    try {
      await api.deleteProject(entry.project.id, rowVersion);
      setDeleteOpen(false);
      setConfirmTitle("");
      onNotice("项目已删除。");
      await onRefresh();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="workspace-section authoring-section danger-zone">
      <summary className="danger-zone-summary">项目可见性与危险操作</summary>
      <div className="danger-zone-body">
        <div className="danger-zone-item">
          <div>
            <strong>{isPublic ? "暂时下架（设为仅自己可见）" : "公开展示设置"}</strong>
            <p className="workspace-muted">
              {hasPublished
                ? isPublic
                  ? "只想暂时隐藏作品或暂停公开下载时，设为「仅自己可见」即可，无需删除项目；随时可以恢复公开。"
                  : "作品尚未公开。公开后，读者可以查看和下载已通过审核的版本。"
                : "此项目尚未发布，当前仅你自己可见。审核通过后，可在这里管理公开展示。"}
            </p>
          </div>
          {hasPublished && canAuthor ? (
            <button type="button" disabled={busy} onClick={() => setVisibilityOpen(true)}>
              {isPublic ? "设为仅自己可见" : "公开展示"}
            </button>
          ) : null}
        </div>

        <div className="danger-zone-item">
          <div>
            <strong>{isArchived ? "取消归档" : "归档此作品"}</strong>
            <p className="workspace-muted">
              {!hasPublished
                ? "仅已发布的作品支持归档。"
                : isArchived
                  ? "此作品目前已归档，不会出现在「发现」推荐中，且已锁定新版本提交；取消归档后即可继续提交更新。"
                  : hasPendingSubmission
                    ? "当前有审核中的版本，请先撤回或等待审核完成后再归档。"
                    : "归档后作品仍可正常访问与安装，但不会出现在「发现」推荐中，并锁定新版本提交；随时可以取消归档。"}
            </p>
          </div>
          {hasPublished && canAuthor ? (
            <button
              type="button"
              disabled={busy || (!isArchived && hasPendingSubmission)}
              onClick={() => setArchiveOpen(true)}
            >
              {isArchived ? "取消归档" : "归档作品"}
            </button>
          ) : null}
        </div>

        <div className="danger-zone-item danger-zone-destructive">
          <div>
            <strong>永久删除此项目</strong>
            <p className="workspace-muted">
              删除后项目将无法在「我的项目」或公开列表中继续访问，仅在确认不再需要此项目时使用。
            </p>
          </div>
          <button
            type="button"
            className="confirm-danger"
            disabled={busy}
            onClick={() => {
              setConfirmTitle("");
              setDeleteOpen(true);
            }}
          >
            删除项目…
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={visibilityOpen && canAuthor && hasPublished}
        title={isPublic ? "设为仅自己可见" : "公开展示"}
        description={
          isPublic
            ? `确定将《${entry.project.title}》设为仅自己可见吗？设置后公开列表与合集将暂时隐藏此作品，草稿与历史版本均完整保留。`
            : `确定公开展示《${entry.project.title}》吗？公开后，读者可以查看和下载已通过审核的版本。`
        }
        confirmLabel={isPublic ? "确认隐藏" : "确认公开"}
        busy={busy}
        onConfirm={() => void toggleVisibility()}
        onCancel={() => setVisibilityOpen(false)}
      />

      <ConfirmDialog
        open={archiveOpen}
        title={isArchived ? "取消归档" : "归档作品"}
        description={
          isArchived
            ? `确定取消《${entry.project.title}》的归档状态吗？取消后可继续创建和提交新版本。`
            : `确定将《${entry.project.title}》归档吗？归档后作品仍可访问和安装，但不会出现在「发现」推荐中，且无法提交新版本。`
        }
        confirmLabel={isArchived ? "确认取消归档" : "确认归档"}
        busy={busy}
        onConfirm={() => void toggleArchive()}
        onCancel={() => setArchiveOpen(false)}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="永久删除项目"
        description={
          canAuthor
            ? "此操作不可在界面撤销。如果只是想暂时隐藏作品，请取消并使用上方的「设为仅自己可见」。若确定永久删除，请在下方输入完整项目标题："
            : "此操作不可在界面撤销。若确定永久删除此项目，请在下方输入完整项目标题："
        }
        confirmLabel="确认永久删除"
        danger
        busy={busy}
        confirmDisabled={confirmTitle.trim() !== entry.project.title}
        onConfirm={() => void confirmDeleteProject()}
        onCancel={() => {
          setDeleteOpen(false);
          setConfirmTitle("");
        }}
      >
        <label className="danger-confirm-input">
          <span>
            请输入 <strong>{entry.project.title}</strong> 以确认删除
          </span>
          <input
            type="text"
            value={confirmTitle}
            placeholder={entry.project.title}
            disabled={busy}
            onChange={(event) => setConfirmTitle(event.target.value)}
          />
        </label>
      </ConfirmDialog>
    </details>
  );
}
