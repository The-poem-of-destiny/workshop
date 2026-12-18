import type { AuthorProject, AuthorSubmission } from "../../../api";
import { CHECK_STATUS_LABELS, formatDateTime, SUBMISSION_STATUS_LABELS } from "./status";

function approvalDetail(entry: AuthorProject, publishedWorking: boolean, canAuthor: boolean) {
  if (publishedWorking && entry.project.visibility === "public") {
    return (
      "这个版本已公开展示。" +
      (canAuthor
        ? "直接修改后点「保存草稿」或上传文件时会自动创建新版本草稿，不影响线上已发布内容。"
        : "加入社区服务器后可继续修改并创建新版本。")
    );
  }
  return (
    "这个版本尚未公开。" + (canAuthor ? "公开展示后可继续修改更新。" : "加入社区服务器并公开展示后可新建版本继续修改。")
  );
}

function submissionBannerDetail(
  entry: AuthorProject,
  submission: AuthorSubmission,
  options: { publishedWorking: boolean; hasDraft: boolean; underReview: boolean; canAuthor: boolean },
): string {
  const { publishedWorking, hasDraft, underReview, canAuthor } = options;
  if (submission.status === "rejected") {
    const action = canAuthor
      ? hasDraft
        ? "请继续修改当前草稿并重新提交。"
        : "直接修改后点「保存草稿」或重新上传文件时会自动创建新版本草稿。"
      : "加入社区服务器并重新登录后，可新建版本重新提交。";
    return `退回于 ${formatDateTime(submission.reviewedAt ?? submission.resolvedAt)}。${action}`;
  }
  if (underReview) return reviewDetail(submission, canAuthor);
  if (submission.status === "approved") return approvalDetail(entry, publishedWorking, canAuthor);
  if (submission.withdrawnAt) {
    const action = canAuthor
      ? "直接修改后点「保存草稿」或上传文件时会自动创建新版本草稿，不影响线上已发布内容。"
      : "加入社区服务器后可新建版本继续修改。";
    return `已于 ${formatDateTime(submission.withdrawnAt)} 撤回；${action}`;
  }
  return `最近提交：${SUBMISSION_STATUS_LABELS[submission.status]}。`;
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

function HiddenPublishedBanner({
  canAuthor,
  visibilityStale,
  busy,
  onPublish,
}: {
  canAuthor: boolean;
  visibilityStale: boolean;
  busy: boolean;
  onPublish: () => void;
}) {
  return (
    <div className="workspace-banner is-warning" role="status">
      <div>
        <strong>作品已设为私有</strong>
        <p>
          当前作品未公开展示，已锁定新版本更新；
          {canAuthor ? "如需修改或提交新版本，请先公开展示。" : "当前处于私有状态。"}
        </p>
      </div>
      {canAuthor ? (
        <div className="workspace-banner-actions">
          <button type="button" className="workspace-primary" onClick={onPublish} disabled={busy}>
            {visibilityStale ? "刷新项目" : "公开展示"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Banner for the selected project's latest submission, with withdrawal or publication when eligible. */
export function ProjectStatusBanner({
  entry,
  busy,
  canAuthor = true,
  visibilityStale,
  onPublish,
  onWithdrawAndEdit,
  onWithdrawOnly,
}: {
  entry: AuthorProject;
  busy: boolean;
  canAuthor?: boolean;
  visibilityStale: boolean;
  onPublish: () => void;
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
  const hiddenPublished = Boolean(entry.project.publishedVersionId && entry.project.visibility !== "public");
  const approvedPublishedWorking =
    publishedWorking && submission?.status === "approved" && submission.versionId === entry.workingVersionId;
  if (hiddenPublished && !approvedPublishedWorking) {
    return (
      <HiddenPublishedBanner
        canAuthor={canAuthor}
        visibilityStale={visibilityStale}
        busy={busy}
        onPublish={onPublish}
      />
    );
  }
  if (!submission) {
    if (!publishedWorking) return null;
    return (
      <div className="workspace-banner is-info" role="status">
        <div>
          <strong>当前版本已发布</strong>
          <p>
            {canAuthor
              ? "直接修改后点「保存草稿」或上传文件时会自动创建新版本草稿，不影响线上已发布内容。"
              : "当前版本已发布，加入社区服务器后可新建版本继续修改。"}
          </p>
        </div>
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
  const detail = submissionBannerDetail(entry, submission, {
    publishedWorking,
    hasDraft,
    underReview,
    canAuthor,
  });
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
        {approved && publishedWorking && canAuthor && entry.project.visibility === "private" ? (
          <button type="button" className="workspace-primary" onClick={onPublish} disabled={busy}>
            {visibilityStale ? "刷新项目" : "公开展示"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
