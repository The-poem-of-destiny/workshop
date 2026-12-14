import type { AuthorProject, AuthorSubmission } from "../../../api";
import { CHECK_STATUS_LABELS, formatDateTime, SUBMISSION_STATUS_LABELS } from "./status";

function approvalDetail(entry: AuthorProject, publishedWorking: boolean, canAuthor: boolean) {
  let visibility = "这个版本尚未公开。";
  if (publishedWorking && entry.project.visibility === "public") visibility = "这个版本已公开展示。";
  else if (publishedWorking && canAuthor)
    visibility = "作品尚未公开。如需公开，请在下方「项目可见性与危险操作」中选择「恢复公开展示」。";
  return visibility + (canAuthor ? "继续修改请新建版本。" : "加入社区服务器后可新建版本继续修改。");
}

function reviewDetail(submission: AuthorSubmission, canAuthor: boolean) {
  return (
    `提交于 ${formatDateTime(submission.submittedAt)} · ${CHECK_STATUS_LABELS[submission.checkStatus]}` +
    (submission.checkError ? ` · ${submission.checkError}` : "") +
    (canAuthor
      ? "。若发现有遗漏，可直接撤回审核并继续编辑，线上公开版本不受影响。"
      : "。如需取消本次发布，可直接撤回审核，线上公开版本不受影响。")
  );
}

/** Banner for the selected project's latest submission, with withdraw & new-version actions when locked. */
export function ProjectStatusBanner({
  entry,
  busy,
  canAuthor = true,
  onNewVersion,
  onWithdrawAndEdit,
  onWithdrawOnly,
}: {
  entry: AuthorProject;
  busy: boolean;
  canAuthor?: boolean;
  onNewVersion?: () => void;
  onWithdrawAndEdit?: () => void;
  onWithdrawOnly?: () => void;
}) {
  const submission = entry.latestSubmission;
  const publishedWorking = Boolean(
    entry.workingVersionId && entry.project.publishedVersionId === entry.workingVersionId,
  );
  if (entry.project.archivedAt) {
    return (
      <div className="workspace-banner is-warning" role="status">
        <div>
          <strong>作品已归档</strong>
          <p>
            归档于 {entry.project.archivedAt.slice(0, 10)}。已归档作品不会出现在「发现」推荐中，且已锁定新版本提交；
            {canAuthor ? "如需修改或发布新版本，请先在下方取消归档。" : "当前处于归档状态。"}
          </p>
        </div>
      </div>
    );
  }
  if (!submission) {
    if (!publishedWorking) return null;
    return (
      <div className="workspace-banner is-info" role="status">
        <div>
          <strong>当前版本已发布并冻结</strong>
          <p>
            {canAuthor
              ? "继续修改请新建版本，线上已发布内容保持不变。"
              : "当前版本已发布，加入社区服务器后可新建版本继续修改。"}
          </p>
        </div>
        {canAuthor && onNewVersion ? (
          <button type="button" className="workspace-primary" onClick={onNewVersion} disabled={busy}>
            新建版本
          </button>
        ) : null}
      </div>
    );
  }
  const frozen = publishedWorking || submission.versionId === entry.workingVersionId;
  const underReview = submission.status === "pending" || submission.status === "checking";
  const hasDraft = Boolean(entry.workingVersionId) && !frozen;
  const rejected = submission.status === "rejected";
  if (!frozen && !underReview && !rejected) return null;
  const approved = submission.status === "approved" && submission.versionId === entry.workingVersionId;
  const reviewTitle = hasDraft ? "上次提交正在审核" : "当前版本正在审核";
  const title = approved
    ? "审核已通过"
    : rejected
      ? "最近一次提交已被退回"
      : underReview
        ? reviewTitle
        : "当前版本已冻结";
  const detail = rejected
    ? `退回于 ${formatDateTime(submission.reviewedAt ?? submission.resolvedAt)}。${canAuthor ? "新建版本后可以重新上传文件并提交。" : "加入社区服务器并重新登录后，可新建版本重新提交。"}`
    : underReview
      ? reviewDetail(submission, canAuthor)
      : submission.status === "approved"
        ? approvalDetail(entry, publishedWorking, canAuthor)
        : submission.withdrawnAt
          ? `已于 ${formatDateTime(submission.withdrawnAt)} 撤回；${canAuthor ? "继续修改请新建版本。" : "加入社区服务器后可新建版本继续修改。"}`
          : `最近提交：${SUBMISSION_STATUS_LABELS[submission.status]}。`;
  return (
    <div
      className={`workspace-banner${rejected ? " is-danger" : underReview ? " is-warning" : " is-info"}`}
      role="status"
    >
      <div>
        <strong>{title}</strong>
        <p>{detail}</p>
        {rejected && submission.reason ? <p className="banner-reason">退回原因：{submission.reason}</p> : null}
      </div>
      <div className="workspace-banner-actions">
        {underReview && onWithdrawAndEdit ? (
          <button type="button" className="workspace-primary" onClick={onWithdrawAndEdit} disabled={busy}>
            {hasDraft ? "撤回并继续编辑现有草稿" : "撤回审核并继续修改"}
          </button>
        ) : null}
        {underReview && onWithdrawOnly ? (
          <button type="button" onClick={onWithdrawOnly} disabled={busy}>
            仅撤回审核
          </button>
        ) : null}
        {frozen && !underReview && canAuthor && onNewVersion ? (
          <button type="button" className="workspace-primary" onClick={onNewVersion} disabled={busy}>
            新建版本
          </button>
        ) : null}
      </div>
    </div>
  );
}
