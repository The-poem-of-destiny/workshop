import type {
  WORLDBOOK_MANAGER_PROTOCOL as HostWorldbookManagerProtocol,
  RegexManagerScope,
  RegexManagerSnapshot,
  RegexManagerSummary,
  RegexSnapshotRequest,
  RegexToggleChange,
  RegexToggleRequest,
  RegexToggleResult,
  WorldbookManagerBindingRole,
  WorldbookManagerBindings,
  WorldbookManagerBookSummary,
  WorldbookManagerEntryDetail,
  WorldbookManagerEntryRecursion,
  WorldbookManagerEntrySummary,
  WorldbookManagerFailure,
  WorldbookManagerSnapshot,
  WorldbookReadEntryRequest,
  WorldbookSnapshotRequest,
  WorldbookToggleChange,
  WorldbookToggleRequest,
  WorldbookToggleResult,
} from "@workshop/contracts";
import type { DestinedMeta, WorldbookEntryStrategyType } from "@workshop/domain";
import { createHostTransport } from "./host-transport";

export const WORLDBOOK_MANAGER_PROTOCOL: typeof HostWorldbookManagerProtocol = "workshop-wb-manager-v1";

export interface WorldbookBridge {
  snapshotWorldbooks(worldbooks?: string[]): Promise<WorldbookManagerSnapshot>;
  readEntry(bookName: string, uid: number): Promise<WorldbookManagerEntryDetail>;
  toggleWorldbooks(changes: WorldbookToggleChange[]): Promise<WorldbookToggleResult>;
  snapshotRegexes(): Promise<RegexManagerSnapshot>;
  toggleCharacterRegexes(expectedCharacter: string, changes: RegexToggleChange[]): Promise<RegexToggleResult>;
  dispose(): void;
}

const VALID_BINDING_ROLES = new Set<WorldbookManagerBindingRole>([
  "primary",
  "additional",
  "chat",
  "global",
  "available",
]);
const VALID_STRATEGIES = new Set<WorldbookEntryStrategyType>(["constant", "selective", "vectorized"]);
const VALID_REGEX_SCOPES = new Set<RegexManagerScope>(["character", "global"]);
const VALID_TARGET_KINDS = new Set(["worldbook", "regex"]);
const VALID_MATCH_MODES = new Set(["exact", "prefix", "tag", "id"]);
const VALID_CONFLICT_MODES = new Set(["conflict", "override"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isOptionalNullableString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalNullableFiniteNumber(value: unknown): boolean {
  return value === undefined || value === null || isFiniteNumber(value);
}

function isOptionalNullableBoolean(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "boolean";
}

function isOptionalNullableStringOrNumber(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string" || isFiniteNumber(value);
}

function isDestinedMetaRelationCommon(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    VALID_TARGET_KINDS.has(value.kind) &&
    typeof value.target === "string" &&
    value.target.trim().length > 0 &&
    (value.match === undefined || (typeof value.match === "string" && VALID_MATCH_MODES.has(value.match))) &&
    (value.reason === undefined || typeof value.reason === "string")
  );
}

function normalizeDestinedMeta(meta: DestinedMeta): DestinedMeta {
  const record = meta as unknown as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  if (typeof record.author === "string" && record.author.trim().length > 0) {
    next.author = record.author.trim();
  } else {
    delete next.author;
  }
  if (typeof record.description === "string" && record.description.trim().length > 0) {
    next.description = record.description;
  } else {
    delete next.description;
  }
  return next as unknown as DestinedMeta;
}

function normalizeEntryMeta<T extends WorldbookManagerEntrySummary>(entry: T): T {
  if (!entry.destinedMeta) return entry;
  return {
    ...entry,
    destinedMeta: normalizeDestinedMeta(entry.destinedMeta),
  };
}

function isDestinedMeta(value: unknown): value is DestinedMeta {
  if (!isRecord(value) || value.version !== 1) return false;
  if (value.relations === undefined) return true;
  if (!isRecord(value.relations)) return false;
  const { dependencies, conflicts } = value.relations;
  if (!Array.isArray(dependencies) || !dependencies.every(isDestinedMetaRelationCommon)) return false;
  if (
    !Array.isArray(conflicts) ||
    !conflicts.every(
      (item) =>
        isDestinedMetaRelationCommon(item) &&
        isRecord(item) &&
        typeof item.mode === "string" &&
        VALID_CONFLICT_MODES.has(item.mode),
    )
  ) {
    return false;
  }
  return true;
}

function isWorldbookManagerBindings(value: unknown): value is WorldbookManagerBindings {
  return (
    isRecord(value) &&
    (typeof value.primary === "string" || value.primary === null) &&
    isStringArray(value.additional) &&
    (typeof value.chat === "string" || value.chat === null) &&
    isStringArray(value.global) &&
    isStringArray(value.available)
  );
}

function isWorldbookManagerFailure(value: unknown): value is WorldbookManagerFailure {
  return isRecord(value) && typeof value.location === "string" && typeof value.reason === "string";
}

function isWorldbookManagerBookSummary(value: unknown): value is WorldbookManagerBookSummary {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    isNonNegativeInt(value.entryCount) &&
    isNonNegativeInt(value.enabledCount) &&
    isNonNegativeInt(value.constantTokens) &&
    isNonNegativeInt(value.conditionalTokens) &&
    isNonNegativeInt(value.disabledTokens) &&
    Array.isArray(value.boundRoles) &&
    value.boundRoles.every(
      (role) => typeof role === "string" && VALID_BINDING_ROLES.has(role as WorldbookManagerBindingRole),
    )
  );
}

function isWorldbookManagerEntrySummary(value: unknown): value is WorldbookManagerEntrySummary {
  return (
    isRecord(value) &&
    typeof value.bookName === "string" &&
    isNonNegativeInt(value.uid) &&
    typeof value.name === "string" &&
    typeof value.enabled === "boolean" &&
    typeof value.strategyType === "string" &&
    VALID_STRATEGIES.has(value.strategyType as WorldbookEntryStrategyType) &&
    isStringArray(value.keys) &&
    isStringArray(value.secondaryKeys) &&
    isOptionalNullableStringOrNumber(value.secondaryLogic) &&
    typeof value.positionType === "string" &&
    isOptionalNullableStringOrNumber(value.role) &&
    isOptionalNullableFiniteNumber(value.depth) &&
    isFiniteNumber(value.order) &&
    isOptionalNullableFiniteNumber(value.probability) &&
    isOptionalNullableFiniteNumber(value.sticky) &&
    isOptionalNullableFiniteNumber(value.cooldown) &&
    isOptionalNullableFiniteNumber(value.delay) &&
    isNonNegativeInt(value.tokenEstimate) &&
    (value.isPureDynamic === undefined || typeof value.isPureDynamic === "boolean") &&
    (value.contentHash === undefined || (typeof value.contentHash === "string" && value.contentHash.length > 0)) &&
    isOptionalNullableString(value.workshopProjectId) &&
    isOptionalNullableString(value.workshopVersionId) &&
    isOptionalNullableString(value.workshopEntryKey) &&
    (value.destinedMeta === undefined || value.destinedMeta === null || isDestinedMeta(value.destinedMeta)) &&
    isOptionalNullableString(value.destinedMetaError) &&
    (value.isInternal === undefined || typeof value.isInternal === "boolean") &&
    (value.indentLevel === undefined || isNonNegativeInt(value.indentLevel))
  );
}

function isEntryRecursion(value: unknown): value is WorldbookManagerEntryRecursion {
  return (
    isRecord(value) &&
    typeof value.preventIncoming === "boolean" &&
    typeof value.preventOutgoing === "boolean" &&
    isOptionalNullableFiniteNumber(value.delayUntil)
  );
}

export function isWorldbookManagerEntryDetail(value: unknown): value is WorldbookManagerEntryDetail {
  if (!isRecord(value) || !isWorldbookManagerEntrySummary(value)) return false;
  const record = value as unknown as Record<string, unknown>;
  return (
    typeof record.content === "string" &&
    isOptionalNullableString(record.outletName) &&
    isEntryRecursion(record.recursion) &&
    isOptionalNullableBoolean(record.caseSensitive) &&
    isOptionalNullableBoolean(record.matchWholeWords) &&
    isOptionalNullableBoolean(record.useGroupScoring) &&
    isOptionalNullableBoolean(record.useProbability) &&
    isOptionalNullableBoolean(record.ignoreBudget) &&
    isOptionalNullableFiniteNumber(record.scanDepth) &&
    isOptionalNullableString(record.group) &&
    isOptionalNullableFiniteNumber(record.groupWeight) &&
    isOptionalNullableString(record.automationId)
  );
}

export function isWorldbookManagerSnapshot(value: unknown): value is WorldbookManagerSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.books) &&
    value.books.every(isWorldbookManagerBookSummary) &&
    Array.isArray(value.entries) &&
    value.entries.every(isWorldbookManagerEntrySummary) &&
    Array.isArray(value.failures) &&
    value.failures.every(isWorldbookManagerFailure) &&
    isWorldbookManagerBindings(value.worldbooks)
  );
}

export function isWorldbookToggleResult(value: unknown): value is WorldbookToggleResult {
  return (
    isRecord(value) &&
    Array.isArray(value.updated) &&
    value.updated.every(
      (item) =>
        isRecord(item) &&
        typeof item.bookName === "string" &&
        isNonNegativeInt(item.uid) &&
        typeof item.name === "string" &&
        typeof item.enabled === "boolean",
    ) &&
    Array.isArray(value.skipped) &&
    value.skipped.every(
      (item) =>
        isRecord(item) &&
        typeof item.bookName === "string" &&
        isNonNegativeInt(item.uid) &&
        typeof item.expectedName === "string" &&
        typeof item.reason === "string",
    ) &&
    Array.isArray(value.failures) &&
    value.failures.every(
      (item) =>
        isRecord(item) &&
        typeof item.bookName === "string" &&
        (item.uid === undefined || isNonNegativeInt(item.uid)) &&
        typeof item.reason === "string",
    ) &&
    isStringArray(value.booksSaved)
  );
}

function isRegexManagerSummary(value: unknown): value is RegexManagerSummary {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.scriptName === "string" &&
    typeof value.enabled === "boolean" &&
    typeof value.scope === "string" &&
    VALID_REGEX_SCOPES.has(value.scope as RegexManagerScope) &&
    typeof value.findRegex === "string" &&
    (value.replaceStringPreview === undefined || typeof value.replaceStringPreview === "string") &&
    (value.replacementLength === undefined || isNonNegativeInt(value.replacementLength)) &&
    isStringArray(value.source) &&
    isStringArray(value.destination) &&
    isOptionalNullableFiniteNumber(value.minDepth) &&
    isOptionalNullableFiniteNumber(value.maxDepth) &&
    (value.runOnEdit === undefined || typeof value.runOnEdit === "boolean") &&
    isOptionalNullableString(value.workshopProjectId) &&
    isOptionalNullableString(value.workshopVersionId)
  );
}

export function isRegexManagerSnapshot(value: unknown): value is RegexManagerSnapshot {
  return (
    isRecord(value) &&
    (typeof value.character === "string" || value.character === null) &&
    (typeof value.characterRegexEnabled === "boolean" || value.characterRegexEnabled === null) &&
    Array.isArray(value.characterRegexes) &&
    value.characterRegexes.every(isRegexManagerSummary) &&
    Array.isArray(value.globalRegexes) &&
    value.globalRegexes.every(isRegexManagerSummary) &&
    (typeof value.rewriteWarning === "string" || value.rewriteWarning === null)
  );
}

export function isRegexToggleResult(value: unknown): value is RegexToggleResult {
  return (
    isRecord(value) &&
    typeof value.character === "string" &&
    Array.isArray(value.updated) &&
    value.updated.every(
      (item) =>
        isRecord(item) &&
        typeof item.id === "string" &&
        typeof item.scriptName === "string" &&
        typeof item.enabled === "boolean",
    ) &&
    Array.isArray(value.skipped) &&
    value.skipped.every(
      (item) =>
        isRecord(item) &&
        typeof item.id === "string" &&
        typeof item.expectedName === "string" &&
        typeof item.reason === "string",
    ) &&
    Array.isArray(value.failures) &&
    value.failures.every(
      (item) =>
        isRecord(item) && (item.id === undefined || typeof item.id === "string") && typeof item.reason === "string",
    )
  );
}

function isValidWorldbookBridgeResult(type: string, result: unknown): boolean {
  switch (type) {
    case "cw:wb-snapshot":
      return isWorldbookManagerSnapshot(result);
    case "cw:wb-read-entry":
      return isWorldbookManagerEntryDetail(result);
    case "cw:wb-toggle":
      return isWorldbookToggleResult(result);
    case "cw:regex-snapshot":
      return isRegexManagerSnapshot(result);
    case "cw:regex-toggle":
      return isRegexToggleResult(result);
    default:
      return false;
  }
}

const DEFAULT_READ_TIMEOUT_MS = 30_000;
const DEFAULT_TOGGLE_TIMEOUT_MS = 60_000;
const TOGGLE_TYPES = new Set(["cw:wb-toggle", "cw:regex-toggle"]);

function resolveTimeoutMs(type: string, explicitTimeoutMs: number | undefined): number {
  if (explicitTimeoutMs !== undefined) return explicitTimeoutMs;
  return TOGGLE_TYPES.has(type) ? DEFAULT_TOGGLE_TIMEOUT_MS : DEFAULT_READ_TIMEOUT_MS;
}

/**
 * Independent host bridge for the `workshop-wb-manager-v1` protocol.
 * Reuses the thin postMessage transport without coupling to installation state machines.
 */
export function createWorldbookBridge({
  origin,
  source = window.parent,
  timeoutMs,
}: {
  origin: string;
  source?: Window;
  timeoutMs?: number;
}): WorldbookBridge {
  const transport = createHostTransport({
    origin,
    source,
    timeoutMs,
    resolveTimeoutMs,
    validateResult: isValidWorldbookBridgeResult,
    buildInvalidResultError: () => new Error("酒馆返回的世界书或正则数据格式无效，请更新工坊脚本后重试。"),
    buildTimeoutError: (type) =>
      new Error(
        TOGGLE_TYPES.has(type)
          ? "等待酒馆保存开关状态超时；实际状态请刷新列表确认。"
          : "等待酒馆返回世界书或正则数据超时，请重试。",
      ),
    buildDisposeError: () => new Error("世界书管理连接已关闭"),
    closedErrorMessage: "世界书管理连接已关闭",
    invalidOriginErrorMessage: "世界书管理连接需要明确的酒馆 origin",
  });

  function request<T, P extends object>(type: string, payload: P): Promise<T> {
    return transport.request<T>(type, {
      ...(payload as Record<string, unknown>),
      worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL,
    });
  }

  return {
    snapshotWorldbooks: (worldbooks) => {
      const payload: WorldbookSnapshotRequest = worldbooks !== undefined ? { worldbooks } : {};
      return request<WorldbookManagerSnapshot, WorldbookSnapshotRequest>("cw:wb-snapshot", payload).then(
        (snapshot) => ({
          ...snapshot,
          entries: snapshot.entries.map(normalizeEntryMeta),
        }),
      );
    },
    readEntry: (bookName, uid) => {
      const payload: WorldbookReadEntryRequest = { bookName, uid };
      return request<WorldbookManagerEntryDetail, WorldbookReadEntryRequest>("cw:wb-read-entry", payload).then(
        normalizeEntryMeta,
      );
    },
    toggleWorldbooks: (changes) => {
      const payload: WorldbookToggleRequest = { changes };
      return request<WorldbookToggleResult, WorldbookToggleRequest>("cw:wb-toggle", payload);
    },
    snapshotRegexes: () => {
      const payload: RegexSnapshotRequest = {};
      return request<RegexManagerSnapshot, RegexSnapshotRequest>("cw:regex-snapshot", payload);
    },
    toggleCharacterRegexes: (expectedCharacter, changes) => {
      const payload: RegexToggleRequest = { expectedCharacter, changes };
      return request<RegexToggleResult, RegexToggleRequest>("cw:regex-toggle", payload);
    },
    dispose: () => transport.dispose(),
  };
}
