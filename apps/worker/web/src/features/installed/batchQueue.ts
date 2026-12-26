import type { InstallAnomalyKind, InstallFileSet, InstallPreview, InstallProject } from "@workshop/contracts";
import { requiresManualConflictReview } from "@workshop/domain/conflict-detection";
import { DiagnosticError, formatUserErrorDetail } from "../../api";
import {
  type InstallBridge,
  type InstallCompletion,
  InstallNotStartedError,
  UncertainInstallError,
} from "../../lib/install-bridge";
import { matchesInstallIntent, previewAnomalies, previewNotices } from "./installReview";

type Item = { id: string; title: string };
type Outcome = Item & {
  status: "succeeded" | "skipped" | "failed" | "uncertain" | "notRun";
  detail?: string;
  diagnostic?: string;
};
export type BatchOperationProgress = {
  current: number;
  total: number;
  currentTitle: string;
  outcomes: Outcome[];
};
export type BatchOperationSummary = {
  total: number;
  succeeded: Outcome[];
  skipped: Outcome[];
  failed: Outcome[];
  uncertain: Outcome | undefined;
  notRun: Outcome[];
  cancelled: boolean;
};
export type BatchInstallTargetOptions = {
  targetWorldbook: string;
  createWorldbook?: boolean;
  allowOverwriteAnomalies?: boolean;
};
export type BatchInstallTarget = BatchInstallTargetOptions & { targetCharacter: string | null };
export type BatchStep =
  | { status: "succeeded"; result: InstallCompletion; detail?: string }
  | { status: "cancelled" }
  | { status: "skipped"; detail: string };
export type BatchConfirmOptions = {
  allowedAnomalyKinds?: ReadonlySet<InstallAnomalyKind> | "all";
};
type Job = Item & { run: () => Promise<BatchStep> };
type BatchBridge = Pick<InstallBridge, "preview" | "cancel" | "confirm">;

// Once confirm is dispatched an unclassified rejection (including older hosts)
// is not proof of a clean failure. Never run the next job on that assumption.
class BatchPauseError extends DiagnosticError {}

export async function confirmBatchPreview(
  bridge: BatchBridge,
  preview: InstallPreview,
  options: BatchConfirmOptions = {},
): Promise<BatchStep> {
  const notices = previewNotices(preview);
  const hostRiskNotices = notices.filter((notice) => notice.kind === "host_write_risk");
  if (hostRiskNotices.length > 0) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return {
      status: "skipped",
      detail: `${hostRiskNotices.map((notice) => notice.message).join(" ")} 请单独预览后确认。`,
    };
  }
  if ((preview.duplicateCollisions?.length ?? 0) > 0) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return {
      status: "skipped",
      detail: "检测到与其他已安装作品同名的条目冲突，请单独预览并确认是否覆盖。",
    };
  }
  const anomalies = previewAnomalies(preview);
  const allowedAnomalyKinds = options.allowedAnomalyKinds;
  const unconfirmedAnomalies =
    allowedAnomalyKinds === "all" ? [] : anomalies.filter((anomaly) => !allowedAnomalyKinds?.has(anomaly.kind));
  if (unconfirmedAnomalies.length > 0) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    const summaries = unconfirmedAnomalies.map((anomaly) => anomaly.summary).join("；");
    return { status: "skipped", detail: `检测到需要确认的异常或旧内容（${summaries}），请单独预览后确认。` };
  }
  if (requiresManualConflictReview(preview)) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return { status: "skipped", detail: "该项目声明了需要确认的冲突条目，请单独预览后确认。" };
  }
  try {
    const result = await bridge.confirm(preview.previewId);
    if (result.instanceId !== preview.instanceId || result.action !== preview.action) {
      throw new UncertainInstallError("partial_write", "酒馆返回的安装确认实例与预览不一致");
    }
    const postNotices = notices.filter(
      (notice) => notice.kind === "unknown_ownership" || notice.kind === "shared_scope",
    );
    const detail = postNotices.length > 0 ? postNotices.map((notice) => notice.message).join(" ") : undefined;
    return detail ? { status: "succeeded", result, detail } : { status: "succeeded", result };
  } catch (reason) {
    if (reason instanceof InstallNotStartedError) throw reason;
    const uncertain = reason instanceof UncertainInstallError ? reason : new UncertainInstallError("partial_write");
    const fallback = reason instanceof UncertainInstallError ? null : formatUserErrorDetail(reason);
    const diagnostic =
      uncertain.diagnostic ??
      fallback?.detail ??
      (fallback?.message && fallback.message !== "操作未完成，请稍后重试。" ? fallback.message : null);
    const book = preview.target.worldbook;
    const warning = book ? `${uncertain.message} 扫描时请勾选「${book}」。` : uncertain.message;
    throw new BatchPauseError(warning, diagnostic, { cause: reason });
  }
}

export async function runBatchQueue(
  jobs: Job[],
  controls: {
    isCancelled: () => boolean;
    getInstallBlock: () => string | null;
    onCompleted: (result: InstallCompletion) => void;
    onProgress?: (progress: BatchOperationProgress) => void;
  },
): Promise<BatchOperationSummary> {
  const outcomes: Outcome[] = [];
  let cancelled = false;
  const total = jobs.length;
  for (const [index, { id, title, run }] of jobs.entries()) {
    if (controls.isCancelled()) {
      cancelled = true;
      break;
    }
    const block = controls.getInstallBlock();
    if (block) {
      outcomes.push({ id, title, status: "failed", detail: block });
      break;
    }
    controls.onProgress?.({ current: index + 1, total, currentTitle: title, outcomes: [...outcomes] });
    try {
      const executed = await run();
      if (executed.status === "cancelled") {
        cancelled = true;
        break;
      }
      if (executed.status === "skipped") {
        outcomes.push({ id, title, ...executed });
        continue;
      }
      controls.onCompleted(executed.result);
      outcomes.push({
        id,
        title,
        status: "succeeded",
        ...(executed.detail ? { detail: executed.detail } : {}),
      });
    } catch (reason) {
      if (reason instanceof BatchPauseError) {
        outcomes.push({
          id,
          title,
          status: "uncertain",
          detail: reason.message,
          ...(reason.diagnostic ? { diagnostic: reason.diagnostic } : {}),
        });
        break;
      }
      const formatted = formatUserErrorDetail(reason);
      outcomes.push({
        id,
        title,
        status: "failed",
        detail: formatted.message,
        ...(formatted.detail ? { diagnostic: formatted.detail } : {}),
      });
    }
  }
  const current = outcomes.length;
  for (const { id, title } of jobs.slice(current)) outcomes.push({ id, title, status: "notRun" });
  controls.onProgress?.({ current, total, currentTitle: "", outcomes: [...outcomes] });
  return {
    total,
    cancelled,
    succeeded: outcomes.filter((item) => item.status === "succeeded"),
    skipped: outcomes.filter((item) => item.status === "skipped"),
    failed: outcomes.filter((item) => item.status === "failed"),
    uncertain: outcomes.find((item) => item.status === "uncertain"),
    notRun: outcomes.filter((item) => item.status === "notRun"),
  };
}

function matchesBatchInstall(
  preview: InstallPreview,
  files: InstallFileSet,
  project: InstallProject,
  { targetWorldbook, targetCharacter }: BatchInstallTarget,
) {
  const hasAnomalies = previewAnomalies(preview).length > 0;
  return (
    matchesInstallIntent({ action: "install", project }, preview) &&
    preview.target.worldbook === (files.worldbook ? targetWorldbook : null) &&
    preview.target.character === (files.regex || files.start ? targetCharacter : null) &&
    preview.changes.every(({ kind, after }) => Boolean(files[kind]) || (hasAnomalies && after === null))
  );
}

export function installJobs(
  projects: (Item & { load: () => Promise<{ project: InstallProject; files: InstallFileSet }> })[],
  options: BatchInstallTarget,
  bridge: BatchBridge,
  isCancelled: () => boolean,
): Job[] {
  let worldbookCreated = false;
  const { targetCharacter, createWorldbook: create, allowOverwriteAnomalies } = options;
  const targetWorldbook = options.targetWorldbook.trim();
  return projects.map(({ id, title, load }) => ({
    id,
    title,
    async run() {
      const { project, files } = await load();
      if (isCancelled()) return { status: "cancelled" };
      const hasWorldbook = Boolean(files.worldbook);
      if (hasWorldbook && !targetWorldbook)
        return { status: "skipped", detail: "该项目包含世界书条目，未指定目标世界书，已跳过。" };
      const createWorldbook = hasWorldbook && Boolean(create) && !worldbookCreated;
      if ((files.regex || files.start) && !targetCharacter)
        return { status: "skipped", detail: "无法核对目标角色卡，请在原角色卡中单独确认安装。" };
      const preview = await bridge.preview({
        action: "install",
        project,
        files,
        ...(hasWorldbook ? { targetWorldbook, createWorldbook } : {}),
      });
      const cancelled = isCancelled();
      if (cancelled || !matchesBatchInstall(preview, files, project, { targetWorldbook, targetCharacter })) {
        await bridge.cancel(preview.previewId).catch(() => undefined);
        return cancelled
          ? { status: "cancelled" }
          : { status: "skipped", detail: "安装目标或内容已变化，请核对角色卡和世界书后单独安装。" };
      }
      const step = await confirmBatchPreview(bridge, preview, {
        allowedAnomalyKinds: allowOverwriteAnomalies ? "all" : undefined,
      });
      if (step.status === "succeeded" && createWorldbook) worldbookCreated = true;
      return step;
    },
  }));
}
