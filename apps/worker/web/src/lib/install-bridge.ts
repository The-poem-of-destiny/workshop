import type {
  InstallAmbiguousRepairKind,
  InstallAnomalyKind,
  InstallCompletion,
  InstallConfirmOptions,
  InstallDiff,
  InstallDuplicateCollision,
  InstallInstance,
  InstallIntent,
  InstallLocation,
  InstallPreview,
  InstallPreviewAnomaly,
  InstallPreviewNotice,
  InstallPreviewNoticeKind,
  InstallScan,
  InstallTokenSummary,
  InstallUnmanagedGroup,
  InstallWriteOutcome,
  ManualAssociation,
  ManualCandidatePage,
  ManualContentScope,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";

import type {
  MANUAL_ASSOCIATION_PROTOCOL as HostManualProtocol,
  INSTALL_WRITE_PROTOCOL as HostWriteProtocol,
} from "@workshop/contracts/install";
import { parseAuthorTokenEstimate } from "@workshop/domain";
import { DiagnosticError } from "./api-errors";
import { createHostTransport, isTauriHostOrigin, isTrustedHostSource, parseHostOrigin } from "./host-transport";

export { isTauriHostOrigin, isTrustedHostSource, parseHostOrigin };

export const INSTALL_WRITE_PROTOCOL: typeof HostWriteProtocol = "workshop-release-v1";
export const MANUAL_ASSOCIATION_PROTOCOL: typeof HostManualProtocol = "workshop-manual-association-v1";

export class InstallNotStartedError extends DiagnosticError {}

const UNCERTAIN_DEFAULT_MESSAGES: Record<Exclude<InstallWriteOutcome, "content_not_written">, string> = {
  worldbook_written_binding_unconfirmed:
    "世界书已写入，但无法确认是否绑定到原角色卡。请在原角色的「更多 → 链接到世界书」中核对或附加目标书，无需重装。",
  partial_write: "部分内容可能已写入。请先重新扫描，核对实际内容后再操作。",
};

const LEGACY_UNCERTAIN_PREFIXES = [
  "写入中途出错，部分条目可能已修改，请重新扫描检查。",
  "写入中途出错，部分条目可能已修改，请重新扫描检查",
  "写入中途出错，部分条目可能已修改。",
  "写入中途出错，部分条目可能已修改",
  "世界书已写入，但无法确认是否绑定到原角色卡。请在原角色的「更多 → 链接到世界书」中核对或附加目标书，无需重装。",
  "世界书已写入，但无法确认是否绑定到原角色卡。",
  "部分内容可能已写入。请先重新扫描，核对实际内容后再操作。",
];

function extractUncertainDiagnostic(diagnostic?: string | null, legacyMessage?: string | null): string | null {
  const direct = diagnostic?.trim();
  if (direct) return direct;
  let trimmed = legacyMessage?.trim() ?? "";
  if (!trimmed) return null;
  for (const prefix of LEGACY_UNCERTAIN_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      trimmed = trimmed
        .slice(prefix.length)
        .replace(/^[，。：:\s]+/, "")
        .trim();
      break;
    }
  }
  return trimmed || null;
}

export class UncertainInstallError extends DiagnosticError {
  constructor(
    readonly writeOutcome: Exclude<InstallWriteOutcome, "content_not_written">,
    diagnostic?: string | null,
    legacyMessage?: string | null,
  ) {
    super(UNCERTAIN_DEFAULT_MESSAGES[writeOutcome], extractUncertainDiagnostic(diagnostic, legacyMessage));
  }
}

export type { InstallCompletion };
export interface InstallBridge {
  scan(worldbooks?: string[]): Promise<InstallScan>;
  findManual(
    input:
      | { projectId: string; title: string; scope: ManualContentScope }
      | { scanId: string; query?: string; offset?: number },
  ): Promise<ManualCandidatePage>;
  listManual(): Promise<{ associations: ManualAssociation[] }>;
  associateManual(scanId: string, tokens: string[]): Promise<{ association: ManualAssociation }>;
  unlinkManual(id: string): Promise<{ removed: boolean }>;
  convertLegacy(worldbooks: string[]): Promise<{ converted: number; skipped: number }>;
  repairAmbiguous(worldbooks: string[], repairIds: string[]): Promise<{ repaired: number; skipped: number }>;
  preview(intent: InstallIntent): Promise<InstallPreview>;
  confirm(previewId: string, options?: InstallConfirmOptions): Promise<InstallCompletion>;
  cancel(previewId: string): Promise<{ cancelled: boolean }>;
  openExternalUrl(url: string): Promise<{ opened: boolean }>;
  dispose(): void;
}

export type ExternalUrlOpenResult = "opened" | "failed" | "unsupported";

/**
 * Opens an OAuth device-login URL via the host opener when supported, falling back to
 * iframe `window.open` only when no native/Tauri opener applies (`"unsupported"`).
 */
export async function openDeviceLoginUrl(
  url: string,
  openExternalUrl?: (url: string) => Promise<ExternalUrlOpenResult>,
  fallbackOpen: (targetUrl: string, target: string) => unknown = (targetUrl, target) => window.open(targetUrl, target),
): Promise<boolean> {
  if (openExternalUrl) {
    let result: ExternalUrlOpenResult;
    try {
      result = await openExternalUrl(url);
    } catch {
      result = "failed";
    }
    if (result === "opened") return true;
    // Do not fall back to iframe window.open when a native/Tauri host opener failed,
    // which would open a redundant in-app Discord login WebView inside the host.
    if (result === "failed") return false;
  }
  return Boolean(fallbackOpen(url, "_blank"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isInstallAction(value: unknown): value is InstallIntent["action"] {
  return value === "install" || value === "update" || value === "uninstall" || value === "migrate";
}

function isInstallLocation(value: unknown): value is InstallLocation {
  return (
    isRecord(value) &&
    (typeof value.worldbook === "string" || value.worldbook === null) &&
    (typeof value.character === "string" || value.character === null)
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isWorldbookTokenEstimate(value: unknown): value is WorldbookTokenEstimateContract {
  return (
    isRecord(value) &&
    value.schemaVersion === 1 &&
    isNonNegativeInt(value.constantTokens) &&
    isNonNegativeInt(value.conditionalTokens) &&
    isNonNegativeInt(value.disabledTokens) &&
    isNonNegativeInt(value.constantCount) &&
    isNonNegativeInt(value.conditionalCount) &&
    isNonNegativeInt(value.disabledCount) &&
    typeof value.hasEjs === "boolean" &&
    (value.hasDisabledDynamic === undefined || typeof value.hasDisabledDynamic === "boolean") &&
    isNonNegativeInt(value.ejsEntryCount)
  );
}

function isInstallTokenSummary(value: unknown): value is InstallTokenSummary {
  return (
    isRecord(value) &&
    isWorldbookTokenEstimate(value.total) &&
    isWorldbookTokenEstimate(value.installed) &&
    isWorldbookTokenEstimate(value.other)
  );
}

function isTokenEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.entryKey === "string" &&
    value.entryKey.length > 0 &&
    typeof value.enabled === "boolean" &&
    isNonNegativeInt(value.staticTokens) &&
    typeof value.isPureDynamic === "boolean" &&
    typeof value.contentMatches === "boolean" &&
    typeof value.contentHash === "string" &&
    value.contentHash.length > 0
  );
}

function isInstallInstance(value: unknown): value is InstallInstance {
  return (
    isRecord(value) &&
    typeof value.instanceId === "string" &&
    typeof value.projectId === "string" &&
    typeof value.version === "string" &&
    isInstallLocation(value.location) &&
    (value.source === "native" || value.source === "legacy") &&
    (value.state === "clean" || value.state === "localChanged" || value.state === "baselineUnknown") &&
    isNonNegativeInt(value.entryCount) &&
    isNonNegativeInt(value.regexCount) &&
    (value.startCount === undefined || isNonNegativeInt(value.startCount)) &&
    (value.enabledRegexCount === undefined || isNonNegativeInt(value.enabledRegexCount)) &&
    (value.tokenEstimate === undefined || isWorldbookTokenEstimate(value.tokenEstimate)) &&
    (value.worldbookUnchanged === undefined || typeof value.worldbookUnchanged === "boolean") &&
    (value.tokenEntries === undefined ||
      (Array.isArray(value.tokenEntries) &&
        value.tokenEntries.length === value.entryCount &&
        value.tokenEntries.every(isTokenEntry))) &&
    [value.authorTokenEstimate, value.aiTokenEstimate].every(
      (estimate) => estimate === undefined || estimate === null || parseAuthorTokenEstimate(estimate) !== null,
    )
  );
}

const VALID_AMBIGUOUS_REPAIR_KIND_MAP: Record<InstallAmbiguousRepairKind, true> = {
  "rebuild-index": true,
  "remove-book-entry": true,
  "remove-book-group": true,
  "remove-regex": true,
  "recover-record": true,
  "clear-pending": true,
  "prune-records": true,
  "remove-start-pack": true,
  "reset-start-container": true,
};
const VALID_AMBIGUOUS_REPAIR_KINDS = new Set<string>(Object.keys(VALID_AMBIGUOUS_REPAIR_KIND_MAP));

function isAmbiguousRepair(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.kind === "string" &&
    VALID_AMBIGUOUS_REPAIR_KINDS.has(value.kind) &&
    typeof value.label === "string" &&
    typeof value.summary === "string" &&
    (value.warning === undefined || typeof value.warning === "string") &&
    (value.worldbook === undefined || typeof value.worldbook === "string") &&
    (value.character === undefined || typeof value.character === "string") &&
    (value.entryName === undefined || typeof value.entryName === "string") &&
    (value.regexId === undefined || typeof value.regexId === "string") &&
    (value.instanceId === undefined || typeof value.instanceId === "string")
  );
}

function isInstallUnmanagedGroup(value: unknown): value is InstallUnmanagedGroup {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    (value.kind === "worldbook" || value.kind === "regex") &&
    isInstallLocation(value.location) &&
    (typeof value.groupName === "string" || value.groupName === null) &&
    isNonNegativeInt(value.entryCount) &&
    isNonNegativeInt(value.enabledCount) &&
    Array.isArray(value.entryNames) &&
    value.entryNames.every((name) => typeof name === "string") &&
    (value.tokenEstimate === undefined || isWorldbookTokenEstimate(value.tokenEstimate))
  );
}

function isInstallDuplicateCollision(value: unknown): value is InstallDuplicateCollision {
  return (
    isRecord(value) &&
    typeof value.token === "string" &&
    value.token.length > 0 &&
    (value.kind === "worldbook" || value.kind === "regex") &&
    typeof value.location === "string" &&
    value.location.length > 0 &&
    typeof value.entryName === "string" &&
    typeof value.ownerProjectId === "string" &&
    value.ownerProjectId.length > 0 &&
    typeof value.count === "number" &&
    Number.isSafeInteger(value.count) &&
    value.count >= 1
  );
}

export function isInstallScan(value: unknown): value is InstallScan {
  if (!isRecord(value) || !Array.isArray(value.instances) || !value.instances.every(isInstallInstance)) return false;
  if (!isRecord(value.scope) || !Array.isArray(value.scope.worldbooks)) return false;
  if (!value.scope.worldbooks.every((item) => typeof item === "string")) return false;
  if (typeof value.scope.character !== "string" && value.scope.character !== null) return false;
  if (value.scope.regex !== undefined && value.scope.regex !== "current-character-only") return false;
  if (value.scope.otherCharacters !== undefined && value.scope.otherCharacters !== "not-scanned") return false;
  if (value.tokenSummary !== undefined && !isInstallTokenSummary(value.tokenSummary)) return false;
  if (
    value.unmanaged !== undefined &&
    (!Array.isArray(value.unmanaged) || !value.unmanaged.every(isInstallUnmanagedGroup))
  ) {
    return false;
  }
  if (
    !Array.isArray(value.failures) ||
    !value.failures.every((f) => isRecord(f) && typeof f.location === "string" && typeof f.reason === "string")
  ) {
    return false;
  }
  return (
    Array.isArray(value.ambiguous) &&
    value.ambiguous.every(
      (a) =>
        isRecord(a) &&
        typeof a.location === "string" &&
        typeof a.reason === "string" &&
        typeof a.guidance === "string" &&
        (a.projectId === undefined || typeof a.projectId === "string") &&
        (a.targetName === undefined || typeof a.targetName === "string") &&
        (a.repair === undefined || isAmbiguousRepair(a.repair)),
    )
  );
}

const VALID_ANOMALY_KIND_MAP: Record<InstallAnomalyKind, true> = {
  existing_copy: true,
  duplicate_entries: true,
  duplicate_name_overwrite: true,
  legacy_format: true,
  interrupted_record: true,
  corrupted_artifact: true,
  local_modified: true,
  baseline_unknown: true,
  shared_card_component: true,
};
const VALID_ANOMALY_KINDS = new Set<string>(Object.keys(VALID_ANOMALY_KIND_MAP));

const VALID_ANOMALY_SCOPE_MAP: Record<InstallPreviewAnomaly["scope"], true> = {
  worldbook: true,
  regex: true,
  start: true,
  record: true,
};
const VALID_ANOMALY_SCOPES = new Set<string>(Object.keys(VALID_ANOMALY_SCOPE_MAP));

function isInstallPreviewAnomaly(value: unknown): value is InstallPreviewAnomaly {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    VALID_ANOMALY_KINDS.has(value.kind) &&
    typeof value.scope === "string" &&
    VALID_ANOMALY_SCOPES.has(value.scope) &&
    typeof value.summary === "string" &&
    (value.count === undefined || isNonNegativeInt(value.count)) &&
    (value.location === undefined || typeof value.location === "string")
  );
}

const VALID_NOTICE_KIND_MAP: Record<InstallPreviewNoticeKind, true> = {
  unknown_ownership: true,
  host_write_risk: true,
  shared_scope: true,
};
const VALID_NOTICE_KINDS = new Set<string>(Object.keys(VALID_NOTICE_KIND_MAP));

function isInstallPreviewNotice(value: unknown): value is InstallPreviewNotice {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    VALID_NOTICE_KINDS.has(value.kind) &&
    typeof value.message === "string"
  );
}

function isInstallDiff(value: unknown): value is InstallDiff {
  return (
    isRecord(value) &&
    (value.kind === "worldbook" || value.kind === "regex" || value.kind === "start") &&
    typeof value.key === "string" &&
    (typeof value.before === "string" || value.before === null) &&
    (typeof value.after === "string" || value.after === null)
  );
}

function isManualAssociation(value: unknown): value is ManualAssociation {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    typeof value.title === "string" &&
    isRecord(value.scope) &&
    typeof value.scope.name === "string" &&
    (value.scope.kind === "regex" || value.scope.kind === "worldbook") &&
    typeof value.count === "number" &&
    Number.isSafeInteger(value.count) &&
    value.count > 0 &&
    value.count <= 200
  );
}
function isManualPage(value: unknown): value is ManualCandidatePage {
  return (
    isRecord(value) &&
    typeof value.scanId === "string" &&
    Array.isArray(value.candidates) &&
    value.candidates.length <= 40 &&
    value.candidates.every(
      (item) =>
        isRecord(item) &&
        typeof item.token === "string" &&
        typeof item.label === "string" &&
        typeof item.locator === "string" &&
        (item.group === undefined || typeof item.group === "string") &&
        typeof item.suggested === "boolean" &&
        typeof item.selected === "boolean",
    ) &&
    [value.total, value.offset, value.needsReview].every(
      (number) => typeof number === "number" && Number.isSafeInteger(number) && number >= 0,
    ) &&
    Array.isArray(value.selectedTokens) &&
    value.selectedTokens.length <= 200 &&
    value.selectedTokens.every((token) => typeof token === "string") &&
    (value.association === null || isManualAssociation(value.association))
  );
}

function isConflictTargetRef(value: unknown): boolean {
  if (
    !isRecord(value) ||
    typeof value.location !== "string" ||
    !value.location ||
    typeof value.entryName !== "string"
  ) {
    return false;
  }
  if (value.entryKind === "regex") {
    return typeof value.regexId === "string" && value.regexId.length > 0;
  }
  return (
    (value.entryKind === undefined || value.entryKind === "worldbook") &&
    typeof value.uid === "number" &&
    Number.isSafeInteger(value.uid)
  );
}

function isConflictPlanList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.ruleIndex === "number" &&
        Number.isSafeInteger(item.ruleIndex) &&
        item.ruleIndex >= 0 &&
        (item.mode === "conflict" || item.mode === "override") &&
        (item.targetKind === "original-entry" || item.targetKind === "project" || item.targetKind === "external") &&
        (item.entryKind === undefined || item.entryKind === "worldbook" || item.entryKind === "regex") &&
        typeof item.label === "string" &&
        (item.status === "will_disable" ||
          item.status === "already_disabled" ||
          item.status === "unmatched" ||
          item.status === "unsupported") &&
        (item.matches === undefined || (Array.isArray(item.matches) && item.matches.every(isConflictTargetRef))) &&
        (item.reason === undefined || typeof item.reason === "string"),
    )
  );
}

function isConflictCandidateList(value: unknown): boolean {
  return Array.isArray(value) && value.every(isConflictTargetRef);
}

function isConflictReportList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.label === "string" &&
        (item.mode === "conflict" || item.mode === "override") &&
        (item.entryKind === undefined || item.entryKind === "worldbook" || item.entryKind === "regex") &&
        (item.status === "disabled" || item.status === "already_disabled" || item.status === "not_disabled") &&
        (item.location === undefined || typeof item.location === "string") &&
        (item.entryName === undefined || typeof item.entryName === "string") &&
        (item.reason === undefined || typeof item.reason === "string"),
    )
  );
}

function isValidBridgeResult(type: string, result: unknown): boolean {
  switch (type) {
    case "cw:scan":
      return isInstallScan(result);
    case "cw:convert-legacy":
      return isRecord(result) && isNonNegativeInt(result.converted) && isNonNegativeInt(result.skipped);
    case "cw:repair-ambiguous":
      return isRecord(result) && isNonNegativeInt(result.repaired) && isNonNegativeInt(result.skipped);
    case "cw:preview-install":
      return (
        isRecord(result) &&
        typeof result.previewId === "string" &&
        typeof result.instanceId === "string" &&
        isInstallAction(result.action) &&
        (result.instance === null || isInstallInstance(result.instance)) &&
        isInstallLocation(result.target) &&
        (result.bindingCharacter === undefined || typeof result.bindingCharacter === "string") &&
        Array.isArray(result.playerChanges) &&
        result.playerChanges.every(isInstallDiff) &&
        Array.isArray(result.changes) &&
        result.changes.every(isInstallDiff) &&
        (result.anomalies === undefined ||
          (Array.isArray(result.anomalies) && result.anomalies.every(isInstallPreviewAnomaly))) &&
        (result.duplicateCollisions === undefined ||
          (Array.isArray(result.duplicateCollisions) &&
            result.duplicateCollisions.every(isInstallDuplicateCollision))) &&
        (result.notices === undefined ||
          (Array.isArray(result.notices) && result.notices.every(isInstallPreviewNotice))) &&
        (result.warnings === undefined ||
          (Array.isArray(result.warnings) && result.warnings.every((item) => typeof item === "string"))) &&
        (result.conflictPlan === undefined || isConflictPlanList(result.conflictPlan)) &&
        (result.conflictCandidates === undefined || isConflictCandidateList(result.conflictCandidates))
      );
    case "cw:confirm-install":
      return (
        isRecord(result) &&
        typeof result.instanceId === "string" &&
        isInstallAction(result.action) &&
        isInstallScan(result.scan) &&
        (result.conflictReport === undefined || isConflictReportList(result.conflictReport))
      );
    case "cw:manual-find":
      return isManualPage(result);
    case "cw:manual-list":
      return (
        isRecord(result) &&
        Array.isArray(result.associations) &&
        result.associations.length <= 60 &&
        result.associations.every(isManualAssociation)
      );
    case "cw:manual-associate":
      return isRecord(result) && isManualAssociation(result.association);
    case "cw:manual-unlink":
      return isRecord(result) && result.removed === true;
    case "cw:cancel-install":
      return isRecord(result) && typeof result.cancelled === "boolean";
    case "cw:open-external-url":
      return isRecord(result) && typeof result.opened === "boolean";
    default:
      return false;
  }
}

function buildBridgeFailure(requestType: string, data: Record<string, unknown>): Error {
  const rawMessage = typeof data.message === "string" ? data.message : undefined;
  const message = rawMessage ?? "酒馆操作失败";
  const diagnostic = typeof data.diagnostic === "string" ? data.diagnostic.trim() || null : null;
  // Older hosts only send a message; detect the write warning before any generic network translation.
  if (requestType === "cw:confirm-install") {
    if (data.writeOutcome === "worldbook_written_binding_unconfirmed") {
      return new UncertainInstallError(data.writeOutcome, diagnostic, rawMessage);
    }
    if (data.writeOutcome === "partial_write" || message.startsWith("写入中途出错，部分条目可能已修改")) {
      return new UncertainInstallError("partial_write", diagnostic, rawMessage);
    }
    if (data.writeOutcome === "not_started" || data.writeOutcome === "content_not_written") {
      return new InstallNotStartedError(message, diagnostic);
    }
  }
  return diagnostic ? new DiagnosticError(message, diagnostic) : new Error(message);
}

const DEFAULT_READ_TIMEOUT_MS = 30_000;
const DEFAULT_WRITE_TIMEOUT_MS = 90_000;
const WRITE_BRIDGE_TYPES = new Set(["cw:confirm-install", "cw:convert-legacy", "cw:repair-ambiguous"]);

function resolveBridgeTimeoutMs(type: string, explicitTimeoutMs: number | undefined): number {
  if (explicitTimeoutMs !== undefined) return explicitTimeoutMs;
  return WRITE_BRIDGE_TYPES.has(type) ? DEFAULT_WRITE_TIMEOUT_MS : DEFAULT_READ_TIMEOUT_MS;
}

/** One bridge per host connection. The caller supplies the trusted, exact host origin. */
export function createInstallBridge({
  origin,
  getInstallBlock,
  source = window.parent,
  timeoutMs,
}: {
  origin: string;
  getInstallBlock: () => string | null;
  source?: Window;
  timeoutMs?: number;
}): InstallBridge {
  const transport = createHostTransport({
    origin,
    source,
    timeoutMs,
    resolveTimeoutMs: resolveBridgeTimeoutMs,
    validateResult: isValidBridgeResult,
    buildFailure: buildBridgeFailure,
    buildInvalidResultError: (type) =>
      type === "cw:confirm-install"
        ? new UncertainInstallError("partial_write", "酒馆返回的安装确认结果格式无效")
        : new Error("酒馆返回的数据格式无效，请更新工坊脚本后重试。"),
    buildTimeoutError: (type) =>
      type === "cw:confirm-install"
        ? new UncertainInstallError("partial_write", "等待酒馆确认写入结果超时")
        : new Error(
            type === "cw:convert-legacy" || type === "cw:repair-ambiguous"
              ? "等待酒馆写入结果超时；结果未知，请重新扫描并检查世界书，勿立即重复操作。"
              : "等待酒馆响应超时，请重试。",
          ),
    buildDisposeError: (type) =>
      type === "cw:confirm-install"
        ? new UncertainInstallError("partial_write", "安装连接在确认完成前已关闭")
        : new Error("安装连接已关闭"),
    closedErrorMessage: "安装连接已关闭",
    invalidOriginErrorMessage: "安装连接需要明确的酒馆 origin",
  });

  function protectedRequest<T>(type: string, payload: Record<string, unknown>): Promise<T> {
    const blocked = getInstallBlock();
    if (blocked)
      return Promise.reject(type === "cw:confirm-install" ? new InstallNotStartedError(blocked) : new Error(blocked));
    return transport.request<T>(type, { ...payload, installWriteProtocol: INSTALL_WRITE_PROTOCOL });
  }
  function manualRequest<T>(type: string, manual?: unknown) {
    return transport.request<T>(type, { manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL, manual });
  }
  return {
    findManual: (input) => manualRequest<ManualCandidatePage>("cw:manual-find", input),
    listManual: () => manualRequest<{ associations: ManualAssociation[] }>("cw:manual-list"),
    associateManual: (scanId, tokens) =>
      manualRequest<{ association: ManualAssociation }>("cw:manual-associate", { scanId, tokens }),
    unlinkManual: (id) => manualRequest<{ removed: boolean }>("cw:manual-unlink", id),
    scan: (worldbooks) => transport.request<InstallScan>("cw:scan", worldbooks !== undefined ? { worldbooks } : {}),
    convertLegacy: (worldbooks) =>
      protectedRequest<{ converted: number; skipped: number }>("cw:convert-legacy", { worldbooks }),
    repairAmbiguous: (worldbooks, repairIds) =>
      protectedRequest<{ repaired: number; skipped: number }>("cw:repair-ambiguous", { worldbooks, repairIds }),
    preview: (intent) => protectedRequest<InstallPreview>("cw:preview-install", { intent }),
    confirm: (previewId, options) =>
      protectedRequest<InstallCompletion>("cw:confirm-install", {
        previewId,
        ...(options !== undefined ? { conflictOptions: options } : {}),
      }),
    cancel: (previewId) => transport.request<{ cancelled: boolean }>("cw:cancel-install", { previewId }),
    openExternalUrl: (url) => transport.request<{ opened: boolean }>("cw:open-external-url", { url }),
    dispose: () => transport.dispose(),
  };
}
