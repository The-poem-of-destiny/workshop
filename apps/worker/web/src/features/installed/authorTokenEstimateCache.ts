import type { AuthorTokenEstimateContract, InstallInstance } from "@workshop/contracts";
import { parseAuthorTokenEstimate, projectAuthorTokenEstimateSummary } from "@workshop/domain";
import type { ProjectBatchResponse } from "../../api";
import { isInstalledVersionCurrent } from "./version-match";

const CACHE_STORAGE_KEY = "cw_author_token_estimates_v1";
const MAX_CACHE_ENTRIES = 500;
const MAX_CACHE_CHARS = 500_000;

interface StoredCachePayload {
  schemaVersion: 1;
  items: Record<string, AuthorTokenEstimateContract>;
}

export type AuthorTokenEstimateCacheMap = Record<string, AuthorTokenEstimateContract>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cacheKey(projectId: string, version: string): string {
  return `${projectId}\u0000${version}`;
}

export function readAuthorTokenEstimateCache(storage?: Pick<Storage, "getItem"> | null): AuthorTokenEstimateCacheMap {
  try {
    const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return {};
    const raw = target.getItem(CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !isRecord(parsed.items)) return {};
    const result: AuthorTokenEstimateCacheMap = {};
    for (const [key, value] of Object.entries(parsed.items)) {
      const normalized = parseAuthorTokenEstimate(value);
      if (normalized) result[key] = normalized;
    }
    return result;
  } catch {
    return {};
  }
}

function writeCacheStore(items: AuthorTokenEstimateCacheMap, storage?: Pick<Storage, "setItem"> | null): void {
  try {
    const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return;
    const bounded = Object.entries(items).slice(-MAX_CACHE_ENTRIES);
    let remaining = MAX_CACHE_CHARS;
    for (let i = bounded.length - 1; i >= 0; i--) {
      const size = JSON.stringify(bounded[i]).length;
      if (size > remaining) bounded.splice(i, 1);
      else remaining -= size;
    }
    const payload: StoredCachePayload = { schemaVersion: 1, items: Object.fromEntries(bounded) };
    target.setItem(CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function readCachedAuthorTokenEstimate(
  projectId: string,
  version: string,
  storage?: Pick<Storage, "getItem"> | null,
): AuthorTokenEstimateContract | null {
  if (!projectId || !version || version === "unknown") return null;
  const store = readAuthorTokenEstimateCache(storage);
  return store[cacheKey(projectId, version)] ?? null;
}

export function writeCachedAuthorTokenEstimates(
  updates: ReadonlyArray<{
    projectId: string;
    version: string;
    estimate: AuthorTokenEstimateContract | null | undefined;
  }>,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): void {
  if (updates.length === 0) return;
  const store = readAuthorTokenEstimateCache(storage);
  let dirty = false;
  for (const { projectId, version, estimate } of updates) {
    if (!projectId || !version || version === "unknown") continue;
    const key = cacheKey(projectId, version);
    const normalized = parseAuthorTokenEstimate(estimate);
    if (normalized) {
      if (JSON.stringify(store[key]) === JSON.stringify(normalized)) continue;
      // Re-insert so recently written versions stay newest under bounded eviction.
      delete store[key];
      store[key] = normalized;
      dirty = true;
    } else if (key in store) {
      delete store[key];
      dirty = true;
    }
  }
  if (dirty) writeCacheStore(store, storage);
}

export function writeCachedAuthorTokenEstimate(
  projectId: string,
  version: string,
  estimate: AuthorTokenEstimateContract | null | undefined,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): void {
  writeCachedAuthorTokenEstimates([{ projectId, version, estimate }], storage);
}

function isStorageReader(
  value: Pick<Storage, "getItem"> | AuthorTokenEstimateCacheMap | null | undefined,
): value is Pick<Storage, "getItem"> {
  return Boolean(value && typeof (value as Pick<Storage, "getItem">).getItem === "function");
}

export function resolveInstanceAuthorTokenEstimate(
  instance: InstallInstance,
  project: ProjectBatchResponse["items"][number] | null | undefined,
  storageOrCache?: Pick<Storage, "getItem"> | AuthorTokenEstimateCacheMap | null,
): AuthorTokenEstimateContract | null {
  // A published version may receive annotations after installation. Labels alone cannot identify its entries.
  const cached =
    storageOrCache && !isStorageReader(storageOrCache)
      ? instance.projectId && instance.version && instance.version !== "unknown"
        ? (storageOrCache[cacheKey(instance.projectId, instance.version)] ?? null)
        : null
      : readCachedAuthorTokenEstimate(instance.projectId, instance.version, storageOrCache);
  const local = cached ?? parseAuthorTokenEstimate(instance.authorTokenEstimate);
  if (
    project?.id === instance.projectId &&
    project.authorTokenEstimate !== undefined &&
    isInstalledVersionCurrent(instance, project)
  ) {
    const online = parseAuthorTokenEstimate(project.authorTokenEstimate);
    if (project.publishedVersionId !== instance.version) return local ?? projectAuthorTokenEstimateSummary(online);
    if (project.tokenEntriesOmitted && cached?.entries) return { schemaVersion: 1, ...online, entries: cached.entries };
    return online;
  }
  return local;
}
