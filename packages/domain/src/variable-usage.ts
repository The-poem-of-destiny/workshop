export const CORE_VARIABLE_ROOTS = ["事件", "主角", "世界", "任务列表", "关系列表", "命运点数", "新闻"] as const;

export type CoreVariableRoot = (typeof CORE_VARIABLE_ROOTS)[number];

export const VARIABLE_SCOPES = ["stat_data", "message", "chat", "global"] as const;
export type VariableScope = (typeof VARIABLE_SCOPES)[number];

export const VARIABLE_ACCESS_MODES = ["read", "write"] as const;
export type VariableAccess = (typeof VARIABLE_ACCESS_MODES)[number];

export const VARIABLE_SOURCES = ["auto", "manual"] as const;
export type VariableSource = (typeof VARIABLE_SOURCES)[number];

export const MAX_VARIABLE_USAGE_ENTRIES = 200;
export const MAX_VARIABLE_PATH_LENGTH = 200;
export const MAX_VARIABLE_NOTE_LENGTH = 200;

export interface VariableUsageEntry {
  scope: VariableScope;
  path: string;
  access: VariableAccess;
  source: VariableSource;
  note?: string;
}

export interface VariableUsage {
  schemaVersion: 1;
  entries: VariableUsageEntry[];
}

export type VariableWriteRisk = "root" | "core_domain" | null;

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

export function isCoreVariableRoot(root: string): root is CoreVariableRoot {
  return CORE_ROOT_INDEX.has(root);
}

export function isWideScopeVariableWrite(
  entry: Pick<VariableUsageEntry, "scope" | "path" | "access">,
): VariableWriteRisk {
  if (entry.access !== "write") return null;
  const normalized = normalizeVariablePath(entry.path, entry.scope);
  if (normalized === "*") return "root";
  if (entry.scope === "stat_data") {
    const segments = parseVariablePathSegments(normalized, "stat_data");
    if (segments.length === 1 && isCoreVariableRoot(segments[0]!)) {
      return "core_domain";
    }
  }
  return null;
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
    } else if (normalizedEntry.path === "*") {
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

function indexExtractedEntries(extracted: readonly VariableUsageEntry[]): Map<string, VariableUsageEntry> {
  const map = new Map<string, VariableUsageEntry>();
  for (const item of extracted) {
    const path = normalizeVariablePath(item.path, item.scope);
    if (!path) continue;
    const key = `${item.scope}:${path}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        scope: item.scope,
        path,
        access: item.access,
        source: "auto",
        ...(item.note ? { note: item.note } : {}),
      });
    } else if (item.access === "write" && prev.access !== "write") {
      map.set(key, { ...prev, access: "write" });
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
