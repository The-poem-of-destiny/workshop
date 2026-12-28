import type { InstallConfirmOptions, InstallInstance, InstallIntent, InstallPreview } from "@workshop/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  api,
  captureSession,
  formatUserErrorDetail,
  type MeResponse,
  type ProjectSummary,
  subscribeSessionChange,
  type UserFacingError,
} from "../../api";
import type { ToastInput } from "../../components/ui/toast";
import { type InstallBridge, type InstallCompletion, UncertainInstallError } from "../../lib/install-bridge";
import { writeCachedAuthorTokenEstimate } from "./authorTokenEstimateCache";
import {
  type BatchEntry,
  type BatchInstallTarget,
  type BatchOperationSummary,
  type BatchOptions,
  type BatchUpdateOptions,
  runBatchQueue,
} from "./batchQueue";
import { formatConflictCompletionToast } from "./conflictSelection";
import { hasOverrideRelationInPreview } from "./installConflictHelper";
import type { InstalledItem } from "./installedStats";
import { matchesInstallIntent, previewOperations } from "./installReview";
import { downloadRelease } from "./releaseFiles";
import type { WorldbookTarget } from "./worldbookTarget";

type HostMutationOptions = {
  copiesFor: (projectId: string) => readonly InstallInstance[];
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

const COMPLETION_TOAST_KEY = "host-install-completion";

const completionNotices: Record<InstallIntent["action"], string> = {
  install: "安装完成。",
  update: "更新完成。",
  uninstall: "卸载完成。",
  migrate: "迁移完成。",
};

async function fetchProjectFiles(
  project: ProjectSummary,
  clientAuth: { version: string; channel: "stable" | "staging" | "compatibility"; buildToken: string },
) {
  if (!project.publishedVersionId) throw new Error("未找到所选版本，请刷新后重试。");
  const session = captureSession();
  const payload = await api.acquisitions(project.id, project.publishedVersionId, clientAuth);
  const files = await downloadRelease(project, payload, (url) => api.downloadFile(url, session));
  const authorTokenEstimate =
    payload.project.authorTokenEstimate === undefined
      ? (project.authorTokenEstimate ?? null)
      : payload.project.authorTokenEstimate;
  writeCachedAuthorTokenEstimate(payload.project.id, payload.project.version, authorTokenEstimate);
  return {
    project: {
      ...payload.project,
      entries: project.entries,
      regexKeys: payload.release.regexKeys,
      description: project.description ?? null,
      author: { id: project.author.id, name: project.author.name },
      versionLabel: project.versionLabel ?? null,
      authorTokenEstimate,
      ...(payload.project.conflicts?.length ? { conflicts: payload.project.conflicts } : {}),
    },
    files,
  };
}

function finishBatchNotice(host: HostMutationOptions, actionLabel: string, summary: BatchOperationSummary): void {
  const skippedPart = summary.skipped.length ? `，跳过 ${summary.skipped.length} 项` : "";
  const failedPart = summary.failed.length ? `，失败 ${summary.failed.length} 项` : "";
  host.pushToast({
    tone: summary.failed.length > 0 ? "warning" : "success",
    message: `${actionLabel}结束：成功 ${summary.succeeded.length} 项${skippedPart}${failedPart}。`,
  });
}

type Phase =
  | { kind: "ready"; error?: UserFacingError }
  | { kind: "previewing" }
  | { kind: "held"; preview: InstallPreview; error?: UserFacingError }
  | { kind: "releasing" | "confirming"; preview: InstallPreview }
  | { kind: "stale"; preview: InstallPreview; error: UserFacingError }
  | { kind: "uncertain"; preview: InstallPreview; reason: UncertainInstallError }
  | { kind: "done"; preview: InstallPreview; result: InstallCompletion };

type Single = {
  kind: "single";
  intent: InstallIntent;
  source: InstallInstance | null;
  projectTitle: string;
  sessionKey: number;
  phase: Phase;
  bridge: InstallBridge;
  current: () => boolean;
};
type Operation = Single | { kind: "batch" | "fetch" | "converting" | "repairing" };

// Claim synchronously, including two events before the next render. Only
// the exact operation that acquired the slot can commit or relinquish it.
export function useHostOperation() {
  const [value, setValue] = useState<Operation | null>(null);
  const current = useRef<Operation | null>(null);
  const replace = useCallback((expected: Operation | null, next: Operation | null) => {
    if (current.current !== expected) return false;
    current.current = next;
    setValue(next);
    return true;
  }, []);
  return { value, current, replace };
}

export function useHostMutations(
  host: HostMutationOptions,
  { value, current, replace }: ReturnType<typeof useHostOperation>,
) {
  const sequence = useRef(0);
  const [instanceChoice, setInstanceChoice] = useState<{
    project: ProjectSummary;
    action: "update" | "uninstall";
  } | null>(null);
  const latest = useRef<HostMutationOptions | null>(null);
  useLayoutEffect(() => {
    latest.current = host;
    return () => {
      latest.current = null;
    };
  }, [host]);

  const getInstallBlock = useCallback(() => latest.current?.getInstallBlock() ?? null, []);
  const retire = useCallback(
    (disconnect = false) => {
      setInstanceChoice(null);
      const op = current.current;
      if (op?.kind !== "single") return;
      const { phase } = op;
      // A lost host context does not revoke an already dispatched confirmation.
      if (phase.kind === "confirming" || (disconnect && (phase.kind === "done" || phase.kind === "uncertain"))) return;
      replace(op, null);
      if (phase.kind === "held")
        void previewOperations(op.bridge, getInstallBlock).release(phase.preview.previewId, "discard");
    },
    [current, replace, getInstallBlock],
  );
  useLayoutEffect(() => {
    if (!host.me?.id || !host.bridge) return;
    const unsubscribe = subscribeSessionChange(() => retire());
    return () => {
      unsubscribe();
      retire();
    };
  }, [retire, host.me?.id, host.bridge]);

  function capture(userId: string, bridge: InstallBridge) {
    const session = captureSession();
    return () => session() && latest.current?.me?.id === userId && latest.current.bridge === bridge;
  }
  async function load(project: ProjectSummary) {
    const active = latest.current;
    const auth = active?.getClientAuth();
    if (!active || !auth)
      throw new Error(active?.getInstallBlock() ?? "未能通过官方客户端脚本校验，请从酒馆内重新打开工坊。");
    try {
      return await fetchProjectFiles(project, auth);
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        (reason.status === 426 || reason.code === "upgrade_required") &&
        latest.current?.bridge === active.bridge
      ) {
        active.invalidateCompatibility();
      }
      throw reason;
    }
  }

  async function runBatch(
    actionLabel: string,
    options: BatchUpdateOptions,
    entries: BatchEntry<ProjectSummary>[],
  ): Promise<BatchOperationSummary> {
    const active = latest.current;
    if (!active) throw new Error(`未连接到 SillyTavern 酒馆，无法执行${actionLabel}。`);
    const { bridge, me } = active;
    const blocked = active.getInstallBlock();
    if (blocked || !bridge) throw new Error(blocked ?? "没有可信的 SillyTavern 连接，请从酒馆内重新打开。");
    if (!me) {
      active.login();
      throw new Error(`请先登录后再执行${actionLabel}。`);
    }
    const isCurrent = capture(me.id, bridge);
    const batch = { kind: "batch" } as const;
    if (!replace(null, batch)) throw new Error("当前已有安装或更新任务在进行中，请稍候。");
    try {
      active.setError(null);
      const summary = await runBatchQueue(
        entries,
        {
          ...previewOperations(bridge, getInstallBlock),
          load,
          isCancelled: () => Boolean(options.signal?.aborted) || !isCurrent(),
          onCompleted(result) {
            if (latest.current?.bridge === bridge) latest.current.onCompleted(result);
          },
          onProgress: options.onProgress,
        },
        options,
      );
      if (!summary.uncertain && summary.succeeded.length && latest.current?.bridge === bridge) {
        latest.current.requestHostContext();
        if (isCurrent()) finishBatchNotice(latest.current, actionLabel, summary);
      }
      return summary;
    } finally {
      replace(batch, null);
    }
  }

  async function begin(
    action: InstallIntent["action"],
    project: ProjectSummary | null | undefined,
    source: InstallInstance | null = null,
  ) {
    const active = latest.current;
    if (!active || current.current) return;
    const { bridge, me, setError } = active;
    const blocked = active.getInstallBlock();
    if (blocked || !bridge) return setError(blocked ?? "没有可信的 SillyTavern 连接，请从酒馆内重新打开。");
    if (!me) return active.login();
    active.dismissToastByKey(COMPLETION_TOAST_KEY);
    if (!source && project && (action === "update" || action === "uninstall")) {
      const copies = active.copiesFor(project.id);
      if (!copies.length) return setError("没有找到已安装的副本，请在「已安装」重新扫描。");
      if (copies.length > 1) return setInstanceChoice({ project, action });
      source = copies[0]!;
    }
    const isCurrent = capture(me.id, bridge);
    const loading = { kind: "fetch" } as const;
    replace(null, loading);
    try {
      setError(null);
      const intent: InstallIntent = { action, instanceId: source?.instanceId };
      if (action === "install" || action === "update") {
        if (!project) return;
        Object.assign(intent, await load(project));
        if (!isCurrent()) return;
        const reason = latest.current?.getInstallBlock();
        if (reason) return setError(reason);
      }
      setInstanceChoice(null);
      replace(loading, {
        kind: "single",
        phase: { kind: "ready" },
        intent,
        source,
        bridge,
        current: isCurrent,
        sessionKey: ++sequence.current,
        projectTitle: project?.title ?? "本地已装项目",
      });
    } catch (reason) {
      if (isCurrent()) {
        const formatted = formatUserErrorDetail(reason);
        setError(formatted.message, formatted.detail);
      }
    } finally {
      replace(loading, null);
    }
  }

  async function change(op: Single, command: "close" | "revise" | "prepare", options?: WorldbookTarget["options"]) {
    const { phase, intent, source, bridge } = op;
    if (phase.kind === "uncertain" && command === "close") {
      replace(op, null);
      return;
    }
    if (phase.kind !== "held" && phase.kind !== "ready" && phase.kind !== "stale") return;
    const ports = previewOperations(bridge, getInstallBlock);
    if (phase.kind === "held") {
      const releasing: Single = { ...op, phase: { kind: "releasing", preview: phase.preview } };
      if (!replace(op, releasing)) return;
      try {
        await ports.release(phase.preview.previewId, "explicit");
      } catch (reason) {
        const error = formatUserErrorDetail(reason);
        if (command === "close") error.message = `取消失败，本地内容尚未改动：${error.message}`;
        replace(releasing, { ...op, phase: { ...phase, error } });
        return;
      }
      op = releasing;
    }
    if (command !== "prepare") {
      replace(op, command === "close" ? null : { ...op, phase: { kind: "ready" } });
      return;
    }
    const pending: Single = { ...op, phase: { kind: "previewing" } };
    if (!replace(op, pending)) return;
    try {
      const request = options ? { ...intent, ...options, bindWorldbook: false } : intent;
      const preview = await ports.preview(request);
      if (!matchesInstallIntent(request, preview, source)) {
        await ports.release(preview.previewId, "explicit");
        throw new Error("预览与所选操作不符，请重新扫描。");
      }
      if (!replace(pending, { ...op, phase: { kind: "held", preview } }))
        await ports.release(preview.previewId, "discard");
    } catch (reason) {
      replace(pending, { ...op, phase: { kind: "ready", error: formatUserErrorDetail(reason) } });
    }
  }

  async function confirm(op: Single, options?: InstallConfirmOptions) {
    if (op.phase.kind !== "held" || !op.current()) return;
    const { preview } = op.phase;
    const pending: Single = { ...op, phase: { kind: "confirming", preview } };
    if (!replace(op, pending)) return;
    let phase: Phase;
    try {
      const result = await previewOperations(op.bridge, getInstallBlock).confirm(preview, options);
      phase = { kind: "done", preview, result };
      if (latest.current?.bridge === op.bridge) {
        latest.current.onCompleted(result);
        latest.current.requestHostContext();
      }
    } catch (reason) {
      if (reason instanceof UncertainInstallError) phase = { kind: "uncertain", preview, reason };
      else {
        const error = formatUserErrorDetail(reason);
        error.message += `${/[。！？]$/.test(error.message) ? "" : "。"}此预览不可再次确认；请重新预览并核对当前状态。`;
        phase = { kind: "stale", preview, error };
      }
    }
    replace(pending, op.current() ? { ...op, phase } : null);
  }

  const phase = value?.kind === "single" ? value.phase : null;
  const preview = phase && "preview" in phase && phase.preview.action === "uninstall" ? phase.preview : null;
  const showUninstallOverrideHint = useUninstallOverrideHint(preview);
  function dialog(op: Single) {
    const { intent, source, projectTitle, sessionKey, phase } = op;
    return {
      intent,
      source,
      projectTitle,
      busy: phase.kind === "confirming" || phase.kind === "previewing" || phase.kind === "releasing",
      showUninstallOverrideHint,
      sessionKey,
      phase,
      onPrepare: (options?: WorldbookTarget["options"]) => change(op, "prepare", options),
      onRevise: () => change(op, "revise"),
      onConfirm: (options?: InstallConfirmOptions) => confirm(op, options),
      onClose() {
        if (phase.kind !== "done") return change(op, "close");
        if (!replace(op, null) || !op.current()) return;
        const reminder =
          showUninstallOverrideHint === null ? "若曾停用原条目或正则，请按需在「已安装」中手动开启。" : "";
        const toast = formatConflictCompletionToast(
          completionNotices[phase.result.action],
          phase.result.conflictReport,
        );
        host.pushToast({ tone: toast.tone, message: toast.message + reminder, dedupeKey: COMPLETION_TOAST_KEY });
      },
    };
  }
  return {
    installing: value !== null,
    batchActions: {
      ensureBatchLogin() {
        if (latest.current?.me) return true;
        latest.current?.login();
        return false;
      },
      runBatchInstall: (projects: ProjectSummary[], options: BatchInstallTarget & BatchOptions) =>
        runBatch(
          "批量安装",
          options,
          projects.map((project) => ({ id: project.id, title: project.title, project, target: options })),
        ),
      runBatchUpdate: (
        items: InstalledItem[],
        options: BatchUpdateOptions,
        receiptTitle: (title: string, name: string | null) => string,
      ) =>
        runBatch(
          "批量更新",
          options,
          items.map(({ instance, project }) => ({
            id: instance.instanceId,
            title: project ? receiptTitle(project.title, instance.location.worldbook) : "未知工坊项目",
            project: project ?? null,
            target: instance,
          })),
        ),
    },
    installTarget: value?.kind === "single" && value.current() ? dialog(value) : null,
    disconnect: () => retire(true),
    instanceChoice,
    setInstanceChoice,
    begin,
  };
}

// A late or unavailable project lookup must not reopen the dialog. The
// original diff can establish an override even when the project is gone.
function useUninstallOverrideHint(preview: InstallPreview | null) {
  const [detail, setDetail] = useState<{ id: string; override: boolean }>();
  const known = useMemo(() => preview && hasOverrideRelationInPreview(preview), [preview]);
  useEffect(() => {
    const projectId = preview?.instance?.projectId;
    if (!preview || !projectId || known) return;
    let cancelled = false;
    void api
      .project(projectId)
      .then(({ requirements }) => {
        if (!cancelled)
          setDetail({
            id: preview.previewId,
            override: Boolean(requirements?.conflicts?.some((item) => item.mode === "override")),
          });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [preview, known]);
  if (!preview) return false;
  return known || (detail?.id === preview.previewId ? detail.override : null);
}
