import type { InstallInstance } from "@workshop/contracts/install";
import { hasOwn, isRegExp } from "@workshop/domain";
import type { StartContentPack } from "@workshop/domain/start-pack";
import {
  type ComparisonCache,
  type ComparisonCacheLookup,
  copy,
  isRow,
  type Row,
  type SessionComparison,
} from "./install-model.js";

const COMPARISON_CACHE_STORAGE_PREFIX = "cw_install_baselines_v1";
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_MAX_ENTRIES = 120;
const MAX_AUTHOR_TOKEN_VALUE = 1_000_000;
const FORBIDDEN_ENTRY_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface ComparisonCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface ComparisonCacheOptions {
  storage?: ComparisonCacheStorage | null;
  scriptId?: () => string | null | undefined;
  maxBytes?: number;
  maxEntries?: number;
  now?: () => number;
}

type PersistedComparisonEntry = {
  instanceId: string;
  projectId: string;
  version: string;
  character: string | null;
  worldbook: string | null;
  baseline: {
    book: Row[];
    regex: Row[];
    start: StartContentPack | null;
  };
  authorTokenEstimate?: InstallInstance["authorTokenEstimate"];
  updatedAt: number;
};

type ComparisonCacheEnvelope = {
  version: 1;
  entries: Record<string, PersistedComparisonEntry>;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultStorage(): ComparisonCacheStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function defaultScriptId(): string | null {
  try {
    if (typeof getScriptId === "function") {
      const id = getScriptId();
      if (typeof id === "string" && id.trim().length > 0) return id.trim();
    }
  } catch {
    // Fallback to unscoped key when getScriptId() is unavailable.
  }
  return null;
}

function storageKey(readScriptId: () => string | null | undefined): string {
  try {
    const id = readScriptId();
    if (typeof id === "string" && id.trim().length > 0) {
      return `${COMPARISON_CACHE_STORAGE_PREFIX}:${id.trim()}`;
    }
  } catch {
    // Fallback to unscoped key when scriptId lookup throws.
  }
  return COMPARISON_CACHE_STORAGE_PREFIX;
}

function serializeEnvelope(envelope: ComparisonCacheEnvelope): string {
  return JSON.stringify(envelope, (_key, value) =>
    isRegExp(value) ? { $regexp: value.source, flags: value.flags } : value,
  );
}

function createEmptyEntries(): Record<string, PersistedComparisonEntry> {
  return Object.create(null) as Record<string, PersistedComparisonEntry>;
}

function parseTokenRange(value: unknown): { min: number; max: number } | undefined {
  if (!isPlainRecord(value)) return undefined;
  const { min, max } = value;
  if (
    typeof min !== "number" ||
    !Number.isInteger(min) ||
    min < 0 ||
    min > MAX_AUTHOR_TOKEN_VALUE ||
    typeof max !== "number" ||
    !Number.isInteger(max) ||
    max < min ||
    max > MAX_AUTHOR_TOKEN_VALUE
  ) {
    return undefined;
  }
  return { min, max };
}

function parseAuthorTokenEstimate(value: unknown): InstallInstance["authorTokenEstimate"] | undefined {
  if (!isPlainRecord(value) || value.schemaVersion !== 1) return undefined;
  const constant = value.constant === undefined ? undefined : parseTokenRange(value.constant);
  const peak = value.peak === undefined ? undefined : parseTokenRange(value.peak);
  if ((value.constant !== undefined && !constant) || (value.peak !== undefined && !peak)) return undefined;
  if (constant && peak && peak.max < constant.min) return undefined;
  if (!constant && !peak) return undefined;
  return {
    schemaVersion: 1,
    ...(constant ? { constant } : {}),
    ...(peak ? { peak } : {}),
  };
}

function parseEntry(key: string, raw: unknown): PersistedComparisonEntry | null {
  if (FORBIDDEN_ENTRY_KEYS.has(key) || !isPlainRecord(raw)) return null;
  const instanceId = typeof raw.instanceId === "string" && raw.instanceId ? raw.instanceId : key;
  if (
    instanceId !== key ||
    typeof raw.projectId !== "string" ||
    !raw.projectId ||
    typeof raw.version !== "string" ||
    !raw.version ||
    (raw.character !== null && typeof raw.character !== "string") ||
    (raw.worldbook !== null && typeof raw.worldbook !== "string") ||
    !isPlainRecord(raw.baseline) ||
    !Array.isArray(raw.baseline.book) ||
    !Array.isArray(raw.baseline.regex) ||
    (raw.baseline.start !== null && !isPlainRecord(raw.baseline.start))
  ) {
    return null;
  }
  const book = raw.baseline.book;
  const regex = raw.baseline.regex;
  if (!book.every(isRow) || !regex.every(isRow)) return null;
  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0 ? raw.updatedAt : 0;
  const authorTokenEstimate = parseAuthorTokenEstimate(raw.authorTokenEstimate);
  return {
    instanceId,
    projectId: raw.projectId,
    version: raw.version,
    character: raw.character,
    worldbook: raw.worldbook,
    baseline: {
      book,
      regex,
      start: raw.baseline.start as StartContentPack | null,
    },
    ...(authorTokenEstimate ? { authorTokenEstimate } : {}),
    updatedAt,
  };
}

function parseEnvelope(raw: string): ComparisonCacheEnvelope {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || parsed.version !== 1 || !isPlainRecord(parsed.entries)) {
      return { version: 1, entries: createEmptyEntries() };
    }
    const entries = createEmptyEntries();
    for (const [key, value] of Object.entries(parsed.entries)) {
      if (FORBIDDEN_ENTRY_KEYS.has(key)) continue;
      const entry = parseEntry(key, value);
      if (entry) entries[key] = entry;
    }
    return { version: 1, entries };
  } catch {
    return { version: 1, entries: createEmptyEntries() };
  }
}

function toSessionComparison(entry: PersistedComparisonEntry): SessionComparison {
  return {
    character: entry.character,
    version: entry.version,
    book: copy(entry.baseline.book),
    regex: copy(entry.baseline.regex),
    start: copy(entry.baseline.start),
    ...(entry.authorTokenEstimate ? { authorTokenEstimate: copy(entry.authorTokenEstimate) } : {}),
  };
}

function findDirectComparison(
  entries: Record<string, PersistedComparisonEntry>,
  query: ComparisonCacheLookup,
): PersistedComparisonEntry | undefined {
  if (!hasOwn(entries, query.instanceId)) return undefined;
  const direct = entries[query.instanceId]!;
  if (direct.projectId !== query.projectId || direct.character !== query.character) return undefined;
  if (query.hasBook) {
    return direct.version === query.version && direct.baseline.book.length > 0 ? direct : undefined;
  }
  return direct.baseline.book.length === 0 ? direct : undefined;
}

function findMovedBookComparison(
  entries: Record<string, PersistedComparisonEntry>,
  query: ComparisonCacheLookup,
): PersistedComparisonEntry | undefined {
  if (!query.hasBook || query.character !== null || query.version === "unknown") return undefined;
  let best: PersistedComparisonEntry | undefined;
  for (const entry of Object.values(entries)) {
    if (
      entry.projectId === query.projectId &&
      entry.version === query.version &&
      entry.character === null &&
      entry.baseline.book.length > 0 &&
      entry.baseline.regex.length === 0 &&
      entry.baseline.start === null &&
      (!best || entry.updatedAt > best.updatedAt)
    ) {
      best = entry;
    }
  }
  return best;
}

function sortedOtherKeysByOldest(entries: Record<string, PersistedComparisonEntry>, protectedId: string): string[] {
  return Object.keys(entries)
    .filter((key) => key !== protectedId)
    .sort((a, b) => {
      const diff = (entries[a]?.updatedAt ?? 0) - (entries[b]?.updatedAt ?? 0);
      return diff !== 0 ? diff : a.localeCompare(b);
    });
}

/**
 * Best-effort, bounded LRU localStorage cache for journalFree comparison baselines.
 *
 * Strict invariants:
 * - Never writes to the ownership journal (`cw_install_instances_v1`) or script variables.
 * - Never grants ownership; lookup is only consulted after live host ownership is established.
 * - Never throws on storage unavailability, corruption, or QuotaExceededError.
 */
export function createComparisonCache(options: ComparisonCacheOptions = {}): ComparisonCache {
  const maxBytes = Math.max(1024, options.maxBytes ?? DEFAULT_MAX_BYTES);
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const now = options.now ?? (() => Date.now());
  const readScriptId = options.scriptId ?? defaultScriptId;
  const resolveStorage = (): ComparisonCacheStorage | null =>
    options.storage !== undefined ? options.storage : defaultStorage();

  let cachedKey: string | null = null;
  let cachedRaw: string | null = null;
  let cachedEnvelope: ComparisonCacheEnvelope | null = null;

  function readEnvelope(storage: ComparisonCacheStorage, key: string): ComparisonCacheEnvelope {
    try {
      const raw = storage.getItem(key);
      if (raw == null) {
        cachedKey = key;
        cachedRaw = null;
        cachedEnvelope = { version: 1, entries: createEmptyEntries() };
        return cachedEnvelope;
      }
      if (key === cachedKey && raw === cachedRaw && cachedEnvelope) {
        return cachedEnvelope;
      }
      const parsed = parseEnvelope(raw);
      cachedKey = key;
      cachedRaw = raw;
      cachedEnvelope = parsed;
      return parsed;
    } catch {
      cachedKey = null;
      cachedRaw = null;
      cachedEnvelope = null;
      return { version: 1, entries: createEmptyEntries() };
    }
  }

  function cloneEntries(entries: Record<string, PersistedComparisonEntry>): Record<string, PersistedComparisonEntry> {
    const next = createEmptyEntries();
    for (const key of Object.keys(entries)) {
      if (FORBIDDEN_ENTRY_KEYS.has(key)) continue;
      next[key] = entries[key]!;
    }
    return next;
  }

  function tryWrite(storage: ComparisonCacheStorage, key: string, envelope: ComparisonCacheEnvelope): boolean {
    try {
      const serialized = serializeEnvelope(envelope);
      storage.setItem(key, serialized);
      cachedKey = key;
      cachedRaw = serialized;
      cachedEnvelope = envelope;
      return true;
    } catch {
      cachedKey = null;
      cachedRaw = null;
      cachedEnvelope = null;
      return false;
    }
  }

  return {
    get(query: ComparisonCacheLookup): SessionComparison | undefined {
      const storage = resolveStorage();
      if (!storage) return undefined;
      const key = storageKey(readScriptId);
      const { entries } = readEnvelope(storage, key);
      const match = findDirectComparison(entries, query) ?? findMovedBookComparison(entries, query);
      return match ? toSessionComparison(match) : undefined;
    },

    set(instanceId: string, projectId: string, worldbook: string | null, comparison: SessionComparison): void {
      const storage = resolveStorage();
      if (!storage || !instanceId || FORBIDDEN_ENTRY_KEYS.has(instanceId) || !projectId || !comparison.version) return;
      const key = storageKey(readScriptId);
      const current = readEnvelope(storage, key);
      let maxUpdatedAt = 0;
      for (const entry of Object.values(current.entries)) {
        if (entry.updatedAt > maxUpdatedAt) maxUpdatedAt = entry.updatedAt;
      }
      const authorTokenEstimate = parseAuthorTokenEstimate(comparison.authorTokenEstimate);
      const nextEntry: PersistedComparisonEntry = {
        instanceId,
        projectId,
        version: comparison.version,
        character: comparison.character,
        worldbook,
        baseline: {
          book: copy(comparison.book),
          regex: copy(comparison.regex),
          start: copy(comparison.start),
        },
        ...(authorTokenEstimate ? { authorTokenEstimate } : {}),
        updatedAt: Math.max(now(), maxUpdatedAt + 1),
      };

      // Never wipe smaller existing entries if this single entry alone exceeds the byte budget.
      let singleSerialized: string;
      try {
        const singleEntries = createEmptyEntries();
        singleEntries[instanceId] = nextEntry;
        singleSerialized = serializeEnvelope({ version: 1, entries: singleEntries });
      } catch {
        return;
      }
      if (singleSerialized.length > maxBytes) return;

      const entries = cloneEntries(current.entries);
      entries[instanceId] = nextEntry;

      const evictOrder = sortedOtherKeysByOldest(entries, instanceId);
      let evictIndex = 0;
      while (Object.keys(entries).length > maxEntries && evictIndex < evictOrder.length) {
        delete entries[evictOrder[evictIndex++]!];
      }

      let envelope: ComparisonCacheEnvelope = { version: 1, entries };
      let serialized: string;
      try {
        serialized = serializeEnvelope(envelope);
      } catch {
        return;
      }
      while (serialized.length > maxBytes && evictIndex < evictOrder.length) {
        delete entries[evictOrder[evictIndex++]!];
        envelope = { version: 1, entries };
        serialized = serializeEnvelope(envelope);
      }
      if (serialized.length > maxBytes) return;

      if (tryWrite(storage, key, envelope)) return;

      // QuotaExceededError or transient origin space pressure: evict oldest entries and retry.
      while (evictIndex < evictOrder.length) {
        const remaining = evictOrder.length - evictIndex;
        const dropCount = Math.max(1, Math.ceil(remaining / 2));
        for (let i = 0; i < dropCount && evictIndex < evictOrder.length; i += 1) {
          delete entries[evictOrder[evictIndex++]!];
        }
        envelope = { version: 1, entries };
        if (tryWrite(storage, key, envelope)) return;
      }
    },

    delete(instanceId: string): void {
      const storage = resolveStorage();
      if (!storage || !instanceId) return;
      const key = storageKey(readScriptId);
      const current = readEnvelope(storage, key);
      if (!hasOwn(current.entries, instanceId)) return;
      const entries = cloneEntries(current.entries);
      delete entries[instanceId];
      if (Object.keys(entries).length === 0) {
        try {
          if (typeof storage.removeItem === "function") {
            storage.removeItem(key);
            cachedKey = key;
            cachedRaw = null;
            cachedEnvelope = { version: 1, entries: createEmptyEntries() };
            return;
          }
        } catch {
          // Fall through to overwriting with an empty envelope or silent degradation.
        }
        tryWrite(storage, key, { version: 1, entries: createEmptyEntries() });
        return;
      }
      tryWrite(storage, key, { version: 1, entries });
    },
  };
}
