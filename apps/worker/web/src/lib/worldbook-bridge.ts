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
import { createHostTransport, type HostMethod } from "./host-transport";
import { bool, list, maybeText, member, nullable, nullableText, optional, shape, strings, text } from "./host-values";
import { isNonNegativeInt, isRecord } from "./isRecord";

export const WORLDBOOK_MANAGER_PROTOCOL: typeof HostWorldbookManagerProtocol = "workshop-wb-manager-v1";

export interface WorldbookBridge {
  snapshotWorldbooks(worldbooks?: string[]): Promise<WorldbookManagerSnapshot>;
  readEntry(bookName: string, uid: number): Promise<WorldbookManagerEntryDetail>;
  toggleWorldbooks(changes: WorldbookToggleChange[]): Promise<WorldbookToggleResult>;
  snapshotRegexes(): Promise<RegexManagerSnapshot>;
  toggleCharacterRegexes(expectedCharacter: string, changes: RegexToggleChange[]): Promise<RegexToggleResult>;
  dispose(): void;
}

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const maybeNumber = optional(nullable(isFiniteNumber));
const maybeBoolean = optional(nullable(bool));
const maybeString = optional(nullableText);
const maybeStringOrNumber = optional(
  nullable((value): value is string | number => text(value) || isFiniteNumber(value)),
);

const VALID_TARGET_KINDS = new Set(["worldbook", "regex"]);
const VALID_MATCH_MODES = new Set(["exact", "prefix", "tag", "id"]);
const VALID_CONFLICT_MODES = new Set(["conflict", "override"]);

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

const isBook = shape<WorldbookManagerBookSummary>({
  name: text,
  entryCount: isNonNegativeInt,
  enabledCount: isNonNegativeInt,
  constantTokens: isNonNegativeInt,
  conditionalTokens: isNonNegativeInt,
  disabledTokens: isNonNegativeInt,
  boundRoles: list(
    member<WorldbookManagerBindingRole>({ primary: true, additional: true, chat: true, global: true, available: true }),
  ),
});

const summaryFields = {
  bookName: text,
  uid: isNonNegativeInt,
  name: text,
  enabled: bool,
  strategyType: member<WorldbookEntryStrategyType>({ constant: true, selective: true, vectorized: true }),
  keys: strings,
  secondaryKeys: strings,
  secondaryLogic: maybeStringOrNumber,
  positionType: text,
  role: maybeStringOrNumber,
  depth: maybeNumber,
  order: isFiniteNumber,
  probability: maybeNumber,
  sticky: maybeNumber,
  cooldown: maybeNumber,
  delay: maybeNumber,
  tokenEstimate: isNonNegativeInt,
  workshopProjectId: maybeString,
  workshopVersionId: maybeString,
  destinedMeta: optional(nullable(isDestinedMeta)),
  destinedMetaError: maybeString,
  isInternal: optional(bool),
  indentLevel: optional(isNonNegativeInt),
};

export const isWorldbookManagerEntryDetail = shape<WorldbookManagerEntryDetail>({
  ...summaryFields,
  content: text,
  outletName: maybeString,
  recursion: shape<WorldbookManagerEntryRecursion>({
    preventIncoming: bool,
    preventOutgoing: bool,
    delayUntil: maybeNumber,
  }),
  caseSensitive: maybeBoolean,
  matchWholeWords: maybeBoolean,
  useGroupScoring: maybeBoolean,
  useProbability: maybeBoolean,
  ignoreBudget: maybeBoolean,
  scanDepth: maybeNumber,
  group: maybeString,
  groupWeight: maybeNumber,
  automationId: maybeString,
});

export const isWorldbookManagerSnapshot = shape<WorldbookManagerSnapshot>({
  books: list(isBook),
  entries: list(shape<WorldbookManagerEntrySummary>(summaryFields)),
  failures: list(shape<WorldbookManagerFailure>({ location: text, reason: text })),
  worldbooks: shape<WorldbookManagerBindings>({
    primary: nullableText,
    additional: strings,
    chat: nullableText,
    global: strings,
    available: strings,
  }),
});

export const isWorldbookToggleResult = shape<WorldbookToggleResult>({
  updated: list(shape({ bookName: text, uid: isNonNegativeInt, name: text, enabled: bool })),
  skipped: list(shape({ bookName: text, uid: isNonNegativeInt, expectedName: text, reason: text })),
  failures: list(shape({ bookName: text, uid: optional(isNonNegativeInt), reason: text })),
  booksSaved: strings,
});

const regexes = list(
  shape<RegexManagerSummary>({
    id: text,
    scriptName: text,
    enabled: bool,
    scope: member<RegexManagerScope>({ character: true, global: true }),
    findRegex: text,
    replaceStringPreview: maybeText,
    replacementLength: optional(isNonNegativeInt),
    source: strings,
    destination: strings,
    minDepth: maybeNumber,
    maxDepth: maybeNumber,
    runOnEdit: optional(bool),
    workshopProjectId: maybeString,
    workshopVersionId: maybeString,
  }),
);

export const isRegexManagerSnapshot = shape<RegexManagerSnapshot>({
  character: nullableText,
  characterRegexEnabled: nullable(bool),
  characterRegexes: regexes,
  globalRegexes: regexes,
  rewriteWarning: nullableText,
});

export const isRegexToggleResult = shape<RegexToggleResult>({
  character: text,
  updated: list(shape({ id: text, scriptName: text, enabled: bool })),
  skipped: list(shape({ id: text, expectedName: text, reason: text })),
  failures: list(shape({ id: maybeText, reason: text })),
});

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
    buildInvalidResultError: () => new Error("酒馆返回的世界书或正则数据格式无效，请更新工坊脚本后重试。"),
    buildTimeoutError: (type) =>
      new Error(
        type === "cw:wb-toggle" || type === "cw:regex-toggle"
          ? "等待酒馆保存开关状态超时；实际状态请刷新列表确认。"
          : "等待酒馆返回世界书或正则数据超时，请重试。",
      ),
    buildDisposeError: () => new Error("世界书管理连接已关闭"),
    closedErrorMessage: "世界书管理连接已关闭",
    invalidOriginErrorMessage: "世界书管理连接需要明确的酒馆 origin",
  });

  function request<T>(method: HostMethod<T>, payload: object) {
    return transport.request(method, { ...payload, worldbookManagerProtocol: WORLDBOOK_MANAGER_PROTOCOL });
  }
  return {
    snapshotWorldbooks: (worldbooks) =>
      request(
        { type: "cw:wb-snapshot", validate: isWorldbookManagerSnapshot },
        (worldbooks !== undefined ? { worldbooks } : {}) satisfies WorldbookSnapshotRequest,
      ).then((snapshot) => ({
        ...snapshot,
        entries: snapshot.entries.map(normalizeEntryMeta),
      })),
    readEntry: (bookName, uid) =>
      request({ type: "cw:wb-read-entry", validate: isWorldbookManagerEntryDetail }, {
        bookName,
        uid,
      } satisfies WorldbookReadEntryRequest).then(normalizeEntryMeta),
    toggleWorldbooks: (changes) =>
      request({ type: "cw:wb-toggle", validate: isWorldbookToggleResult, timeoutMs: 60_000 }, {
        changes,
      } satisfies WorldbookToggleRequest),
    snapshotRegexes: () =>
      request({ type: "cw:regex-snapshot", validate: isRegexManagerSnapshot }, {} satisfies RegexSnapshotRequest),
    toggleCharacterRegexes: (expectedCharacter, changes) =>
      request({ type: "cw:regex-toggle", validate: isRegexToggleResult, timeoutMs: 60_000 }, {
        expectedCharacter,
        changes,
      } satisfies RegexToggleRequest),
    dispose: transport.dispose,
  };
}
