import type { InstallScan, WorldbookTokenEstimateContract } from "@workshop/contracts";
import { formatUnverifiedClientMessage } from "../../lib/api-client";
import { INSTALL_WRITE_PROTOCOL, isInstallScan } from "../../lib/install-bridge";
import { newId } from "../../lib/newId";
import { WORLDBOOK_MANAGER_PROTOCOL } from "../../lib/worldbook-bridge";
import { sumTokenEstimates } from "./installedStats";
import type { ParsedHostWorldbooks } from "./scanScope";

export interface HostContext {
  connected: boolean;
  characterName?: string | null;
  characterAvatar?: string | null;
  worldbooks?: ParsedHostWorldbooks | null;
  installationScan?: InstallScan | null;
  installWriteProtocol?: string;
  manualAssociationProtocol?: string;
  worldbookManagerProtocol?: string;
  clientVersion?: string;
  clientChannel?: "stable" | "staging" | "compatibility";
  clientBuildToken?: string;
  clientBuiltAt?: string;
  canOpenExternalUrl?: boolean;
  duplicateHost?: boolean;
  installCompatibility?: {
    state: "compatible" | "version_mismatch" | "client_unverified" | "channel_unavailable" | "unverified";
    required?: string;
    publishedAt?: string;
    diagnostic?: string;
  };
  error?: string;
}

const MAX_TRACKED_PROBES = 32;
const CONNECTION_LABELS = {
  disconnected: "未连接",
  connecting: "连接中",
  connected: "已连接",
  error: "连接出错",
} as const;
type ConnectionState = keyof typeof CONNECTION_LABELS;
export const DUPLICATE_HOST_SCRIPT_ERROR =
  "检测到酒馆中同时运行了多个创意工坊客户端脚本，已禁用安装功能。请移除全局或第三方工坊脚本，仅保留角色卡内置版本后重新打开工坊。";
export const UNVERIFIED_CLIENT_SCRIPT_ERROR =
  "未能通过官方客户端脚本校验。请移除全局或第三方工坊脚本，仅保留角色卡内置或官方最新版本后重新打开工坊。";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseWorldbooks(value: unknown): ParsedHostWorldbooks | null {
  if (!isRecord(value)) return null;
  if (typeof value.primary !== "string" && value.primary !== null && value.primary !== undefined) return null;
  if (typeof value.chat !== "string" && value.chat !== null && value.chat !== undefined) return null;
  if (!Array.isArray(value.additional) || !value.additional.every((item) => typeof item === "string")) return null;
  if (!Array.isArray(value.available) || !value.available.every((item) => typeof item === "string")) return null;
  if (
    value.global !== undefined &&
    (!Array.isArray(value.global) || !value.global.every((item) => typeof item === "string"))
  ) {
    return null;
  }
  return {
    primary: typeof value.primary === "string" ? value.primary : null,
    additional: value.additional,
    ...(value.chat !== undefined ? { chat: typeof value.chat === "string" ? value.chat : null } : {}),
    ...(value.global !== undefined ? { global: value.global } : {}),
    available: value.available,
  };
}

function parseCompatibility(value: unknown): HostContext["installCompatibility"] | false {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) return false;
  const { state, required, publishedAt, diagnostic } = value;
  if (
    state !== "compatible" &&
    state !== "version_mismatch" &&
    state !== "client_unverified" &&
    state !== "channel_unavailable" &&
    state !== "unverified"
  ) {
    return false;
  }
  if (required !== undefined && typeof required !== "string") return false;
  if (publishedAt !== undefined && typeof publishedAt !== "string") return false;
  if (diagnostic !== undefined && typeof diagnostic !== "string") return false;
  const trimmedDiagnostic = typeof diagnostic === "string" ? diagnostic.trim().slice(0, 256) : "";
  return {
    state,
    ...(typeof required === "string" ? { required } : {}),
    ...(typeof publishedAt === "string" && publishedAt.trim() ? { publishedAt: publishedAt.trim() } : {}),
    ...(trimmedDiagnostic ? { diagnostic: trimmedDiagnostic } : {}),
  };
}

function parseClientChannel(value: unknown): "stable" | "staging" | "compatibility" | undefined | false {
  if (value === undefined || value === null) return undefined;
  if (value === "stable" || value === "staging" || value === "compatibility") return value;
  return false;
}

function isOptionalString(value: unknown, allowNull = false): boolean {
  return value === undefined || typeof value === "string" || (allowNull && value === null);
}

function parseSharedContextFields(data: Record<string, unknown>) {
  if (
    !isOptionalString(data.characterName, true) ||
    (data.characterAvatar != null && (typeof data.characterAvatar !== "string" || !data.characterAvatar.trim())) ||
    !isOptionalString(data.clientVersion) ||
    !isOptionalString(data.clientBuildToken) ||
    !isOptionalString(data.clientBuiltAt) ||
    !isOptionalString(data.error) ||
    (data.duplicateHost !== undefined && typeof data.duplicateHost !== "boolean")
  ) {
    return null;
  }
  const clientChannel = parseClientChannel(data.clientChannel);
  const installCompatibility = parseCompatibility(data.installCompatibility);
  if (clientChannel === false || installCompatibility === false) return null;
  return {
    characterName: typeof data.characterName === "string" ? data.characterName : null,
    characterAvatar: data.characterAvatar,
    installWriteProtocol: typeof data.installWriteProtocol === "string" ? data.installWriteProtocol : undefined,
    manualAssociationProtocol:
      typeof data.manualAssociationProtocol === "string" ? data.manualAssociationProtocol : undefined,
    worldbookManagerProtocol:
      typeof data.worldbookManagerProtocol === "string" ? data.worldbookManagerProtocol : undefined,
    clientVersion: typeof data.clientVersion === "string" ? data.clientVersion : undefined,
    clientChannel,
    clientBuildToken: typeof data.clientBuildToken === "string" ? data.clientBuildToken.trim() : undefined,
    clientBuiltAt:
      typeof data.clientBuiltAt === "string" && data.clientBuiltAt.trim() ? data.clientBuiltAt.trim() : undefined,
    canOpenExternalUrl: typeof data.canOpenExternalUrl === "boolean" ? data.canOpenExternalUrl : undefined,
    duplicateHost: data.duplicateHost === true,
    installCompatibility,
    error: typeof data.error === "string" && data.error.trim() ? data.error : undefined,
  };
}

function parseHostContext(data: Record<string, unknown>): HostContext | null {
  if (typeof data.connected !== "boolean") return null;
  const shared = parseSharedContextFields(data);
  if (!shared) return null;

  if (!data.connected) {
    const hasBooks = data.worldbooks !== undefined && data.worldbooks !== null;
    const worldbooks = hasBooks ? parseWorldbooks(data.worldbooks) : null;
    if (hasBooks && !worldbooks) return null;
    const hasScan = data.installationScan !== undefined && data.installationScan !== null;
    if (hasScan && !isInstallScan(data.installationScan)) return null;
    return {
      connected: false,
      ...shared,
      worldbooks,
      installationScan: isInstallScan(data.installationScan) ? data.installationScan : null,
    };
  }

  const worldbooks = parseWorldbooks(data.worldbooks);
  const hasScan = data.installationScan !== undefined && data.installationScan !== null;
  if (!worldbooks || (hasScan && !isInstallScan(data.installationScan))) return null;
  return {
    connected: true,
    ...shared,
    worldbooks,
    installationScan: isInstallScan(data.installationScan) ? data.installationScan : null,
    clientVersion: shared.clientVersion ?? "",
    clientBuildToken: shared.clientBuildToken ?? "",
  };
}

export interface HostContextTracker {
  issueProbe(requestId?: string): string;
  receiveContext(data: Record<string, unknown>): HostContext | null;
}

export function createHostContextTracker(): HostContextTracker {
  const probes = new Map<string, number>();
  let lockedError: string | null = null;

  function lock(message: string): HostContext {
    lockedError = message;
    return { connected: false, duplicateHost: true, error: message };
  }

  return {
    issueProbe(requestId = newId()): string {
      if (probes.size >= MAX_TRACKED_PROBES) {
        const oldest = probes.keys().next().value;
        if (oldest !== undefined) probes.delete(oldest);
      }
      probes.set(requestId, 0);
      return requestId;
    },
    receiveContext(data: Record<string, unknown>): HostContext | null {
      if (lockedError) {
        return { connected: false, duplicateHost: true, error: lockedError };
      }
      const requestId = typeof data.requestId === "string" ? data.requestId.trim() : "";
      // Late replies for an evicted probe must neither authorize nor lock a live connection.
      if (!requestId || !probes.has(requestId)) return null;
      if (data.duplicateHost === true) {
        const message =
          typeof data.error === "string" && data.error.trim() ? data.error.trim() : DUPLICATE_HOST_SCRIPT_ERROR;
        return lock(message);
      }
      const previousReplies = probes.get(requestId) ?? 0;
      probes.set(requestId, previousReplies + 1);
      if (previousReplies >= 1) {
        return lock(DUPLICATE_HOST_SCRIPT_ERROR);
      }
      return parseHostContext(data);
    },
  };
}

export function isWorldbookManagerSupported(context: HostContext | null | undefined): boolean {
  return Boolean(context?.connected && context.worldbookManagerProtocol === WORLDBOOK_MANAGER_PROTOCOL);
}

export function installBlockReason(context: HostContext | null, embedded: boolean): string | null {
  if (context === null && embedded) return "正在连接 SillyTavern，等待验证安装权限。";
  if (context?.error) {
    return /[\u4e00-\u9fff]/.test(context.error) ? context.error : "无法连接 SillyTavern。请从酒馆内重新打开工坊。";
  }
  if (!context?.connected) return "安装请从 SillyTavern 内的「命定创意工坊」按钮打开。";

  const compatibility = context.installCompatibility;
  switch (compatibility?.state) {
    case "compatible":
      if (!context.clientVersion || !context.clientChannel || !context.clientBuildToken) {
        return `${UNVERIFIED_CLIENT_SCRIPT_ERROR}仍可浏览和扫描。`;
      }
      if (context.installWriteProtocol !== INSTALL_WRITE_PROTOCOL)
        return "当前脚本与网页的写入协议不匹配。请更新脚本并重新打开工坊。仍可浏览和扫描。";
      return null;
    case "client_unverified":
      return formatUnverifiedClientMessage({
        publishedAt: compatibility.publishedAt,
        clientBuiltAt: context.clientBuiltAt,
        includeBrowseHint: true,
      });
    case "version_mismatch": {
      const required = typeof compatibility.required === "string" ? compatibility.required : "";
      return `当前工坊脚本版本不兼容。请${required ? `更新到 ${required} 版` : "更新工坊脚本"}后重新打开工坊。仍可浏览和扫描。`;
    }
    case "channel_unavailable":
      return "当前工坊脚本的发布频道不可用。请联系工坊维护者确认频道后重新打开工坊。仍可浏览和扫描。";
    default: {
      const diagnostic = compatibility?.diagnostic;
      const httpMatch = diagnostic ? /^HTTP (\d{3})\b/.exec(diagnostic) : null;
      const httpStatus = httpMatch ? Number(httpMatch[1]) : null;
      const requestIdMatch = diagnostic ? /\s·\s([^\s]+)$/.exec(diagnostic) : null;
      const requestIdSuffix = requestIdMatch ? `（错误编号：${requestIdMatch[1]}）` : "";
      if (httpStatus !== null && httpStatus >= 500) {
        const reason =
          httpStatus === 502 || httpStatus === 503 || httpStatus === 504
            ? "工坊服务暂时繁忙或正在恢复，暂无法验证脚本安装权限，请稍后重试。"
            : "工坊服务器处理校验请求时出错，暂无法验证脚本安装权限，请稍后重试。";
        return `${reason}${requestIdSuffix}仍可浏览和扫描。`;
      }
      return "未能验证工坊脚本是否支持安装。请检查网络，确认使用最新工坊脚本后重新打开工坊。仍可浏览和扫描。";
    }
  }
}

export function hostConnectionStatus(context: HostContext | null, embedded: boolean) {
  const connectionStatus: ConnectionState =
    context === null
      ? embedded
        ? "connecting"
        : "disconnected"
      : context.error
        ? "error"
        : context.connected
          ? "connected"
          : "disconnected";
  const installBlock = installBlockReason(context, embedded);
  const connectionLabel =
    connectionStatus === "connected" && installBlock ? "已连接 · 安装受限" : CONNECTION_LABELS[connectionStatus];
  const connectionTitle =
    connectionStatus === "connected"
      ? `SillyTavern 已连接 · 当前角色卡：${context?.characterName ?? "未选择"}${installBlock ? ` · ${installBlock}` : ""}`
      : connectionStatus === "connecting"
        ? "正在连接 SillyTavern…"
        : connectionStatus === "error"
          ? `SillyTavern 连接出错：${context?.error ?? "未知原因"}`
          : "请从 SillyTavern 内打开工坊以导入项目";
  return { connectionStatus, connectionLabel, connectionTitle, installBlock };
}

export function mergeInstallationScan(previous: InstallScan | null | undefined, next: InstallScan): InstallScan {
  if (!previous) return next;
  const scannedBooks = new Set(next.scope.worldbooks);
  const sameCharacter = previous.scope.character === next.scope.character;

  const keptInstances = previous.instances.filter((instance) => {
    const book = instance.location.worldbook;
    if (book === null) return false;
    if (scannedBooks.has(book)) return false;
    if (!sameCharacter && instance.location.character !== null) return false;
    return true;
  });
  const keptIds = new Set(keptInstances.map((instance) => instance.instanceId));
  const nextInstances = next.instances.filter((instance) => {
    const book = instance.location.worldbook;
    if (book === null || scannedBooks.has(book)) return true;
    return !keptIds.has(instance.instanceId);
  });

  const isInNextScope = (location: string): boolean => {
    if (location.startsWith("角色:")) return true;
    if (scannedBooks.has(location)) return true;
    for (const book of scannedBooks) {
      if (location.startsWith(`${book} / `)) return true;
    }
    return false;
  };

  const mergedInstances = [...keptInstances, ...nextInstances];
  const mergedWorldbooks = [...new Set([...previous.scope.worldbooks, ...next.scope.worldbooks])].sort();
  const previousBooks = new Set(previous.scope.worldbooks);
  let tokenSummary: InstallScan["tokenSummary"];
  if (next.tokenSummary && mergedWorldbooks.every((book) => scannedBooks.has(book))) {
    tokenSummary = next.tokenSummary;
  } else if (previous.tokenSummary) {
    const installed = sumTokenEstimates(
      mergedInstances
        .map((instance) => instance.tokenEstimate)
        .filter((estimate): estimate is WorldbookTokenEstimateContract => Boolean(estimate)),
    );
    const other =
      next.tokenSummary && next.scope.worldbooks.every((book) => !previousBooks.has(book))
        ? sumTokenEstimates([previous.tokenSummary.other, next.tokenSummary.other])
        : previous.tokenSummary.other;
    tokenSummary = {
      total: sumTokenEstimates([installed, other]),
      installed,
      other,
    };
  }

  const hasUnmanaged = previous.unmanaged !== undefined || next.unmanaged !== undefined;
  const mergedUnmanaged = hasUnmanaged
    ? [
        ...(previous.unmanaged ?? []).filter((group) => {
          if (group.kind === "regex") {
            return next.unmanaged === undefined && sameCharacter;
          }
          const book = group.location.worldbook;
          return book !== null && !scannedBooks.has(book);
        }),
        ...(next.unmanaged ?? []),
      ]
    : undefined;

  return {
    instances: mergedInstances,
    scope: {
      worldbooks: mergedWorldbooks,
      character: next.scope.character,
      regex: next.scope.regex,
      otherCharacters: next.scope.otherCharacters,
    },
    failures: [...previous.failures.filter((item) => !isInNextScope(item.location)), ...next.failures],
    ambiguous: [...previous.ambiguous.filter((item) => !isInNextScope(item.location)), ...next.ambiguous],
    ...(mergedUnmanaged !== undefined ? { unmanaged: mergedUnmanaged } : {}),
    ...(tokenSummary ? { tokenSummary } : {}),
  };
}
