import {
  cloneValue,
  formatWorldbookEntryName,
  isInternalWorldbookEntry,
  type WorldbookDlcCategory,
} from "@workshop/domain";
import { isRecord } from "../../lib/isRecord";

export type MigrationKind = "worldbook" | "regex";
export type MigrationDirection = "to-new" | "to-legacy";
export type PrefixMode = "workshop" | "strip";

export interface MigrationOptions {
  kind: MigrationKind;
  direction: MigrationDirection;
  prefixMode: PrefixMode;
  defaultCategory?: WorldbookDlcCategory;
  defaultGroup?: string;
  legacyWorldCategory?: "事件" | "扩展";
  fileName?: string;
}

export interface MigrationEntryDiff {
  index: number;
  beforeName: string;
  afterName: string;
  notes: string[];
}

export const MAX_PREVIEW_ROWS = 80;
export interface MigrationPreviewResult {
  totalEntries: number;
  changedEntries: number;
  removedInternalEntries: string[];
  warnings: string[];
  diffs: MigrationEntryDiff[];
  output: unknown;
  suggestedFileName: string;
}

type JsonRecord = Record<string, unknown>;

const LEGACY_META_BLOCK =
  /<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n(?:(?!%>)[\s\S])*?\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>(?:\r?\n){0,2}/g;
const EJS_COMMENT_BLOCK = /(\r?\n)?<%#([\s\S]*?)%>/g;
const WORKSHOP_BLOCK_KEY = /^(?:workshop_entry|"workshop_entry"|'workshop_entry')[ \t]*:/;
const WORKSHOP_FLOW_KEY = /(?:^|[{,\s])(?:workshop_entry|"workshop_entry"|'workshop_entry')[ \t]*:/;
const REGEX_RECORD_PREFIX = "poem-workshop-regex-meta:v1\n";
const CW_META_KEYS = [
  "cw_project_id",
  "cw_project_version",
  "cw_remote_version",
  "cw_entry_key",
  "cw_instance_id",
  "cw_project_name_display",
  "cw_name_format_version",
] as const;

const COMPAT_DLC_ENTRY = /^\[工坊\]\[DLC\]\[([^!><[\]]+)\]\[([^!><[\]][^\]]*)\](.*)$/;
const RAW_EVENT_HINT =
  /^(?:(?:\[工坊\]|\[WS\])\s*)*\[DLC\]\s*(?:(?:\[工坊\]|\[WS\])\s*)*\[(?:事件|世界与事件\/剧情事件)\]/;
const LEADING_WS_PREFIX = /^(?:(?:\[工坊\]|\[WS\])\s*)+/;

function stripWorkshopMetadataFields(entry: JsonRecord): boolean {
  let cleaned = false;
  for (const containerKey of ["extra", "extensions"] as const) {
    const container = entry[containerKey];
    if (!isRecord(container)) continue;
    for (const key of CW_META_KEYS) {
      if (key in container) {
        delete container[key];
        cleaned = true;
      }
    }
  }
  return cleaned;
}

function splitFlowEntries(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: "'" | '"' | null = null;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "{" || ch === "[") {
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));
  return parts;
}

function stripWorkshopEntryFromComment(raw: string): { changed: boolean; remaining: string | null } {
  const trimmed = raw.trim();
  if (!trimmed.includes("workshop_entry")) return { changed: false, remaining: raw };

  if (trimmed.startsWith("{") && trimmed.endsWith("}") && WORKSHOP_FLOW_KEY.test(trimmed)) {
    const entries = splitFlowEntries(trimmed.slice(1, -1));
    const kept = entries.filter((part) => {
      const candidate = part.trim();
      return Boolean(candidate) && !WORKSHOP_BLOCK_KEY.test(candidate);
    });
    if (kept.length === entries.filter((part) => part.trim()).length) return { changed: false, remaining: raw };
    if (kept.length === 0) return { changed: true, remaining: null };
    return { changed: true, remaining: `\n{ ${kept.map((part) => part.trim()).join(", ")} }\n` };
  }

  const keptLines: string[] = [];
  let skipping = false;
  let changed = false;
  for (const line of raw.split(/\r?\n/)) {
    if (skipping) {
      if (!line.trim() || /^[ \t]/.test(line)) continue;
      skipping = false;
    }
    if (WORKSHOP_BLOCK_KEY.test(line)) {
      skipping = true;
      changed = true;
      continue;
    }
    keptLines.push(line);
  }
  if (!changed) return { changed: false, remaining: raw };
  const remainingText = keptLines.join("\n").trim();
  return { changed: true, remaining: remainingText ? `\n${remainingText}\n` : null };
}

function stripWorkshopContentMeta(content: string): {
  content: string;
  strippedLegacy: boolean;
  strippedNew: boolean;
} {
  let next = content;
  const afterLegacy = next.replace(LEGACY_META_BLOCK, "");
  const strippedLegacy = afterLegacy !== next;
  next = afterLegacy;

  let strippedNew = false;
  next = next.replace(EJS_COMMENT_BLOCK, (full, leadingNewline: string | undefined, body: string) => {
    const result = stripWorkshopEntryFromComment(body);
    if (!result.changed) return full;
    strippedNew = true;
    if (result.remaining === null) return "";
    return `${leadingNewline ?? ""}<%#${result.remaining}%>`;
  });

  return { content: next, strippedLegacy, strippedNew };
}

function formatWorldbookNameForDirection(rawName: string, options: MigrationOptions): string {
  const formattedNew = formatWorldbookEntryName(rawName, {
    projectType: options.defaultCategory ?? "世界与事件",
    projectTitle: options.defaultGroup?.trim() || undefined,
  });

  if (options.direction === "to-new") {
    return options.prefixMode === "strip" ? formattedNew.replace(/^\[工坊\]/, "") : formattedNew;
  }

  // to-legacy: map 6-category canonical name to v4.3-compatible [角色] / [事件] / [扩展]
  const match = COMPAT_DLC_ENTRY.exec(formattedNew);
  if (match) {
    const category = match[1]!;
    const group = match[2]!;
    const tail = match[3] ?? "";
    const legacyCategory =
      category === "角色"
        ? "角色"
        : category === "世界与事件" && (RAW_EVENT_HINT.test(rawName) || options.legacyWorldCategory === "事件")
          ? "事件"
          : "扩展";
    const prefix = options.prefixMode === "strip" ? "" : "[WS]";
    return `${prefix}[DLC][${legacyCategory}][${group}]${tail}`;
  }

  if (formattedNew.startsWith("[工坊]")) {
    const rest = formattedNew.slice("[工坊]".length);
    return options.prefixMode === "strip" ? rest : `[WS]${rest}`;
  }
  return formattedNew;
}

function buildSuggestedFileName(
  fileName: string | undefined,
  kind: MigrationKind,
  direction: MigrationDirection,
): string {
  const suffix = direction === "to-new" ? "-新版格式" : "-旧版兼容";
  const base = (fileName ?? (kind === "worldbook" ? "worldbook.json" : "regex.json"))
    .replace(/\.json$/i, "")
    .replace(/-(?:新版格式|旧版兼容)$/, "");
  return `${base}${suffix}.json`;
}

function formatRegexNameForDirection(rawName: string, options: MigrationOptions): string {
  const stripped = rawName.replace(LEADING_WS_PREFIX, "").trim();
  if (!stripped) return rawName;
  if (options.prefixMode === "strip") return stripped;
  return options.direction === "to-new" ? `[工坊]${stripped}` : `[WS]${stripped}`;
}

function isInternalBookRecord(entry: JsonRecord) {
  if (!isInternalWorldbookEntry(entry)) return false;
  const content = String(entry.content ?? "").trim();
  if (content.includes("workshop_index") && !/^<%#\s*workshop_index:\s*(?:(?!%>)[\s\S])*%>$/.test(content))
    throw new Error("安装记录中还有其他内容，请先分离并保留笔记。");
  return true;
}

function isInternalRegexEntry(entry: JsonRecord): boolean {
  const replace =
    typeof entry.replace_string === "string"
      ? entry.replace_string
      : typeof entry.replaceString === "string"
        ? entry.replaceString
        : "";
  return replace.startsWith(REGEX_RECORD_PREFIX);
}

export function parseMigrationSource(rawText: string): unknown {
  try {
    return JSON.parse(rawText);
  } catch (error) {
    throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function serializeMigrationOutput(output: unknown): string {
  return `${JSON.stringify(output, null, 2)}\n`;
}

export function migrateParsedJson(parsed: unknown, options: MigrationOptions): MigrationPreviewResult {
  const worldbook = options.kind === "worldbook";
  const [primary, secondary] = worldbook ? (["comment", "name"] as const) : (["scriptName", "script_name"] as const);
  const formatName = worldbook ? formatWorldbookNameForDirection : formatRegexNameForDirection;
  const isInternal = worldbook ? isInternalBookRecord : isInternalRegexEntry;
  const removedInternalEntries: string[] = [];
  const warnings: string[] = [];
  const diffs: MigrationEntryDiff[] = [];
  let totalEntries = 0;
  let changedEntries = 0;

  function convert(source: JsonRecord) {
    const entry = cloneValue(source);
    const index = totalEntries++;
    const first = entry[primary],
      second = entry[secondary];
    const beforeName =
      (typeof first === "string" && first.trim()) ||
      (typeof second === "string" && second.trim()) ||
      (worldbook ? "条目 #" : "正则 #") + (index + 1);
    if (isInternal(entry)) {
      removedInternalEntries.push(beforeName);
      return;
    }
    const notes: string[] = [];
    const nextName = formatName(beforeName, options);
    if (nextName !== beforeName) {
      if (primary in entry || !(secondary in entry)) entry[primary] = nextName;
      if (secondary in entry) entry[secondary] = nextName;
      notes.push(worldbook ? "条目名已转换" : "正则名称前缀已转换");
    }
    if (worldbook && typeof entry.content === "string") {
      const cleaned = stripWorkshopContentMeta(entry.content);
      if (cleaned.strippedLegacy) notes.push("已清理旧版工坊身份标记");
      if (cleaned.strippedNew) notes.push("已清理新版工坊身份标记");
      entry.content = cleaned.content;
      if (cleaned.content.includes("poem-workshop-meta:")) {
        warnings.push(`「${nextName}」正文中仍残留不完整的旧版工坊身份标记，请手动检查条目开头或结尾是否被截断。`);
      }
    }

    if (!worldbook && typeof entry.id === "string" && /^(?:creative_workshop:|cw-)/.test(entry.id)) {
      delete entry.id;
      notes.push("已移除旧工坊绑定 ID");
    }
    if (stripWorkshopMetadataFields(entry)) notes.push("已清理工坊扩展元字段");
    if (notes.length) changedEntries++;
    if (diffs.length < MAX_PREVIEW_ROWS) diffs.push({ index, beforeName, afterName: nextName, notes });
    return entry;
  }

  function rows(input: unknown[]) {
    const kept: JsonRecord[] = [];
    for (const source of input) {
      if (!isRecord(source)) continue;
      const row = convert(source);
      if (row) kept.push(row);
    }
    return kept;
  }

  let output: unknown;
  if (Array.isArray(parsed)) output = rows(parsed);
  else if (isRecord(parsed)) {
    if (!worldbook) {
      output = convert(parsed);
      if (!output) {
        output = {};
        warnings.push("该文件仅包含工坊内部正则记录条目，没有可导出的用户正则。");
      }
    } else {
      const { entries, ...rest } = parsed;
      if (Array.isArray(entries)) output = { ...cloneValue(rest), entries: rows(entries) };
      else if (isRecord(entries)) {
        const map: JsonRecord = {};
        for (const [key, source] of Object.entries(entries)) {
          if (!isRecord(source)) continue;
          const row = convert(source);
          if (row) map[key] = row;
        }
        output = { ...cloneValue(rest), entries: map };
      }
    }
  }
  if (!worldbook && !totalEntries) throw new Error("无法识别正则 JSON 结构：需要单个正则对象或正则数组。");
  if (output === undefined) throw new Error("无法识别世界书 JSON 结构：需要包含 entries 对象/数组，或为条目数组。");
  return {
    totalEntries,
    changedEntries,
    removedInternalEntries,
    warnings,
    diffs,
    output,
    suggestedFileName: buildSuggestedFileName(options.fileName, options.kind, options.direction),
  };
}
