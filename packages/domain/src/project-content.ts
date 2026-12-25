import {
  extractStartPackEntries,
  isStartContentPackCandidate,
  normalizeStartContentPack,
  parseStartContentPack,
} from "./start-pack-entries.ts";
import {
  formatWorldbookEntryName,
  isInternalWorldbookEntry,
  reformatWorldbookEntryName,
  type WorldbookFormatContext,
} from "./worldbook-format.ts";

export const CONTENT_CARRIER_KINDS = ["worldbook", "regex", "start"] as const;
export type ProjectEntryKind = (typeof CONTENT_CARRIER_KINDS)[number];
export type ProjectContentPresence = {
  worldbook: boolean;
  regex: boolean;
  start?: boolean;
};

export const CONTENT_CARRIER_LABELS: Readonly<Record<ProjectEntryKind, string>> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

export function validateProjectContentPresence(
  presence: ProjectContentPresence,
): { valid: true } | { valid: false; error: string } {
  return presence.worldbook || presence.regex || presence.start
    ? { valid: true }
    : { valid: false, error: "项目必须包含有效且非空的世界书、正则或开局设定" };
}

type EntryRef = {
  entry: Record<string, unknown>;
  entryKey: string;
  index: number;
  objectKey?: string;
};

const MAX_PROJECT_ENTRIES = 2000;
const MAX_PROJECT_ENTRY_KEY_LENGTH = 2000;
const MAX_PROJECT_ENTRY_NAME_LENGTH = 2000;
const REGEX_CONTAINER_KEYS = ["regex_scripts", "regexScripts", "scripts"] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isSingleRegexRuleCandidate(record: Record<string, unknown>): boolean {
  return "scriptName" in record || "script_name" in record || "replaceString" in record || "replace_string" in record;
}

function extractRegexContainerValues(record: Record<string, unknown>): {
  values: unknown[] | null;
  ambiguous: boolean;
} {
  // Never reinterpret a single rule's custom metadata as a wrapper container.
  if (isSingleRegexRuleCandidate(record)) return { values: null, ambiguous: false };
  const containers = REGEX_CONTAINER_KEYS.map((key) => record[key]).filter(Array.isArray);
  if (containers.length === 1) return { values: containers[0]!, ambiguous: false };
  if (containers.length > 1) return { values: null, ambiguous: true };
  return { values: null, ambiguous: false };
}

function primitiveId(value: unknown): string | null {
  if (typeof value === "string") return value.trim().length > 0 ? value : null;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  return null;
}

export function getProjectEntryKey(
  kind: ProjectEntryKind,
  entry: Record<string, unknown>,
  index: number,
  objectKey?: string,
): string {
  if (objectKey !== undefined) return `object:${objectKey}`;

  if (kind === "start") {
    const itemKind = entry.itemKind === "opening" ? "opening" : "content";
    const id = primitiveId(entry.id);
    return id !== null ? `${itemKind}:${id}` : `index:${index}`;
  }

  if (kind === "worldbook") {
    const extensions = asRecord(entry.extensions);
    const id = primitiveId(entry.uid) ?? primitiveId(extensions?.cw_entry_id) ?? primitiveId(extensions?.cw_entry_key);
    if (!id || id === "uid:") return `index:${index}`;
    return id.startsWith("uid:") ? id : `uid:${id}`;
  }

  const id = primitiveId(entry.id);
  return id !== null ? `id:${id}` : `index:${index}`;
}

export function extractProjectEntries(raw: unknown, kind: ProjectEntryKind): EntryRef[] {
  if (kind === "start") {
    return extractStartPackEntries(raw).map((item, index) => ({
      entry: item.entryRecord,
      entryKey: item.entryKey,
      index,
    }));
  }
  if (Array.isArray(raw)) {
    return raw
      .map((value, index) => ({ value: asRecord(value), index }))
      .filter((item): item is { value: Record<string, unknown>; index: number } => item.value !== null)
      .map(({ value, index }) => ({
        entry: value,
        entryKey: getProjectEntryKey(kind, value, index),
        index,
      }));
  }

  const record = asRecord(raw);
  if (!record) return [];

  if (kind === "regex") {
    const container = extractRegexContainerValues(record);
    if (container.ambiguous) return [];
    if (container.values !== null) {
      return container.values
        .map((value, index) => ({ value: asRecord(value), index }))
        .filter((item): item is { value: Record<string, unknown>; index: number } => item.value !== null)
        .map(({ value, index }) => ({
          entry: value,
          entryKey: getProjectEntryKey(kind, value, index),
          index,
        }));
    }
  }

  // A single exported rule may include unrelated metadata named "entries".
  const entries = kind === "regex" && isProjectRegexEntry(record) ? null : record.entries;
  if (Array.isArray(entries)) {
    return entries
      .map((value, index) => ({ value: asRecord(value), index }))
      .filter((item): item is { value: Record<string, unknown>; index: number } => item.value !== null)
      .map(({ value, index }) => ({
        entry: value,
        entryKey: getProjectEntryKey(kind, value, index),
        index,
      }));
  }

  const entriesObject = asRecord(entries);
  if (entriesObject) {
    return Object.entries(entriesObject)
      .map(([objectKey, value], index) => ({ objectKey, value: asRecord(value), index }))
      .filter(
        (item): item is { objectKey: string; value: Record<string, unknown>; index: number } => item.value !== null,
      )
      .map(({ objectKey, value, index }) => ({
        entry: value,
        entryKey: getProjectEntryKey(kind, value, index, objectKey),
        index,
        objectKey,
      }));
  }

  if (kind === "regex") {
    return [
      {
        entry: record,
        entryKey: getProjectEntryKey(kind, record, 0),
        index: 0,
      },
    ];
  }

  return [];
}

/** Mutates parsed upload entries so all consumers see the same installed name. */
export function markWorldbookNames(
  raw: unknown,
  context?: WorldbookFormatContext,
  previous?: WorldbookFormatContext,
): boolean {
  let changed = false;
  for (const { entry } of extractProjectEntries(raw, "worldbook")) {
    const marked = previous
      ? reformatWorldbookEntryName(entry, context ?? {}, previous)
      : formatWorldbookEntryName(entry, context);
    if (entry.name !== marked) {
      entry.name = marked;
      changed = true;
    }
    if ("comment" in entry && entry.comment !== marked) {
      entry.comment = marked;
      changed = true;
    }
  }
  return changed;
}

function parseProjectJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("项目 JSON 无法解析");
  }
}

export type ProjectContentValidation =
  { valid: true; entryCount: number } | { valid: false; entryCount: 0; error: string };

function getWorldbookImportValues(raw: unknown): unknown[] | null {
  const record = asRecord(raw);
  if (!record) return null;
  if (Array.isArray(record.entries)) return record.entries;

  const entriesObject = asRecord(record.entries);
  if (entriesObject) return Object.values(entriesObject);
  return null;
}

function getRegexImportValues(raw: unknown): { values: unknown[] | null; ambiguous: boolean } {
  if (Array.isArray(raw)) return { values: raw, ambiguous: false };
  const record = asRecord(raw);
  if (!record) return { values: null, ambiguous: false };
  const container = extractRegexContainerValues(record);
  if (container.ambiguous) return { values: null, ambiguous: true };
  if (container.values !== null) return { values: container.values, ambiguous: false };
  return { values: [record], ambiguous: false };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSillyTavernWorldbookJson(raw: unknown): boolean {
  const values = getWorldbookImportValues(raw);
  return values !== null && values.length > 0 && values.every((value) => asRecord(value) !== null);
}

export function isProjectRegexEntry(
  value: unknown,
): value is Record<string, unknown> & { scriptName: string; replaceString: string } {
  const record = asRecord(value);
  return record !== null && isNonEmptyString(record.scriptName) && typeof record.replaceString === "string";
}

// Ignore author identity and labels only. Unknown options may affect execution, so
// keep them and the order of arrays (for example trimStrings) in the comparison.
export function serializeRegexBehavior(entry: Record<string, unknown>): string {
  const behavior = { ...entry };
  for (const key of ["id", "scriptName", "script_name", "name", "comment"]) delete behavior[key];
  return JSON.stringify(behavior, (_, value: unknown) => {
    const object = asRecord(value);
    return object
      ? Object.fromEntries(
          Object.keys(object)
            .sort()
            .map((key) => [key, object[key]]),
        )
      : value;
  });
}

export function matchRegexKeys(
  hashes: readonly string[],
  previous: readonly string[],
  keys: readonly string[],
): (string | null)[] {
  const unique = (values: readonly string[]) => {
    const positions = new Map<string, number | null>();
    for (const [index, hash] of values.entries()) positions.set(hash, positions.has(hash) ? null : index);
    return positions;
  };
  const before = unique(previous);
  const after = unique(hashes);
  return hashes.map((hash) => {
    const index = before.get(hash);
    return index == null || after.get(hash) == null ? null : (keys[index] ?? null);
  });
}

function isSillyTavernRegexJson(raw: unknown): boolean {
  const { values } = getRegexImportValues(raw);
  return values !== null && values.length > 0 && values.every(isProjectRegexEntry);
}

export function validateProjectContentText(
  text: string,
  kind: ProjectEntryKind,
  context?: WorldbookFormatContext,
): ProjectContentValidation {
  let raw: unknown;
  try {
    raw = parseProjectJson(text);
  } catch (error) {
    return {
      valid: false,
      entryCount: 0,
      error: error instanceof Error ? error.message : "项目 JSON 无法解析",
    };
  }
  return validateProjectContent(raw, kind, context);
}

function validateExtractedEntries(
  refs: EntryRef[],
  kind: ProjectEntryKind,
  context?: WorldbookFormatContext,
): ProjectContentValidation | null {
  const label = CONTENT_CARRIER_LABELS[kind];
  const seenKeys = new Set<string>();
  for (const ref of refs) {
    const row = ref.entry;
    if (kind === "worldbook") {
      // An open comment would consume the client's appended identity tag.
      if (typeof row.content === "string" && row.content.lastIndexOf("<%#") > row.content.lastIndexOf("%>"))
        return { valid: false, entryCount: 0, error: `世界书第 ${ref.index + 1} 条有未闭合的 EJS 注释，请补上 %>` };
      if (
        ["content", "name", "comment"].some((key) => row[key] !== undefined && typeof row[key] !== "string") ||
        ["extra", "extensions"].some((key) => row[key] != null && !asRecord(row[key]))
      )
        return { valid: false, entryCount: 0, error: `世界书第 ${ref.index + 1} 条的正文、名称或扩展字段格式不正确` };
    }
    if (
      (kind === "worldbook" && isInternalWorldbookEntry(row)) ||
      (kind === "regex" &&
        typeof row.replaceString === "string" &&
        row.replaceString.startsWith("poem-workshop-regex-meta:v1\n"))
    )
      return {
        valid: false,
        entryCount: 0,
        error: `${label}第 ${ref.index + 1} 条含工坊内部安装记录，请移除记录后重新导入`,
      };
    if (ref.entryKey.length > MAX_PROJECT_ENTRY_KEY_LENGTH) {
      return { valid: false, entryCount: 0, error: `${label}条目标识不能超过 2000 个字符` };
    }
    if (seenKeys.has(ref.entryKey)) {
      return { valid: false, entryCount: 0, error: `${label}存在重复的条目标识` };
    }
    seenKeys.add(ref.entryKey);

    const candidateNames =
      kind === "worldbook"
        ? [formatWorldbookEntryName(ref.entry, context), ref.entry.name, ref.entry.comment]
        : kind === "start"
          ? [ref.entry.name, ref.entry.rawName, ref.entry.packName]
          : [ref.entry.scriptName, ref.entry.name, ref.entry.comment];
    if (candidateNames.some((value) => typeof value === "string" && value.length > MAX_PROJECT_ENTRY_NAME_LENGTH)) {
      return { valid: false, entryCount: 0, error: `${label}条目名称不能超过 2000 个字符` };
    }
  }
  return null;
}

function validateStartProjectContent(raw: unknown): ProjectContentValidation {
  if (isSillyTavernWorldbookJson(raw)) {
    return { valid: false, entryCount: 0, error: "检测到世界书 JSON，请上传到世界书文件" };
  }
  if (isSillyTavernRegexJson(raw)) {
    return { valid: false, entryCount: 0, error: "检测到正则 JSON，请上传到正则文件" };
  }
  const parsed = parseStartContentPack(raw);
  if (!parsed.ok) {
    return { valid: false, entryCount: 0, error: parsed.error };
  }
  const total = parsed.value.openings.length + parsed.value.contents.length;
  if (total === 0) {
    return { valid: false, entryCount: 0, error: "开局设定包没有可识别的开局剧本或自建条目" };
  }
  if (total > MAX_PROJECT_ENTRIES) {
    return { valid: false, entryCount: 0, error: "开局设定包条目数量不能超过 2000 条" };
  }
  const entryError = validateExtractedEntries(extractProjectEntries(raw, "start"), "start");
  if (entryError) return entryError;
  return { valid: true, entryCount: total };
}

function validateWorldbookProjectContent(raw: unknown, context?: WorldbookFormatContext): ProjectContentValidation {
  const values = getWorldbookImportValues(raw);
  if (values === null) {
    const error = isSillyTavernRegexJson(raw)
      ? "检测到正则 JSON，请上传到正则文件"
      : isStartContentPackCandidate(raw)
        ? "检测到开局设定包 JSON，请上传到开局设定文件"
        : "不支持的世界书 JSON 结构：需要 SillyTavern 世界书的顶层 entries";
    return { valid: false, entryCount: 0, error };
  }
  if (values.length === 0) {
    return { valid: false, entryCount: 0, error: "世界书没有可识别的条目" };
  }
  if (values.length > MAX_PROJECT_ENTRIES) {
    return { valid: false, entryCount: 0, error: "世界书条目数量不能超过 2000 条" };
  }
  if (!values.every((value) => asRecord(value) !== null)) {
    return { valid: false, entryCount: 0, error: "世界书 JSON 格式不正确：entries 必须只包含条目对象" };
  }
  const entryError = validateExtractedEntries(extractProjectEntries(raw, "worldbook"), "worldbook", context);
  if (entryError) return entryError;
  return { valid: true, entryCount: values.length };
}

export function validateProjectContent(
  raw: unknown,
  kind: ProjectEntryKind,
  context?: WorldbookFormatContext,
): ProjectContentValidation {
  if (kind === "start") return validateStartProjectContent(raw);
  if (kind === "worldbook") return validateWorldbookProjectContent(raw, context);

  const { values, ambiguous } = getRegexImportValues(raw);
  if (ambiguous) {
    return { valid: false, entryCount: 0, error: "无法确定正则文件中的规则列表" };
  }
  if (values === null) {
    return { valid: false, entryCount: 0, error: "不支持的正则 JSON 结构" };
  }
  if (values.length === 0) {
    return { valid: false, entryCount: 0, error: "正则文件没有可识别的条目" };
  }
  if (values.length > MAX_PROJECT_ENTRIES) {
    return { valid: false, entryCount: 0, error: "正则条目数量不能超过 2000 条" };
  }
  if (
    !values.every((value) => {
      const record = asRecord(value);
      return Boolean(record && isNonEmptyString(record.scriptName));
    })
  ) {
    return {
      valid: false,
      entryCount: 0,
      error: isSillyTavernWorldbookJson(raw)
        ? "检测到世界书 JSON，请上传到世界书文件"
        : isStartContentPackCandidate(raw)
          ? "检测到开局设定包 JSON，请上传到开局设定文件"
          : "正则文件格式不正确，每条正则都需要填写名称",
    };
  }
  if (!values.every(isProjectRegexEntry)) {
    return {
      valid: false,
      entryCount: 0,
      error: "每条正则都需要提供文本格式的替换内容，可以留空",
    };
  }

  const entryError = validateExtractedEntries(extractProjectEntries(raw, "regex"), "regex");
  if (entryError) return entryError;
  return { valid: true, entryCount: values.length };
}

export type ProjectUploadContext = { projectId?: string | null } & WorldbookFormatContext;

export function normalizeUploadedProjectContent(
  raw: unknown,
  kind: ProjectEntryKind,
  contextOrProjectId?: string | null | ProjectUploadContext,
): unknown {
  const context: ProjectUploadContext =
    typeof contextOrProjectId === "string" || contextOrProjectId === null || contextOrProjectId === undefined
      ? { projectId: contextOrProjectId }
      : contextOrProjectId;
  if (kind === "worldbook") {
    markWorldbookNames(raw, { projectType: context.projectType, projectTitle: context.projectTitle });
    return raw;
  }
  if (kind === "start") {
    return normalizeStartContentPack(raw, context.projectId);
  }
  return raw;
}
