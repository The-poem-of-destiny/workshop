import {
  type DestinedMeta,
  type DestinedMetaRelations,
  extractLegacyTitleRelations,
  matchesWorldbookRelationTarget,
  resolveSourcedRelations,
} from "./destined-meta.js";
import {
  type EntryTokenOverride,
  type EntryTokenRangeInput,
  resolveWorldbookEntryTokenRanges,
} from "./token-estimate.js";
import { stripWorldbookCharacterPage } from "./worldbook-format.js";

export type WorldbookEntryStrategyType = "constant" | "selective" | "vectorized";
export type WorldbookEntryOriginKind = "base" | "builtin_dlc" | "workshop" | "custom";
export type WorldbookTreeMode = "merged" | "per_book";

export interface WorldbookTreeEntryInput {
  bookName: string;
  uid: number;
  name: string;
  enabled: boolean;
  strategyType: WorldbookEntryStrategyType;
  keys: string[];
  secondaryKeys: string[];
  positionType: string;
  role?: string | number | null;
  depth?: number | null;
  order: number;
  tokenEstimate: number;
  isPureDynamic?: boolean;
  tokenOverride?: EntryTokenOverride;
  aiTokenOverride?: EntryTokenOverride;
  workshopProjectId?: string | null;
  destinedMeta?: DestinedMeta | null;
  destinedMetaError?: string | null;
  isInternal?: boolean;
  indentLevel?: number;
  indentContext?: { level: number; parentMissing: boolean };
}

export interface ParsedWorldbookEntryName {
  rawName: string;
  segments: string[];
  displayName: string;
  originKind: WorldbookEntryOriginKind;
  isControlEntry: boolean;
  isProtectedCore: boolean;
  isCoreSystem: boolean;
  legacyRelations: DestinedMetaRelations;
}

export interface WorldbookTreeOptions {
  mode: WorldbookTreeMode;
  hideInternal?: boolean;
  hideControl?: boolean;
}

export interface WorldbookTreeTokenRange extends EntryTokenRangeInput {
  dynamic: boolean;
}

export interface WorldbookTreeStats {
  totalEntries: number;
  enabledEntries: number;
  annotatedEntries: number;
  aiEntries: number;
  constantTokens: WorldbookTreeTokenRange;
  conditionalTokens: WorldbookTreeTokenRange;
  disabledTokens: WorldbookTreeTokenRange;
  normalTokens: WorldbookTreeTokenRange;
  peakTokens: WorldbookTreeTokenRange;
  books: string[];
}

export interface WorldbookTreeEntryNode {
  entry: WorldbookTreeEntryInput;
  parsed: ParsedWorldbookEntryName;
}

export interface WorldbookTreeNode {
  id: string;
  label: string;
  path: string[];
  depth: number;
  bookName?: string;
  children: WorldbookTreeNode[];
  entries: WorldbookTreeEntryNode[];
  stats: WorldbookTreeStats;
}

export interface WorldbookTreeResult {
  mode: WorldbookTreeMode;
  roots: WorldbookTreeNode[];
  stats: WorldbookTreeStats;
  hiddenInternalCount: number;
  hiddenControlCount: number;
}

export interface IndentAttachWarning {
  bookName: string;
  positionType: string;
  childUid: number;
  childName: string;
  childIndentLevel: number;
  parentUid: number;
  parentName: string;
  parentIndentLevel: number;
}

export interface WorldbookTogglePendingChange {
  bookName: string;
  uid: number;
  enabled: boolean;
}

export interface WorldbookToggleEntryRef {
  bookName: string;
  uid: number;
  name: string;
}

export interface WorldbookToggleRelationNotice {
  kind: "conflict" | "override" | "missing_dependency" | "broken_dependent";
  source: "destined_meta" | "legacy_title";
  sourceEntry: WorldbookToggleEntryRef;
  targetEntry?: WorldbookToggleEntryRef;
  targetSpec: string;
  reason?: string;
}

export interface WorldbookToggleImpact {
  protectedCoreDisabled: WorldbookToggleEntryRef[];
  multiCoreEnabled: WorldbookToggleEntryRef[];
  notices: WorldbookToggleRelationNotice[];
}

const UNGROUPED_LABEL = "未分组";
const PROTECTED_BASE_SECTIONS = new Set<string>(["变量", "世界设定", "控制"]);
const WORKSHOP_ORIGIN_TAGS = new Set<string>(["工坊", "WS"]);
const LEADING_BRACKET_RE = /^\s*\[([^\]]+)\]/;
const CONTROL_ARROW_RE = /^➡️|➡️.*(?:开始|结束|起|末)\s*$/;

function isRelationMarkerToken(token: string): boolean {
  return token.startsWith("!") || token.startsWith(">") || token.startsWith("<");
}

function createEmptyStats(): WorldbookTreeStats {
  return {
    totalEntries: 0,
    enabledEntries: 0,
    annotatedEntries: 0,
    aiEntries: 0,
    constantTokens: { min: 0, max: 0, dynamic: false },
    conditionalTokens: { min: 0, max: 0, dynamic: false },
    disabledTokens: { min: 0, max: 0, dynamic: false },
    normalTokens: { min: 0, max: 0, dynamic: false },
    peakTokens: { min: 0, max: 0, dynamic: false },
    books: [],
  };
}

function addTokens(target: WorldbookTreeTokenRange, range: EntryTokenRangeInput, dynamic: boolean) {
  target.min += range.min;
  target.max += range.max;
  target.dynamic ||= dynamic;
}

function addEntryToStats(
  stats: WorldbookTreeStats,
  entry: WorldbookTreeEntryInput,
  tokens: ReturnType<typeof resolveWorldbookEntryTokenRanges>,
): void {
  stats.totalEntries += 1;
  if (tokens.constantSource === "author" || tokens.peakSource === "author") stats.annotatedEntries += 1;
  if (tokens.constantSource === "ai" || tokens.peakSource === "ai") stats.aiEntries += 1;
  addTokens(stats.peakTokens, tokens.peak, tokens.peakDynamic);
  if (entry.enabled) {
    stats.enabledEntries += 1;
    addTokens(stats.normalTokens, tokens.constant, tokens.constantDynamic);
    const bucket = entry.strategyType === "constant" ? stats.constantTokens : stats.conditionalTokens;
    addTokens(bucket, tokens.constant, tokens.constantDynamic);
  } else {
    addTokens(stats.disabledTokens, tokens.peak, tokens.peakDynamic);
  }
  if (!stats.books.includes(entry.bookName)) {
    stats.books.push(entry.bookName);
  }
}

/**
 * Parse a worldbook entry name's leading `[...]` bracket chain into tree segments and semantic flags.
 */
export function parseWorldbookEntrySegments(
  name: string,
  options?: { workshopProjectId?: string | null },
): ParsedWorldbookEntryName {
  const rawName = name.trim();
  const legacyRelations = extractLegacyTitleRelations(rawName);

  const unmarked = stripWorldbookCharacterPage(rawName);
  const rawLeadingTokens: string[] = [];
  let cursor = 0;
  while (cursor < unmarked.length) {
    const match = LEADING_BRACKET_RE.exec(unmarked.slice(cursor));
    if (!match) break;
    rawLeadingTokens.push((match[1] ?? "").trim());
    cursor += match[0].length;
  }
  const tail = unmarked.slice(cursor).trim();

  let hasDividerTag = false;
  let hasWorkshopTag = false;
  let hasCoreSystemTag = false;
  const segments: string[] = [];

  for (let i = 0; i < rawLeadingTokens.length; i += 1) {
    const token = rawLeadingTokens[i]!;
    if (!token || isRelationMarkerToken(token)) continue;
    if (token === "分割线") {
      hasDividerTag = true;
      continue;
    }
    if (WORKSHOP_ORIGIN_TAGS.has(token)) {
      hasWorkshopTag = true;
    }
    if (token === "命定系统") {
      hasCoreSystemTag = true;
    }
    if (token.includes("/")) {
      const parts = token.split("/");
      for (let j = 0; j < parts.length; j += 1) {
        const part = parts[j]!.trim();
        if (part.length > 0) {
          segments.push(part);
        }
      }
    } else {
      segments.push(token);
    }
  }

  const isControlEntry = hasDividerTag || CONTROL_ARROW_RE.test(tail) || rawName.includes("[分割线]");

  let originKind: WorldbookEntryOriginKind;
  if (hasWorkshopTag || options?.workshopProjectId) {
    originKind = "workshop";
  } else if (segments[0] === "本体") {
    originKind = "base";
  } else if (segments[0] === "DLC") {
    originKind = "builtin_dlc";
  } else {
    originKind = "custom";
  }

  const isProtectedCore =
    originKind === "base" && segments.length >= 2 && PROTECTED_BASE_SECTIONS.has(segments[1] ?? "");

  const isCoreSystem = hasCoreSystemTag && !isControlEntry;

  const displayName = tail.length > 0 ? tail : rawName;

  return {
    rawName,
    segments,
    displayName,
    originKind,
    isControlEntry,
    isProtectedCore,
    isCoreSystem,
    legacyRelations,
  };
}

function encodeNodeId(mode: WorldbookTreeMode, path: readonly string[]): string {
  const prefix = mode === "per_book" ? "book:" : "merged:";
  return prefix + path.map((segment) => encodeURIComponent(segment)).join("/");
}

/**
 * Build a multi-book hierarchical tree with aggregated token and entry stats.
 */
export function buildWorldbookTree(
  entries: readonly WorldbookTreeEntryInput[],
  options: WorldbookTreeOptions,
): WorldbookTreeResult {
  const roots: WorldbookTreeNode[] = [];
  const rootMap = new Map<string, WorldbookTreeNode>();
  const childrenMaps = new WeakMap<WorldbookTreeNode, Map<string, WorldbookTreeNode>>();
  const totalStats = createEmptyStats();
  let hiddenInternalCount = 0;
  let hiddenControlCount = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (options.hideInternal && entry.isInternal) {
      hiddenInternalCount += 1;
      continue;
    }

    const parsed = parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
    if (options.hideControl && parsed.isControlEntry) {
      hiddenControlCount += 1;
      continue;
    }

    const staticTokens = Number.isFinite(entry.tokenEstimate) && entry.tokenEstimate > 0 ? entry.tokenEstimate : 0;
    const tokens = resolveWorldbookEntryTokenRanges(
      staticTokens,
      entry.tokenOverride,
      entry.isPureDynamic,
      entry.aiTokenOverride,
    );
    addEntryToStats(totalStats, entry, tokens);

    const basePath = parsed.segments.length > 0 ? parsed.segments : [UNGROUPED_LABEL];
    const fullPath = options.mode === "per_book" ? [entry.bookName, ...basePath] : basePath;

    let currentLevelMap = rootMap;
    let currentChildrenList = roots;
    let currentNode: WorldbookTreeNode | undefined;
    const walkedPath: string[] = [];

    for (let depth = 0; depth < fullPath.length; depth += 1) {
      const label = fullPath[depth]!;
      walkedPath.push(label);
      let node = currentLevelMap.get(label);
      if (!node) {
        node = {
          id: encodeNodeId(options.mode, walkedPath),
          label,
          path: walkedPath.slice(),
          depth,
          ...(options.mode === "per_book" && depth === 0 ? { bookName: entry.bookName } : {}),
          children: [],
          entries: [],
          stats: createEmptyStats(),
        };
        currentLevelMap.set(label, node);
        currentChildrenList.push(node);
        childrenMaps.set(node, new Map<string, WorldbookTreeNode>());
      }
      addEntryToStats(node.stats, entry, tokens);
      currentNode = node;
      currentLevelMap = childrenMaps.get(node)!;
      currentChildrenList = node.children;
    }

    if (currentNode) {
      currentNode.entries.push({ entry, parsed });
    }
  }

  return {
    mode: options.mode,
    roots,
    stats: totalStats,
    hiddenInternalCount,
    hiddenControlCount,
  };
}

/**
 * Return enabled `[命定系统]` core entries when 2 or more are simultaneously active; otherwise `[]`.
 */
export function findMultiCoreEntries(entries: readonly WorldbookTreeEntryInput[]): WorldbookTreeEntryInput[] {
  const enabledCores: WorldbookTreeEntryInput[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (!entry.enabled || entry.isInternal) continue;
    const parsed = parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
    if (parsed.isCoreSystem) {
      enabledCores.push(entry);
    }
  }
  return enabledCores.length >= 2 ? enabledCores : [];
}

type IndentEntry = Pick<
  WorldbookTreeEntryInput,
  | "bookName"
  | "name"
  | "workshopProjectId"
  | "isInternal"
  | "positionType"
  | "role"
  | "depth"
  | "order"
  | "indentLevel"
  | "indentContext"
>;

/** Resolve indentation in insertion order, including rows that cannot be addressed by UID. */
export function visitIndentParents<T extends IndentEntry>(
  entries: readonly T[],
  visit: (child: T, parent: T, childLevel: number, parentLevel: number) => void,
): void {
  const groups = new Map<string, Array<{ entry: T; index: number }>>();

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.isInternal) continue;
    const parsed = parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
    if (parsed.isControlEntry) continue;
    const groupKey =
      entry.positionType === "at_depth"
        ? `${entry.bookName}\0${entry.positionType}\0${entry.role ?? ""}\0${entry.depth ?? ""}`
        : `${entry.bookName}\0${entry.positionType}`;
    let list = groups.get(groupKey);
    if (!list) {
      list = [];
      groups.set(groupKey, list);
    }
    list.push({ entry, index: i });
  }

  for (const list of groups.values()) {
    list.sort((a, b) => (a.entry.order !== b.entry.order ? a.entry.order - b.entry.order : a.index - b.index));
    const stack: Array<{ entry: T; indentLevel: number }> = [];

    for (let i = 0; i < list.length; i += 1) {
      const entry = list[i]!.entry;
      const indent = entry.indentContext?.level ?? entry.indentLevel;
      const level = typeof indent === "number" && indent > 0 ? Math.floor(indent) : 0;

      while (stack.length > 0 && stack[stack.length - 1]!.indentLevel >= level) {
        stack.pop();
      }

      if (level > 0 && !entry.indentContext?.parentMissing && stack.length > 0) {
        const parent = stack[stack.length - 1]!;
        visit(entry, parent.entry, level, parent.indentLevel);
      }

      stack.push({ entry, indentLevel: level });
    }
  }
}

/** Detect enabled indented children whose nearest preceding parent is disabled. */
export function findIndentAttachWarnings(entries: readonly WorldbookTreeEntryInput[]): IndentAttachWarning[] {
  const warnings: IndentAttachWarning[] = [];
  visitIndentParents(entries, (child, parent, childIndentLevel, parentIndentLevel) => {
    if (!child.enabled || parent.enabled) return;
    warnings.push({
      bookName: child.bookName,
      positionType: child.positionType,
      childUid: child.uid,
      childName: child.name,
      childIndentLevel,
      parentUid: parent.uid,
      parentName: parent.name,
      parentIndentLevel,
    });
  });
  return warnings;
}

function entryKey(bookName: string, uid: number): string {
  return `${bookName}\0${uid}`;
}

function toEntryRef(entry: WorldbookTreeEntryInput): WorldbookToggleEntryRef {
  return { bookName: entry.bookName, uid: entry.uid, name: entry.name };
}

function collectNewlyEnabledNotices(
  entry: WorldbookTreeEntryInput,
  simulated: readonly WorldbookTreeEntryInput[],
  enabledAfter: readonly WorldbookTreeEntryInput[],
  pushNotice: (notice: WorldbookToggleRelationNotice, dedupKey: string) => void,
): void {
  const keyA = entryKey(entry.bookName, entry.uid);
  const rels = resolveSourcedRelations(entry.name, entry.destinedMeta);

  for (let c = 0; c < rels.conflicts.length; c += 1) {
    const relation = rels.conflicts[c]!;
    if (relation.kind !== "worldbook") continue;
    for (let j = 0; j < enabledAfter.length; j += 1) {
      const other = enabledAfter[j]!;
      const keyB = entryKey(other.bookName, other.uid);
      if (keyA === keyB || !matchesWorldbookRelationTarget(other.name, relation.target, relation.match)) continue;
      const pairKey = keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`;
      pushNotice(
        {
          kind: relation.mode,
          source: relation.source,
          sourceEntry: toEntryRef(entry),
          targetEntry: toEntryRef(other),
          targetSpec: relation.target,
          ...(relation.reason ? { reason: relation.reason } : {}),
        },
        `conflict:${relation.mode}:${pairKey}`,
      );
    }
  }

  for (let d = 0; d < rels.dependencies.length; d += 1) {
    const relation = rels.dependencies[d]!;
    if (relation.kind !== "worldbook") continue;
    const satisfied = enabledAfter.some(
      (other) =>
        entryKey(other.bookName, other.uid) !== keyA &&
        matchesWorldbookRelationTarget(other.name, relation.target, relation.match),
    );
    if (satisfied) continue;
    const disabledCandidate = simulated.find(
      (other) =>
        !other.enabled &&
        entryKey(other.bookName, other.uid) !== keyA &&
        matchesWorldbookRelationTarget(other.name, relation.target, relation.match),
    );
    pushNotice(
      {
        kind: "missing_dependency",
        source: relation.source,
        sourceEntry: toEntryRef(entry),
        ...(disabledCandidate ? { targetEntry: toEntryRef(disabledCandidate) } : {}),
        targetSpec: relation.target,
        ...(relation.reason ? { reason: relation.reason } : {}),
      },
      `missing_dep:${keyA}:${relation.target}`,
    );
  }
}

function collectReverseConflictNotices(
  entry: WorldbookTreeEntryInput,
  enabledAfter: readonly WorldbookTreeEntryInput[],
  pushNotice: (notice: WorldbookToggleRelationNotice, dedupKey: string) => void,
): void {
  const keyA = entryKey(entry.bookName, entry.uid);
  for (let j = 0; j < enabledAfter.length; j += 1) {
    const other = enabledAfter[j]!;
    const keyB = entryKey(other.bookName, other.uid);
    if (keyA === keyB) continue;
    const otherRels = resolveSourcedRelations(other.name, other.destinedMeta);
    for (let c = 0; c < otherRels.conflicts.length; c += 1) {
      const relation = otherRels.conflicts[c]!;
      if (relation.kind !== "worldbook") continue;
      if (!matchesWorldbookRelationTarget(entry.name, relation.target, relation.match)) continue;
      const pairKey = keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`;
      pushNotice(
        {
          kind: relation.mode,
          source: relation.source,
          sourceEntry: toEntryRef(other),
          targetEntry: toEntryRef(entry),
          targetSpec: relation.target,
          ...(relation.reason ? { reason: relation.reason } : {}),
        },
        `conflict:${relation.mode}:${pairKey}`,
      );
    }
  }
}

function collectBrokenDependentNotices(
  disabledEntry: WorldbookTreeEntryInput,
  enabledAfter: readonly WorldbookTreeEntryInput[],
  pushNotice: (notice: WorldbookToggleRelationNotice, dedupKey: string) => void,
): void {
  const disabledKey = entryKey(disabledEntry.bookName, disabledEntry.uid);
  for (let j = 0; j < enabledAfter.length; j += 1) {
    const dependent = enabledAfter[j]!;
    const depKey = entryKey(dependent.bookName, dependent.uid);
    const depRels = resolveSourcedRelations(dependent.name, dependent.destinedMeta);
    for (let d = 0; d < depRels.dependencies.length; d += 1) {
      const relation = depRels.dependencies[d]!;
      if (relation.kind !== "worldbook") continue;
      if (!matchesWorldbookRelationTarget(disabledEntry.name, relation.target, relation.match)) continue;
      const stillSatisfied = enabledAfter.some(
        (other) =>
          entryKey(other.bookName, other.uid) !== depKey &&
          matchesWorldbookRelationTarget(other.name, relation.target, relation.match),
      );
      if (stillSatisfied) continue;
      pushNotice(
        {
          kind: "broken_dependent",
          source: relation.source,
          sourceEntry: toEntryRef(dependent),
          targetEntry: toEntryRef(disabledEntry),
          targetSpec: relation.target,
          ...(relation.reason ? { reason: relation.reason } : {}),
        },
        `broken_dep:${depKey}:${disabledKey}:${relation.target}`,
      );
    }
  }
}

/**
 * Evaluate the impact of pending toggle changes: protected core entries being disabled,
 * multi-core collisions, and conflict / override / dependency notices.
 */
export function evaluateWorldbookToggleImpact(
  entries: readonly WorldbookTreeEntryInput[],
  pendingChanges: readonly WorldbookTogglePendingChange[],
): WorldbookToggleImpact {
  const changeMap = new Map<string, boolean>();
  for (let i = 0; i < pendingChanges.length; i += 1) {
    const change = pendingChanges[i]!;
    changeMap.set(entryKey(change.bookName, change.uid), change.enabled);
  }

  const simulated: WorldbookTreeEntryInput[] = [];
  const enabledAfter: WorldbookTreeEntryInput[] = [];
  const newlyEnabled: WorldbookTreeEntryInput[] = [];
  const newlyDisabled: WorldbookTreeEntryInput[] = [];
  const protectedCoreDisabled: WorldbookToggleEntryRef[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const key = entryKey(entry.bookName, entry.uid);
    const nextEnabled = changeMap.has(key) ? changeMap.get(key)! : entry.enabled;
    const simEntry = nextEnabled === entry.enabled ? entry : { ...entry, enabled: nextEnabled };
    simulated.push(simEntry);
    if (nextEnabled) enabledAfter.push(simEntry);

    if (!entry.enabled && nextEnabled) {
      newlyEnabled.push(simEntry);
    } else if (entry.enabled && !nextEnabled) {
      newlyDisabled.push(simEntry);
      const parsed = parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
      if (parsed.isProtectedCore) {
        protectedCoreDisabled.push(toEntryRef(entry));
      }
    }
  }

  const multiCoreEnabled = findMultiCoreEntries(simulated).map(toEntryRef);
  const notices: WorldbookToggleRelationNotice[] = [];
  const seenNotices = new Set<string>();

  const pushNotice = (notice: WorldbookToggleRelationNotice, dedupKey: string) => {
    if (seenNotices.has(dedupKey)) return;
    seenNotices.add(dedupKey);
    notices.push(notice);
  };

  for (let i = 0; i < newlyEnabled.length; i += 1) {
    const entry = newlyEnabled[i]!;
    collectNewlyEnabledNotices(entry, simulated, enabledAfter, pushNotice);
    collectReverseConflictNotices(entry, enabledAfter, pushNotice);
  }

  for (let i = 0; i < newlyDisabled.length; i += 1) {
    collectBrokenDependentNotices(newlyDisabled[i]!, enabledAfter, pushNotice);
  }

  return {
    protectedCoreDisabled,
    multiCoreEnabled,
    notices,
  };
}
