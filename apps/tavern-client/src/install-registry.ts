import { isRegExp } from "@workshop/domain";
import { InstallStorageError } from "./install-storage-error.js";

const INSTALL_RECORDS_VARIABLE = "cw_install_instances";
const INSTALL_RECORDS_UPDATED_AT_VARIABLE = "cw_install_instances_updated_at";
const INSTALL_RECORDS_STORAGE_PREFIX = "cw_install_instances_v1";

// Host worldbooks and regexes can be shared by different Workshop script IDs on this origin.
const INSTALL_LOCK = "creative-workshop:install-host";

let inProcessInstallQueue: Promise<void> = Promise.resolve();

function installLocks(): LockManager | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.locks;
}

export function withInstallLock<T>(operation: () => Promise<T>): Promise<T> {
  // Always serialize same-tab writes in-process (e.g. non-HTTPS LAN SillyTavern where
  // navigator.locks is unavailable), then layer Web Locks for cross-tab coordination when present.
  const run = async (): Promise<T> => {
    const locks = installLocks();
    return locks ? locks.request(INSTALL_LOCK, operation) : operation();
  };
  const previous = inProcessInstallQueue;
  let release!: () => void;
  inProcessInstallQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  return previous.then(async () => {
    try {
      return await run();
    } finally {
      release();
    }
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stringifyInstallRecordsEnvelope(updatedAt: number, records: Record<string, unknown>): string {
  return JSON.stringify({ updatedAt, records }, (_key, value) =>
    isRegExp(value) ? { $regexp: value.source, flags: value.flags } : value,
  );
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

function readStorageInstallRecords(forWrite: boolean): { updatedAt: number; records: Record<string, unknown> } | null {
  try {
    const raw = localStorage.getItem(installRecordsStorageKey());
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.records)) throw new InstallStorageError();
    const updatedAt =
      typeof parsed.updatedAt === "number" && Number.isSafeInteger(parsed.updatedAt) ? parsed.updatedAt : 0;
    return { updatedAt, records: parsed.records };
  } catch {
    // A scan can still use the legacy script snapshot. Never overwrite an unreadable newer table.
    if (forWrite) throw new InstallStorageError();
    return null;
  }
}

function writeStorageInstallRecords(value: string): boolean {
  try {
    const key = installRecordsStorageKey();
    localStorage.setItem(key, value);
    return localStorage.getItem(key) === value;
  } catch (error) {
    throw new InstallStorageError(isPlainRecord(error) && error.name === "QuotaExceededError");
  }
}

export function scriptVariables(): Record<string, unknown> {
  try {
    return getVariables({ type: "script", script_id: getScriptId() }) ?? {};
  } catch {
    return {};
  }
}

function installRecordSnapshot(forWrite = false): { updatedAt: number; records: Record<string, unknown> } {
  const vars = scriptVariables();
  const fromScript = isPlainRecord(vars[INSTALL_RECORDS_VARIABLE])
    ? (vars[INSTALL_RECORDS_VARIABLE] as Record<string, unknown>)
    : null;
  const scriptUpdatedAt =
    typeof vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] === "number" &&
    Number.isSafeInteger(vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE])
      ? (vars[INSTALL_RECORDS_UPDATED_AT_VARIABLE] as number)
      : 0;
  const fromStorage = readStorageInstallRecords(forWrite);
  // The host may expose a tab-local copy even after another tab saved. Prefer the newer
  // durable copy, including an empty table: unioning tables would resurrect deletions.
  if (
    fromStorage &&
    (!fromScript ||
      fromStorage.updatedAt > scriptUpdatedAt ||
      (scriptUpdatedAt === 0 && Object.keys(fromScript).length === 0))
  ) {
    // Freshly parsed from localStorage: already a detached object graph.
    return fromStorage;
  }
  if (!fromScript || Object.keys(fromScript).length === 0) {
    return { updatedAt: scriptUpdatedAt, records: {} };
  }
  // A cleared browser store can expose an older script snapshot. Deep-clone once
  // to isolate host script variables from caller mutations, and carry provenance
  // through unrelated saves without modifying the script itself.
  const records = cloneJson(fromScript);
  for (const record of Object.values(records)) {
    if (isPlainRecord(record) && isPlainRecord(record.instance) && isPlainRecord(record.baseline))
      record.scriptSnapshot = true;
  }
  return { updatedAt: scriptUpdatedAt, records };
}

export function readInstallRecords(): Record<string, unknown> {
  return installRecordSnapshot().records;
}

export async function saveInstallRecords<T>(update: (latest: Record<string, T>) => Record<string, T>): Promise<void> {
  const latest = installRecordSnapshot(true);
  const next = update(latest.records as Record<string, T>);
  // Preserve the legacy timestamp field and format while ensuring an operation under the
  // host lock always supersedes the last persisted snapshot, even in the same millisecond.
  const updatedAt = Math.max(Date.now(), latest.updatedAt + 1);
  if (!Number.isSafeInteger(updatedAt)) throw new InstallStorageError();
  const payload = stringifyInstallRecordsEnvelope(updatedAt, next);
  // Script variables are a read-only legacy source. Saving them can rewrite the entire character.
  if (!writeStorageInstallRecords(payload)) throw new InstallStorageError();
}
