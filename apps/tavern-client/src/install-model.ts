import type {
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallScan,
} from "@workshop/contracts/install";
import { extractStartPackEntries, type PackKind, type StartContentPack } from "@workshop/domain/start-pack";
import { entryIdentity, LEGACY_META_BLOCK, LEGACY_META_END, LEGACY_META_START } from "./workshop-yaml.js";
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
};
export type Snapshot = {
  names: string[];
  character: string | null;
  books: Map<string, Row[]>;
  regex: Row[];
  packs?: Partial<Record<PackKind, unknown>>;
  failures: InstallScan["failures"];
  bindings: { primary: string | null; additional: string[] };
  records: Record<string, RecordSet>;
};
export type Group = {
  instance: InstallInstance;
  book: Row[];
  regex: Row[];
  start: StartContentPack | null;
  invalid?: boolean;
  seenBooks?: Set<string>;
};
export type RepairTarget =
  | { kind: "rebuild-index"; worldbook: string }
  | { kind: "remove-book-entry"; worldbook: string; row: Row }
  | { kind: "remove-regex"; character: string; row: Row }
  | { kind: "clear-pending"; instanceId: string };
export type Discovery = {
  clearedPending: string[];
  groups: Map<string, Group>;
  scan: InstallScan;
  ambiguousBooks: Set<string>;
  ambiguousCharacter: boolean;
  unversionedRegexProjects: Set<string>;
  bookAmbiguityReasons: Map<string, Set<string>>;
  characterAmbiguityReasons: Set<string>;
  repairTargets: Map<string, RepairTarget>;
};
export type Plan = {
  snapshot: Snapshot;
  scopeWorldbooks: string[];
  requiresRawRegexCheck: boolean;
  old: Group | null | undefined;
  book: Row[];
  regex: Row[];
  start: StartContentPack | null;
  intent: InstallIntent;
  result: InstallPreview;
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
export interface InstallHost {
  character(): string | null;
  names(): string[];
  bindings(): { primary: string | null; additional: string[] };
  book(name: string): Promise<Row[]>;
  regex(): Row[];
  regexCanRoundTrip?(character: string | null, rows: readonly Row[]): boolean;
  packs?(): Partial<Record<PackKind, unknown>>;
  updateBook(name: string, update: (rows: Row[]) => Row[]): Promise<unknown>;
  updateRegex(update: (rows: Row[]) => Row[]): Promise<unknown>;
  updatePack?(kind: PackKind, update: (current: unknown) => unknown): Promise<unknown>;
  createBook(name: string): Promise<unknown>;
  bind(name: string): Promise<unknown>;
  records(): Record<string, RecordSet>;
  saveRecords(update: (latest: Record<string, RecordSet>) => Record<string, RecordSet>): Promise<unknown>;
  withInstallLock?<T>(operation: () => Promise<T>): Promise<T>;
  uuid(): string;
}
export const MANIFEST = "poem-workshop-character-regex-meta:v1\n";
export const REGEX_RECORD = "poem-workshop-regex-meta:v1\n";
export const guidance = "身份无法可靠确认。请先备份并核对所列位置，不要删除归属不明的条目，也不要认领或补写标记。";
export const copy = <T>(value: T): T => structuredClone(value);
export function stable(value: unknown): string {
  if (value instanceof RegExp) return stable({ $regexp: value.source, flags: value.flags });
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function payload(row: Row): Row {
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
    if (content.includes("poem-workshop-meta:")) {
      const legacy = identity({
        ...row,
        content: content.replace(/<%#[\s\S]*?%>/g, (block) => (block.includes("workshop_entry") ? "" : block)),
      });
      if (!legacy || legacy.projectId !== yaml.projectId || legacy.key !== yaml.key || legacy.version !== yaml.version)
        throw new Error("新旧正文身份冲突");
    }
    return { ...yaml, format: "native" };
  }
  let meta: Row = row.extensions?.cw_project_id ? row.extensions : (row.extra ?? row.extensions ?? {});
  if (content.includes("poem-workshop-meta:")) {
    const blocks = [...content.matchAll(LEGACY_META_BLOCK)];
    const startCount = [...content.matchAll(LEGACY_META_START)].length;
    const endCount = [...content.matchAll(LEGACY_META_END)].length;
    if (
      !blocks.length ||
      startCount !== blocks.length ||
      endCount !== blocks.length ||
      content.split("poem-workshop-meta:").length - 1 !== blocks.length * 2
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
    if (/\[(?:工坊|WS)\]/.test(String(row.name ?? row.comment ?? "")))
      throw new Error("仅有工坊标记，不能证明项目身份");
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
export const UNSAFE_RAW_REGEX_REWRITE =
  "安装位置存在冲突或无法识别的记录：无法确认改写正则列表时能保留旧内容。请在同一张角色卡的「已安装模组」开始扫描，查看「待核对内容」。请先备份，不要删除归属不明的条目。";
export const REGEX_UNVERSIONED_REASON = "正则缺少有效的版本或安装记录";

// The old schema-0 parser (6254c506) treated the first segment after creative_workshop:
// as the project ID but had no installed version. The old writer (c7041b4e) embedded
// the previous row ID as its entry key. Recognize only the observed double-ID
// layout, for collision scoping only; it does not create a usable install identity.
const LEGACY_UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SCOPABLE_UNVERSIONED_REGEX_ID = new RegExp(
  `^creative_workshop:(${LEGACY_UUID}):id:creative_workshop:\\1:id:(${LEGACY_UUID})$`,
);

export function unversionedRegexProject(row: Row): string | undefined {
  if (typeof row.id !== "string") return;
  if ([row, row.extensions, row.extra].some((data) => data && Object.keys(data).some((key) => key.startsWith("cw_"))))
    return;
  const match = SCOPABLE_UNVERSIONED_REGEX_ID.exec(row.id);
  if (match?.[0] === row.id && match[1] !== match[2]) return match[1];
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
  if (
    /^(creative_workshop:|cw-)/.test(String(row.id ?? "")) ||
    /^\[(?:工坊|WS)\]/.test(String(row.script_name ?? "").trimStart())
  )
    throw new Error(REGEX_UNVERSIONED_REASON);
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
export function differences(kind: InstallDiff["kind"], before: Row[], after: Row[]): InstallDiff[] {
  const yamlKey = (row: Row) => {
    try {
      return entryIdentity(String(row.content ?? ""))?.key ?? null;
    } catch {
      return null;
    }
  };
  const key = (row: Row, index: number) =>
    kind === "regex"
      ? String(row.id ?? index)
      : String(yamlKey(row) ?? row.extensions?.cw_entry_key ?? row.extra?.cw_entry_key ?? row.uid ?? index);
  const a = new Map(before.map((row, index) => [key(row, index), stable(payload(row))]));
  const b = new Map(after.map((row, index) => [key(row, index), stable(payload(row))]));
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k) !== b.get(k))
    .map((k) => ({ kind, key: k, before: a.get(k) ?? null, after: b.get(k) ?? null }));
}
