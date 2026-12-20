import type { InstallFileSet, InstallPreview, InstallProject } from "@workshop/contracts";
import { formatUserError } from "../../api";
import {
  type InstallBridge,
  type InstallCompletion,
  InstallNotStartedError,
  UncertainInstallError,
} from "../../lib/install-bridge";

type Item = { id: string; title: string };
type Outcome = Item & { status: "succeeded" | "skipped" | "failed" | "uncertain" | "notRun"; detail?: string };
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
  bindWorldbook?: boolean;
};
export type BatchInstallTarget = BatchInstallTargetOptions & { targetCharacter: string | null };
export type BatchStep =
  { status: "succeeded"; result: InstallCompletion } | { status: "cancelled" } | { status: "skipped"; detail: string };
type Job = Item & { run: () => Promise<BatchStep> };
type BatchBridge = Pick<InstallBridge, "preview" | "cancel" | "confirm">;

// Once confirm is dispatched an unclassified rejection (including older hosts)
// is not proof of a clean failure. Never run the next job on that assumption.
class BatchPauseError extends Error {}

export async function confirmBatchPreview(bridge: BatchBridge, preview: InstallPreview): Promise<BatchStep> {
  // Legacy hosts report lossy regex rewrites as free text, including when removing old rules.
  if (preview.warnings?.length) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return { status: "skipped", detail: `${preview.warnings.join(" ")} 请单独预览后确认。` };
  }
  try {
    const result = await bridge.confirm(preview.previewId);
    if (result.instanceId !== preview.instanceId || result.action !== preview.action) {
      throw new UncertainInstallError("partial_write");
    }
    return { status: "succeeded", result };
  } catch (reason) {
    if (reason instanceof InstallNotStartedError) throw reason;
    const warning =
      reason instanceof UncertainInstallError ? reason.message : new UncertainInstallError("partial_write").message;
    const book = preview.target.worldbook;
    throw new BatchPauseError(book ? `${warning} 扫描时请勾选「${book}」。` : warning, { cause: reason });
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
      outcomes.push({ id, title, status: "succeeded" });
    } catch (reason) {
      if (reason instanceof BatchPauseError) {
        outcomes.push({ id, title, status: "uncertain", detail: reason.message });
        break;
      }
      outcomes.push({ id, title, status: "failed", detail: formatUserError(reason) });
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
  { targetWorldbook, targetCharacter, bindWorldbook }: BatchInstallTarget,
) {
  return (
    preview.action === "install" &&
    preview.instance === null &&
    preview.target.worldbook === (files.worldbook ? targetWorldbook : null) &&
    preview.target.character === (files.regex || files.start ? targetCharacter : null) &&
    preview.bindingCharacter === (bindWorldbook ? targetCharacter : undefined) &&
    preview.playerChanges.length === 0 &&
    preview.changes.every(({ kind }) => Boolean(files[kind]))
  );
}

export function installJobs(
  projects: (Item & { load: () => Promise<{ project: InstallProject; files: InstallFileSet }> })[],
  options: BatchInstallTarget,
  bridge: BatchBridge,
  isCancelled: () => boolean,
): Job[] {
  let worldbookCreated = false;
  let worldbookBound = false;
  const { targetCharacter, createWorldbook: create, bindWorldbook: bind } = options;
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
      const bindWorldbook = hasWorldbook && Boolean(bind) && !worldbookBound;
      if ((files.regex || files.start || bindWorldbook) && !targetCharacter)
        return { status: "skipped", detail: "无法核对目标角色卡，请在原角色卡中单独确认安装。" };
      const preview = await bridge.preview({
        action: "install",
        project,
        files,
        ...(hasWorldbook ? { targetWorldbook, createWorldbook, bindWorldbook } : {}),
      });
      const cancelled = isCancelled();
      if (cancelled || !matchesBatchInstall(preview, files, { targetWorldbook, targetCharacter, bindWorldbook })) {
        await bridge.cancel(preview.previewId).catch(() => undefined);
        return cancelled
          ? { status: "cancelled" }
          : { status: "skipped", detail: "安装目标或内容已变化，请核对角色卡和世界书后单独安装。" };
      }
      const step = await confirmBatchPreview(bridge, preview);
      if (step.status === "succeeded") {
        if (createWorldbook) worldbookCreated = true;
        if (bindWorldbook) worldbookBound = true;
      }
      return step;
    },
  }));
}
