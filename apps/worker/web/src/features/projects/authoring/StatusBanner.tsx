import { clsx } from "clsx";
import type { AuthorProject, AuthorSubmission } from "../../../api";
import { WS_BTN, WS_PRIMARY_BTN } from "../workspaceStyles";
import { CHECK_STATUS_LABELS, formatDateTime, SUBMISSION_STATUS_LABELS } from "./status";

const BANNER_BASE =
  "workspace-banner flex items-start justify-between gap-4 rounded-md border border-border-strong border-l-[3px] bg-surface-raised px-4 py-3.5 max-[560px]:flex-col max-[560px]:[&_button]:w-full";
const BANNER_TITLE = "text-base text-ink";
const BANNER_DESC = "mb-0 mt-1 text-compact leading-normal text-muted";
const BANNER_ACTIONS = "flex flex-wrap items-center gap-2";

function approvalDetail(entry: AuthorProject, publishedWorking: boolean, canAuthor: boolean) {
  if (publishedWorking && entry.project.visibility === "public") {
    return "这个版本已公开展示。" + (canAuthor ? "继续修改请新建版本。" : "加入社区服务器后可新建版本继续修改。");
  }
  return (
    "这个版本尚未公开。" +
    (canAuthor ? "公开展示后可继续新建版本更新。" : "加入社区服务器并公开展示后可新建版本继续修改。")
  );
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
    <div className={`${BANNER_BASE} border-l-warning`} role="status">
      <div>
        <strong className={BANNER_TITLE}>作品已设为私有</strong>
        <p className={BANNER_DESC}>
          当前作品未公开展示，已锁定新版本更新；
          {canAuthor ? "如需修改或提交新版本，请先公开展示。" : "当前处于私有状态。"}
        </p>
      </div>
      {canAuthor ? (
        <div className={BANNER_ACTIONS}>
          <button type="button" className={`${WS_PRIMARY_BTN} min-h-9 px-3.5`} onClick={onPublish} disabled={busy}>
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
      <div className={`${BANNER_BASE} border-l-warning`} role="status">
        <div>
          <strong className={BANNER_TITLE}>作品已归档</strong>
          <p className={BANNER_DESC}>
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
      <div className={`${BANNER_BASE} border-l-accent`} role="status">
        <div>
          <strong className={BANNER_TITLE}>当前版本已发布并冻结</strong>
          <p className={BANNER_DESC}>
            {canAuthor
              ? "继续修改请新建版本，线上已发布内容保持不变。"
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
      className={clsx(
        BANNER_BASE,
        rejected ? "is-danger border-l-danger" : underReview ? "border-l-warning" : "border-l-accent",
      )}
      role="status"
    >
      <div>
        <strong className={BANNER_TITLE}>{title}</strong>
        <p className={BANNER_DESC}>{detail}</p>
        {rejected && submission.reason ? (
          <p className="mb-0 mt-1 text-compact leading-normal text-ink">退回原因：{submission.reason}</p>
        ) : null}
      </div>
      <div className={BANNER_ACTIONS}>
        {underReview && onWithdrawAndEdit ? (
          <button
            type="button"
            className={`${WS_PRIMARY_BTN} min-h-9 px-3.5`}
            onClick={onWithdrawAndEdit}
            disabled={busy}
          >
            {hasDraft ? "撤回并继续编辑现有草稿" : "撤回审核并继续修改"}
          </button>
        ) : null}
        {underReview && onWithdrawOnly ? (
          <button type="button" className={`${WS_BTN} min-h-9 px-3.5`} onClick={onWithdrawOnly} disabled={busy}>
            仅撤回审核
          </button>
        ) : null}
        {approved && publishedWorking && canAuthor && entry.project.visibility === "private" ? (
          <button type="button" className={`${WS_PRIMARY_BTN} min-h-9 px-3.5`} onClick={onPublish} disabled={busy}>
            {visibilityStale ? "刷新项目" : "公开展示"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
