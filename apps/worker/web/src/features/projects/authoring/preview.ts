import {
  type ExtractedStartEntry,
  extractProjectEntries,
  extractStartPackEntries,
  markWorldbookNames,
  normalizeStartContentPack,
  START_ITEM_KIND_LABELS,
  toggleWorldbookCharacterPage,
  validateProjectContent,
  type WorldbookFormatContext,
} from "@workshop/domain";
import { positionLabel } from "../positionLabel";

export { positionLabel };

type WorldbookEntryPreview = {
  entryKey: string;
  currentName: string;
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
  raw: unknown;
  entries: WorldbookEntryPreview[];
  savedContext?: WorldbookFormatContext;
};

export type RegexAsset = {
  kind: "regex";
  file: File;
  text: string;
  raw: unknown[];
  needsArraySerialization?: boolean;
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

function countCodePoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
    count += 1;
  }
  return count;
}

function readWorldbookEntryName(value: unknown): string {
  const entry = asRecord(value);
  if (!entry) return "";
  const comment = typeof entry.comment === "string" ? entry.comment.trim() : "";
  const legacyName = typeof entry.name === "string" ? entry.name.trim() : "";
  return comment || legacyName;
}

function normalizeWorldbookEntry(
  value: unknown,
  index: number,
  entryKey: string,
  rawNameOverride?: string,
): WorldbookEntryPreview {
  const entry = asRecord(value) ?? {};
  const position = asRecord(entry.position);
  const contentCandidate = entry.content ?? entry.text;
  const rawContent = typeof contentCandidate === "string" ? contentCandidate : "";
  const inspectable = rawContent.replace(META_BLOCK, "");
  const originalName = readWorldbookEntryName(entry);
  const order = position?.order ?? entry.order;
  const depth = position?.depth ?? entry.depth;
  return {
    entryKey,
    currentName: originalName,
    name: originalName || `条目 ${index + 1}`,
    rawName: rawNameOverride ?? originalName,
    keys: stringItems(Array.isArray(entry.key) ? entry.key : entry.keys),
    secondaryKeys: stringItems(Array.isArray(entry.keysecondary) ? entry.keysecondary : entry.key_secondary),
    position: positionLabel(entry),
    order: typeof order === "number" && Number.isFinite(order) ? order : index,
    depth: typeof depth === "number" && Number.isFinite(depth) ? depth : 4,
    enabled: entry.enabled === undefined ? entry.disable !== true : entry.enabled !== false,
    contentChars: countCodePoints(inspectable),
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
    replaceChars: countCodePoints(source),
    disabled: entry.disabled === true || entry.disable === true,
    source,
  };
}

export function previewRegexEntries(raw: unknown): RegexEntryPreview[] {
  return extractProjectEntries(raw, "regex").map(({ entry, index }) => normalizeRegexEntry(entry, index));
}

function parseRegexText(
  text: string,
): ParseResult<{ raw: unknown[]; needsArraySerialization: boolean; entries: RegexEntryPreview[] }> {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    return { ok: false, error: `不是有效的 JSON：${message}` };
  }
  // Export containers are an import format. Storage and per-rule deletion expect a rule or a flat array.
  const record = asRecord(root);
  let wrapped: unknown[] | undefined;
  if (record && !["scriptName", "script_name", "replaceString", "replace_string"].some((key) => key in record)) {
    const lists = ["regex_scripts", "regexScripts", "scripts"].filter((key) => key in record);
    if (lists.length) {
      const rules = record[lists[0]!];
      if (lists.length !== 1 || "entries" in record || !Array.isArray(rules)) {
        return { ok: false, error: "无法确定正则文件中的规则列表" };
      }
      wrapped = rules;
    }
  }
  const validation = validateProjectContent(wrapped ?? root, "regex");
  if (!validation.valid) return { ok: false, error: validation.error };
  const raw = wrapped ?? (Array.isArray(root) ? root : [root]);
  return {
    ok: true,
    value: {
      raw,
      needsArraySerialization: Boolean(wrapped),
      entries: raw.map((entry, index) => normalizeRegexEntry(entry, index)),
    },
  };
}

export function previewWorldbookEntries(
  raw: unknown,
  previous: readonly WorldbookEntryPreview[] = [],
): WorldbookEntryPreview[] {
  const rawNames = new Map(previous.map((entry) => [entry.entryKey, entry.rawName]));
  return extractProjectEntries(raw, "worldbook").map(({ entry, index, entryKey }) =>
    normalizeWorldbookEntry(entry, index, entryKey, rawNames.get(entryKey)),
  );
}

export function editCharacterPage(
  source: unknown,
  key: string,
  fileName = "草稿世界书.json",
  previous?: readonly WorldbookEntryPreview[],
): WorldbookAsset {
  // Never mutate the verified draft or the previous selection used by a pending check.
  const raw: unknown = JSON.parse(JSON.stringify(source));
  const original = previous ?? previewWorldbookEntries(source);
  const entries = extractProjectEntries(raw, "worldbook");
  const { entry } = entries.find((item) => item.entryKey === key)!;
  entry.name = toggleWorldbookCharacterPage(entry);
  if ("comment" in entry) entry.comment = entry.name;
  const text = JSON.stringify(raw);
  return {
    kind: "worldbook",
    file: new File([text], fileName, { type: "application/json" }),
    text,
    raw,
    entries: previewWorldbookEntries(raw, original),
  };
}

/** A metadata patch can rename generated groups before the edited draft file is uploaded. */
export function worldbookUpload(asset: WorldbookAsset, form: { title: string; projectType: string }): File {
  const previous = asset.savedContext;
  if (!previous || (previous.projectTitle === form.title && previous.projectType === form.projectType))
    return asset.file;
  const raw: unknown = JSON.parse(asset.text);
  markWorldbookNames(raw, { projectTitle: form.title, projectType: form.projectType }, previous);
  return new File([JSON.stringify(raw)], asset.file.name, { type: asset.file.type });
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
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    return { ok: false, error: `${file.name}：不是有效的 JSON：${message}` };
  }
  const initialValidation = validateProjectContent(root, "worldbook");
  if (!initialValidation.valid) return { ok: false, error: `${file.name}：${initialValidation.error}` };

  const original = previewWorldbookEntries(root);
  if (!context) {
    return {
      ok: true,
      value: {
        kind: "worldbook",
        file,
        text,
        raw: root,
        entries: original,
      },
    };
  }

  markWorldbookNames(root, context);
  text = JSON.stringify(root);
  const postValidation = validateProjectContent(root, "worldbook");
  if (!postValidation.valid) return { ok: false, error: `${file.name}：${postValidation.error}` };
  const entries = previewWorldbookEntries(root, original);
  return { ok: true, value: { kind: "worldbook", file, text, raw: root, entries } };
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
  return {
    ok: true,
    value: {
      kind: "regex",
      file,
      text: parsed.value.needsArraySerialization ? JSON.stringify(parsed.value.raw) : text,
      raw: parsed.value.raw,
      needsArraySerialization: parsed.value.needsArraySerialization,
      entries: parsed.value.entries,
    },
  };
}

function toStartEntryPreview(item: ExtractedStartEntry): StartEntryPreview {
  return {
    key: item.entryKey,
    name: item.name,
    kindLabel: START_ITEM_KIND_LABELS[item.itemKind],
    category: item.category,
    rarity: item.rarity,
    bindingSummary: item.bindingSummary,
    contentChars: countCodePoints(item.content),
    content: item.content,
  };
}

export function previewStartEntries(raw: unknown): StartEntryPreview[] {
  return extractStartPackEntries(raw).map(toStartEntryPreview);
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

/** Backend stores one regex asset per revision, so multiple files or wrapper containers become one JSON array. */
export function mergedRegexUpload(assets: readonly RegexAsset[]): File | null {
  const first = assets[0];
  if (!first) return null;
  if (assets.length === 1) {
    return first.needsArraySerialization
      ? new File([first.text], first.file.name, { type: "application/json" })
      : first.file;
  }
  const raw = assets.flatMap((asset) => asset.raw);
  return new File([JSON.stringify(raw, null, 2)], `merged-regex-${assets.length}-files.json`, {
    type: "application/json",
  });
}

export function formatBytes(bytes: number, units: "short" | "iec" = "short"): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${units === "iec" ? "KiB" : "KB"}`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} ${units === "iec" ? "MiB" : "MB"}`;
}
