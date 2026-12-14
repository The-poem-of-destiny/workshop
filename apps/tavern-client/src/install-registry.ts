import { createCharacterVariableHost, resolveCharacterPersistenceApi } from "./character-variables-host.js";
import { detectCurrentScriptUrl, normalizeWorkshopOrigin, resolveScriptRuntime } from "./lib.js";

const ORIGIN_VARIABLE = "cw_worker_origin";
const INSTALL_RECORDS_VARIABLE = "cw_install_instances";
const INSTALL_RECORDS_UPDATED_AT_VARIABLE = "cw_install_instances_updated_at";
const INSTALL_RECORDS_STORAGE_PREFIX = "cw_install_instances_v1";

const characterVariableHost = createCharacterVariableHost(
  {
    getVariables: (options) => getVariables(options),
    updateVariablesWith: (updater, options) => updateVariablesWith(updater, options),
  },
  () => resolveCharacterPersistenceApi(),
);

let cachedInstallRecords: Record<string, unknown> | null = null;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function serializeInstallRecords(records: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(records, (_key, value) =>
      value instanceof RegExp ? { $regexp: value.source, flags: value.flags } : value,
    ),
  ) as Record<string, unknown>;
}

function installRecordsStorageKey(): string {
  try {
    const id = getScriptId();
    if (typeof id === "string" && id.trim().length > 0) {
      return `${INSTALL_RECORDS_STORAGE_PREFIX}:${id.trim()}`;
    }
  } catch {
    // Fallback to shared key when getScriptId() is unavailable.
  }
  return INSTALL_RECORDS_STORAGE_PREFIX;
}

function readStorageInstallRecords(): { updatedAt: number; records: Record<string, unknown> } | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(installRecordsStorageKey());
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.records)) return null;
    const updatedAt = typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0;
    return { updatedAt, records: parsed.records };
  } catch {
    return null;
  }
}

function writeStorageInstallRecords(records: Record<string, unknown>, updatedAt: number): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(installRecordsStorageKey(), JSON.stringify({ updatedAt, records }));
    return true;
  } catch {
    return false;
  }
}

export const SCRIPT_RUNTIME = (() => {
  try {
    const script = typeof document !== "undefined" ? document.currentScript : null;
    const src = script instanceof HTMLScriptElement ? script.src : null;
    return resolveScriptRuntime(detectCurrentScriptUrl(src, new Error().stack), __CW_DEFAULT_ORIGIN__);
  } catch {
    return { channel: "stable" as const, defaultOrigin: __CW_DEFAULT_ORIGIN__ };
  }
})();

export function scriptVariables(): Record<string, unknown> {
  try {
    return getVariables({ type: "script", script_id: getScriptId() }) ?? {};
  } catch {
    return {};
  }
}

export function readInstallRecords(): Record<string, unknown> {
  if (cachedInstallRecords !== null) {
    return cloneJson(cachedInstallRecords);
  }
  const vars = scriptVariables();
  const fromScript = isPlainRecord(vars[INSTALL_RECORDS_VARIABLE])
    ? (vars[INSTALL_RECORDS_VARIABLE] as Record<string, unknown>)
    : null;
  const scriptUpdatedAt =
    typeof vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] === "number" &&
    Number.isFinite(vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] as number)
      ? (vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] as number)
      : 0;
  const fromStorage = readStorageInstallRecords();
  if (fromScript && fromStorage) {
    if (Object.keys(fromScript).length === 0 && scriptUpdatedAt === 0 && Object.keys(fromStorage.records).length > 0) {
      return cloneJson(fromStorage.records);
    }
    return cloneJson(fromStorage.updatedAt > scriptUpdatedAt ? fromStorage.records : fromScript);
  }
  if (fromScript) return cloneJson(fromScript);
  if (fromStorage) return cloneJson(fromStorage.records);
  return {};
}

export async function saveInstallRecords(records: Record<string, unknown>): Promise<void> {
  const serialized = serializeInstallRecords(records);
  const updatedAt = Date.now();
  const storageSaved = writeStorageInstallRecords(serialized, updatedAt);
  try {
    await saveScriptVariables((variables) => {
      variables[INSTALL_RECORDS_VARIABLE] = cloneJson(serialized);
      variables[INSTALL_RECORDS_UPDATED_AT_VARIABLE] = updatedAt;
    });
  } catch (error) {
    if (!storageSaved) throw error;
    console.warn("[CreativeWorkshop] script variable persistence failed; using localStorage backup", error);
  }
  // A rejected final write must leave the last persisted pending record visible to scans.
  cachedInstallRecords = serialized;
}

export async function saveCharacterVariables(
  updater: (variables: Record<string, unknown>) => Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return characterVariableHost.updateCharacterVariables(updater);
}

export async function saveScriptVariables(updater: (variables: Record<string, unknown>) => void): Promise<void> {
  await characterVariableHost.updateScriptVariables(getScriptId(), (variables) => {
    // A fallback host can pass its live table to the updater and still reject the write.
    const next = { ...variables };
    updater(next);
    return next;
  });
}

export function workshopOrigin(): string {
  const variables = scriptVariables();
  return normalizeWorkshopOrigin(variables[ORIGIN_VARIABLE], SCRIPT_RUNTIME.defaultOrigin);
}
