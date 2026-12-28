import type {
  InstallFileSet,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallProject,
} from "@workshop/contracts";
import { requiresManualConflictReview } from "@workshop/domain/conflict-detection";
import { formatUserErrorDetail } from "../../api";
import { type InstallCompletion, InstallNotStartedError, UncertainInstallError } from "../../lib/install-bridge";
import { displayWorldbookName } from "../../lib/worldbookNames";
import {
  displayPreviewAnomaly,
  installedCopyLabel,
  localChangeRisk,
  matchesInstallIntent,
  previewAnomalies,
  previewNotices,
  type previewOperations,
} from "./installReview";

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
export type BatchOptions = { onProgress?: (progress: BatchOperationProgress) => void; signal?: AbortSignal };
export type BatchUpdateOptions = BatchOptions & {
  allowBaselineUnknown?: boolean;
  allowLocalChanged?: boolean;
};
export type BatchInstallOptions = BatchOptions & BatchInstallTargetOptions;

export type BatchInstallTargetOptions = {
  targetWorldbook: string;
  createWorldbook?: boolean;
  allowOverwriteAnomalies?: boolean;
};
export type BatchInstallTarget = BatchInstallTargetOptions & {
  targetCharacter: string | null;
};

export type BatchEntry<T> = Item & { project: T | null; target: InstallInstance | BatchInstallTarget };
type Release = { project: InstallProject; files: InstallFileSet };
type Ports<T> = ReturnType<typeof previewOperations> & {
  load: (project: T) => Promise<Release>;
  isCancelled: () => boolean;
  onCompleted: (result: InstallCompletion) => void;
  onProgress?: (progress: BatchOperationProgress) => void;
};

function updateRisk(instance: InstallInstance, files: InstallFileSet, preview: InstallPreview, warnings: string[]) {
  const risk = localChangeRisk(preview);
  // Unknown baseline rows report the current contents with no previous value.
  if (risk === "unknown" && preview.playerChanges.some((change) => change.before !== null)) return "有本地修改";
  if (risk === "edited" && instance.state !== "localChanged") return "有本地修改";
  if (risk === "unknown" && instance.state !== "baselineUnknown") return "无法核对原始内容";
  const unselected = preview.changes.find(({ kind, before }) => {
    if (before === null) return false;
    if (kind === "regex") return !preview.instance?.regexCount || preview.instance.regexCount !== instance.regexCount;
    if (kind === "start")
      return preview.instance?.startCount ? preview.instance.startCount !== instance.startCount : Boolean(files.start);
    return false;
  });
  if (unselected) {
    const component = unselected.kind === "start" ? "开局设定" : "正则";
    return [...warnings, `更新可能覆盖或移除未选中的${component}`].join(" ");
  }
}

function reviewBatch(
  target: InstallInstance | BatchInstallTarget,
  request: InstallIntent & Release,
  preview: InstallPreview,
) {
  const { files } = request;
  const notices = previewNotices(preview);
  const warnings = notices.flatMap((n) => (n.kind === "host_write_risk" ? [n.message] : []));
  const anomalies = previewAnomalies(preview);
  const update = "instanceId" in target;
  const character = update ? target.location.character : target.targetCharacter;
  const matches =
    matchesInstallIntent(request, preview, update ? target : null) &&
    preview.target.character === (files.regex || files.start ? character : null);
  if (update) {
    const reason = updateRisk(target, files, preview, warnings);
    if (!matches || reason) return updateWarning(target, reason ?? "安装状态已变化");
  } else if (
    !matches ||
    !preview.changes.every(({ kind, after }) => files[kind] || (anomalies.length && after === null))
  ) {
    return "安装目标或内容已变化，请核对角色卡和世界书后单独安装。";
  }
  if (warnings.length) return `${warnings.join(" ")} 请单独预览后确认。`;
  if (preview.duplicateCollisions?.length) return "检测到与其他已安装作品同名的条目冲突，请单独预览并确认是否覆盖。";
  // A copy can only inherit the permission granted to its original state.
  const unconfirmed = anomalies.filter(({ kind }) =>
    update
      ? !(
          (kind === "local_modified" && target.state === "localChanged") ||
          (kind === "baseline_unknown" && target.state === "baselineUnknown")
        )
      : target.allowOverwriteAnomalies !== true,
  );
  if (unconfirmed.length) {
    const summaries = unconfirmed.map((a) => displayPreviewAnomaly(preview, a).summary).join("；");
    return `检测到需要确认的异常或旧内容（${summaries}），请单独预览后确认。`;
  }
  if (requiresManualConflictReview(preview)) return "该项目声明了需要确认的冲突条目，请单独预览后确认。";
  return {
    detail: notices
      .filter((n) => n.kind === "unknown_ownership" || n.kind === "shared_scope")
      .map((n) => n.message)
      .join(" "),
  };
}

function updateWarning(instance: InstallInstance, reason: string) {
  return `${installedCopyLabel(instance)}：${reason}，请单独更新。`;
}

function preflight(target: InstallInstance | BatchInstallTarget, options: BatchUpdateOptions) {
  if (!("instanceId" in target)) return;
  if (target.state === "localChanged" && options.allowLocalChanged !== true) return updateWarning(target, "有本地修改");
  if (target.state === "baselineUnknown" && options.allowBaselineUnknown !== true)
    return updateWarning(target, "无法核对原始内容");
}

function makeRequest(target: InstallInstance | BatchInstallTarget, release: Release, created: boolean) {
  const { files } = release;
  const usesCharacter = files.regex || files.start;
  if ("instanceId" in target) {
    if (files.worldbook && !target.location.worldbook) return updateWarning(target, "新版本需要选择世界书");
    if (usesCharacter && !target.location.character) return updateWarning(target, "新版本需要指定角色卡");
    return { action: "update" as const, instanceId: target.instanceId, ...release };
  }
  const { targetWorldbook } = target;
  if (files.worldbook && !targetWorldbook.trim()) return "该项目包含世界书条目，未指定目标世界书，已跳过。";
  if (usesCharacter && !target.targetCharacter) return "无法核对目标角色卡，请在原角色卡中单独确认安装。";
  return {
    action: "install" as const,
    ...release,
    ...(files.worldbook ? { targetWorldbook, createWorldbook: Boolean(target.createWorldbook) && !created } : {}),
  };
}

// An unclassified rejection after dispatch does not prove the host left the copy untouched.
function uncertainWrite(reason: unknown, preview: InstallPreview) {
  const uncertain = reason instanceof UncertainInstallError ? reason : new UncertainInstallError("partial_write");
  const fallback = reason instanceof UncertainInstallError ? null : formatUserErrorDetail(reason);
  const diagnostic =
    uncertain.diagnostic ??
    fallback?.detail ??
    (fallback?.message && fallback.message !== "操作未完成，请稍后重试。" ? fallback.message : null);
  const book = displayWorldbookName(preview.target.worldbook);
  const detail = book ? `${uncertain.message} 扫描时请勾选「${book}」。` : uncertain.message;
  return { detail, ...(diagnostic ? { diagnostic } : {}) };
}

export async function runBatchQueue<T>(
  items: BatchEntry<T>[],
  ports: Ports<T>,
  { allowLocalChanged, allowBaselineUnknown }: BatchUpdateOptions = {},
): Promise<BatchOperationSummary> {
  const permissions = { allowLocalChanged, allowBaselineUnknown };
  const outcomes: Outcome[] = [];
  const total = items.length;
  let cancelled = false;
  let created = false;
  for (const [index, { id, title, project, target }] of items.entries()) {
    if (ports.isCancelled()) {
      cancelled = true;
      break;
    }
    const block = ports.getInstallBlock();
    if (block) {
      outcomes.push({ id, title, status: "failed", detail: block });
      break;
    }
    ports.onProgress?.({ current: index + 1, total, currentTitle: title, outcomes: [...outcomes] });
    try {
      const warning = preflight(target, permissions);
      if (project === null || warning) {
        outcomes.push({ id, title, status: "skipped", detail: project === null ? "缺少项目信息，已跳过。" : warning });
        continue;
      }
      const release = await ports.load(project);
      if (ports.isCancelled()) {
        cancelled = true;
        break;
      }
      const request = makeRequest(target, release, created);
      if (typeof request === "string") {
        outcomes.push({ id, title, status: "skipped", detail: request });
        continue;
      }
      const preview = await ports.preview(request);
      cancelled = ports.isCancelled();
      const verdict = cancelled ? null : reviewBatch(target, request, preview);
      if (verdict === null || typeof verdict === "string") {
        await ports.release(preview.previewId, "discard");
        if (verdict === null) break;
        outcomes.push({ id, title, status: "skipped", detail: verdict });
        continue;
      }
      let result: InstallCompletion;
      try {
        result = await ports.confirm(preview);
      } catch (reason) {
        if (reason instanceof InstallNotStartedError) throw reason;
        outcomes.push({ id, title, status: "uncertain", ...uncertainWrite(reason, preview) });
        break;
      }
      if (request.action === "install" && request.createWorldbook) created = true;
      ports.onCompleted(result);
      outcomes.push({ id, title, status: "succeeded", ...(verdict.detail ? verdict : {}) });
    } catch (reason) {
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
  for (const { id, title } of items.slice(current)) outcomes.push({ id, title, status: "notRun" });
  ports.onProgress?.({ current, total, currentTitle: "", outcomes });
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
