import type {
  InstallAmbiguousRepair,
  InstallAmbiguousRepairKind,
  InstallAnomalyKind,
  InstallCompletion,
  InstallConfirmOptions,
  InstallConflictTargetRef,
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
import {
  createHostTransport,
  type HostMethod,
  isTauriHostOrigin,
  isTrustedHostSource,
  parseHostOrigin,
} from "./host-transport";
import { bool, list, maybeText, member, nullable, nullableText, optional, shape, strings, text } from "./host-values";
import { isNonNegativeInt, isRecord } from "./isRecord";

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

const isInstallAction = member<InstallIntent["action"]>({
  install: true,
  update: true,
  uninstall: true,
  migrate: true,
});
const isInstallLocation = shape<InstallLocation>({ worldbook: nullableText, character: nullableText });
const isWorldbookTokenEstimate = shape<WorldbookTokenEstimateContract>({
  schemaVersion: (value): value is 1 => value === 1,
  constantTokens: isNonNegativeInt,
  conditionalTokens: isNonNegativeInt,
  disabledTokens: isNonNegativeInt,
  constantCount: isNonNegativeInt,
  conditionalCount: isNonNegativeInt,
  disabledCount: isNonNegativeInt,
  hasEjs: bool,
  ejsEntryCount: isNonNegativeInt,
});
const isInstallTokenSummary = shape<InstallTokenSummary>({
  total: isWorldbookTokenEstimate,
  installed: isWorldbookTokenEstimate,
  other: isWorldbookTokenEstimate,
});

// Older scripts omit startCount and both scan scope markers, including in nested snapshots.
type WireInstance = Omit<InstallInstance, "startCount"> & { startCount?: number };
type WireScan = Omit<InstallScan, "instances" | "scope"> & {
  instances: WireInstance[];
  scope: Omit<InstallScan["scope"], "regex" | "otherCharacters"> &
    Partial<Pick<InstallScan["scope"], "regex" | "otherCharacters">>;
};
const isWireInstance = shape<WireInstance>({
  instanceId: text,
  projectId: text,
  version: text,
  location: isInstallLocation,
  source: member({ native: true, legacy: true }),
  state: member({ clean: true, localChanged: true, baselineUnknown: true }),
  entryCount: isNonNegativeInt,
  regexCount: isNonNegativeInt,
  startCount: optional(isNonNegativeInt),
  enabledRegexCount: optional(isNonNegativeInt),
  tokenEstimate: optional(isWorldbookTokenEstimate),
  authorTokenEstimate: optional(
    nullable(
      (value): value is NonNullable<InstallInstance["authorTokenEstimate"]> => parseAuthorTokenEstimate(value) !== null,
    ),
  ),
});
const isAmbiguousRepair = shape<InstallAmbiguousRepair>({
  id: text,
  kind: member<InstallAmbiguousRepairKind>({
    "rebuild-index": true,
    "remove-book-entry": true,
    "remove-book-group": true,
    "remove-regex": true,
    "recover-record": true,
    "clear-pending": true,
    "prune-records": true,
    "remove-start-pack": true,
    "reset-start-container": true,
  }),
  label: text,
  summary: text,
  warning: maybeText,
  worldbook: maybeText,
  character: maybeText,
  entryName: maybeText,
  regexId: maybeText,
  instanceId: maybeText,
});
const nonempty = (value: unknown): value is string => text(value) && value.length > 0;
const contentKind = member<ManualContentScope["kind"]>({ worldbook: true, regex: true });
const isInstallUnmanagedGroup = shape<InstallUnmanagedGroup>({
  id: nonempty,
  kind: contentKind,
  location: isInstallLocation,
  groupName: nullableText,
  entryCount: isNonNegativeInt,
  enabledCount: isNonNegativeInt,
  entryNames: strings,
  tokenEstimate: optional(isWorldbookTokenEstimate),
});
const isInstallDuplicateCollision = shape<InstallDuplicateCollision>({
  token: nonempty,
  kind: contentKind,
  location: nonempty,
  entryName: text,
  ownerProjectId: nonempty,
  count: (value): value is number => isNonNegativeInt(value) && value >= 1,
});
const isWireScan = shape<WireScan>({
  instances: list(isWireInstance),
  scope: shape({
    worldbooks: strings,
    character: nullableText,
    regex: optional(member({ "current-character-only": true })),
    otherCharacters: optional(member({ "not-scanned": true })),
  }),
  tokenSummary: optional(isInstallTokenSummary),
  unmanaged: optional(list(isInstallUnmanagedGroup)),
  failures: list(shape({ location: text, reason: text })),
  ambiguous: list(
    shape({
      location: text,
      reason: text,
      guidance: text,
      projectId: maybeText,
      targetName: maybeText,
      repair: optional(isAmbiguousRepair),
    }),
  ),
});
export function isInstallScan(value: unknown): value is InstallScan {
  return isWireScan(value);
}

const isInstallPreviewAnomaly = shape<InstallPreviewAnomaly>({
  kind: member<InstallAnomalyKind>({
    existing_copy: true,
    duplicate_entries: true,
    duplicate_name_overwrite: true,
    legacy_format: true,
    interrupted_record: true,
    corrupted_artifact: true,
    local_modified: true,
    baseline_unknown: true,
    shared_card_component: true,
  }),
  scope: member({ worldbook: true, regex: true, start: true, record: true }),
  summary: text,
  count: optional(isNonNegativeInt),
  location: maybeText,
});
const isInstallPreviewNotice = shape<InstallPreviewNotice>({
  kind: member<InstallPreviewNoticeKind>({ unknown_ownership: true, host_write_risk: true, shared_scope: true }),
  message: text,
});
const diffs = list(
  shape<InstallDiff>({
    kind: member({ worldbook: true, regex: true, start: true }),
    key: text,
    before: nullableText,
    after: nullableText,
  }),
);

const isManualAssociation = shape<ManualAssociation>({
  id: text,
  projectId: text,
  title: text,
  scope: shape({ name: text, kind: contentKind }),
  count: (value): value is number => isNonNegativeInt(value) && value > 0 && value <= 200,
});
const isManualPage = shape<ManualCandidatePage>({
  scanId: text,
  candidates: list(
    shape({ token: text, label: text, locator: text, group: maybeText, suggested: bool, selected: bool }),
    40,
  ),
  total: isNonNegativeInt,
  offset: isNonNegativeInt,
  needsReview: isNonNegativeInt,
  selectedTokens: list(text, 200),
  association: nullable(isManualAssociation),
});

function isConflictTargetRef(value: unknown): value is InstallConflictTargetRef {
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

const conflictMode = member({ conflict: true, override: true });
const conflictTargets = list(isConflictTargetRef);
const isWirePreview = shape<Omit<InstallPreview, "instance"> & { instance: WireInstance | null }>({
  previewId: text,
  instanceId: text,
  action: isInstallAction,
  instance: nullable(isWireInstance),
  target: isInstallLocation,
  bindingCharacter: maybeText,
  playerChanges: diffs,
  changes: diffs,
  anomalies: optional(list(isInstallPreviewAnomaly)),
  duplicateCollisions: optional(list(isInstallDuplicateCollision)),
  notices: optional(list(isInstallPreviewNotice)),
  warnings: optional(strings),
  conflictPlan: optional(
    list(
      shape({
        ruleIndex: isNonNegativeInt,
        mode: conflictMode,
        targetKind: member({ "original-entry": true, project: true, external: true }),
        entryKind: optional(contentKind),
        label: text,
        status: member({ will_disable: true, already_disabled: true, unmatched: true, unsupported: true }),
        matches: optional(conflictTargets),
        reason: maybeText,
      }),
    ),
  ),
  conflictCandidates: optional(conflictTargets),
});
function isInstallPreview(result: unknown): result is InstallPreview {
  return isWirePreview(result);
}

const isInstallCompletion = shape<InstallCompletion>({
  instanceId: text,
  action: isInstallAction,
  scan: isInstallScan,
  conflictReport: optional(
    list(
      shape({
        label: text,
        mode: conflictMode,
        entryKind: optional(contentKind),
        status: member({ disabled: true, already_disabled: true, not_disabled: true }),
        location: maybeText,
        entryName: maybeText,
        reason: maybeText,
      }),
    ),
  ),
});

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

  function protectedRequest<T>(method: HostMethod<T>, payload: object) {
    const blocked = getInstallBlock();
    if (blocked)
      return Promise.reject(
        method.type === "cw:confirm-install" ? new InstallNotStartedError(blocked) : new Error(blocked),
      );
    return transport.request(method, { ...payload, installWriteProtocol: INSTALL_WRITE_PROTOCOL });
  }
  function manualRequest<T>(method: HostMethod<T>, manual?: unknown) {
    return transport.request(method, { manualAssociationProtocol: MANUAL_ASSOCIATION_PROTOCOL, manual });
  }
  return {
    findManual: (input) => manualRequest({ type: "cw:manual-find", validate: isManualPage }, input),
    listManual: () =>
      manualRequest({
        type: "cw:manual-list",
        validate: (result): result is { associations: ManualAssociation[] } =>
          isRecord(result) &&
          Array.isArray(result.associations) &&
          result.associations.length <= 60 &&
          result.associations.every(isManualAssociation),
      }),
    associateManual: (scanId, tokens) =>
      manualRequest(
        {
          type: "cw:manual-associate",
          validate: (result): result is { association: ManualAssociation } =>
            isRecord(result) && isManualAssociation(result.association),
        },
        { scanId, tokens },
      ),
    unlinkManual: (id) =>
      manualRequest(
        {
          type: "cw:manual-unlink",
          validate: (result): result is { removed: boolean } => isRecord(result) && result.removed === true,
        },
        id,
      ),
    scan: (worldbooks) =>
      transport.request({ type: "cw:scan", validate: isInstallScan }, worldbooks !== undefined ? { worldbooks } : {}),
    convertLegacy: (worldbooks) =>
      protectedRequest(
        {
          type: "cw:convert-legacy",
          validate: (result): result is { converted: number; skipped: number } =>
            isRecord(result) && isNonNegativeInt(result.converted) && isNonNegativeInt(result.skipped),
          timeoutMs: 90_000,
        },
        { worldbooks },
      ),
    repairAmbiguous: (worldbooks, repairIds) =>
      protectedRequest(
        {
          type: "cw:repair-ambiguous",
          validate: (result): result is { repaired: number; skipped: number } =>
            isRecord(result) && isNonNegativeInt(result.repaired) && isNonNegativeInt(result.skipped),
          timeoutMs: 90_000,
        },
        { worldbooks, repairIds },
      ),
    preview: (intent) => protectedRequest({ type: "cw:preview-install", validate: isInstallPreview }, { intent }),
    confirm: (previewId, options) =>
      protectedRequest(
        { type: "cw:confirm-install", validate: isInstallCompletion, timeoutMs: 90_000 },
        {
          previewId,
          ...(options !== undefined ? { conflictOptions: options } : {}),
        },
      ),
    cancel: (previewId) =>
      transport.request(
        {
          type: "cw:cancel-install",
          validate: (result): result is { cancelled: boolean } =>
            isRecord(result) && typeof result.cancelled === "boolean",
        },
        { previewId },
      ),
    openExternalUrl: (url) =>
      transport.request(
        {
          type: "cw:open-external-url",
          validate: (result): result is { opened: boolean } => isRecord(result) && typeof result.opened === "boolean",
        },
        { url },
      ),
    dispose: () => transport.dispose(),
  };
}
