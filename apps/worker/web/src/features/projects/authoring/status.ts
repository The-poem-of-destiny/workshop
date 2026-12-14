import type { AuthorProject, AuthorSubmission } from "../../../api";

export const SUBMISSION_STATUS_LABELS: Record<AuthorSubmission["status"], string> = {
  pending: "待审核",
  checking: "检查中",
  approved: "已通过",
  rejected: "已退回",
  superseded: "已被新版本取代",
};

export const CHECK_STATUS_LABELS: Record<AuthorSubmission["checkStatus"], string> = {
  queued: "排队检查",
  running: "检查中",
  done: "已完成",
  needs_human: "需人工审核",
  failed: "检查失败",
};

export const GATE_TEXT: Record<string, string> = {
  pass: "通过",
  warn: "有提示",
  block: "未通过",
  missing: "未检查",
};

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function replacementWarning(entry: AuthorProject, versionLabel: string): string | null {
  const { latestSubmission: previous, workingVersionId, project } = entry;
  if (
    !workingVersionId ||
    !previous ||
    previous.versionId === workingVersionId ||
    (previous.status !== "pending" && previous.status !== "checking")
  )
    return null;

  const draft = versionLabel.trim() ? `草稿「${versionLabel.trim()}」` : "当前草稿";
  const publicNote =
    project.publishedVersionId && project.visibility === "public" ? "新版本通过审核前，读者仍会看到当前公开版本。" : "";
  return `提交后，${draft}将替换 ${formatDateTime(previous.submittedAt)} 提交的待审版本，原版本将停止审核。${publicNote}`;
}
