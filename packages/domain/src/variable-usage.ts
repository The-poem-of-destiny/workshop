export const CORE_VARIABLE_ROOTS = ["事件", "主角", "世界", "任务列表", "关系列表", "命运点数", "新闻"] as const;

export type CoreVariableRoot = (typeof CORE_VARIABLE_ROOTS)[number];

const CORE_OBJECT_VARIABLE_ROOTS = new Set<string>(["事件", "主角", "世界", "任务列表", "关系列表", "新闻"]);
const PLAYER_SHARED_CONTAINERS = new Set<string>(["背包", "技能", "装备", "状态效果", "资产", "身份", "职业"]);
const PLAYER_COMPOSITE_CONTAINERS = new Set<string>(["属性", "生命值", "法力值", "体力值", "登神长阶"]);
const PLAYER_RESOURCE_CONTAINERS = new Set<string>(["生命值", "法力值", "体力值"]);
const PLAYER_ASCENSION_MAPS = new Set<string>(["要素", "权能", "法则"]);
const NEWS_BOARDS = new Set<string>(["阿斯塔利亚快讯", "酒馆留言板", "午后茶会"]);

export const VARIABLE_SCOPES = ["stat_data", "message", "chat", "global"] as const;
export type VariableScope = (typeof VARIABLE_SCOPES)[number];

export const VARIABLE_ACCESS_MODES = ["read", "write"] as const;
export type VariableAccess = (typeof VARIABLE_ACCESS_MODES)[number];

export const VARIABLE_SOURCES = ["auto", "manual"] as const;
export type VariableSource = (typeof VARIABLE_SOURCES)[number];

export const MAX_VARIABLE_USAGE_ENTRIES = 200;
export const MAX_VARIABLE_PATH_LENGTH = 200;
export const MAX_VARIABLE_NOTE_LENGTH = 200;
export const DISALLOWED_VARIABLE_PATH_CHARACTERS = /[\u0000-\u001F\u007F|`]/;

export interface VariableUsageEntry {
  scope: VariableScope;
  path: string;
  access: VariableAccess;
  source: VariableSource;
  note?: string;
  clearContainer?: boolean;
}

export interface VariableUsage {
  schemaVersion: 1;
  entries: VariableUsageEntry[];
}

export type VariableWriteRiskTier = "red" | "high_yellow" | "yellow";

export type VariableHighestRisk = VariableWriteRiskTier | "none";

export interface VariableUsageSummary {
  total: number;
  writeCount: number;
  readCount: number;
  highestRisk: VariableHighestRisk;
}

const RISK_TIER_SEVERITY: Record<VariableHighestRisk, number> = {
  none: 0,
  yellow: 1,
  high_yellow: 2,
  red: 3,
};

export type VariableWriteRiskKind =
  | "root"
  | "core_domain"
  | "core_wildcard"
  | "clear_container"
  | "shared_container"
  | "composite_container"
  | "shared_wildcard"
  | "partner_object"
  | "news_board";

export interface VariableWriteRisk {
  tier: VariableWriteRiskTier;
  kind: VariableWriteRiskKind;
}

export interface VariableUsageGroup {
  id: string;
  kind: "root" | "core" | "custom" | "scope";
  label: string;
  scope: VariableScope;
  hasWrite: boolean;
  entries: VariableUsageEntry[];
}

const CORE_ROOT_INDEX = new Map<string, number>(CORE_VARIABLE_ROOTS.map((root, index) => [root, index]));

const SCOPE_LABELS: Record<VariableScope, string> = {
  stat_data: "游戏状态",
  chat: "聊天变量",
  message: "消息变量",
  global: "全局变量",
};

function trimWrappingQuotes(segment: string): string {
  return segment.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, "");
}

/**
 * Split a variable path written in dot, bracket, or JSON Pointer syntax into path segments.
 * When scope is "stat_data", a leading "stat_data" segment is stripped.
 */
export function parseVariablePathSegments(rawPath: string, scope: VariableScope = "stat_data"): string[] {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === "*") return [];

  let segments: string[];
  if (trimmed.startsWith("/")) {
    segments = trimmed
      .slice(1)
      .split("/")
      .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~").trim())
      .filter((part) => part.length > 0 && part !== "-");
  } else {
    const tokens: string[] = [];
    const pattern = /\[(?:'([^']*)'|"([^"]*)"|([^[\]]+))\]|([^.[\]]+)/g;
    for (const match of trimmed.matchAll(pattern)) {
      const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
      const cleaned = trimWrappingQuotes(value);
      if (cleaned) tokens.push(cleaned);
    }
    segments = tokens;
  }

  if (scope === "stat_data" && segments[0] === "stat_data") {
    segments = segments.slice(1);
  }
  return segments;
}

function formatVariablePathSegments(segments: readonly string[]): string {
  let out = "";
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (/^[^.[\]"'`\\\s]+$/.test(segment)) {
      out += i === 0 ? segment : `.${segment}`;
    } else if (!segment.includes('"')) {
      out += `["${segment}"]`;
    } else if (!segment.includes("'")) {
      out += `['${segment}']`;
    } else {
      out += `[${segment}]`;
    }
  }
  return out;
}

export function normalizeVariablePath(rawPath: string, scope: VariableScope = "stat_data"): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (trimmed === "*") return "*";
  const segments = parseVariablePathSegments(trimmed, scope);
  if (segments.length === 0) {
    return scope === "stat_data" && /^stat_data\s*$/.test(trimmed) ? "*" : "";
  }
  return formatVariablePathSegments(segments);
}

export function hasInvalidVariableWildcard(rawPath: string, scope: VariableScope = "stat_data"): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === "*") return false;
  const segments = parseVariablePathSegments(trimmed, scope);
  return segments.some((segment) => segment.includes("*") && segment !== "*");
}

export function isCoreVariableRoot(root: string): root is CoreVariableRoot {
  return CORE_ROOT_INDEX.has(root);
}

function isPlayerSharedContainerPath(scope: VariableScope, rawPath: string): boolean {
  if (scope !== "stat_data") return false;
  const segments = parseVariablePathSegments(rawPath, "stat_data");
  return segments.length === 2 && segments[0] === "主角" && PLAYER_SHARED_CONTAINERS.has(segments[1]!);
}

export function isEventSignalBusPath(entry: Pick<VariableUsageEntry, "scope" | "path">): boolean {
  if (entry.scope !== "stat_data") return false;
  return normalizeVariablePath(entry.path, "stat_data") === "事件.信号";
}

function classifyPlayerWriteRisk(segments: readonly string[], clearContainer?: boolean): VariableWriteRisk | null {
  const [, s1, s2] = segments;
  if (s1 === "*") return { tier: "red", kind: "core_wildcard" };
  if (PLAYER_SHARED_CONTAINERS.has(s1!)) {
    if (segments.length === 2) {
      return clearContainer === true
        ? { tier: "high_yellow", kind: "clear_container" }
        : { tier: "yellow", kind: "shared_container" };
    }
    return segments.slice(2).includes("*") ? { tier: "yellow", kind: "shared_wildcard" } : null;
  }
  if (!PLAYER_COMPOSITE_CONTAINERS.has(s1!)) return null;
  if (segments.length === 2) return { tier: "yellow", kind: "composite_container" };
  if (PLAYER_RESOURCE_CONTAINERS.has(s1!) && s2 === "上限" && segments.length === 3) {
    return { tier: "yellow", kind: "composite_container" };
  }
  if (s1 === "登神长阶" && PLAYER_ASCENSION_MAPS.has(s2!) && segments.length === 3) {
    return { tier: "yellow", kind: "composite_container" };
  }
  return segments.slice(2).includes("*") ? { tier: "yellow", kind: "shared_wildcard" } : null;
}

function classifyNonPlayerStatDataRisk(segments: readonly string[]): VariableWriteRisk | null {
  const [s0, s1] = segments;
  if (s0 === "关系列表") {
    if (s1 === "*") return { tier: "yellow", kind: "shared_wildcard" };
    if (segments.length === 2) return { tier: "yellow", kind: "partner_object" };
    return segments.slice(2).includes("*") ? { tier: "yellow", kind: "shared_wildcard" } : null;
  }
  if (s0 === "任务列表" || s0 === "事件" || s0 === "世界") {
    return s1 === "*" ? { tier: "yellow", kind: "shared_wildcard" } : null;
  }
  if (s0 === "新闻") {
    if (s1 === "*") return { tier: "yellow", kind: "shared_wildcard" };
    if (NEWS_BOARDS.has(s1!) && segments.length === 2) return { tier: "yellow", kind: "news_board" };
    if (NEWS_BOARDS.has(s1!) && segments.slice(2).includes("*")) return { tier: "yellow", kind: "shared_wildcard" };
  }
  return null;
}

export function classifyVariableWriteRisk(
  entry: Pick<VariableUsageEntry, "scope" | "path" | "access" | "clearContainer">,
): VariableWriteRisk | null {
  if (entry.access !== "write") return null;
  const normalized = normalizeVariablePath(entry.path, entry.scope);
  if (!normalized) return null;
  if (normalized === "*") return { tier: "red", kind: "root" };

  const segments = parseVariablePathSegments(normalized, entry.scope);
  if (segments.length === 0 || segments[0] === "*") return { tier: "red", kind: "root" };
  if (entry.scope !== "stat_data") return null;

  if (segments.length === 1) {
    return CORE_OBJECT_VARIABLE_ROOTS.has(segments[0]!) ? { tier: "red", kind: "core_domain" } : null;
  }
  if (segments[0] === "主角") {
    return classifyPlayerWriteRisk(segments, entry.clearContainer);
  }
  return classifyNonPlayerStatDataRisk(segments);
}

export function summarizeVariableUsage(usage: VariableUsage | null | undefined): VariableUsageSummary | null {
  if (!usage || usage.entries.length === 0) return null;
  let writeCount = 0;
  let readCount = 0;
  let highestRisk: VariableHighestRisk = "none";
  for (const entry of usage.entries) {
    if (entry.access === "write") {
      writeCount += 1;
      const risk = classifyVariableWriteRisk(entry);
      if (risk && RISK_TIER_SEVERITY[risk.tier] > RISK_TIER_SEVERITY[highestRisk]) {
        highestRisk = risk.tier;
      }
    } else {
      readCount += 1;
    }
  }
  return {
    total: usage.entries.length,
    writeCount,
    readCount,
    highestRisk,
  };
}

function compareEntries(left: VariableUsageEntry, right: VariableUsageEntry): number {
  if (left.access !== right.access) return left.access === "write" ? -1 : 1;
  return left.path.localeCompare(right.path, "zh-CN");
}

export function groupVariableUsage(entries: readonly VariableUsageEntry[]): VariableUsageGroup[] {
  const groups = new Map<string, VariableUsageGroup>();

  for (const entry of entries) {
    const normalized = normalizeVariablePath(entry.path, entry.scope);
    const normalizedEntry: VariableUsageEntry = { ...entry, path: normalized || entry.path };

    let id: string;
    let kind: VariableUsageGroup["kind"];
    let label: string;
    if (normalizedEntry.scope !== "stat_data") {
      id = `scope:${normalizedEntry.scope}`;
      kind = "scope";
      label = SCOPE_LABELS[normalizedEntry.scope];
    } else if (
      normalizedEntry.path === "*" ||
      parseVariablePathSegments(normalizedEntry.path, "stat_data")[0] === "*"
    ) {
      id = "root:*";
      kind = "root";
      label = "全部游戏状态";
    } else {
      const root = parseVariablePathSegments(normalizedEntry.path, "stat_data")[0] ?? normalizedEntry.path;
      if (isCoreVariableRoot(root)) {
        id = `core:${root}`;
        kind = "core";
        label = root;
      } else {
        id = `custom:${root}`;
        kind = "custom";
        label = root;
      }
    }

    const existing = groups.get(id);
    if (existing) {
      existing.entries.push(normalizedEntry);
      if (normalizedEntry.access === "write") existing.hasWrite = true;
    } else {
      groups.set(id, {
        id,
        kind,
        label,
        scope: normalizedEntry.scope,
        hasWrite: normalizedEntry.access === "write",
        entries: [normalizedEntry],
      });
    }
  }

  const kindOrder: Record<VariableUsageGroup["kind"], number> = {
    root: 0,
    core: 1,
    custom: 2,
    scope: 3,
  };

  return [...groups.values()]
    .map((group) => ({ ...group, entries: [...group.entries].sort(compareEntries) }))
    .sort((left, right) => {
      if (left.kind !== right.kind) return kindOrder[left.kind] - kindOrder[right.kind];
      if (left.kind === "core" && right.kind === "core") {
        return (CORE_ROOT_INDEX.get(left.label) ?? 999) - (CORE_ROOT_INDEX.get(right.label) ?? 999);
      }
      return left.label.localeCompare(right.label, "zh-CN");
    });
}

export function variableEntryKey(entry: Pick<VariableUsageEntry, "scope" | "path">): string {
  return `${entry.scope}:${normalizeVariablePath(entry.path, entry.scope)}`;
}

export interface MergeExtractedVariableUsageResult {
  usage: VariableUsage;
  overflowCount: number;
}

const VALID_SCOPES = new Set<string>(VARIABLE_SCOPES);
const VALID_ACCESS = new Set<string>(VARIABLE_ACCESS_MODES);

function indexExtractedEntries(extracted: readonly VariableUsageEntry[]): Map<string, VariableUsageEntry> {
  const map = new Map<string, VariableUsageEntry>();
  for (const item of extracted) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.path !== "string" ||
      !VALID_SCOPES.has(item.scope) ||
      !VALID_ACCESS.has(item.access)
    ) {
      continue;
    }
    if (DISALLOWED_VARIABLE_PATH_CHARACTERS.test(item.path)) continue;
    const path = normalizeVariablePath(item.path, item.scope);
    if (!path || path.length > MAX_VARIABLE_PATH_LENGTH || DISALLOWED_VARIABLE_PATH_CHARACTERS.test(path)) continue;
    if (hasInvalidVariableWildcard(path, item.scope)) continue;
    const key = `${item.scope}:${path}`;
    const clearContainer =
      item.access === "write" && item.clearContainer === true && isPlayerSharedContainerPath(item.scope, path);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        scope: item.scope,
        path,
        access: item.access,
        source: "auto",
        ...(item.note ? { note: item.note } : {}),
        ...(clearContainer ? { clearContainer: true } : {}),
      });
    } else if (item.access === "write" && prev.access !== "write") {
      map.set(key, { ...prev, access: "write", ...(clearContainer ? { clearContainer: true } : {}) });
    } else if (clearContainer && !prev.clearContainer) {
      map.set(key, { ...prev, clearContainer: true });
    }
  }
  return map;
}

/**
 * Add only new paths or upgrade a matching read to write. The scan may not
 * cover all files, so never remove or relabel an existing declaration.
 */
export function mergeExtractedVariableUsage(
  existing: VariableUsage | null | undefined,
  extracted: readonly VariableUsageEntry[],
): MergeExtractedVariableUsageResult {
  const extractedByKey = indexExtractedEntries(extracted);
  const existingKeys = new Set<string>();
  const entries = (existing?.entries ?? []).map((entry) => {
    const key = variableEntryKey(entry);
    existingKeys.add(key);
    return entry.access === "read" && extractedByKey.get(key)?.access === "write"
      ? { ...entry, access: "write" as const }
      : entry;
  });
  const newEntries = [...extractedByKey.entries()]
    .filter(([key]) => !existingKeys.has(key))
    .map(([, entry]) => entry)
    .sort(compareEntries);
  const remainingSlots = Math.max(0, MAX_VARIABLE_USAGE_ENTRIES - entries.length);
  const accepted = newEntries.slice(0, remainingSlots);
  return {
    usage: { schemaVersion: 1, entries: [...entries, ...accepted] },
    overflowCount: newEntries.length - accepted.length,
  };
}

/**
 * Refresh automatically extracted entries against the current code while preserving
 * all explicit author confirmations (`source === "manual"`) and any entries carrying
 * custom notes from existing/legacy projects.
 */
export function syncExtractedVariableUsage(
  existing: VariableUsage | null | undefined,
  extracted: readonly VariableUsageEntry[],
): VariableUsage | null {
  const extractedByKey = indexExtractedEntries(extracted);
  const preserved: VariableUsageEntry[] = [];
  const preservedKeys = new Set<string>();

  for (const rawEntry of existing?.entries ?? []) {
    const normalizedPath = normalizeVariablePath(rawEntry.path, rawEntry.scope);
    if (!normalizedPath) continue;
    const hasNote = typeof rawEntry.note === "string" && rawEntry.note.trim().length > 0;
    if (rawEntry.source !== "manual" && !hasNote) continue;
    const key = `${rawEntry.scope}:${normalizedPath}`;
    if (preservedKeys.has(key)) continue;
    preservedKeys.add(key);
    const autoMatch = extractedByKey.get(key);
    const upgradedToWrite = rawEntry.access === "read" && autoMatch?.access === "write";
    const nextAccess = upgradedToWrite ? "write" : rawEntry.access;
    const clearContainer =
      nextAccess === "write" &&
      isPlayerSharedContainerPath(rawEntry.scope, normalizedPath) &&
      (autoMatch ? autoMatch.clearContainer === true : rawEntry.clearContainer === true);
    const nextRisk = classifyVariableWriteRisk({
      scope: rawEntry.scope,
      path: normalizedPath,
      access: nextAccess,
      clearContainer,
    });
    // Never turn a legacy read-only declaration into an explicit manual wide-scope write confirmation.
    const nextSource = upgradedToWrite && nextRisk !== null ? "auto" : rawEntry.source;
    const { clearContainer: _ignoredClear, ...baseEntry } = rawEntry;
    preserved.push({
      ...baseEntry,
      path: normalizedPath,
      access: nextAccess,
      source: nextSource,
      ...(clearContainer ? { clearContainer: true } : {}),
    });
  }

  // Keep explicit wide-scope confirmations ahead of ordinary preserved entries if capped at MAX_VARIABLE_USAGE_ENTRIES.
  preserved.sort((left, right) => {
    const leftWide = left.source === "manual" && classifyVariableWriteRisk(left) !== null ? 0 : 1;
    const rightWide = right.source === "manual" && classifyVariableWriteRisk(right) !== null ? 0 : 1;
    return leftWide - rightWide;
  });

  const autoAdditions = [...extractedByKey.entries()]
    .filter(([key]) => !preservedKeys.has(key))
    .map(([, entry]) => entry)
    .sort((left, right) => {
      if (left.access !== right.access) return left.access === "write" ? -1 : 1;
      if (left.scope !== right.scope) return left.scope.localeCompare(right.scope);
      return left.path.localeCompare(right.path, "zh-CN");
    });

  const keptPreserved = preserved.slice(0, MAX_VARIABLE_USAGE_ENTRIES);
  const remainingSlots = Math.max(0, MAX_VARIABLE_USAGE_ENTRIES - keptPreserved.length);
  const entries = [...keptPreserved, ...autoAdditions.slice(0, remainingSlots)];
  return entries.length > 0 ? { schemaVersion: 1, entries } : null;
}
