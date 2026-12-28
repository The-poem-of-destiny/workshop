import { clsx } from "clsx";
import type { AuthorProject, AuthorSubmission } from "../../../api";
import { Button } from "../../../components/ui/button";
import { projectState } from "../projectList";
import { CHECK_STATUS_LABELS, formatDateTime, SUBMISSION_STATUS_LABELS } from "./status";

const BANNER_BASE_CLASS =
  "workspace-banner flex flex-col items-stretch justify-between gap-3 rounded-[8px] border border-border-strong border-l-[3px] bg-surface-raised px-4 py-3.5 sm:flex-row sm:items-start sm:gap-4";

const BANNER_ACTIONS_CLASS = "flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:w-full";

function approvalDetail(canAuthor: boolean) {
  return (
    "这个版本已公开展示。" +
    (canAuthor
      ? "直接修改后点「保存草稿」或上传文件时会自动创建新版本草稿，不影响线上已发布内容。"
      : "加入社区服务器后可继续修改并创建新版本。")
  );
}

function submissionBannerDetail(
  submission: AuthorSubmission,
  options: { hasDraft: boolean; underReview: boolean; canAuthor: boolean },
): string {
  const { hasDraft, underReview, canAuthor } = options;
  if (submission.status === "rejected") {
    const action = canAuthor
      ? hasDraft
        ? "请继续修改当前草稿并重新提交。"
        : "直接修改后点「保存草稿」或重新上传文件时会自动创建新版本草稿。"
      : "加入社区服务器并重新登录后，可新建版本重新提交。";
    return `退回于 ${formatDateTime(submission.reviewedAt ?? submission.resolvedAt)}。${action}`;
  }
  if (underReview) return reviewDetail(submission, canAuthor);
  if (submission.status === "approved") return approvalDetail(canAuthor);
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
    <div className={clsx(BANNER_BASE_CLASS, "is-warning border-l-warning")} role="status">
      <div className="min-w-0">
        <strong className="text-[15px] font-semibold text-ink">作品已设为私有</strong>
        <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">
          当前作品未公开展示，已锁定新版本更新；
          {canAuthor ? "如需修改或提交新版本，请先公开展示。" : "当前处于私有状态。"}
        </p>
      </div>
      {canAuthor ? (
        <div className={BANNER_ACTIONS_CLASS}>
          <Button type="button" variant="default" onClick={onPublish} disabled={busy}>
            {visibilityStale ? "刷新项目" : "公开展示"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function SubmissionStatusBanner({
  entry,
  submission,
  canAuthor,
  busy,
  onWithdrawAndEdit,
  onWithdrawOnly,
}: {
  entry: AuthorProject;
  submission: AuthorSubmission;
  canAuthor: boolean;
  busy: boolean;
  onWithdrawAndEdit?: () => void;
  onWithdrawOnly?: () => void;
}) {
  const { draft: hasDraft } = projectState(entry);
  const frozen = Boolean(entry.workingVersionId) && !hasDraft;
  const underReview = submission.status === "pending" || submission.status === "checking";
  const rejected = submission.status === "rejected";
  if (!frozen && !underReview && !rejected) return null;
  const approved = submission.status === "approved" && submission.versionId === entry.workingVersionId;
  const title = approved
    ? "审核已通过"
    : rejected
      ? "最近一次提交已被退回"
      : underReview
        ? hasDraft
          ? "上次提交正在审核"
          : "当前版本正在审核"
        : "当前版本已冻结";
  const detail = submissionBannerDetail(submission, {
    hasDraft,
    underReview,
    canAuthor,
  });
  const showWithdrawAndEdit = underReview && Boolean(onWithdrawAndEdit);
  const showWithdrawOnly = underReview && Boolean(onWithdrawOnly);
  return (
    <div
      className={clsx(
        BANNER_BASE_CLASS,
        rejected
          ? "is-danger border-l-danger"
          : underReview
            ? "is-warning border-l-warning"
            : "is-info border-l-accent",
      )}
      role="status"
    >
      <div className="min-w-0">
        <strong className="text-[15px] font-semibold text-ink">{title}</strong>
        <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">{detail}</p>
        {rejected && submission.reason ? (
          <p className="m-0 mt-1.5 text-compact leading-[1.55] text-ink">退回原因：{submission.reason}</p>
        ) : null}
      </div>
      {showWithdrawAndEdit || showWithdrawOnly ? (
        <div className={BANNER_ACTIONS_CLASS}>
          {showWithdrawAndEdit ? (
            <Button type="button" variant="default" onClick={onWithdrawAndEdit} disabled={busy}>
              {hasDraft ? "撤回并继续编辑现有草稿" : "撤回审核并继续修改"}
            </Button>
          ) : null}
          {showWithdrawOnly ? (
            <Button type="button" variant="secondary" onClick={onWithdrawOnly} disabled={busy}>
              仅撤回审核
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Banner for the selected project's latest submission, with withdrawal or publication when eligible. */
export function ProjectStatusBanner({
  entry,
  projectRefresh,
  busy,
  canAuthor = true,
  visibilityStale,
  onPublish,
  onOpenArchiveManage,
  onWithdrawAndEdit,
  onWithdrawOnly,
}: {
  entry: AuthorProject;
  busy: boolean;
  projectRefresh?: { title: string; detail: string; loading: boolean; refresh: () => Promise<void> };
  canAuthor?: boolean;
  visibilityStale: boolean;
  onPublish: () => void;
  onOpenArchiveManage?: () => void;
  onWithdrawAndEdit?: () => void;
  onWithdrawOnly?: () => void;
}) {
  if (projectRefresh) {
    return (
      <div className={clsx(BANNER_BASE_CLASS, "is-warning border-l-warning")} role="status">
        <div className="min-w-0">
          <strong className="text-[15px] font-semibold text-ink">{projectRefresh.title}</strong>
          <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">{projectRefresh.detail}</p>
        </div>
        <div className={BANNER_ACTIONS_CLASS}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void projectRefresh.refresh()}
            disabled={projectRefresh.loading}
          >
            {projectRefresh.loading ? "正在刷新…" : "刷新项目"}
          </Button>
        </div>
      </div>
    );
  }
  const submission = entry.latestSubmission;
  const publishedWorking = Boolean(
    entry.workingVersionId && entry.project.publishedVersionId === entry.workingVersionId,
  );
  const hiddenPublished = Boolean(entry.project.publishedVersionId && entry.project.visibility !== "public");
  if (entry.project.archivedAt) {
    return (
      <div className={clsx(BANNER_BASE_CLASS, "is-warning border-l-warning")} role="status">
        <div className="min-w-0">
          <strong className="text-[15px] font-semibold text-ink">作品已归档</strong>
          <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">
            归档于 {entry.project.archivedAt.slice(0, 10)}。已归档作品不会出现在「发现」推荐中，且已锁定新版本提交；
            {hiddenPublished
              ? canAuthor
                ? "作品仍仅自己可见。如需继续修改或提交，请在「合集、记录与管理」取消归档并恢复公开展示。"
                : "作品仍仅自己可见。"
              : canAuthor
                ? "如需修改或发布新版本，请先前往「合集、记录与管理」取消归档。"
                : "当前处于归档状态。"}
          </p>
        </div>
        {canAuthor && onOpenArchiveManage ? (
          <div className={BANNER_ACTIONS_CLASS}>
            <Button type="button" variant="secondary" onClick={onOpenArchiveManage} disabled={busy}>
              前往取消归档
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  if (hiddenPublished) {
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
      <div className={clsx(BANNER_BASE_CLASS, "is-info border-l-accent")} role="status">
        <div className="min-w-0">
          <strong className="text-[15px] font-semibold text-ink">当前版本已发布</strong>
          <p className="m-0 mt-1 text-compact leading-[1.55] text-muted">
            {canAuthor
              ? "直接修改后点「保存草稿」或上传文件时会自动创建新版本草稿，不影响线上已发布内容。"
              : "当前版本已发布，加入社区服务器后可新建版本继续修改。"}
          </p>
        </div>
      </div>
    );
  }
  return (
    <SubmissionStatusBanner
      entry={entry}
      submission={submission}
      canAuthor={canAuthor}
      busy={busy}
      onWithdrawAndEdit={onWithdrawAndEdit}
      onWithdrawOnly={onWithdrawOnly}
    />
  );
}
