import { hasOwn } from "@workshop/domain";
import type { RecordSet } from "./install-model.js";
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

function writeRepairFlags(key: string, value: string): boolean {
  try {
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

// Only an explicit repair of a legacy record may persist an edit. Keep the
// old table read-only; flags can release an existing claim or finish a
// previously recorded move, never introduce a row, card, book or rule ID.
type Flags = {
  forget?: boolean;
  finish?: boolean;
  source?: boolean;
  dropBook?: boolean;
  dropStart?: boolean;
  dropCharacter?: boolean;
};

function applyFlags(record: RecordSet, flags: Flags) {
  const { instance, baseline } = record;
  if (flags.finish && record.pending) {
    if (flags.source && record.move) instance.location.worldbook = record.move.source;
    if (!record.move) instance.state = "clean";
    delete record.pending;
    delete record.move;
  }
  if (flags.dropBook) {
    instance.location.worldbook = null;
    instance.entryCount = 0;
    baseline.book = [];
  }
  if (flags.dropStart) {
    baseline.start = null;
    instance.startCount = 0;
    if (flags.dropCharacter) instance.location.character = null;
  }
}

function legacyRecords(forWrite = false) {
  const { updatedAt, records: raw } = installRecordSnapshot(forWrite);
  const records = raw as Record<string, RecordSet>;
  const key = installRecordsStorageKey().replace(INSTALL_RECORDS_STORAGE_PREFIX, "cw_install_repairs_v1");
  const edits = new Map<string, Flags>();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (isPlainRecord(saved) && saved.updatedAt === updatedAt && Array.isArray(saved.flags)) {
      for (const pair of saved.flags) {
        if (!Array.isArray(pair)) continue;
        const [id, flags] = pair;
        if (typeof id !== "string" || !hasOwn(records, id) || !isPlainRecord(flags)) continue;
        edits.set(id, flags);
        if (flags.forget) delete records[id];
        else applyFlags(records[id]!, flags);
      }
    }
  } catch {
    if (forWrite) throw new InstallStorageError();
  }
  return { records, edits, key, updatedAt };
}

export function readInstallRecords() {
  return legacyRecords().records;
}

export async function saveInstallRecords(
  update: (latest: Record<string, RecordSet>) => Record<string, RecordSet>,
): Promise<void> {
  const { records, edits, key, updatedAt } = legacyRecords(true);
  const next = update(records);
  for (const [id, before] of Object.entries(records)) {
    const after = next[id];
    if (before === after) continue;
    if (!after) {
      edits.set(id, { forget: true });
      continue;
    }
    const flags = edits.get(id) ?? {};
    if (before.pending && !after.pending) {
      flags.finish = true;
      if (before.move?.source === after.instance.location.worldbook) flags.source = true;
    }
    if (before.instance.location.worldbook && !after.instance.location.worldbook) flags.dropBook = true;
    if (before.baseline.start && !after.baseline.start) {
      flags.dropStart = true;
      if (!after.instance.location.character) flags.dropCharacter = true;
    }
    edits.set(id, flags);
  }
  if (!writeRepairFlags(key, JSON.stringify({ updatedAt, flags: [...edits] }))) throw new InstallStorageError();
}
