import type { InstallScan } from "@workshop/contracts";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, formatUserErrorDetail, type MeResponse } from "../../api";
import type { ToastInput } from "../../components/ui/toast";
import {
  createInstallBridge,
  type InstallBridge,
  type InstallCompletion,
  parseHostOrigin,
} from "../../lib/install-bridge";
import { reportWebDiagnostic } from "../../lib/web-diagnostics";
import { createWorldbookBridge, type WorldbookBridge } from "../../lib/worldbook-bridge";
import {
  createHostContextTracker,
  type HostContext,
  hostConnectionStatus,
  installBlockReason,
  isWorldbookManagerSupported,
  mergeInstallationScan,
} from "./hostConnectionStatus";
import { createInstallationStateLookup } from "./projectInstallState";
import { resolveEffectiveWorldbooks } from "./scanScope";
import { useHostMessages } from "./useHostMessages";
import { useHostMutations } from "./useHostMutations";

export type { HostContext } from "./hostConnectionStatus";

export type LegacyConversionReceipt = {
  converted: number;
  skipped: number;
  scope: Pick<InstallScan["scope"], "worldbooks" | "character">;
};

export type AmbiguousRepairReceipt = {
  repaired: number;
  skipped: number;
  scope: Pick<InstallScan["scope"], "worldbooks" | "character">;
};

const MISSING_HOST_ORIGIN_ERROR = "未能识别 SillyTavern 酒馆来源，请更新工坊脚本或检查反向代理 Referrer-Policy 设置。";
const HANDSHAKE_TIMEOUT_ERROR = "连接 SillyTavern 超时，请确认酒馆内的工坊脚本正在运行，并从酒馆重新打开工坊。";
const HOST_ORIGIN_STORAGE_KEY = "cw_embed_host_origin";

type Feedback = {
  setError: (message: string | null, detail?: string | null) => void;
  pushToast: (input: ToastInput) => void;
  dismissToastByKey: (dedupeKey: string) => void;
};

function readStoredHostOrigin(): string | null {
  try {
    return parseHostOrigin(sessionStorage.getItem(HOST_ORIGIN_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredHostOrigin(origin: string): void {
  try {
    sessionStorage.setItem(HOST_ORIGIN_STORAGE_KEY, origin);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function resolveHostOrigin(): string | null {
  const fromQuery = parseHostOrigin(new URLSearchParams(location.search).get("hostOrigin"));
  if (fromQuery) {
    writeStoredHostOrigin(fromQuery);
    return fromQuery;
  }
  const fromReferrer = parseHostOrigin(document.referrer);
  const fromStorage = readStoredHostOrigin();
  if (fromReferrer && (fromReferrer !== location.origin || !fromStorage)) {
    writeStoredHostOrigin(fromReferrer);
    return fromReferrer;
  }
  return fromStorage ?? fromReferrer;
}

function extractClientAuth(current: HostContext | null) {
  if (!current?.connected || !current.clientVersion || !current.clientChannel || !current.clientBuildToken) {
    return null;
  }
  return {
    version: current.clientVersion,
    channel: current.clientChannel,
    buildToken: current.clientBuildToken,
  };
}

function markContextUnverified(previous: HostContext | null): HostContext | null {
  if (!previous?.connected || previous.installCompatibility?.state === "unverified") return previous;
  return { ...previous, installCompatibility: { state: "unverified" } };
}

function mergeHostContext(previous: HostContext | null, next: HostContext): HostContext {
  if (
    next.connected &&
    next.installationScan === null &&
    previous?.connected &&
    previous.installationScan &&
    (next.characterAvatar === undefined
      ? previous.characterName === next.characterName
      : previous.installationScan.scope.character === next.characterAvatar)
  ) {
    return { ...next, installationScan: previous.installationScan };
  }
  return next;
}

function applyScan(context: HostContext | null, scan: InstallScan | null, previous?: InstallScan): HostContext | null {
  if (!context || (previous && context.installationScan !== previous)) return context;
  const sameCharacter = !previous || previous.scope.character === scan?.scope.character;
  return { ...context, installationScan: sameCharacter ? scan : null };
}

function useHostBridges(hostOrigin: string | null, getInstallBlock: () => string | null) {
  const [bridge, setBridge] = useState<InstallBridge | null>(null);
  const [worldbookBridge, setWorldbookBridge] = useState<WorldbookBridge | null>(null);
  useEffect(() => {
    if (!hostOrigin || window.parent === window) return;
    const connection = createInstallBridge({ origin: hostOrigin, source: window.parent, getInstallBlock });
    setBridge(connection);
    return () => {
      connection.dispose();
      setBridge(null);
    };
  }, [getInstallBlock, hostOrigin]);
  useEffect(() => {
    if (!hostOrigin || window.parent === window) return;
    const wbConnection = createWorldbookBridge({ origin: hostOrigin, source: window.parent });
    setWorldbookBridge(wbConnection);
    return () => {
      wbConnection.dispose();
      setWorldbookBridge(null);
    };
  }, [hostOrigin]);
  return { bridge, worldbookBridge };
}

function useInstallationScan({
  bridge,
  context,
  setContext,
  onManualStart,
  setError,
}: {
  bridge: InstallBridge | null;
  context: HostContext | null;
  setContext: Dispatch<SetStateAction<HostContext | null>>;
  onManualStart: () => void;
  setError: Feedback["setError"];
}) {
  const [scanning, setScanning] = useState(false);
  const scanRevision = useRef(0);
  const active = useRef<{ repeat: boolean } | null>(null);
  const invalidateScan = useCallback(() => {
    active.current = null;
    setScanning(false);
    scanRevision.current += 1;
  }, []);
  async function scanInstalls(worldbooks?: string[], automatic = false, previousScan?: InstallScan): Promise<void> {
    if (!bridge || active.current) return;
    const request = { repeat: false };
    active.current = request;
    const started = context;
    const revision = ++scanRevision.current;
    setScanning(true);
    if (!automatic) {
      onManualStart();
    }
    try {
      const scan = await bridge.scan(worldbooks);
      if (request.repeat) return;
      setContext((previous) =>
        previous?.connected &&
        revision === scanRevision.current &&
        previous.characterAvatar === started?.characterAvatar &&
        previous.characterName === started?.characterName &&
        (!automatic ||
          (!previous.installationScan &&
            JSON.stringify(resolveEffectiveWorldbooks(previous.worldbooks)) === JSON.stringify(worldbooks)))
          ? applyScan(previous, scan, previousScan)
          : previous,
      );
    } catch (reason) {
      if (request.repeat || revision !== scanRevision.current) return;
      if (previousScan) setContext((previous) => applyScan(previous, null, previousScan));
      if (!automatic) {
        const formatted = formatUserErrorDetail(reason);
        setError(`扫描失败：${formatted.message}`, formatted.detail);
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        if (request.repeat) void scanInstalls(worldbooks, automatic, previousScan);
        else setScanning(false);
      }
    }
  }
  function refreshAfterSave(scan?: InstallScan | null) {
    // A save during a scan needs one fresh read of the same scope, including an explicit empty selection.
    if (active.current) active.current.repeat = true;
    else if (scan) void scanInstalls(scan.scope.worldbooks, false, scan);
  }
  function rescanInstalls(worldbooks?: string[]): Promise<void> {
    return scanInstalls(worldbooks);
  }
  const scanOnConnect = useEffectEvent(() => {
    const current = context;
    if (current?.connected && current.worldbooks && !current.installationScan) {
      void scanInstalls(resolveEffectiveWorldbooks(current.worldbooks), true);
    }
  });
  useEffect(() => {
    if (bridge && context?.connected) scanOnConnect();
  }, [bridge, context?.connected]);
  return { scanning, rescanInstalls, invalidateScan, refreshAfterSave };
}

type HostConnectionOptions = Feedback & {
  hasUnsavedChanges: () => boolean;
  embedded: boolean;
  me: MeResponse["user"] | null;
  login: () => void;
};
export function useHostConnection({
  embedded,
  me,
  login,
  setError,
  pushToast,
  dismissToastByKey,
  hasUnsavedChanges,
}: HostConnectionOptions) {
  const [hostOrigin] = useState(resolveHostOrigin);
  const [tracker] = useState(createHostContextTracker);
  const [context, setContext] = useState<HostContext | null>(() =>
    embedded && (window.parent === window || !hostOrigin)
      ? { connected: false, error: MISSING_HOST_ORIGIN_ERROR }
      : null,
  );
  const latestHostContext = useRef<HostContext | null>(context);
  latestHostContext.current = context;
  const getInstallBlock = useCallback(() => installBlockReason(latestHostContext.current, embedded), [embedded]);
  const getClientAuth = useCallback(() => extractClientAuth(latestHostContext.current), []);
  const [converting, setConverting] = useState(false);
  const [conversionReceipt, setConversionReceipt] = useState<LegacyConversionReceipt | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [repairReceipt, setRepairReceipt] = useState<AmbiguousRepairReceipt | null>(null);
  const { bridge, worldbookBridge } = useHostBridges(hostOrigin, getInstallBlock);
  const { scanning, rescanInstalls, invalidateScan, refreshAfterSave } = useInstallationScan({
    bridge,
    context,
    setContext,
    onManualStart: () => {
      setConversionReceipt(null);
      setRepairReceipt(null);
      setError(null);
    },
    setError,
  });
  const postToHost = useCallback(
    (payload: Record<string, unknown>): void => {
      if (window.parent === window || !hostOrigin) return;
      try {
        window.parent.postMessage(payload, hostOrigin);
      } catch (reason) {
        console.error("[命定创意工坊] 发送宿主消息失败", reason);
        reportWebDiagnostic("error", reason);
      }
    },
    [hostOrigin],
  );
  const requestHostContext = useCallback(
    (type: "cw:ready" | "cw:request-context" = "cw:request-context"): void => {
      if (window.parent === window || !hostOrigin) return;
      const requestId = tracker.issueProbe();
      postToHost({ type, requestId });
    },
    [hostOrigin, postToHost, tracker],
  );
  const markHostMutated = useCallback((): void => {
    invalidateScan();
    requestHostContext("cw:request-context");
  }, [invalidateScan, requestHostContext]);
  const invalidateCompatibility = useCallback((): void => {
    latestHostContext.current = markContextUnverified(latestHostContext.current);
    setContext(markContextUnverified);
    postToHost({ type: "cw:invalidate-compatibility" });
    requestHostContext("cw:request-context");
  }, [postToHost, requestHostContext]);
  function prepareInstallInspection(): void {
    invalidateScan();
    setConversionReceipt(null);
    setRepairReceipt(null);
    // The previous scan predates a possible write. Reopen scope selection and refresh
    // available (possibly new) books without changing the saved selection or starting a scan.
    setContext((previous) => (previous ? { ...previous, installationScan: null } : previous));
    requestHostContext();
  }
  function updateInstallationScan(result: InstallCompletion): void {
    invalidateScan();
    setContext((previous) =>
      previous
        ? { ...previous, installationScan: mergeInstallationScan(previous.installationScan, result.scan) }
        : previous,
    );
  }
  const mutations = useHostMutations({
    instances: context?.installationScan?.instances,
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
    onCompleted: updateInstallationScan,
  });
  function convertLegacy(worldbooks: string[]): Promise<void> {
    return writeAndRescan(worldbooks, "转换", "旧格式转换", setConverting, setConversionReceipt, (host) =>
      host.convertLegacy(worldbooks),
    );
  }
  async function repairAmbiguous(worldbooks: string[], repairIds: string[]): Promise<void> {
    if (repairIds.length === 0) return;
    const recordOnly =
      repairIds.length === 1 &&
      context?.installationScan?.ambiguous.some(
        (item) => item.repair?.kind === "recover-record" && item.repair.id === repairIds[0],
      );
    await writeAndRescan(
      worldbooks,
      "修复",
      "异常项修复",
      setRepairing,
      setRepairReceipt,
      (host) => host.repairAmbiguous(worldbooks, repairIds),
      recordOnly,
    );
  }
  async function writeAndRescan<T>(
    worldbooks: string[],
    label: string,
    failureLabel: string,
    setBusy: (busy: boolean) => void,
    setReceipt: (receipt: (T & { scope: LegacyConversionReceipt["scope"] }) | null) => void,
    write: (host: InstallBridge) => Promise<T>,
    recordOnly = false,
  ): Promise<void> {
    if (!bridge || converting || repairing || scanning) return;
    const blocked = getInstallBlock();
    if (blocked) {
      setError(blocked);
      return;
    }
    setBusy(true);
    setReceipt(null);
    setError(null);
    dismissToastByKey("host-install-completion");
    const rescanBooks = context?.installationScan?.scope.worldbooks ?? worldbooks;
    const scope = { worldbooks: rescanBooks, character: context?.installationScan?.scope.character ?? null };
    let writeError: { message: string; detail: string | null } | null = null;
    try {
      setReceipt({ ...(await write(bridge)), scope });
    } catch (reason) {
      const formatted = formatUserErrorDetail(reason);
      const primary = recordOnly
        ? `请重新扫描确认安装记录。恢复操作不改动作品内容。${formatted.message}`
        : /^(?:转换中途出错|修复中途出错)/.test(formatted.message)
          ? formatted.message
          : `${failureLabel}失败，可能已有部分写入；请检查世界书和重新扫描结果：${formatted.message}`;
      writeError = { message: primary, detail: formatted.detail };
      setError(primary, formatted.detail);
    } finally {
      try {
        const scan = await bridge.scan(rescanBooks);
        setContext((previous) => (previous ? { ...previous, installationScan: scan } : previous));
      } catch (reason) {
        const rescanError = formatUserErrorDetail(reason);
        const prefix = writeError ? `${writeError.message.replace(/[。；]+$/, "")}；` : "";
        const combinedDetail = [writeError?.detail, rescanError.detail].filter(Boolean).join("\n") || null;
        setError(`${prefix}${label}后重新扫描失败，请手动重新扫描并检查世界书：${rescanError.message}`, combinedDetail);
      }
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!embedded) return;
    if (window.parent === window || !hostOrigin) {
      const missing: HostContext = { connected: false, error: MISSING_HOST_ORIGIN_ERROR };
      latestHostContext.current = missing;
      setContext((current) => current ?? missing);
      return;
    }
    if (context !== null) return;
    const timer = window.setTimeout(() => {
      setContext((current) => {
        if (current !== null) return current;
        const timedOut: HostContext = { connected: false, error: HANDSHAKE_TIMEOUT_ERROR };
        latestHostContext.current = timedOut;
        return timedOut;
      });
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [embedded, hostOrigin, context]);
  useHostMessages({
    hasUnsavedChanges,
    postToHost,
    requestHostContext,
    receiveHostContext: (data) => tracker.receiveContext(data),
    embedded,
    hostOrigin,
    hasContext: context !== null,
    onContext: (next) => {
      setContext((previous) => {
        const merged = mergeHostContext(previous, next);
        latestHostContext.current = merged;
        return merged;
      });
      if (!next.connected) {
        mutations.setInstallTarget(null);
        mutations.setInstanceChoice(null);
        if (next.duplicateHost && next.error) setError(next.error);
      }
    },
  });
  const unverifiedChannel =
    context?.connected &&
    context.installCompatibility?.state === "client_unverified" &&
    !context.installCompatibility.publishedAt
      ? (context.clientChannel ?? "stable")
      : null;
  useEffect(() => {
    if (!unverifiedChannel) return;
    const controller = new AbortController();
    void api
      .clientVersion(unverifiedChannel, controller.signal)
      .then((info) => {
        const publishedAt = typeof info.publishedAt === "string" ? info.publishedAt.trim() : "";
        if (!publishedAt || controller.signal.aborted) return;
        setContext((previous) => {
          if (
            !previous?.connected ||
            (previous.clientChannel ?? "stable") !== unverifiedChannel ||
            previous.installCompatibility?.state !== "client_unverified" ||
            previous.installCompatibility.publishedAt
          ) {
            return previous;
          }
          const updated: HostContext = {
            ...previous,
            installCompatibility: { ...previous.installCompatibility, publishedAt },
          };
          latestHostContext.current = updated;
          return updated;
        });
      })
      .catch(() => {
        // Keep the generic refresh guidance when version lookup fails.
      });
    return () => controller.abort();
  }, [unverifiedChannel]);
  const scan = context?.installationScan;
  const installationState = useMemo(() => createInstallationStateLookup(scan), [scan]);
  // Older hosts may report a chat speaker even though the scan explicitly found no character.
  const displayContext = useMemo(
    () =>
      context?.installationScan?.scope.character === null && context.characterName
        ? { ...context, characterName: null }
        : context,
    [context],
  );
  const { connectionStatus, connectionLabel, connectionTitle, installBlock } = hostConnectionStatus(
    displayContext,
    embedded,
  );
  const worldbookManagerSupported = isWorldbookManagerSupported(displayContext);
  return {
    installationState,
    hostOrigin,
    context: displayContext,
    connectionStatus,
    connectionLabel,
    connectionTitle,
    installBlock,
    postToHost,
    prepareInstallInspection,
    bridge,
    worldbookBridge,
    worldbookManagerSupported,
    markHostMutated,
    refreshManagedInstalls() {
      requestHostContext();
      refreshAfterSave(latestHostContext.current?.installationScan);
    },
    scanning,
    converting,
    conversionReceipt,
    convertLegacy,
    repairing,
    repairReceipt,
    repairAmbiguous,
    rescanInstalls,
    ...mutations,
  };
}
