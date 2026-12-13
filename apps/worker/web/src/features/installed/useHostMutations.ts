import type { InstallIntent } from "@workshop/contracts";
import { useEffect, useRef, useState } from "react";
import { api, formatUserError, type MeResponse, type ProjectSummary } from "../../api";
import type { InstallBridge, InstallCompletion } from "../../lib/install-bridge";
import type { InstalledItem } from "./Installed";

type BatchOperationOutcome = {
  id: string;
  title: string;
  status: "succeeded" | "skipped" | "failed";
  detail?: string;
};

export type BatchOperationProgress = {
  current: number;
  total: number;
  currentTitle: string;
  outcomes: BatchOperationOutcome[];
};

export type BatchOperationSummary = {
  total: number;
  succeeded: BatchOperationOutcome[];
  skipped: BatchOperationOutcome[];
  failed: BatchOperationOutcome[];
  cancelled: boolean;
};

export type BatchInstallTargetOptions = {
  targetWorldbook: string;
  createWorldbook?: boolean;
  bindWorldbook?: boolean;
};

type HostMutationOptions = {
  getInstallBlock: () => string | null;
  getClientAuth: () => { version: string; channel: "stable" | "staging"; buildToken: string } | null;
  bridge: InstallBridge | null;
  me: MeResponse["user"] | null;
  login: () => void;
  setError: (message: string | null) => void;
  setNotice: (message: string | null) => void;
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  onCompleted: (result: InstallCompletion) => void;
};

type ActiveHostRunner = {
  getInstallBlock: () => string | null;
  getClientAuth: () => { version: string; channel: "stable" | "staging"; buildToken: string } | null;
  getBridge: () => InstallBridge | null;
  getUser: () => MeResponse["user"] | null;
  login: () => void;
  setError: (message: string | null) => void;
  setNotice: (message: string | null) => void;
  requestHostContext: (type?: "cw:ready" | "cw:request-context") => void;
  onCompleted: (result: InstallCompletion) => void;
  isBusy: () => boolean;
  setBusy: (busy: boolean) => void;
};

let activeHostRunner: ActiveHostRunner | null = null;

function summarizeBatchOutcomes(
  total: number,
  outcomes: BatchOperationOutcome[],
  cancelled: boolean,
): BatchOperationSummary {
  return {
    total,
    succeeded: outcomes.filter((item) => item.status === "succeeded"),
    skipped: outcomes.filter((item) => item.status === "skipped"),
    failed: outcomes.filter((item) => item.status === "failed"),
    cancelled,
  };
}

async function fetchProjectFiles(
  project: ProjectSummary,
  clientAuth: { version: string; channel: "stable" | "staging"; buildToken: string },
) {
  const payload = await api.acquisitions(project.id, clientAuth);
  const files: { worldbook?: string; regex?: string; start?: string } = {};
  for (const file of payload.downloads) files[file.kind] = await api.downloadText(file.url);
  return {
    project: {
      ...payload.project,
      description: project.publishedVersionId === payload.project.version ? (project.description ?? null) : null,
      author: { id: project.author.id, name: project.author.name },
      versionLabel: project.publishedVersionId === payload.project.version ? (project.versionLabel ?? null) : null,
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

async function previewAndConfirm(
  bridge: InstallBridge,
  intent: InstallIntent,
  signal?: AbortSignal,
): Promise<{ cancelled: true } | { cancelled: false; result: InstallCompletion }> {
  const preview = await bridge.preview(intent);
  if (signal?.aborted) {
    await bridge.cancel(preview.previewId).catch(() => undefined);
    return { cancelled: true };
  }
  const result = await bridge.confirm(preview.previewId);
  return { cancelled: false, result };
}

function finishBatchNotice(runner: ActiveHostRunner, actionLabel: string, summary: BatchOperationSummary): void {
  if (summary.succeeded.length === 0) return;
  runner.requestHostContext("cw:request-context");
  const skippedPart = summary.skipped.length ? `，跳过 ${summary.skipped.length} 项` : "";
  const failedPart = summary.failed.length ? `，失败 ${summary.failed.length} 项` : "";
  runner.setNotice(`${actionLabel}结束：成功 ${summary.succeeded.length} 项${skippedPart}${failedPart}。`);
}

export async function runBatchUpdate(
  items: InstalledItem[],
  options: {
    fallbackWorldbook?: string;
    onProgress?: (progress: BatchOperationProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<BatchOperationSummary> {
  const { runner, bridge, user } = acquireBatchRunner("批量更新");
  runner.setBusy(true);
  runner.setError(null);
  const outcomes: BatchOperationOutcome[] = [];
  let cancelled = false;

  try {
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (!item) continue;
      if (options.signal?.aborted || runner.getUser()?.id !== user.id) {
        cancelled = true;
        break;
      }
      const title = item.project?.title ?? "未知工坊项目";
      const currentBlock = runner.getInstallBlock();
      if (currentBlock) {
        outcomes.push({ id: item.instance.instanceId, title, status: "failed", detail: currentBlock });
        break;
      }
      options.onProgress?.({ current: index + 1, total: items.length, currentTitle: title, outcomes: [...outcomes] });

      if (!item.project) {
        outcomes.push({ id: item.instance.instanceId, title, status: "skipped", detail: "缺少项目信息，已跳过。" });
        continue;
      }

      try {
        const clientAuth = runner.getClientAuth();
        if (!clientAuth) {
          throw new Error(runner.getInstallBlock() ?? "未能通过官方客户端脚本校验，请从酒馆内重新打开工坊。");
        }
        const { project, files } = await fetchProjectFiles(item.project, clientAuth);
        const needsTarget = Boolean(files.worldbook) && !item.instance.location.worldbook;
        const targetWorldbook = item.instance.location.worldbook ?? options.fallbackWorldbook?.trim() ?? "";
        if (needsTarget && !targetWorldbook) {
          outcomes.push({
            id: item.instance.instanceId,
            title,
            status: "skipped",
            detail: "新版本包含世界书内容，但未找到可用目标世界书，请单独更新。",
          });
          continue;
        }
        const intent: InstallIntent = {
          action: "update",
          instanceId: item.instance.instanceId,
          project,
          files,
          ...(needsTarget ? { targetWorldbook, createWorldbook: false, bindWorldbook: false } : {}),
        };
        const executed = await previewAndConfirm(bridge, intent, options.signal);
        if (executed.cancelled) {
          cancelled = true;
          break;
        }
        runner.onCompleted(executed.result);
        outcomes.push({ id: item.instance.instanceId, title, status: "succeeded" });
      } catch (reason) {
        outcomes.push({ id: item.instance.instanceId, title, status: "failed", detail: formatUserError(reason) });
      }
    }

    const summary = summarizeBatchOutcomes(items.length, outcomes, cancelled);
    options.onProgress?.({ current: items.length, total: items.length, currentTitle: "", outcomes: [...outcomes] });
    finishBatchNotice(runner, "批量更新", summary);
    return summary;
  } finally {
    runner.setBusy(false);
  }
}

export async function runBatchInstall(
  projects: ProjectSummary[],
  options: BatchInstallTargetOptions & {
    onProgress?: (progress: BatchOperationProgress) => void;
    signal?: AbortSignal;
  },
): Promise<BatchOperationSummary> {
  const { runner, bridge, user } = acquireBatchRunner("批量安装");
  runner.setBusy(true);
  runner.setError(null);
  const outcomes: BatchOperationOutcome[] = [];
  let cancelled = false;
  let worldbookCreated = false;
  let worldbookBound = false;
  const trimmedTarget = options.targetWorldbook.trim();

  try {
    for (let index = 0; index < projects.length; index++) {
      const project = projects[index];
      if (!project) continue;
      if (options.signal?.aborted || runner.getUser()?.id !== user.id) {
        cancelled = true;
        break;
      }
      const title = project.title;
      const currentBlock = runner.getInstallBlock();
      if (currentBlock) {
        outcomes.push({ id: project.id, title, status: "failed", detail: currentBlock });
        break;
      }
      options.onProgress?.({
        current: index + 1,
        total: projects.length,
        currentTitle: title,
        outcomes: [...outcomes],
      });

      try {
        const clientAuth = runner.getClientAuth();
        if (!clientAuth) {
          throw new Error(runner.getInstallBlock() ?? "未能通过官方客户端脚本校验，请从酒馆内重新打开工坊。");
        }
        const { project: projectMeta, files } = await fetchProjectFiles(project, clientAuth);
        const hasWorldbook = Boolean(files.worldbook);
        if (hasWorldbook && !trimmedTarget) {
          outcomes.push({
            id: project.id,
            title,
            status: "skipped",
            detail: "该项目包含世界书条目，未指定目标世界书，已跳过。",
          });
          continue;
        }
        const shouldCreate = hasWorldbook && Boolean(options.createWorldbook) && !worldbookCreated;
        const shouldBind = hasWorldbook && Boolean(options.bindWorldbook) && !worldbookBound;
        const intent: InstallIntent = {
          action: "install",
          project: projectMeta,
          files,
          ...(hasWorldbook
            ? { targetWorldbook: trimmedTarget, createWorldbook: shouldCreate, bindWorldbook: shouldBind }
            : {}),
        };
        const executed = await previewAndConfirm(bridge, intent, options.signal);
        if (executed.cancelled) {
          cancelled = true;
          break;
        }
        if (shouldCreate) worldbookCreated = true;
        if (shouldBind) worldbookBound = true;
        runner.onCompleted(executed.result);
        outcomes.push({ id: project.id, title, status: "succeeded" });
      } catch (reason) {
        outcomes.push({ id: project.id, title, status: "failed", detail: formatUserError(reason) });
      }
    }

    const summary = summarizeBatchOutcomes(projects.length, outcomes, cancelled);
    options.onProgress?.({
      current: projects.length,
      total: projects.length,
      currentTitle: "",
      outcomes: [...outcomes],
    });
    finishBatchNotice(runner, "批量安装", summary);
    return summary;
  } finally {
    runner.setBusy(false);
  }
}

export function useHostMutations({
  getInstallBlock,
  getClientAuth,
  bridge,
  me,
  login,
  setError,
  setNotice,
  requestHostContext,
  onCompleted,
}: HostMutationOptions) {
  const [installing, setInstalling] = useState(false);
  const hostMutationPending = useRef(false);
  const currentUser = useRef(me);
  currentUser.current = me;
  const currentBridge = useRef(bridge);
  currentBridge.current = bridge;
  const [installTarget, setInstallTarget] = useState<{ title: string; intent: InstallIntent } | null>(null);
  const currentInstallTarget = useRef(installTarget);
  currentInstallTarget.current = installTarget;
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
    setNotice,
    requestHostContext,
    onCompleted,
    isBusy: () => hostMutationPending.current || currentInstallTarget.current !== null,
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
      setError: (message) => runnerRef.current?.setError(message),
      setNotice: (message) => runnerRef.current?.setNotice(message),
      requestHostContext: (type) => runnerRef.current?.requestHostContext(type),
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
    if (!me) {
      setInstallTarget(null);
      setInstanceChoice(null);
    }
  }, [me]);
  function operationUser(): MeResponse["user"] | null {
    if (hostMutationPending.current || installTarget) return null;
    const blocked = getInstallBlock();
    if (blocked || !bridge) {
      setError(blocked ?? "没有可信的 SillyTavern 连接，请从酒馆内重新打开。");
      return null;
    }
    if (!me) login();
    return me;
  }
  async function prepareInstall(
    project: ProjectSummary,
    action: "install" | "update" = "install",
    instanceId?: string,
  ): Promise<void> {
    const user = operationUser();
    if (!user) return;
    hostMutationPending.current = true;
    setInstalling(true);
    setError(null);
    try {
      const clientAuth = getClientAuth();
      if (!clientAuth) {
        setError(getInstallBlock() ?? "未能通过官方客户端脚本校验，请从酒馆内重新打开工坊。");
        return;
      }
      const { project: projectMeta, files } = await fetchProjectFiles(project, clientAuth);
      if (currentUser.current?.id !== user.id) return;
      const blocked = getInstallBlock();
      if (blocked) {
        setError(blocked);
        return;
      }
      setInstanceChoice(null);
      setInstallTarget({
        title: project.title,
        intent: {
          action,
          instanceId,
          project: projectMeta,
          files,
        },
      });
    } catch (reason) {
      setError(formatUserError(reason));
    } finally {
      hostMutationPending.current = false;
      setInstalling(false);
    }
  }
  function install(project: ProjectSummary): void {
    void prepareInstall(project);
  }
  function requestUpdate(project: ProjectSummary): void {
    if (!operationUser()) return;
    setInstanceChoice({ project, action: "update" });
  }
  function requestUninstall(project: ProjectSummary): void {
    if (!operationUser()) return;
    setInstanceChoice({ project, action: "uninstall" });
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
    const completionNotices: Record<InstallIntent["action"], string> = {
      install: "安装完成。",
      update: "更新完成。",
      uninstall: "卸载完成。",
      migrate: "迁移完成。",
    };
    onCompleted(result);
    setInstallTarget(null);
    setNotice(completionNotices[result.action]);
    requestHostContext("cw:request-context");
  }
  return {
    installing,
    installTarget,
    setInstallTarget,
    instanceChoice,
    setInstanceChoice,
    prepareInstall,
    install,
    requestUpdate,
    requestUninstall,
    instanceOperation,
    completeInstall,
  };
}
