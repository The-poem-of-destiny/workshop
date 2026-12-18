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

// Host worldbooks and regexes can be shared by different Workshop script IDs on this origin.
const INSTALL_LOCK = "creative-workshop:install-host";

function installLocks(): LockManager | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.locks;
}

export async function withInstallLock<T>(operation: () => Promise<T>): Promise<T> {
  // Older embedded hosts may lack Web Locks. The manager still serializes within its own
  // instance and validates affected records, but concurrent writes from other tabs aren't safe.
  const locks = installLocks();
  return locks ? locks.request(INSTALL_LOCK, operation) : operation();
}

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
    const updatedAt =
      typeof parsed.updatedAt === "number" && Number.isSafeInteger(parsed.updatedAt) ? parsed.updatedAt : 0;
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

function installRecordSnapshot(): { updatedAt: number; records: Record<string, unknown> } {
  const vars = scriptVariables();
  const fromScript = isPlainRecord(vars[INSTALL_RECORDS_VARIABLE])
    ? (vars[INSTALL_RECORDS_VARIABLE] as Record<string, unknown>)
    : null;
  const scriptUpdatedAt =
    typeof vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] === "number" &&
    Number.isSafeInteger(vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE])
      ? (vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] as number)
      : 0;
  const fromStorage = readStorageInstallRecords();
  // The host may expose a tab-local copy even after another tab saved. Prefer the newer
  // durable copy, including an empty table: unioning tables would resurrect deletions.
  if (
    fromStorage &&
    (!fromScript ||
      fromStorage.updatedAt > scriptUpdatedAt ||
      (scriptUpdatedAt === 0 && Object.keys(fromScript).length === 0))
  ) {
    return fromStorage;
  }
  return { updatedAt: scriptUpdatedAt, records: fromScript ?? {} };
}

export function readInstallRecords(): Record<string, unknown> {
  return cloneJson(installRecordSnapshot().records);
}

export async function saveInstallRecords<T>(update: (latest: Record<string, T>) => Record<string, T>): Promise<void> {
  const latest = installRecordSnapshot();
  const serialized = serializeInstallRecords(update(cloneJson(latest.records) as Record<string, T>));
  // Preserve the legacy timestamp field and format while ensuring an operation under the
  // host lock always supersedes the last persisted snapshot, even in the same millisecond.
  const updatedAt = Math.max(Date.now(), latest.updatedAt + 1);
  const storageSaved = writeStorageInstallRecords(serialized, updatedAt);
  // A host-variable write alone can succeed in a tab-local cache. In coordinated mode
  // it must never be reported as committed when the other tabs cannot see the record.
  if (!storageSaved && installLocks()) {
    throw new Error("无法保存共享安装记录。请检查浏览器站点存储后重新扫描；不要清除已有安装记录。");
  }
  try {
    await saveScriptVariables((variables) => {
      variables[INSTALL_RECORDS_VARIABLE] = cloneJson(serialized);
      variables[INSTALL_RECORDS_UPDATED_AT_VARIABLE] = updatedAt;
    });
  } catch (error) {
    if (!storageSaved) throw error;
    console.warn("[CreativeWorkshop] script variable persistence failed; using localStorage backup", error);
  }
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
