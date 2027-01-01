import type { InstallInstance, InstallIntent } from "@workshop/contracts";
import { type ConflictProjectRequirements, projectAuthorTokenEstimateSummary } from "@workshop/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  api,
  formatUserErrorDetail,
  type MeResponse,
  type ProjectDetail,
  type ProjectSummary,
  type UserFacingError,
} from "../../api";
import type { ToastInput } from "../../components/ui/toast";
import type { InstallBridge, InstallCompletion } from "../../lib/install-bridge";
import { newId } from "../../lib/newId";
import {
  type BatchInstallTarget,
  type BatchOperationProgress,
  type BatchOperationSummary,
  installJobs,
  runBatchQueue,
} from "./batchQueue";
import { updateBatchItem } from "./batchUpdate";
import { formatConflictCompletionToast } from "./conflictSelection";
import type { InstalledItem } from "./Installed";
import { downloadRelease } from "./releaseFiles";
import { writeCachedTokenEstimates } from "./tokenEstimateCache";

type HostMutationOptions = {
  instances: InstallInstance[] | undefined;
  getInstallBlock: () => string | null;
  getClientAuth: () => { version: string; channel: "stable" | "staging" | "compatibility"; buildToken: string } | null;
  bridge: InstallBridge | null;
  me: MeResponse["user"] | null;
  login: () => void;
  setError: (message: string | null, detail?: string | null) => void;
  pushToast: (input: ToastInput) => void;
  dismissToastByKey: (dedupeKey: string) => void;
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  invalidateCompatibility: () => void;
  onCompleted: (result: InstallCompletion) => void;
};

type ActiveHostRunner = {
  getInstallBlock: () => string | null;
  getClientAuth: () => { version: string; channel: "stable" | "staging" | "compatibility"; buildToken: string } | null;
  getBridge: () => InstallBridge | null;
  getUser: () => MeResponse["user"] | null;
  login: () => void;
  setError: (message: string | null, detail?: string | null) => void;
  pushToast: (input: ToastInput) => void;
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  invalidateCompatibility: () => void;
  onCompleted: (result: InstallCompletion) => void;
  isBusy: () => boolean;
  setBusy: (busy: boolean) => void;
};

const COMPLETION_TOAST_KEY = "host-install-completion";

const completionNotices: Record<InstallIntent["action"], string> = {
  install: "安装完成。",
  update: "更新完成。",
  uninstall: "卸载完成。",
  migrate: "迁移完成。",
};

let activeHostRunner: ActiveHostRunner | null = null;

export type InstallDownload = {
  project: ProjectSummary;
  action: "install" | "update";
  instanceId?: string;
  progress: string;
  error?: UserFacingError;
  acquisitionId?: string;
  recovery?: "refresh" | "close";
  currentProject?: ProjectDetail;
  publicCacheSeconds?: number;
};

function downloadFailure(
  reason: unknown,
  downloadingFiles: boolean,
): Pick<InstallDownload, "recovery" | "currentProject" | "publicCacheSeconds" | "error"> {
  const failure = reason instanceof ApiError ? reason : null;
  const status = failure?.status;
  const recovery =
    !downloadingFiles && (status === 409 || status === 404) ? "refresh" : status === 429 ? "close" : undefined;
  const details = failure?.details as { currentProject?: ProjectDetail; publicCacheSeconds?: number } | undefined;
  const currentProject = status === 409 ? details?.currentProject : undefined;
  const error =
    recovery === "refresh" && failure
      ? { message: failure.message, detail: null, requestId: failure.requestId }
      : formatUserErrorDetail(reason);
  return { recovery, currentProject, publicCacheSeconds: details?.publicCacheSeconds, error };
}

async function fetchProjectFiles(
  project: ProjectSummary,
  clientAuth: { version: string; channel: "stable" | "staging" | "compatibility"; buildToken: string },
  invalidateCompatibility: () => void,
  signal?: AbortSignal,
  onFile?: Parameters<typeof downloadRelease>[3],
  acquisitionId?: string,
) {
  if (!project.publishedVersionId) throw new Error("未找到所选版本，请刷新后重试。");
  let payload: Awaited<ReturnType<typeof api.acquisitions>>;
  let files: Awaited<ReturnType<typeof downloadRelease>>;
  try {
    payload = await api.acquisitions(project.id, project.publishedVersionId, clientAuth, signal, acquisitionId);
    signal?.throwIfAborted();
    files = await downloadRelease(project, payload, (url) => api.downloadFile(url, signal), onFile);
    signal?.throwIfAborted();
  } catch (reason) {
    signal?.throwIfAborted();
    if (reason instanceof ApiError && (reason.status === 426 || reason.code === "upgrade_required")) {
      invalidateCompatibility();
    }
    throw reason;
  }
  const { authorTokenEstimate = project.authorTokenEstimate, aiTokenEstimate = project.aiTokenEstimate } =
    payload.project;
  writeCachedTokenEstimates([
    { projectId: payload.project.id, version: payload.project.version, authorTokenEstimate, aiTokenEstimate },
  ]);
  return {
    project: {
      ...payload.project,
      entries: project.entries,
      regexKeys: payload.release.regexKeys,
      description: project.description ?? null,
      author: { id: project.author.id, name: project.author.name },
      versionLabel: project.versionLabel ?? null,
      authorTokenEstimate: projectAuthorTokenEstimateSummary(authorTokenEstimate),
      aiTokenEstimate: projectAuthorTokenEstimateSummary(aiTokenEstimate),
      ...(payload.project.conflicts?.length ? { conflicts: payload.project.conflicts } : {}),
    },
    files,
  };
}

function acquireBatchRunner(actionLabel: string): {
  runner: ActiveHostRunner;
  bridge: InstallBridge;
  user: MeResponse["user"];
} {
  const runner = activeHostRunner;
  if (!runner) throw new Error(`未连接到 SillyTavern 酒馆，无法执行${actionLabel}。`);
  if (runner.isBusy()) throw new Error("当前已有安装或更新任务在进行中，请稍候。");
  const blocked = runner.getInstallBlock();
  const bridge = runner.getBridge();
  if (blocked || !bridge) throw new Error(blocked ?? "没有可信的 SillyTavern 连接，请从酒馆内重新打开。");
  const user = runner.getUser();
  if (!user) {
    runner.login();
    throw new Error(`请先登录后再执行${actionLabel}。`);
  }
  return { runner, bridge, user };
}

function finishBatchNotice(runner: ActiveHostRunner, actionLabel: string, summary: BatchOperationSummary): void {
  if (summary.succeeded.length === 0) return;
  runner.requestHostContext("cw:request-context");
  const skippedPart = summary.skipped.length ? `，跳过 ${summary.skipped.length} 项` : "";
  const failedPart = summary.failed.length ? `，失败 ${summary.failed.length} 项` : "";
  runner.pushToast({
    tone: summary.failed.length > 0 ? "warning" : "success",
    message: `${actionLabel}结束：成功 ${summary.succeeded.length} 项${skippedPart}${failedPart}。`,
  });
}

type BatchOptions = { onProgress?: (progress: BatchOperationProgress) => void; signal?: AbortSignal };
type BatchUpdateOptions = BatchOptions & { allowBaselineUnknown?: boolean; allowLocalChanged?: boolean };

export function ensureBatchLogin(): boolean {
  const runner = activeHostRunner;
  if (!runner) return true;
  if (!runner.getUser()) {
    runner.login();
    return false;
  }
  return true;
}

function loadBatchProject(runner: ActiveHostRunner, project: ProjectSummary) {
  const clientAuth = runner.getClientAuth();
  if (!clientAuth) throw new Error(runner.getInstallBlock() ?? "未能通过官方客户端脚本校验，请从酒馆内重新打开工坊。");
  return fetchProjectFiles(project, clientAuth, runner.invalidateCompatibility);
}

async function withBatchRunner(
  actionLabel: string,
  options: BatchOptions,
  jobs: (
    runner: ActiveHostRunner,
    bridge: InstallBridge,
    isCancelled: () => boolean,
  ) => Parameters<typeof runBatchQueue>[0],
): Promise<BatchOperationSummary> {
  const { runner, bridge, user } = acquireBatchRunner(actionLabel);
  const isCancelled = () =>
    Boolean(options.signal?.aborted) || runner.getUser()?.id !== user.id || runner.getBridge() !== bridge;
  runner.setBusy(true);
  runner.setError(null);
  try {
    const summary = await runBatchQueue(jobs(runner, bridge, isCancelled), {
      isCancelled,
      getInstallBlock: runner.getInstallBlock,
      onCompleted: runner.onCompleted,
      onProgress: options.onProgress,
    });
    // A partial result has its own receipt, not a success toast.
    if (!summary.uncertain) finishBatchNotice(runner, actionLabel, summary);
    return summary;
  } finally {
    runner.setBusy(false);
  }
}

export function runBatchUpdate(items: InstalledItem[], options: BatchUpdateOptions = {}) {
  const allowBaselineUnknown = options.allowBaselineUnknown === true;
  const allowLocalChanged = options.allowLocalChanged === true;
  return withBatchRunner("批量更新", options, (runner, bridge, isCancelled) =>
    items.map(({ instance, project }) => ({
      id: instance.instanceId,
      title: project?.title ?? "未知工坊项目",
      run: async () =>
        project
          ? updateBatchItem(instance, () => loadBatchProject(runner, project), bridge, isCancelled, {
              allowBaselineUnknown,
              allowLocalChanged,
            })
          : { status: "skipped" as const, detail: "缺少项目信息，已跳过。" },
    })),
  );
}

export function runBatchInstall(projects: ProjectSummary[], options: BatchInstallTarget & BatchOptions) {
  return withBatchRunner("批量安装", options, (runner, bridge, isCancelled) =>
    installJobs(
      projects.map((project) => ({
        id: project.id,
        title: project.title,
        load: () => loadBatchProject(runner, project),
      })),
      options,
      bridge,
      isCancelled,
    ),
  );
}

export function useHostMutations({
  instances,
  getInstallBlock,
  getClientAuth,
  bridge,
  me,
  login,
  setError,
  pushToast,
  dismissToastByKey,
  requestHostContext,
  invalidateCompatibility,
  onCompleted,
}: HostMutationOptions) {
  const [installing, setInstalling] = useState(false);
  const hostMutationPending = useRef(false);
  const currentUser = useRef(me);
  currentUser.current = me;
  const currentBridge = useRef(bridge);
  currentBridge.current = bridge;
  const download = useRef<AbortController | null>(null);
  const [installTarget, setInstallTarget] = useState<
    | InstallDownload
    | {
        title: string;
        intent: InstallIntent;
        requirements?: ConflictProjectRequirements | null;
      }
    | null
  >(null);
  const currentInstallTarget = useRef(installTarget);
  currentInstallTarget.current = installTarget;
  const closeInstall = useCallback((_target?: null) => {
    download.current?.abort();
    download.current = null;
    setInstallTarget(null);
  }, []);
  const [instanceChoice, setInstanceChoice] = useState<{
    project: ProjectSummary;
    action: "update" | "uninstall";
  } | null>(null);

  const runnerRef = useRef<ActiveHostRunner | null>(null);
  runnerRef.current = {
    getInstallBlock,
    getClientAuth,
    getBridge: () => currentBridge.current,
    getUser: () => currentUser.current,
    login,
    setError,
    pushToast,
    requestHostContext,
    invalidateCompatibility,
    onCompleted,
    isBusy: () => hostMutationPending.current || Boolean(download.current) || currentInstallTarget.current !== null,
    setBusy: (busy: boolean) => {
      hostMutationPending.current = busy;
      setInstalling(busy);
    },
  };
  useEffect(() => {
    const proxy: ActiveHostRunner = {
      getInstallBlock: () => runnerRef.current?.getInstallBlock() ?? null,
      getClientAuth: () => runnerRef.current?.getClientAuth() ?? null,
      getBridge: () => runnerRef.current?.getBridge() ?? null,
      getUser: () => runnerRef.current?.getUser() ?? null,
      login: () => runnerRef.current?.login(),
      setError: (message, detail) => runnerRef.current?.setError(message, detail),
      pushToast: (input) => runnerRef.current?.pushToast(input),
      requestHostContext: (type) => runnerRef.current?.requestHostContext(type),
      invalidateCompatibility: () => runnerRef.current?.invalidateCompatibility(),
      onCompleted: (result) => runnerRef.current?.onCompleted(result),
      isBusy: () => runnerRef.current?.isBusy() ?? false,
      setBusy: (busy) => runnerRef.current?.setBusy(busy),
    };
    activeHostRunner = proxy;
    return () => {
      if (activeHostRunner === proxy) activeHostRunner = null;
    };
  }, []);

  useEffect(() => {
    if (!me?.id || !bridge) setInstanceChoice(null);
    return closeInstall;
  }, [me?.id, bridge, closeInstall]);
  function operationUser(retry = false): MeResponse["user"] | null {
    if (hostMutationPending.current || download.current || (installTarget && !retry)) return null;
    const blocked = getInstallBlock();
    if (blocked || !bridge) {
      setError(blocked ?? "没有可信的 SillyTavern 连接，请从酒馆内重新打开。");
      return null;
    }
    if (!me) {
      login();
      return null;
    }
    // Retire only the previous success toast before the next dialog opens.
    // Otherwise it can intercept Cancel on a phone. Keep warnings and errors.
    dismissToastByKey(COMPLETION_TOAST_KEY);
    return me;
  }
  async function prepareInstall(
    project: ProjectSummary,
    action: "install" | "update" = "install",
    instanceId?: string,
  ): Promise<void> {
    const retry =
      installTarget &&
      "progress" in installTarget &&
      installTarget.error &&
      !installTarget.recovery &&
      installTarget.project === project &&
      installTarget.action === action &&
      installTarget.instanceId === instanceId
        ? installTarget
        : null;
    const user = operationUser(Boolean(retry));
    if (!user) return;
    const activeBridge = bridge;
    const controller = new AbortController();
    download.current = controller;
    const { signal } = controller;
    const target = { project, action, instanceId, progress: "正在获取作品文件清单…" };
    let acquisitionId = retry?.acquisitionId;
    let downloadingFiles = false;
    setInstanceChoice(null);
    setInstallTarget(target);
    setError(null);
    try {
      const clientAuth = getClientAuth();
      if (!clientAuth) {
        throw new Error(getInstallBlock() ?? "未能通过官方客户端脚本校验，请从酒馆内重新打开工坊。");
      }
      // A failed file GET may follow an already counted acquisition. Keep its key until the dialog closes.
      acquisitionId ??= newId();
      const { project: projectMeta, files } = await fetchProjectFiles(
        project,
        clientAuth,
        invalidateCompatibility,
        signal,
        (label, index, total) => {
          downloadingFiles = true;
          signal.throwIfAborted();
          setInstallTarget({ ...target, progress: `正在下载${label}文件…（${index}/${total}）` });
        },
        acquisitionId,
      );
      if (signal.aborted || currentUser.current?.id !== user.id || currentBridge.current !== activeBridge) return;
      const blocked = getInstallBlock();
      if (blocked) {
        setInstallTarget(null);
        setError(blocked);
        return;
      }
      const maybeDetail = project as ProjectSummary & Partial<Pick<ProjectDetail, "requirements">>;
      setInstallTarget({
        title: project.title,
        intent: {
          action,
          instanceId,
          project: projectMeta,
          files,
        },
        ...(maybeDetail.requirements !== undefined ? { requirements: maybeDetail.requirements } : {}),
      });
    } catch (reason) {
      if (!signal.aborted && currentUser.current?.id === user.id && currentBridge.current === activeBridge) {
        setInstallTarget({ ...target, acquisitionId, ...downloadFailure(reason, downloadingFiles) });
      }
    } finally {
      if (download.current === controller) download.current = null;
    }
  }
  function install(project: ProjectSummary): void {
    void prepareInstall(project);
  }
  function chooseCopy(project: ProjectSummary, action: "update" | "uninstall"): void {
    if (!operationUser()) return;
    const copies = instances?.filter((item) => item.projectId === project.id) ?? [];
    if (!copies.length) {
      setError("没有找到已安装的副本，请在「已安装」重新扫描。");
      return;
    }
    if (copies.length > 1) setInstanceChoice({ project, action });
    else if (action === "update") void prepareInstall(project, action, copies[0]!.instanceId);
    else instanceOperation({ project, instance: copies[0]!, failed: false }, action);
  }
  function instanceOperation(item: InstalledItem, action: "uninstall" | "migrate"): void {
    if (!operationUser()) return;
    setInstanceChoice(null);
    setInstallTarget({
      title: item.project?.title ?? "本地已装项目",
      intent: { action, instanceId: item.instance.instanceId },
    });
  }
  function completeInstall(result: InstallCompletion): void {
    onCompleted(result);
    setInstallTarget(null);
    const toast = formatConflictCompletionToast(completionNotices[result.action], result.conflictReport);
    pushToast({
      tone: toast.tone,
      message: toast.message,
      dedupeKey: COMPLETION_TOAST_KEY,
    });
    requestHostContext("cw:request-context");
  }
  return {
    installing: installing || Boolean(installTarget && "progress" in installTarget && !installTarget.error),
    installTarget,
    setInstallTarget: closeInstall,
    instanceChoice,
    setInstanceChoice,
    prepareInstall,
    install,
    requestUpdate: (project: ProjectSummary) => chooseCopy(project, "update"),
    requestUninstall: (project: ProjectSummary) => chooseCopy(project, "uninstall"),
    instanceOperation,
    completeInstall,
  };
}
