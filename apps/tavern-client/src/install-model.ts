import type {
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallScan,
} from "@workshop/contracts/install";
import type {
  WorldbookToggleChange,
  WorldbookToggleSkippedItem,
  WorldbookToggleUpdatedItem,
} from "@workshop/contracts/worldbook-manager";
import { cloneValue, isRegExp } from "@workshop/domain";
import { extractStartPackEntries, type PackKind, type StartContentPack } from "@workshop/domain/start-pack";
import type { ConflictPlanState } from "./conflict-disable.js";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import {
  entryIdentity,
  LEGACY_META_BLOCK,
  LEGACY_META_END,
  LEGACY_META_START,
  stripCanonicalEntryContent,
  stripEntryIdentity,
} from "./workshop-yaml.js";
export type Row = {
  [key: string]: unknown;
  uid?: number;
  id?: string;
  name?: string;
  comment?: string;
  content?: string;
  enabled?: boolean;
  script_name?: string;
  replace_string?: string;
  extensions?: Row;
  extra?: Row;
  cw_project_id?: string;
  cw_project_version?: string;
  cw_entry_key?: string;
  cw_instance_id?: string;
  schemaVersion?: number;
  projectId?: string;
  installedVersion?: string;
  characterAvatar?: string;
  entries?: { regexId: string; entryKey: string; installedVersion?: string }[];
};
export type Identity = {
  startSlot?: string;
  regexCopy?: string;
  projectId: string;
  version: string;
  key: string;
  instanceId?: string;
  format?: "native" | "legacy";
};
export type RecordSet = {
  instance: InstallInstance;
  baseline: { book: Row[]; regex: Row[]; start?: StartContentPack | null };
  pending?: boolean;
  scriptSnapshot?: boolean;
  move?: { source: string; keys: string[] };
  regexRuleKeys?: Record<string, string>;
};
// A book → card update may still name the former book until the old
// journal is finalized. The recorded components identify the pending slot.
export function isPendingCard(record: RecordSet) {
  const { pending, move, baseline } = record;
  return Boolean(pending && !move && !baseline.book.length && (baseline.regex.length || baseline.start));
}

// Completed native book-only records are comparison hints. Pending moves and
// card components still need their durable ownership and recovery information.
export function isBookHistory(record: RecordSet | undefined): boolean {
  if (!record || record.pending || record.move || record.regexRuleKeys) return false;
  const { instance, baseline } = record;
  return (
    instance.source === "native" &&
    !!instance.location.worldbook &&
    !instance.location.character &&
    instance.entryCount > 0 &&
    !instance.regexCount &&
    !instance.startCount &&
    !baseline.regex.length &&
    !baseline.start
  );
}

// Book-only updates can bypass storage, leaving an older version in the registry.
export function recordedBaseline(record: RecordSet | undefined, version: string) {
  if (!record || record.pending || record.instance.state === "baselineUnknown") return;
  if (record.instance.version !== version) return;
  return record.baseline;
}

// Supersede a stale comparison only on a confirmed durable replacement at
// this exact project and book. Never discard pending or card-linked claims.
export function supersededBookHistory(records: Snapshot["records"], next: InstallInstance) {
  return Object.entries(records).filter(
    ([id, record]) =>
      id !== next.instanceId &&
      isBookHistory(record) &&
      record.instance.projectId === next.projectId &&
      record.instance.location.worldbook === next.location.worldbook,
  );
}

export type Snapshot = {
  names: string[];
  availableNames?: string[];
  character: string | null;
  books: Map<string, Row[]>;
  regex: Row[];
  packs?: Partial<Record<PackKind, unknown>>;
  failures: InstallScan["failures"];
  bindings: { primary: string | null; additional: string[] };
  records: Record<string, RecordSet>;
  regexRewriteWarning?: string | null;
  regexSubstitutions?: Record<string, number>;
  globalRegexIds: string[] | null;
};
export type Group = {
  comparison?: InstallFingerprint;
  worldbookUnchanged?: boolean;
  startSlot?: string;
  regexCopy?: string;
  instance: InstallInstance;
  book: Row[];
  regex: Row[];
  start: StartContentPack | null;
  bookFormat?: "native" | "legacy";
  regexFormat?: "native" | "legacy";
  invalid?: boolean;
  seenBooks?: Set<string>;
};
export type RepairTarget =
  | { kind: "rebuild-index"; worldbook: string }
  | { kind: "remove-book-entry"; worldbook: string; row: Row }
  | { kind: "remove-book-group"; worldbook: string; rows: Row[]; instanceId?: string }
  | { kind: "remove-regex"; character: string; row: Row }
  | { kind: "recover-move"; instanceId: string; source: string; destination: string; keep: string }
  | { kind: "recover-record"; instanceId: string }
  | { kind: "clear-pending"; instanceId: string }
  | { kind: "prune-records"; keepInstanceId: string | null; pruneInstanceIds: string[]; mode: "book" | "start" }
  | { kind: "remove-start-pack"; character: string; rawKey: string; pruneInstanceIds?: string[] }
  | { kind: "reset-start-container"; character: string };
export type Discovery = {
  vacantRecords: string[];
  groups: Map<string, Group>;
  scan: InstallScan;
  ambiguousBooks: Set<string>;
  startContainerReasons: Set<string>;
  regexClaims: Map<string, Identity[]>;
  // null means another book or malformed record may still claim an ordinary UUID.
  legacyRegexRecords: Map<Row, string[]> | null;
  repairTargets: Map<string, RepairTarget>;
};
export type InstallFingerprint = {
  book: string;
  regex: string;
  start: string;
  character?: string;
  contents: string[];
  authorTokenEstimate?: InstallInstance["authorTokenEstimate"];
  aiTokenEstimate?: InstallInstance["aiTokenEstimate"];
};
export type SessionComparison = { version: string; regex: string; start: string };
export type LegacyComparisonLookup = (group: Group) => { version: string; fingerprint: InstallFingerprint } | undefined;
export interface ComparisonCache {
  legacyLookup?(): LegacyComparisonLookup;
  get(instanceId: string): SessionComparison | undefined;
  set(instanceId: string, comparison: SessionComparison): void;
  delete(instanceId: string): void;
}
export type CleanupTargets = {
  bookRowsByBook: Map<string, Row[]>;
  regexRows: Row[];
  recordIds: string[];
  manifestProjectId?: string;
};
export type DuplicateCollisionTarget = {
  kind: "worldbook" | "regex";
  location: string;
  ownerProjectId: string;
  entryName: string;
  rows: Row[];
};
export type Plan = {
  keepStart: boolean;
  keepRegex: boolean;
  // A receipt identifies the reviewed source. The scan identifies the native
  // destination after moving a book or assigning a new regex copy.
  priorRuleIds?: Map<string, string>;
  destinationId: string;
  fingerprint?: InstallFingerprint;
  cleanup: CleanupTargets;
  duplicateCollisionTargets?: Map<string, DuplicateCollisionTarget>;
  snapshot: Snapshot;
  scopeWorldbooks: string[];
  old: Group | null | undefined;
  book: Row[];
  regex: Row[];
  start: StartContentPack | null;
  intent: InstallIntent;
  result: InstallPreview;
  conflictPlanState?: ConflictPlanState;
};
export function isRow(value: unknown): value is Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fields = Object.entries(value);
  for (const [key, field] of fields) {
    if (["extensions", "extra"].includes(key) && field !== undefined && !isRow(field)) return false;
    if (
      ["content", "id", "name", "comment", "script_name", "replace_string"].includes(key) &&
      field !== undefined &&
      typeof field !== "string"
    )
      return false;
  }
  return true;
}
// A manager toggle and an author-specified macro mode are explicit requirements,
// including when the reviewed visible value already looks correct.
export type ScopedRegexOptions = {
  enabledIds?: readonly string[];
  substituteIds?: readonly string[];
  /** Reviewed one-to-one rule identity changes, from old ID to new ID. */
  renames?: readonly [string, string][];
};

export type ScopedConflictDisable = (
  name: string,
  readRows: () => Promise<Row[]>,
  select: (rows: Row[]) => WorldbookToggleChange[],
  checkOperation?: () => void,
) => Promise<{
  updated: WorldbookToggleUpdatedItem[];
  skipped: WorldbookToggleSkippedItem[];
  saved: boolean;
  changedUids: ReadonlySet<number>;
} | null>;

export interface InstallHost {
  character(): string | null;
  names(): string[];
  bindings(): { primary: string | null; additional: string[] };
  book(name: string): Promise<Row[]>;
  // True only when the raw cache agrees with a fresh server read. Unsupported hosts return false.
  verifyBookSave?(name: string): Promise<boolean>;
  verifyBookProjectSave?(name: string, projectId: string, expected: Row[]): Promise<boolean | undefined>;
  regex(): Row[];
  regexSubstitutions?(character: string): Record<string, number> | undefined;
  preflightRegex?(before: Row[], after: Row[], options?: ScopedRegexOptions): Promise<void>;
  preflightScopedRegex?(before: Row[], after: Row[], options?: ScopedRegexOptions): Promise<string | null>;
  applyScopedRegex?(
    before: Row[],
    after: Row[],
    reviewed: string,
    checkContext?: () => void,
    options?: ScopedRegexOptions,
  ): Promise<boolean>;
  globalRegexIds?(): string[];
  regexRewriteWarning?(character: string | null, rows: readonly Row[]): string | null;
  packs?(): Partial<Record<PackKind, unknown>>;
  preflightScopedBook?(name: string, before: Row[], after: Row[]): Promise<string | null>;
  applyScopedBook?(
    name: string,
    before: Row[],
    after: Row[],
    reviewed: string,
    checkContextAndCancelled?: () => void,
  ): Promise<boolean>;
  updateBook(name: string, update: (rows: Row[]) => Row[]): Promise<unknown>;
  disableBookEntries?(name: string, select: (rows: Row[]) => ReadonlySet<number>): Promise<void>;
  disableScopedBookConflicts?: ScopedConflictDisable;
  updateRegex(update: (rows: Row[]) => Row[], options?: ScopedRegexOptions): Promise<unknown>;
  preflightStart?(before: unknown, after: unknown, options?: { allowReset?: boolean }): Promise<string | undefined>;
  verifyStoredOpening?(projectId: string, expected: unknown): Promise<void>;
  updatePack?(
    kind: PackKind,
    update: (current: unknown) => unknown,
    options?: { allowReset?: boolean; reviewed?: string; checkOperation?: () => void },
  ): Promise<unknown>;
  createBook(name: string): Promise<unknown>;
  records(): Record<string, RecordSet>;
  saveRecords(update: (latest: Record<string, RecordSet>) => Record<string, RecordSet>): Promise<unknown>;
  comparisonCache?: ComparisonCache;
  withInstallLock?<T>(operation: () => Promise<T>): Promise<T>;
  uuid(): string;
}
export function requireOpeningWriter(
  host: InstallHost,
): asserts host is InstallHost & Required<Pick<InstallHost, "packs" | "updatePack">> {
  if (!host.packs || !host.updatePack)
    throw new Error(
      "当前环境无法单独保存开局设定，整卡保存可能清空提示词。请用酒馆助手 4.13.1 和 SillyTavern 1.19.1 重新打开后再试。",
    );
}

export const MANIFEST = "poem-workshop-character-regex-meta:v1\n";
export const REGEX_RECORD = "poem-workshop-regex-meta:v1\n";
export const guidance = "请先备份相关世界书或角色卡，再按提示预览确认清理，或核对后重新安装。";
export const copy = <T>(value: T): T => cloneValue(value);
export function stable(value: unknown): string {
  if (isRegExp(value)) return stable({ $regexp: value.source, flags: value.flags });
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export function canonicalWorldbookPayload(row: Row): Row {
  const cleaned = copy(row);
  for (const field of [cleaned.extra, cleaned.extensions]) {
    if (field) {
      for (const key of ["cw_project_id", "cw_project_version", "cw_entry_key", "cw_instance_id"]) {
        delete field[key];
      }
    }
  }
  if (cleaned.extra && Object.keys(cleaned.extra).length === 0) delete cleaned.extra;
  if (cleaned.extensions && Object.keys(cleaned.extensions).length === 0) delete cleaned.extensions;
  // SillyTavern migrates TavernHelper's default empty character filter to [] on load.
  // Reuse the helper default only for comparison, keeping actual filter rules intact.
  if (Array.isArray(cleaned.characterFilter) && cleaned.characterFilter.length === 0) delete cleaned.characterFilter;
  const projected = projectWorldbook(cleaned);
  delete projected.uid;
  if (typeof projected.content === "string") {
    projected.content = stripCanonicalEntryContent(projected.content);
  }
  return projected;
}

function canonicalPayload(kind: InstallDiff["kind"], row: Row): Row {
  if (kind === "regex") return projectRegex(row);
  if (kind === "worldbook") return canonicalWorldbookPayload(row);
  const result = copy(row);
  delete result.uid;
  if (result.extensions) {
    delete result.extensions.cw_instance_id;
  }
  return result;
}
export function identity(row: Row): Identity | null {
  const content = String(row.content ?? "");
  const yaml = entryIdentity(content);
  if (yaml) {
    for (const meta of [row.extra, row.extensions]) {
      if (
        meta?.cw_project_id &&
        (meta.cw_project_id !== yaml.projectId ||
          meta.cw_entry_key !== yaml.key ||
          meta.cw_project_version !== yaml.version)
      )
        throw new Error("正文与原生身份冲突");
    }
    // A prose example of the prefix is not a competing legacy identity.
    if (/<%#\s*poem-workshop-meta:v1-start|poem-workshop-meta:v1-end\s*-?%>/.test(content)) {
      const withoutNative = stripEntryIdentity(content, { keepLegacy: true });
      if (withoutNative === content) throw new Error("新旧正文身份冲突");
      const legacy = identity({
        ...row,
        content: withoutNative,
      });
      if (!legacy || legacy.projectId !== yaml.projectId || legacy.key !== yaml.key || legacy.version !== yaml.version)
        throw new Error("新旧正文身份冲突");
    }
    return { ...yaml, format: "native" };
  }
  let meta: Row = row.extensions?.cw_project_id ? row.extensions : (row.extra ?? row.extensions ?? {});
  if (content.includes("poem-workshop-meta:v1-start") || content.includes("poem-workshop-meta:v1-end")) {
    const blocks = [...content.matchAll(LEGACY_META_BLOCK)];
    const startCount = [...content.matchAll(LEGACY_META_START)].length;
    const endCount = [...content.matchAll(LEGACY_META_END)].length;
    if (
      !blocks.length ||
      startCount !== blocks.length ||
      endCount !== blocks.length ||
      content.split("poem-workshop-meta:v1-start").length - 1 !== blocks.length ||
      content.split("poem-workshop-meta:v1-end").length - 1 !== blocks.length
    )
      throw new Error("正文身份块损坏");
    const values = blocks.map((block) => {
      const parsed: unknown = JSON.parse(block[1]!);
      if (
        !isRow(parsed) ||
        typeof parsed.cw_project_name_display !== "string" ||
        !["string", "number"].includes(typeof parsed.cw_name_format_version)
      )
        throw new Error("正文身份字段不完整");
      return parsed;
    });
    if (new Set(values.map((v) => stable([v.cw_project_id, v.cw_entry_key, v.cw_project_version]))).size !== 1)
      throw new Error("正文存在冲突身份");
    meta = values[0]!;
  }
  if (!meta.cw_project_id) {
    return null;
  }
  if (
    typeof meta.cw_project_id !== "string" ||
    typeof meta.cw_entry_key !== "string" ||
    !meta.cw_entry_key ||
    typeof meta.cw_project_version !== "string" ||
    !meta.cw_project_version
  )
    throw new Error("缺少明确项目、版本或唯一条目身份");
  const native = row.extra ?? row.extensions;
  const instanceId =
    meta.cw_instance_id ??
    (native?.cw_project_id === meta.cw_project_id && native.cw_entry_key === meta.cw_entry_key
      ? native.cw_instance_id
      : undefined);
  return {
    projectId: meta.cw_project_id,
    key: meta.cw_entry_key,
    version: meta.cw_project_version,
    instanceId,
    format: "legacy",
  };
}
export const REGEX_UNVERSIONED_REASON = "正则缺少有效的版本或安装记录";

// Recognize legacy creative_workshop:<projectId>:... IDs so unversioned regex blockers
// remain scoped to that project instead of blocking unrelated character regexes.
const SCOPABLE_UNVERSIONED_REGEX_ID = /^creative_workshop:([^:]+):/;

export function unversionedRegexProject(row: Row): string | undefined {
  if (typeof row.id !== "string") return;
  const match = SCOPABLE_UNVERSIONED_REGEX_ID.exec(row.id);
  const projectId = match?.[1]?.trim();
  if (projectId && projectId !== "v1") return projectId;
}

export function regexIdentity(row: Row): Identity | null {
  if (row.extensions?.cw_instance_id) {
    const id = identity({ extensions: row.extensions });
    return id ? { ...id, format: "native" } : null;
  }
  const match = /^creative_workshop:([^:]+):v1:([^:]+):([^:]*)$/.exec(String(row.id ?? ""));
  if (match && match[3]) {
    const decode = (v: string) => v.replace(/%3A/gi, ":").replace(/%25/gi, "%");
    return { projectId: match[1]!, key: decode(match[2]!), version: decode(match[3]), format: "legacy" };
  }
  if (/^(creative_workshop:|cw-)/.test(String(row.id ?? ""))) throw new Error(REGEX_UNVERSIONED_REASON);
  return null;
}
export function countStartEntries(pack: StartContentPack | null | undefined): number {
  return pack ? pack.openings.length + pack.contents.length : 0;
}
function flattenStartPack(pack: StartContentPack | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!pack) return map;
  map.set(
    "设定包元数据",
    stable({
      id: pack.id,
      name: pack.name,
      schemaVersion: pack.schemaVersion,
      officialContentVersion: pack.officialContentVersion,
      openingOrder: pack.openings.map((item) => item.id),
      contentOrder: pack.contents.map((item) => item.id),
    }),
  );
  for (const entry of extractStartPackEntries(pack)) {
    const detail = entry.entryRecord.opening ?? entry.entryRecord.libraryItem ?? {};
    map.set(entry.entryKey, stable({ name: entry.name, ...(detail as Record<string, unknown>) }));
  }
  return map;
}
export function startDifferences(
  before: StartContentPack | null | undefined,
  after: StartContentPack | null | undefined,
): InstallDiff[] {
  const aPack = before ?? null;
  const bPack = after ?? null;
  if (stable(aPack) === stable(bPack)) return [];
  const a = flattenStartPack(aPack);
  const b = flattenStartPack(bPack);
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k) !== b.get(k))
    .map((k) => ({ kind: "start" as const, key: k, before: a.get(k) ?? null, after: b.get(k) ?? null }));
}
export function differences(
  kind: InstallDiff["kind"],
  before: Row[],
  after: Row[],
  regexSubstitutions?: Record<string, number>,
): InstallDiff[] {
  const rowEntryKey = (row: Row) => {
    try {
      return identity(row)?.key ?? entryIdentity(String(row.content ?? ""))?.key ?? null;
    } catch {
      try {
        return entryIdentity(String(row.content ?? ""))?.key ?? null;
      } catch {
        return null;
      }
    }
  };
  const key = (row: Row, index: number) =>
    kind === "regex"
      ? String(row.id ?? index)
      : String(rowEntryKey(row) ?? row.extensions?.cw_entry_key ?? row.extra?.cw_entry_key ?? row.uid ?? index);
  const entry = (row: Row, index: number): [string, string] => {
    const payload = canonicalPayload(kind, row);
    if (kind === "regex" && regexSubstitutions && row.id) {
      // An omitted option preserves the existing raw value.
      const mode = row.substitute_regex ?? regexSubstitutions[row.id];
      if (typeof mode === "number") payload.substitute_regex = mode;
    }
    return [key(row, index), stable(payload)];
  };
  const a = new Map(before.map(entry));
  const b = new Map(after.map(entry));
  const changes = [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k) !== b.get(k))
    .map((k) => ({ kind, key: k, before: a.get(k) ?? null, after: b.get(k) ?? null }));
  if (kind === "regex") {
    const first = Array.from(a.keys()).filter((id) => b.has(id));
    const last = Array.from(b.keys()).filter((id) => a.has(id));
    if (stable(first) !== stable(last))
      changes.push({ kind, key: "正则执行顺序", before: stable(first), after: stable(last) });
  }
  return changes;
}
