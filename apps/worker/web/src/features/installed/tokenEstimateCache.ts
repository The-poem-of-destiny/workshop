import type { AuthorTokenEstimateContract, InstallInstance } from "@workshop/contracts";
import { parseAuthorTokenEstimate, projectAuthorTokenEstimateSummary } from "@workshop/domain";
import type { ProjectBatchResponse } from "../../api";
import { isInstalledVersionCurrent } from "./version-match";

const CACHE_STORAGE_KEYS = {
  authorTokenEstimate: "cw_author_token_estimates_v1",
  aiTokenEstimate: "cw_ai_token_estimates_v1",
};
type EstimateField = keyof typeof CACHE_STORAGE_KEYS;
const MAX_CACHE_ENTRIES = 500;
const MAX_CACHE_CHARS = 500_000;

interface StoredCachePayload {
  schemaVersion: 1;
  items: Record<string, AuthorTokenEstimateContract>;
}

type EstimateCacheMap = StoredCachePayload["items"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cacheKey(projectId: string, version: string): string {
  return `${projectId}\u0000${version}`;
}

function readCacheStore(field: EstimateField, storage?: Pick<Storage, "getItem">): EstimateCacheMap {
  try {
    const target = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!target) return {};
    const raw = target.getItem(CACHE_STORAGE_KEYS[field]);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !isRecord(parsed.items)) return {};
    const result: EstimateCacheMap = {};
    for (const [key, value] of Object.entries(parsed.items)) {
      const normalized = parseAuthorTokenEstimate(value);
      if (normalized) result[key] = normalized;
    }
    return result;
  } catch {
    return {};
  }
}

export function readTokenEstimateCache(storage?: Pick<Storage, "getItem">) {
  return {
    authorTokenEstimate: readCacheStore("authorTokenEstimate", storage),
    aiTokenEstimate: readCacheStore("aiTokenEstimate", storage),
  };
}

function writeCacheStore(field: EstimateField, items: EstimateCacheMap, storage?: Pick<Storage, "setItem">): void {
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
    target.setItem(CACHE_STORAGE_KEYS[field], JSON.stringify(payload));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function writeCachedTokenEstimates(
  updates: readonly Pick<InstallInstance, "projectId" | "version" | EstimateField>[],
  storage?: Pick<Storage, "getItem" | "setItem">,
): void {
  for (const field of ["authorTokenEstimate", "aiTokenEstimate"] as const) {
    if (!updates.some((item) => item[field] !== undefined)) continue;
    const store = readCacheStore(field, storage);
    let dirty = false;
    for (const { projectId, version, [field]: estimate } of updates) {
      if (!projectId || !version || version === "unknown" || estimate === undefined) continue;
      const key = cacheKey(projectId, version);
      const normalized = parseAuthorTokenEstimate(estimate);
      if (JSON.stringify(store[key] ?? null) === JSON.stringify(normalized)) continue;
      // Re-insert so recently written versions stay newest under bounded eviction.
      delete store[key];
      if (normalized) store[key] = normalized;
      dirty = true;
    }
    if (dirty) writeCacheStore(field, store, storage);
  }
}

export function resolveInstanceTokenEstimates(
  instance: InstallInstance,
  project: ProjectBatchResponse["items"][number] | null | undefined,
  cache: ReturnType<typeof readTokenEstimateCache>,
) {
  // A published version may receive annotations after installation. Labels alone cannot identify its entries.
  const key =
    instance.projectId && instance.version && instance.version !== "unknown"
      ? cacheKey(instance.projectId, instance.version)
      : null;
  const current = project?.id === instance.projectId && isInstalledVersionCurrent(instance, project);
  function resolve(field: EstimateField): AuthorTokenEstimateContract | null {
    const local = (key && cache[field][key]) || parseAuthorTokenEstimate(instance[field]);
    if (!current || project?.[field] === undefined) return local;
    const online = parseAuthorTokenEstimate(project[field]);
    if (project.publishedVersionId !== instance.version) {
      return field === "aiTokenEstimate" ? local : (local ?? projectAuthorTokenEstimateSummary(online));
    }
    if (project.tokenEntriesOmitted && local?.entries) return { schemaVersion: 1, ...online, entries: local.entries };
    return online;
  }
  return { authorTokenEstimate: resolve("authorTokenEstimate"), aiTokenEstimate: resolve("aiTokenEstimate") };
}
