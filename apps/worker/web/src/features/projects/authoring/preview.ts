import {
  type ExtractedStartEntry,
  extractStartPackEntries,
  markWorldbookNames,
  normalizeStartContentPack,
  START_ITEM_KIND_LABELS,
  validateProjectContent,
  type WorldbookFormatContext,
} from "@workshop/domain";
import { positionLabel } from "../positionLabel";

export { positionLabel };

type WorldbookEntryPreview = {
  name: string;
  rawName: string;
  keys: string[];
  secondaryKeys: string[];
  position: string;
  order: number;
  depth: number;
  enabled: boolean;
  contentChars: number;
  hasEjs: boolean;
  content: string;
};

type RegexEntryPreview = {
  scriptName: string;
  findRegex: string;
  replaceChars: number;
  disabled: boolean;
  source: string;
};

export type WorldbookAsset = {
  kind: "worldbook";
  file: File;
  text: string;
  entries: WorldbookEntryPreview[];
};

export type RegexAsset = {
  kind: "regex";
  file: File;
  text: string;
  raw: unknown[];
  entries: RegexEntryPreview[];
};

export type StartEntryPreview = {
  key: string;
  name: string;
  kindLabel: string;
  category: string | null;
  rarity: string | null;
  bindingSummary: string | null;
  contentChars: number;
  content: string;
};

export type StartAsset = {
  kind: "start";
  file: File;
  text: string;
  packId: string;
  packName: string;
  officialContentVersion: string;
  entries: StartEntryPreview[];
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const META_BLOCK =
  /<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>/g;
const REGEX_SUMMARY_LENGTH = 120;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringItems(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function worldbookEntryValues(root: unknown): unknown[] | null {
  if (Array.isArray(root)) return root;
  const record = asRecord(root);
  if (!record) return null;
  const entries = record.entries;
  if (Array.isArray(entries)) return entries;
  const entryRecord = asRecord(entries);
  if (entryRecord) return Object.values(entryRecord);
  return null;
}

function normalizeWorldbookEntry(value: unknown, index: number, rawNameOverride?: string): WorldbookEntryPreview {
  const entry = asRecord(value) ?? {};
  const position = asRecord(entry.position);
  const contentCandidate = entry.content ?? entry.text;
  const rawContent = typeof contentCandidate === "string" ? contentCandidate : "";
  const inspectable = rawContent.replace(META_BLOCK, "");
  const comment = typeof entry.comment === "string" ? entry.comment.trim() : "";
  const legacyName = typeof entry.name === "string" ? entry.name.trim() : "";
  const originalName = comment || legacyName;
  const order = position?.order ?? entry.order;
  const depth = position?.depth ?? entry.depth;
  return {
    name: originalName || `条目 ${index + 1}`,
    rawName: rawNameOverride ?? originalName,
    keys: stringItems(Array.isArray(entry.key) ? entry.key : entry.keys),
    secondaryKeys: stringItems(Array.isArray(entry.keysecondary) ? entry.keysecondary : entry.key_secondary),
    position: positionLabel(entry),
    order: typeof order === "number" && Number.isFinite(order) ? order : index,
    depth: typeof depth === "number" && Number.isFinite(depth) ? depth : 4,
    enabled: entry.enabled === undefined ? entry.disable !== true : entry.enabled !== false,
    contentChars: Array.from(inspectable).length,
    hasEjs: /<%[\s\S]*?%>/.test(inspectable),
    content: rawContent,
  };
}

function regexSummary(findRegex: string): string {
  const collapsed = findRegex.replace(/\s+/g, " ").trim();
  if (!collapsed) return "（空表达式）";
  return collapsed.length > REGEX_SUMMARY_LENGTH ? `${collapsed.slice(0, REGEX_SUMMARY_LENGTH)}…` : collapsed;
}

function normalizeRegexEntry(value: unknown, index: number): RegexEntryPreview {
  const entry = asRecord(value) ?? {};
  const scriptName = typeof entry.scriptName === "string" ? entry.scriptName : "";
  const legacyName = typeof entry.name === "string" ? entry.name : "";
  const source = typeof entry.replaceString === "string" ? entry.replaceString : "";
  return {
    scriptName: scriptName || legacyName || `正则 ${index + 1}`,
    findRegex: regexSummary(typeof entry.findRegex === "string" ? entry.findRegex : ""),
    replaceChars: Array.from(source).length,
    disabled: entry.disabled === true || entry.disable === true,
    source,
  };
}

function parseWorldbookText(text: string, rawNames?: readonly string[]): ParseResult<WorldbookEntryPreview[]> {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    return { ok: false, error: `不是有效的 JSON：${message}` };
  }
  const values = worldbookEntryValues(root);
  if (!values || values.length === 0) return { ok: false, error: "没有可上传的世界书条目，请检查文件。" };
  return { ok: true, value: values.map((entry, index) => normalizeWorldbookEntry(entry, index, rawNames?.[index])) };
}

function parseRegexText(text: string): ParseResult<{ raw: unknown[]; entries: RegexEntryPreview[] }> {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    return { ok: false, error: `不是有效的 JSON：${message}` };
  }
  const raw = Array.isArray(root) ? root : asRecord(root) ? [root] : null;
  if (!raw || raw.length === 0) return { ok: false, error: "正则 JSON 必须是对象或非空对象数组。" };
  return { ok: true, value: { raw, entries: raw.map((entry, index) => normalizeRegexEntry(entry, index)) } };
}

export async function loadWorldbookAsset(
  file: File,
  context?: WorldbookFormatContext,
): Promise<ParseResult<WorldbookAsset>> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: `无法读取 ${file.name}，请重新选择文件。` };
  }
  const rawParsed = parseWorldbookText(text);
  if (!rawParsed.ok) return { ok: false, error: `${file.name}：${rawParsed.error}` };
  if (!context) {
    return { ok: true, value: { kind: "worldbook", file, text, entries: rawParsed.value } };
  }
  try {
    const root: unknown = JSON.parse(text);
    markWorldbookNames(root, context);
    text = JSON.stringify(root);
  } catch {
    return { ok: false, error: `${file.name}：不是有效的 JSON。` };
  }
  const parsed = parseWorldbookText(
    text,
    rawParsed.value.map((entry) => entry.rawName),
  );
  if (!parsed.ok) return { ok: false, error: `${file.name}：${parsed.error}` };
  return { ok: true, value: { kind: "worldbook", file, text, entries: parsed.value } };
}

export async function loadRegexAsset(file: File): Promise<ParseResult<RegexAsset>> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: `无法读取 ${file.name}，请重新选择文件。` };
  }
  const parsed = parseRegexText(text);
  if (!parsed.ok) return { ok: false, error: `${file.name}：${parsed.error}` };
  return { ok: true, value: { kind: "regex", file, text, raw: parsed.value.raw, entries: parsed.value.entries } };
}

function toStartEntryPreview(item: ExtractedStartEntry): StartEntryPreview {
  return {
    key: item.entryKey,
    name: item.name,
    kindLabel: START_ITEM_KIND_LABELS[item.itemKind],
    category: item.category,
    rarity: item.rarity,
    bindingSummary: item.bindingSummary,
    contentChars: Array.from(item.content).length,
    content: item.content,
  };
}

export async function loadStartAsset(file: File, projectId?: string | null): Promise<ParseResult<StartAsset>> {
  let rawText: string;
  try {
    rawText = await file.text();
  } catch {
    return { ok: false, error: `无法读取 ${file.name}，请重新选择文件。` };
  }
  let root: unknown;
  try {
    root = JSON.parse(rawText);
  } catch {
    return { ok: false, error: `${file.name}：不是有效的 JSON。` };
  }
  const validation = validateProjectContent(root, "start");
  if (!validation.valid) return { ok: false, error: `${file.name}：${validation.error}` };
  const normalized = normalizeStartContentPack(root, projectId);
  const text = JSON.stringify(normalized);
  const entries = extractStartPackEntries(normalized).map(toStartEntryPreview);
  return {
    ok: true,
    value: {
      kind: "start",
      file,
      text,
      packId: normalized.id,
      packName: normalized.name,
      officialContentVersion: normalized.officialContentVersion,
      entries,
    },
  };
}

export function fileKey(file: File): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

/** Backend stores one regex asset per revision, so multiple files are merged into one JSON array. */
export function mergedRegexUpload(assets: readonly RegexAsset[]): File | null {
  const first = assets[0];
  if (!first) return null;
  if (assets.length === 1) return first.file;
  const raw = assets.flatMap((asset) => asset.raw);
  return new File([JSON.stringify(raw, null, 2)], `merged-regex-${assets.length}-files.json`, {
    type: "application/json",
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
