import type { AuthorTokenEstimateContract, InstallInstance, TokenRangeContract } from "@workshop/contracts";
import { MAX_AUTHOR_TOKEN_ESTIMATE } from "@workshop/domain";
import type { ProjectSummary } from "../../api";
import { isInstalledVersionCurrent } from "./version-match";

const CACHE_STORAGE_KEY = "cw_author_token_estimates_v1";
const MAX_CACHE_ENTRIES = 500;

interface StoredCachePayload {
  schemaVersion: 1;
  items: Record<string, AuthorTokenEstimateContract>;
}

export type AuthorTokenEstimateCacheMap = Record<string, AuthorTokenEstimateContract>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidTokenRange(value: unknown): value is TokenRangeContract {
  return (
    isRecord(value) &&
    typeof value.min === "number" &&
    Number.isInteger(value.min) &&
    value.min >= 0 &&
    value.min <= MAX_AUTHOR_TOKEN_ESTIMATE &&
    typeof value.max === "number" &&
    Number.isInteger(value.max) &&
    value.max >= value.min &&
    value.max <= MAX_AUTHOR_TOKEN_ESTIMATE
  );
}

function normalizeAuthorTokenEstimate(value: unknown): AuthorTokenEstimateContract | null {
  if (!isRecord(value) || value.schemaVersion !== 1) return null;
  const constant =
    value.constant !== undefined ? (isValidTokenRange(value.constant) ? value.constant : null) : undefined;
  const peak = value.peak !== undefined ? (isValidTokenRange(value.peak) ? value.peak : null) : undefined;
  if (constant === null || peak === null) return null;
  if (!constant && !peak) return null;
  if (constant && peak && peak.max < constant.min) return null;
  return {
    schemaVersion: 1,
    ...(constant ? { constant: { min: constant.min, max: constant.max } } : {}),
    ...(peak ? { peak: { min: peak.min, max: peak.max } } : {}),
  };
}

function sameRange(a?: TokenRangeContract, b?: TokenRangeContract): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.min === b.min && a.max === b.max;
}

function sameAuthorEstimate(a?: AuthorTokenEstimateContract, b?: AuthorTokenEstimateContract): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return sameRange(a.constant, b.constant) && sameRange(a.peak, b.peak);
}

export function hasUsableAuthorTokenEstimate(
  estimate: AuthorTokenEstimateContract | null | undefined,
): estimate is AuthorTokenEstimateContract {
  return Boolean(estimate && (estimate.constant || estimate.peak));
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
      const normalized = normalizeAuthorTokenEstimate(value);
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
    const entries = Object.entries(items);
    const bounded =
      entries.length > MAX_CACHE_ENTRIES
        ? Object.fromEntries(entries.slice(entries.length - MAX_CACHE_ENTRIES))
        : items;
    const payload: StoredCachePayload = { schemaVersion: 1, items: bounded };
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
    const normalized = normalizeAuthorTokenEstimate(estimate);
    if (normalized) {
      if (sameAuthorEstimate(store[key], normalized)) continue;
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

/**
 * Resolves the author-provided token estimate for a specific installed version:
 * 1. Host-persisted estimate on the installed instance record (exact version).
 * 2. Local browser cache keyed by (projectId, installedVersion).
 * 3. Online project summary ONLY when the installed version matches the current published version.
 */
export function resolveInstanceAuthorTokenEstimate(
  instance: InstallInstance,
  project: ProjectSummary | null | undefined,
  storageOrCache?: Pick<Storage, "getItem"> | AuthorTokenEstimateCacheMap | null,
): AuthorTokenEstimateContract | null {
  const fromHost = normalizeAuthorTokenEstimate(instance.authorTokenEstimate);
  if (fromHost) return fromHost;
  const cached =
    storageOrCache && !isStorageReader(storageOrCache)
      ? instance.projectId && instance.version && instance.version !== "unknown"
        ? (storageOrCache[cacheKey(instance.projectId, instance.version)] ?? null)
        : null
      : readCachedAuthorTokenEstimate(instance.projectId, instance.version, storageOrCache);
  if (cached) return cached;
  if (project && isInstalledVersionCurrent(instance, project)) {
    const fromProject = normalizeAuthorTokenEstimate(project.authorTokenEstimate);
    if (fromProject) return fromProject;
  }
  return null;
}
