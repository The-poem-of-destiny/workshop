import { hasOwn } from "./compat.js";

export type DestinedMetaTargetKind = "worldbook" | "regex";
export type DestinedMetaMatchMode = "exact" | "prefix" | "tag" | "id";
export type DestinedMetaConflictMode = "conflict" | "override";
export type DestinedMetaRelationSource = "destined_meta" | "legacy_title";

export interface DestinedMetaDependency {
  kind: DestinedMetaTargetKind;
  target: string;
  match?: DestinedMetaMatchMode;
  reason?: string;
}

export interface DestinedMetaConflict {
  mode: DestinedMetaConflictMode;
  kind: DestinedMetaTargetKind;
  target: string;
  match?: DestinedMetaMatchMode;
  reason?: string;
}

export interface DestinedMetaRelations {
  dependencies: DestinedMetaDependency[];
  conflicts: DestinedMetaConflict[];
}

export interface SourcedDestinedMetaDependency extends DestinedMetaDependency {
  match: DestinedMetaMatchMode;
  source: DestinedMetaRelationSource;
}

export interface SourcedDestinedMetaConflict extends DestinedMetaConflict {
  match: DestinedMetaMatchMode;
  source: DestinedMetaRelationSource;
}

export interface SourcedDestinedMetaRelations {
  dependencies: SourcedDestinedMetaDependency[];
  conflicts: SourcedDestinedMetaConflict[];
}

export interface DestinedMeta {
  version: 1;
  author?: string;
  description?: string;
  relations?: DestinedMetaRelations;
}

export interface DestinedMetaFrontmatterSplit {
  yamlPart: string;
  markdownBody: string | undefined;
}

export interface DestinedMetaIssue {
  path: string;
  message: string;
}

export interface DestinedMetaParseResult {
  meta: DestinedMeta | null;
  issues: DestinedMetaIssue[];
}

export interface EjsCommentBlock {
  start: number;
  end: number;
  raw: string;
}

const VALID_TARGET_KINDS = new Set<string>(["worldbook", "regex"]);
const VALID_MATCH_MODES = new Set<string>(["exact", "prefix", "tag", "id"]);
const VALID_CONFLICT_MODES = new Set<string>(["conflict", "override"]);

const SINGLE_TAG_TARGET_RE = /^\[[^[\]]+\]$/;
const MULTI_BRACKET_PREFIX_RE = /^(?:\[[^[\]]+\]){2,}$/;
const LEGACY_RELATION_TAG_RE = /\[([!><])([^\]]+)\]/g;
const YAML_NUMBER_RE = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const BLOCK_SCALAR_HEADER_RE = /^([|>])([+-])?$/;
const TOP_LEVEL_META_KEY_RE = /^(?:destined_meta|"destined_meta"|'destined_meta')\s*:(?:\s|$)/;
const FLOW_META_KEY_RE = /(?:^|[{,\s])(?:destined_meta|"destined_meta"|'destined_meta')\s*:/;
const FRONTMATTER_DELIMITER_RE = /^---[ \t]*$/;

interface YamlLine {
  idx: number;
  indent: number;
  text: string;
}

interface YamlCtx {
  rawLines: readonly string[];
  docBaseIndent: number;
}

interface ParseRes {
  value: unknown;
  nextIdx: number;
}

function countLeadingSpaces(line: string): number {
  let indent = 0;
  while (indent < line.length && line[indent] === " ") indent += 1;
  return indent;
}

function scanQuotedEnd(text: string, start: number): number {
  const quote = text[start]!;
  for (let i = start + 1; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote === '"') {
      if (ch === "\\") i += 1;
      else if (ch === '"') return i;
    } else if (ch === "'") {
      if (text[i + 1] === "'") i += 1;
      else return i;
    }
  }
  return text.length;
}

function stripYamlInlineComment(line: string): string {
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"' || ch === "'") {
      i = scanQuotedEnd(line, i);
      continue;
    }
    if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line.trimEnd();
}

function trimBlankLines(text: string): string {
  const lines = text.split(/\r\n|\r|\n/);
  let start = 0;
  while (start < lines.length && !lines[start]!.trim()) {
    start += 1;
  }
  let end = lines.length;
  while (end > start && !lines[end - 1]!.trim()) {
    end -= 1;
  }
  return start < end ? lines.slice(start, end).join("\n") : "";
}

/**
 * Split a `destined_meta` comment body into YAML frontmatter (`yamlPart`) and
 * an optional zero-indent Markdown body (`markdownBody`) separated by column-0 `---`.
 */
export function splitDestinedMetaFrontmatter(raw: string): DestinedMetaFrontmatterSplit {
  const cleaned = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const lines = cleaned.split(/\r\n|\r|\n/);

  let firstNonEmptyIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.trim().length > 0) {
      firstNonEmptyIdx = i;
      break;
    }
  }

  if (firstNonEmptyIdx === -1) {
    return { yamlPart: "", markdownBody: undefined };
  }

  const remainingStart = FRONTMATTER_DELIMITER_RE.test(lines[firstNonEmptyIdx]!) ? firstNonEmptyIdx + 1 : 0;
  const remainingLines = lines.slice(remainingStart);

  let splitIdx = -1;
  for (let i = 0; i < remainingLines.length; i += 1) {
    if (FRONTMATTER_DELIMITER_RE.test(remainingLines[i]!)) {
      splitIdx = i;
      break;
    }
  }

  if (splitIdx === -1) {
    return {
      yamlPart: remainingLines.join("\n"),
      markdownBody: undefined,
    };
  }

  const yamlPart = remainingLines.slice(0, splitIdx).join("\n");
  const rawBody = remainingLines.slice(splitIdx + 1).join("\n");
  const trimmedBody = trimBlankLines(rawBody);
  return {
    yamlPart,
    markdownBody: trimmedBody.length > 0 ? trimmedBody : undefined,
  };
}

/**
 * Precheck whether `yamlPart` declares a top-level `destined_meta` mapping key.
 */
export function hasTopLevelDestinedMetaKey(yamlPart: string): boolean {
  const cleaned = yamlPart.startsWith("\uFEFF") ? yamlPart.slice(1) : yamlPart;
  const rawLines = cleaned.replace(/\r\n?/g, "\n").split("\n");
  let baseIndent: number | null = null;
  let isFlowRoot = false;
  const flowLines: string[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const stripped = stripYamlInlineComment(rawLines[i]!);
    const trimmed = stripped.trim();
    if (!trimmed || trimmed === "---") continue;
    if (trimmed === "...") break;
    const indent = countLeadingSpaces(stripped);
    if (baseIndent === null) {
      baseIndent = indent;
      if (trimmed.startsWith("{")) isFlowRoot = true;
    }
    if (isFlowRoot) flowLines.push(trimmed);
    else if (indent === baseIndent && TOP_LEVEL_META_KEY_RE.test(trimmed)) return true;
  }
  return isFlowRoot && FLOW_META_KEY_RE.test(flowLines.join(" "));
}

function parseQuotedString(input: string, start: number): { value: string; next: number } {
  const quote = input[start]!;
  let out = "";
  for (let i = start + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote === '"') {
      if (ch === '"') return { value: out, next: i + 1 };
      if (ch === "\\") {
        const esc = input[++i];
        if (esc === undefined) throw new Error("双引号字符串转义未结束");
        if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "u") {
          const hex = input.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error("无效的 Unicode 转义序列");
          out += String.fromCharCode(Number.parseInt(hex, 16));
          i += 4;
        } else out += esc;
        continue;
      }
    } else if (ch === "'") {
      if (input[i + 1] === "'") {
        out += "'";
        i += 1;
        continue;
      }
      return { value: out, next: i + 1 };
    }
    out += ch;
  }
  throw new Error(quote === '"' ? "双引号字符串未闭合" : "单引号字符串未闭合");
}

function parsePlainScalar(raw: string): unknown {
  const s = raw.trim();
  if (!s || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  return YAML_NUMBER_RE.test(s) ? Number(s) : s;
}

function skipFlowSpaces(input: string, pos: number): number {
  let p = pos;
  while (p < input.length && (input[p] === " " || input[p] === "\t")) p += 1;
  return p;
}

function parseFlowArray(input: string, start: number): { value: unknown[]; next: number } {
  const items: unknown[] = [];
  let p = skipFlowSpaces(input, start + 1);
  if (input[p] === "]") return { value: items, next: p + 1 };
  while (p < input.length) {
    const item = parseFlowValueAt(input, p, true);
    items.push(item.value);
    p = skipFlowSpaces(input, item.next);
    if (input[p] === ",") {
      p = skipFlowSpaces(input, p + 1);
      if (input[p] === "]") return { value: items, next: p + 1 };
      continue;
    }
    if (input[p] === "]") return { value: items, next: p + 1 };
    throw new Error("YAML flow 数组语法错误或未闭合");
  }
  throw new Error("YAML flow 数组未闭合");
}

function parseFlowObject(input: string, start: number): { value: Record<string, unknown>; next: number } {
  const obj: Record<string, unknown> = {};
  let p = skipFlowSpaces(input, start + 1);
  if (input[p] === "}") return { value: obj, next: p + 1 };
  while (p < input.length) {
    let key: string;
    if (input[p] === '"' || input[p] === "'") {
      const k = parseQuotedString(input, p);
      key = k.value;
      p = k.next;
    } else {
      let kEnd = p;
      while (kEnd < input.length && !":,}]".includes(input[kEnd]!)) kEnd += 1;
      key = input.slice(p, kEnd).trim();
      if (!key) throw new Error("YAML flow 对象键为空");
      p = kEnd;
    }
    p = skipFlowSpaces(input, p);
    if (input[p] !== ":") throw new Error("YAML flow 对象缺少冒号");
    const val = parseFlowValueAt(input, p + 1, true);
    if (hasOwn(obj, key)) throw new Error(`YAML flow 对象存在重复键：${key}`);
    obj[key] = val.value;
    p = skipFlowSpaces(input, val.next);
    if (input[p] === ",") {
      p = skipFlowSpaces(input, p + 1);
      if (input[p] === "}") return { value: obj, next: p + 1 };
      continue;
    }
    if (input[p] === "}") return { value: obj, next: p + 1 };
    throw new Error("YAML flow 对象语法错误或未闭合");
  }
  throw new Error("YAML flow 对象未闭合");
}

function parseFlowValueAt(input: string, start: number, insideFlow: boolean): { value: unknown; next: number } {
  const pos = skipFlowSpaces(input, start);
  const ch = input[pos];
  if (ch === '"' || ch === "'") return parseQuotedString(input, pos);
  if (ch === "[") return parseFlowArray(input, pos);
  if (ch === "{") return parseFlowObject(input, pos);
  let end = pos;
  while (end < input.length && (!insideFlow || !",]}".includes(input[end]!))) end += 1;
  return { value: parsePlainScalar(input.slice(pos, end)), next: end };
}

function parseInlineYamlValue(text: string): unknown {
  const s = text.trim();
  if (!s) return null;
  if ("{[\"'".includes(s[0]!)) {
    const parsed = parseFlowValueAt(s, 0, false);
    const trailing = s.slice(parsed.next).trim();
    if (trailing) throw new Error(`YAML 值后存在多余内容：${trailing}`);
    return parsed.value;
  }
  return parsePlainScalar(s);
}

function findUnquotedMappingColon(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") {
      i = scanQuotedEnd(text, i);
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    else if ((ch === "}" || ch === "]") && depth > 0) depth -= 1;
    else if (ch === ":" && depth === 0) {
      const next = text[i + 1];
      if (next === undefined || next === " " || next === "\t") return i;
    }
  }
  return -1;
}

function parseMappingKey(rawKey: string): string {
  const s = rawKey.trim();
  if (!s) throw new Error("YAML 映射键不能为空");
  if (s[0] === '"' || s[0] === "'") {
    const parsed = parseQuotedString(s, 0);
    if (s.slice(parsed.next).trim()) throw new Error("YAML 映射键语法错误");
    return parsed.value;
  }
  return s;
}

function isFlowCollectionClosed(input: string): boolean {
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '"' || ch === "'") {
      const end = scanQuotedEnd(input, i);
      if (end >= input.length) return false;
      i = end;
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") depth -= 1;
  }
  return depth <= 0;
}

function isSequenceMarker(text: string): boolean {
  return text === "-" || text.startsWith("- ") || text.startsWith("-\t");
}

function nextStructuralLine(ctx: YamlCtx, fromIdx: number): YamlLine | null {
  for (let i = fromIdx; i < ctx.rawLines.length; i += 1) {
    const stripped = stripYamlInlineComment(ctx.rawLines[i]!);
    const trimmed = stripped.trim();
    if (!trimmed) continue;
    const indent = countLeadingSpaces(stripped);
    if (stripped[indent] === "\t") throw new Error(`YAML 第 ${i + 1} 行不支持使用 Tab 缩进`);
    if (trimmed === "..." && indent <= ctx.docBaseIndent) return null;
    return { idx: i, indent, text: trimmed };
  }
  return null;
}

function consumeFlowValue(ctx: YamlCtx, startIdx: number, initial: string): ParseRes {
  let combined = initial;
  let nextIdx = startIdx + 1;
  while (!isFlowCollectionClosed(combined) && nextIdx < ctx.rawLines.length) {
    const stripped = stripYamlInlineComment(ctx.rawLines[nextIdx]!);
    const trimmed = stripped.trim();
    if (trimmed === "..." && countLeadingSpaces(stripped) <= ctx.docBaseIndent) break;
    if (trimmed) combined = `${combined} ${trimmed}`;
    nextIdx += 1;
  }
  return { value: parseInlineYamlValue(combined), nextIdx };
}

function parseBlockScalar(
  ctx: YamlCtx,
  headerIdx: number,
  parentIndent: number,
  style: string,
  chomp: string,
): ParseRes {
  const collected: string[] = [];
  let contentIndent: number | null = null;
  let r = headerIdx + 1;
  for (; r < ctx.rawLines.length; r += 1) {
    const rawLine = ctx.rawLines[r]!;
    if (!rawLine.trim()) {
      collected.push("");
      continue;
    }
    const indent = countLeadingSpaces(rawLine);
    if (indent <= parentIndent) break;
    if (contentIndent === null) contentIndent = indent;
    collected.push(rawLine.slice(Math.min(contentIndent, rawLine.length)));
  }
  let end = collected.length;
  while (end > 0 && collected[end - 1] === "") end -= 1;
  const body = chomp === "+" ? collected : collected.slice(0, end);
  const text =
    style === "|"
      ? body.join("\n")
      : body.map((line, k) => (k === 0 ? line : line === "" ? "\n" : body[k - 1] === "" ? line : ` ${line}`)).join("");
  return { value: chomp !== "-" && body.length > 0 ? `${text}\n` : text, nextIdx: r };
}

function parseEntryValue(ctx: YamlCtx, lineIdx: number, parentIndent: number, rest: string): ParseRes {
  if (rest) {
    const blockMatch = BLOCK_SCALAR_HEADER_RE.exec(rest);
    if (blockMatch) return parseBlockScalar(ctx, lineIdx, parentIndent, blockMatch[1]!, blockMatch[2] ?? "");
    if (rest[0] === "[" || rest[0] === "{") return consumeFlowValue(ctx, lineIdx, rest);
    return { value: parseInlineYamlValue(rest), nextIdx: lineIdx + 1 };
  }
  const next = nextStructuralLine(ctx, lineIdx + 1);
  if (!next) return { value: null, nextIdx: ctx.rawLines.length };
  if (next.indent > parentIndent) return parseYamlBlock(ctx, next);
  if (next.indent === parentIndent && isSequenceMarker(next.text)) return parseYamlSequence(ctx, next);
  return { value: null, nextIdx: next.idx };
}

function parseYamlMappingInto(
  ctx: YamlCtx,
  startLine: YamlLine,
  mapIndent: number,
  target: Record<string, unknown>,
): number {
  let cursor: YamlLine | null = startLine;
  while (cursor) {
    if (cursor.indent < mapIndent || isSequenceMarker(cursor.text)) return cursor.idx;
    if (cursor.indent > mapIndent) throw new Error(`YAML 第 ${cursor.idx + 1} 行缩进异常`);
    const colonIdx = findUnquotedMappingColon(cursor.text);
    if (colonIdx === -1) throw new Error(`YAML 第 ${cursor.idx + 1} 行缺少冒号`);
    const key = parseMappingKey(cursor.text.slice(0, colonIdx));
    if (hasOwn(target, key)) throw new Error(`YAML 第 ${cursor.idx + 1} 行存在重复键：${key}`);
    const parsed = parseEntryValue(ctx, cursor.idx, mapIndent, cursor.text.slice(colonIdx + 1).trim());
    target[key] = parsed.value;
    cursor = nextStructuralLine(ctx, parsed.nextIdx);
  }
  return ctx.rawLines.length;
}

function parseYamlSequenceItem(ctx: YamlCtx, line: YamlLine, seqIndent: number): ParseRes {
  const afterDash = line.text.slice(1);
  const rest = afterDash.trim();
  if (!rest) {
    const next = nextStructuralLine(ctx, line.idx + 1);
    return next && next.indent > seqIndent
      ? parseYamlBlock(ctx, next)
      : { value: null, nextIdx: next ? next.idx : ctx.rawLines.length };
  }
  if (BLOCK_SCALAR_HEADER_RE.test(rest) || rest[0] === "[" || rest[0] === "{") {
    return parseEntryValue(ctx, line.idx, seqIndent, rest);
  }
  const colonIdx = findUnquotedMappingColon(rest);
  if (colonIdx === -1) return { value: parseInlineYamlValue(rest), nextIdx: line.idx + 1 };

  const obj: Record<string, unknown> = {};
  const itemIndent = seqIndent + 1 + (afterDash.length - afterDash.trimStart().length);
  const key = parseMappingKey(rest.slice(0, colonIdx));
  const firstVal = parseEntryValue(ctx, line.idx, itemIndent, rest.slice(colonIdx + 1).trim());
  obj[key] = firstVal.value;
  let nextIdx = firstVal.nextIdx;
  const next = nextStructuralLine(ctx, nextIdx);
  if (next && next.indent > seqIndent) {
    if (next.indent !== itemIndent) throw new Error(`YAML 第 ${next.idx + 1} 行缩进异常`);
    nextIdx = parseYamlMappingInto(ctx, next, itemIndent, obj);
  }
  return { value: obj, nextIdx };
}

function parseYamlSequence(ctx: YamlCtx, startLine: YamlLine): ParseRes {
  const items: unknown[] = [];
  const seqIndent = startLine.indent;
  let cursor: YamlLine | null = startLine;
  while (cursor) {
    if (cursor.indent < seqIndent || !isSequenceMarker(cursor.text)) return { value: items, nextIdx: cursor.idx };
    if (cursor.indent > seqIndent) throw new Error(`YAML 第 ${cursor.idx + 1} 行列表缩进异常`);
    const parsed = parseYamlSequenceItem(ctx, cursor, seqIndent);
    items.push(parsed.value);
    cursor = nextStructuralLine(ctx, parsed.nextIdx);
  }
  return { value: items, nextIdx: ctx.rawLines.length };
}

function parseYamlBlock(ctx: YamlCtx, first: YamlLine): ParseRes {
  if (isSequenceMarker(first.text)) return parseYamlSequence(ctx, first);
  if (first.text[0] === "{" || first.text[0] === "[") return consumeFlowValue(ctx, first.idx, first.text);
  if (findUnquotedMappingColon(first.text) !== -1) {
    const obj: Record<string, unknown> = {};
    return { value: obj, nextIdx: parseYamlMappingInto(ctx, first, first.indent, obj) };
  }
  return { value: parseInlineYamlValue(first.text), nextIdx: first.idx + 1 };
}

/**
 * Zero-dependency ES2020 lightweight YAML parser for `destined_meta` comment blocks.
 * Supports document markers (`---`/`...`), indented mappings/sequences, block scalars (`|`/`>`),
 * quoted & unquoted scalars, booleans/numbers/null, `#` comments, and single/multi-line flow collections.
 */
export function parseSimpleDestinedMetaYaml(raw: string): unknown {
  const ctx: YamlCtx = { rawLines: raw.replace(/\r\n?/g, "\n").split("\n"), docBaseIndent: Number.POSITIVE_INFINITY };
  let first = nextStructuralLine(ctx, 0);
  if (!first) return null;
  if (first.indent === 0 && first.text === "---") {
    first = nextStructuralLine(ctx, first.idx + 1);
    if (!first) return null;
  }
  ctx.docBaseIndent = first.indent;
  const parsed = parseYamlBlock(ctx, first);
  const trailing = nextStructuralLine(ctx, parsed.nextIdx);
  if (trailing) throw new Error(`YAML 第 ${trailing.idx + 1} 行存在未解析的内容`);
  return parsed.value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function copyUnknownKeys(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
): void {
  const keys = Object.keys(source);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (!knownKeys.has(key)) {
      target[key] = source[key];
    }
  }
}

/**
 * Locate all EJS comment blocks (`<%# ... %>` and `<%# ... -%>`), stripping any trailing `-` trim marker.
 */
export function findEjsCommentBlocks(content: string): EjsCommentBlock[] {
  if (!content || !content.includes("<%#")) return [];
  const blocks: EjsCommentBlock[] = [];
  const pattern = /<%#([\s\S]*?)%>/g;
  let match = pattern.exec(content);
  while (match !== null) {
    const inner = match[1] ?? "";
    const raw = inner.endsWith("-") && !/(?:^|\r\n|\r|\n)---$/.test(inner) ? inner.slice(0, -1) : inner;
    blocks.push({
      start: match.index,
      end: match.index + match[0].length,
      raw,
    });
    match = pattern.exec(content);
  }
  return blocks;
}

function parseCommonRelationFields(
  rawItem: Record<string, unknown>,
  basePath: string,
  issues: DestinedMetaIssue[],
): { kind: DestinedMetaTargetKind; target: string; match?: DestinedMetaMatchMode; reason?: string } | null {
  let valid = true;

  let kind: DestinedMetaTargetKind = "worldbook";
  if (hasOwn(rawItem, "kind") && rawItem.kind !== undefined) {
    if (typeof rawItem.kind === "string" && VALID_TARGET_KINDS.has(rawItem.kind)) {
      kind = rawItem.kind as DestinedMetaTargetKind;
    } else {
      issues.push({ path: `${basePath}.kind`, message: 'kind 仅支持 "worldbook" 或 "regex"' });
      valid = false;
    }
  }

  let target = "";
  if (typeof rawItem.target === "string" && rawItem.target.trim().length > 0) {
    target = rawItem.target.trim();
  } else {
    issues.push({ path: `${basePath}.target`, message: "target 必须是非空字符串" });
    valid = false;
  }

  let match: DestinedMetaMatchMode | undefined;
  if (hasOwn(rawItem, "match") && rawItem.match !== undefined) {
    if (typeof rawItem.match === "string" && VALID_MATCH_MODES.has(rawItem.match)) {
      match = rawItem.match as DestinedMetaMatchMode;
    } else {
      issues.push({ path: `${basePath}.match`, message: 'match 仅支持 "exact"、"prefix"、"tag" 或 "id"' });
      valid = false;
    }
  }

  let reason: string | undefined;
  if (hasOwn(rawItem, "reason") && rawItem.reason !== undefined) {
    if (typeof rawItem.reason === "string") {
      const trimmed = rawItem.reason.trim();
      if (trimmed.length > 0) reason = trimmed;
    } else {
      issues.push({ path: `${basePath}.reason`, message: "reason 必须是字符串" });
      valid = false;
    }
  }

  if (!valid) return null;
  const result: { kind: DestinedMetaTargetKind; target: string; match?: DestinedMetaMatchMode; reason?: string } = {
    kind,
    target,
  };
  if (match !== undefined) result.match = match;
  if (reason !== undefined) result.reason = reason;
  return result;
}

const DEPENDENCY_KNOWN_KEYS = new Set(["kind", "target", "match", "reason"]);
const CONFLICT_KNOWN_KEYS = new Set(["mode", "kind", "target", "match", "reason"]);
const RELATIONS_KNOWN_KEYS = new Set(["dependencies", "conflicts"]);
const META_KNOWN_KEYS = new Set(["version", "author", "description", "relations"]);

function parseDependenciesList(rawValue: unknown, issues: DestinedMetaIssue[]): DestinedMetaDependency[] {
  if (!Array.isArray(rawValue)) {
    issues.push({ path: "destined_meta.relations.dependencies", message: "dependencies 必须是数组" });
    return [];
  }
  const dependencies: DestinedMetaDependency[] = [];
  for (let i = 0; i < rawValue.length; i += 1) {
    const item = rawValue[i];
    const itemPath = `destined_meta.relations.dependencies[${i}]`;
    if (!isPlainObject(item)) {
      issues.push({ path: itemPath, message: "依赖声明必须是对象" });
      continue;
    }
    const common = parseCommonRelationFields(item, itemPath, issues);
    if (!common) continue;
    const out: Record<string, unknown> = {};
    copyUnknownKeys(item, out, DEPENDENCY_KNOWN_KEYS);
    out.kind = common.kind;
    out.target = common.target;
    if (common.match !== undefined) out.match = common.match;
    if (common.reason !== undefined) out.reason = common.reason;
    dependencies.push(out as unknown as DestinedMetaDependency);
  }
  return dependencies;
}

function parseConflictsList(rawValue: unknown, issues: DestinedMetaIssue[]): DestinedMetaConflict[] {
  if (!Array.isArray(rawValue)) {
    issues.push({ path: "destined_meta.relations.conflicts", message: "conflicts 必须是数组" });
    return [];
  }
  const conflicts: DestinedMetaConflict[] = [];
  for (let i = 0; i < rawValue.length; i += 1) {
    const item = rawValue[i];
    const itemPath = `destined_meta.relations.conflicts[${i}]`;
    if (!isPlainObject(item)) {
      issues.push({ path: itemPath, message: "冲突声明必须是对象" });
      continue;
    }
    let modeValid = true;
    let mode: DestinedMetaConflictMode = "conflict";
    if (typeof item.mode === "string" && VALID_CONFLICT_MODES.has(item.mode)) {
      mode = item.mode as DestinedMetaConflictMode;
    } else {
      issues.push({ path: `${itemPath}.mode`, message: 'mode 必填且仅支持 "conflict" 或 "override"' });
      modeValid = false;
    }
    const common = parseCommonRelationFields(item, itemPath, issues);
    if (!modeValid || !common) continue;
    const out: Record<string, unknown> = {};
    copyUnknownKeys(item, out, CONFLICT_KNOWN_KEYS);
    out.mode = mode;
    out.kind = common.kind;
    out.target = common.target;
    if (common.match !== undefined) out.match = common.match;
    if (common.reason !== undefined) out.reason = common.reason;
    conflicts.push(out as unknown as DestinedMetaConflict);
  }
  return conflicts;
}

function parseAuthorField(rawAuthor: unknown, issues: DestinedMetaIssue[]): string | undefined {
  if (typeof rawAuthor === "string") {
    const trimmed = rawAuthor.trim();
    if (trimmed.length > 0) return trimmed;
    issues.push({ path: "destined_meta.author", message: "author 必须是非空字符串或非空字符串数组" });
    return undefined;
  }
  if (Array.isArray(rawAuthor)) {
    if (rawAuthor.length === 0) {
      issues.push({ path: "destined_meta.author", message: "author 必须是非空字符串或非空字符串数组" });
      return undefined;
    }
    const seen = new Set<string>();
    const authors: string[] = [];
    for (let i = 0; i < rawAuthor.length; i += 1) {
      const item = rawAuthor[i];
      if (typeof item !== "string" || item.trim().length === 0) {
        issues.push({ path: "destined_meta.author", message: "author 数组元素必须全部为非空字符串" });
        return undefined;
      }
      const trimmed = item.trim();
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        authors.push(trimmed);
      }
    }
    return authors.join("、");
  }
  issues.push({ path: "destined_meta.author", message: "author 必须是非空字符串或非空字符串数组" });
  return undefined;
}

function parseDestinedMetaObject(
  rawMeta: unknown,
  issues: DestinedMetaIssue[],
  markdownBody?: string,
): DestinedMeta | null {
  if (!isPlainObject(rawMeta)) {
    issues.push({ path: "destined_meta", message: "destined_meta 必须是对象" });
    return null;
  }

  if (hasOwn(rawMeta, "version") && rawMeta.version !== undefined && rawMeta.version !== 1) {
    issues.push({ path: "destined_meta.version", message: "destined_meta.version 仅支持 1" });
    return null;
  }

  const out: Record<string, unknown> = {};
  copyUnknownKeys(rawMeta, out, META_KNOWN_KEYS);
  out.version = 1;

  if (hasOwn(rawMeta, "author") && rawMeta.author !== undefined) {
    const author = parseAuthorField(rawMeta.author, issues);
    if (author !== undefined) {
      out.author = author;
    }
  }

  let yamlDescription: string | undefined;
  if (hasOwn(rawMeta, "description") && rawMeta.description !== undefined) {
    if (typeof rawMeta.description === "string") {
      const trimmed = trimBlankLines(rawMeta.description);
      if (trimmed.length > 0) {
        yamlDescription = trimmed;
      } else {
        issues.push({ path: "destined_meta.description", message: "description 必须是非空字符串" });
      }
    } else {
      issues.push({ path: "destined_meta.description", message: "description 必须是非空字符串" });
    }
  }

  if (markdownBody !== undefined && markdownBody.length > 0) {
    if (yamlDescription !== undefined) {
      issues.push({
        path: "destined_meta.description",
        message: "destined_meta.description 与 Frontmatter 正文不能同时设置",
      });
    }
    out.description = markdownBody;
  } else if (yamlDescription !== undefined) {
    out.description = yamlDescription;
  }

  if (hasOwn(rawMeta, "relations") && rawMeta.relations !== undefined && rawMeta.relations !== null) {
    if (!isPlainObject(rawMeta.relations)) {
      issues.push({ path: "destined_meta.relations", message: "destined_meta.relations 必须是对象" });
    } else {
      const rawRelations = rawMeta.relations;
      const relationsOut: Record<string, unknown> = {};
      copyUnknownKeys(rawRelations, relationsOut, RELATIONS_KNOWN_KEYS);
      relationsOut.dependencies =
        hasOwn(rawRelations, "dependencies") &&
        rawRelations.dependencies !== undefined &&
        rawRelations.dependencies !== null
          ? parseDependenciesList(rawRelations.dependencies, issues)
          : [];
      relationsOut.conflicts =
        hasOwn(rawRelations, "conflicts") && rawRelations.conflicts !== undefined && rawRelations.conflicts !== null
          ? parseConflictsList(rawRelations.conflicts, issues)
          : [];
      out.relations = relationsOut;
    }
  }

  return out as unknown as DestinedMeta;
}

/**
 * Extract and validate a `destined_meta` YAML block from an entry's EJS comments.
 * Uses two-stage substring pruning so entries without `destined_meta` never invoke `parseYaml`.
 */
export function extractDestinedMeta(content: string, parseYaml: (raw: string) => unknown): DestinedMetaParseResult {
  if (!content || !content.includes("destined_meta")) {
    return { meta: null, issues: [] };
  }

  const blocks = findEjsCommentBlocks(content);
  const issues: DestinedMetaIssue[] = [];
  let meta: DestinedMeta | null = null;
  let foundMetaBlock = false;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (!block.raw.includes("destined_meta")) continue;
    const { yamlPart, markdownBody } = splitDestinedMetaFrontmatter(block.raw);
    if (!yamlPart.includes("destined_meta") || !hasTopLevelDestinedMetaKey(yamlPart)) continue;

    let parsed: unknown;
    try {
      parsed = parseYaml(yamlPart);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      issues.push({ path: "destined_meta", message: `destined_meta YAML 解析失败：${detail}` });
      continue;
    }

    if (!isPlainObject(parsed) || !hasOwn(parsed, "destined_meta")) {
      continue;
    }

    if (foundMetaBlock) {
      issues.push({ path: "destined_meta", message: "同一条目中不允许声明多个 destined_meta 块" });
      continue;
    }

    foundMetaBlock = true;
    meta = parseDestinedMetaObject(parsed.destined_meta, issues, markdownBody);
  }

  return { meta, issues };
}

/**
 * Extract legacy title relation markers: `[!xxx]` (conflict), `[>xxx]` (override), `[<xxx]` (dependency).
 */
export function extractLegacyTitleRelations(entryName: string): DestinedMetaRelations {
  const dependencies: DestinedMetaDependency[] = [];
  const conflicts: DestinedMetaConflict[] = [];
  if (!entryName || !entryName.includes("[")) {
    return { dependencies, conflicts };
  }

  const seenDeps = new Set<string>();
  const seenConflicts = new Set<string>();
  LEGACY_RELATION_TAG_RE.lastIndex = 0;
  let match = LEGACY_RELATION_TAG_RE.exec(entryName);
  while (match !== null) {
    const op = match[1];
    const inner = (match[2] ?? "").trim();
    if (inner.length > 0) {
      const target = `[${inner}]`;
      if (op === "<") {
        if (!seenDeps.has(target)) {
          seenDeps.add(target);
          dependencies.push({ kind: "worldbook", target, match: "tag" });
        }
      } else {
        const mode: DestinedMetaConflictMode = op === ">" ? "override" : "conflict";
        const key = `${mode}\0${target}`;
        if (!seenConflicts.has(key)) {
          seenConflicts.add(key);
          conflicts.push({ mode, kind: "worldbook", target, match: "tag" });
        }
      }
    }
    match = LEGACY_RELATION_TAG_RE.exec(entryName);
  }

  return { dependencies, conflicts };
}

/**
 * Infer default match mode when `match` is omitted in `destined_meta`.
 */
export function inferDestinedMetaMatchMode(
  kind: DestinedMetaTargetKind,
  target: string,
  explicit?: DestinedMetaMatchMode,
): DestinedMetaMatchMode {
  if (explicit) return explicit;
  const trimmed = target.trim();
  if (kind === "regex") return "exact";
  if (SINGLE_TAG_TARGET_RE.test(trimmed)) return "tag";
  if (MULTI_BRACKET_PREFIX_RE.test(trimmed)) return "prefix";
  return "exact";
}

function normalizeTagToken(target: string): string {
  const trimmed = target.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]") && trimmed.length >= 2) {
    return trimmed;
  }
  return `[${trimmed}]`;
}

/**
 * Normalize an entry or regex name for conflict/relation exact matching:
 * trims and collapses internal whitespace, iteratively strips paired outer `「」` / `《》`
 * wrappers only when the opening bracket at index 0 closes at the last character, and lowercases.
 */
export function normalizeConflictEntryName(raw: string): string {
  let value = raw.trim().replace(/\s+/g, " ");
  while (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    const open = first === "「" && last === "」" ? "「" : first === "《" && last === "》" ? "《" : null;
    if (!open) break;
    const close = open === "「" ? "」" : "》";
    // Strip outer wrappers only when the opening bracket actually matches the closing one at the end.
    let depth = 0;
    let wrapsWhole = true;
    for (let index = 0; index < value.length; index += 1) {
      const ch = value[index];
      if (ch === open) depth += 1;
      else if (ch === close) depth -= 1;
      if (depth === 0 && index < value.length - 1) {
        wrapsWhole = false;
        break;
      }
      if (depth < 0) {
        wrapsWhole = false;
        break;
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    value = value.slice(1, -1).trim().replace(/\s+/g, " ");
  }
  return value.toLowerCase();
}

/**
 * Derive deduplicated normalized match keys for a regex script name,
 * including both the full normalized name and the variant without a leading `[本体]` prefix.
 */
export function conflictRegexMatchKeys(raw: string): string[] {
  const keys = new Set<string>();
  const base = normalizeConflictEntryName(raw);
  if (base) keys.add(base);
  const stripped = base.replace(/^\[本体\]\s*/u, "").trim();
  if (stripped && stripped !== base) {
    const normalizedStripped = normalizeConflictEntryName(stripped);
    if (normalizedStripped) keys.add(normalizedStripped);
  }
  return Array.from(keys);
}

/**
 * Test whether a worldbook entry name matches a `destined_meta` relation target.
 */
export function matchesWorldbookRelationTarget(
  entryName: string,
  target: string,
  match?: DestinedMetaMatchMode,
): boolean {
  const name = entryName.trim();
  const normalizedTarget = target.trim();
  if (!name || !normalizedTarget) return false;
  const mode = inferDestinedMetaMatchMode("worldbook", normalizedTarget, match);
  if (mode === "tag") {
    return name.includes(normalizeTagToken(normalizedTarget));
  }
  if (mode === "prefix") {
    return name === normalizedTarget || name.startsWith(normalizedTarget);
  }
  const normalizedEntry = normalizeConflictEntryName(name);
  const normalizedExactTarget = normalizeConflictEntryName(normalizedTarget);
  return normalizedEntry.length > 0 && normalizedEntry === normalizedExactTarget;
}

/**
 * Test whether a regex script matches a `destined_meta` relation target.
 */
export function matchesRegexRelationTarget(
  regex: { id: string; scriptName: string },
  target: string,
  match?: DestinedMetaMatchMode,
): boolean {
  const normalizedTarget = target.trim();
  if (!normalizedTarget) return false;
  const id = regex.id.trim();
  const scriptName = regex.scriptName.trim();
  const mode = inferDestinedMetaMatchMode("regex", normalizedTarget, match);
  if (mode === "id") {
    return id === normalizedTarget;
  }
  if (mode === "prefix") {
    return scriptName.startsWith(normalizedTarget);
  }
  if (mode === "tag") {
    return scriptName.includes(normalizeTagToken(normalizedTarget));
  }
  if (id === normalizedTarget) return true;
  const scriptKeys = conflictRegexMatchKeys(scriptName);
  if (scriptKeys.length === 0) return false;
  const targetKeys = conflictRegexMatchKeys(normalizedTarget);
  for (let i = 0; i < targetKeys.length; i += 1) {
    if (scriptKeys.includes(targetKeys[i]!)) return true;
  }
  return false;
}

/**
 * Resolve effective relations with provenance (`destined_meta` preferred over `legacy_title`),
 * inferred `match` modes, and deduplication keyed by target & match mode.
 */
export function resolveSourcedRelations(
  entryName: string,
  meta: DestinedMeta | null | undefined,
): SourcedDestinedMetaRelations {
  const dependencies: SourcedDestinedMetaDependency[] = [];
  const conflicts: SourcedDestinedMetaConflict[] = [];
  const seenDeps = new Set<string>();
  const seenConflicts = new Set<string>();

  const addDependency = (dep: DestinedMetaDependency, source: DestinedMetaRelationSource) => {
    const target = dep.target.trim();
    if (!target) return;
    const match = inferDestinedMetaMatchMode(dep.kind, target, dep.match);
    const key = `${dep.kind}\0${target}\0${match}`;
    if (seenDeps.has(key)) return;
    seenDeps.add(key);
    dependencies.push({
      source,
      kind: dep.kind,
      target,
      match,
      ...(dep.reason !== undefined ? { reason: dep.reason } : {}),
    });
  };

  const addConflict = (conflict: DestinedMetaConflict, source: DestinedMetaRelationSource) => {
    const target = conflict.target.trim();
    if (!target) return;
    const match = inferDestinedMetaMatchMode(conflict.kind, target, conflict.match);
    const key = `${conflict.mode}\0${conflict.kind}\0${target}\0${match}`;
    if (seenConflicts.has(key)) return;
    seenConflicts.add(key);
    conflicts.push({
      source,
      mode: conflict.mode,
      kind: conflict.kind,
      target,
      match,
      ...(conflict.reason !== undefined ? { reason: conflict.reason } : {}),
    });
  };

  const metaRelations = meta?.relations;
  if (metaRelations) {
    for (let i = 0; i < metaRelations.dependencies.length; i += 1) {
      addDependency(metaRelations.dependencies[i]!, "destined_meta");
    }
    for (let i = 0; i < metaRelations.conflicts.length; i += 1) {
      addConflict(metaRelations.conflicts[i]!, "destined_meta");
    }
  }

  const legacy = extractLegacyTitleRelations(entryName);
  for (let i = 0; i < legacy.dependencies.length; i += 1) {
    addDependency(legacy.dependencies[i]!, "legacy_title");
  }
  for (let i = 0; i < legacy.conflicts.length; i += 1) {
    addConflict(legacy.conflicts[i]!, "legacy_title");
  }

  return { dependencies, conflicts };
}

/**
 * Resolve effective relations by preferring `destined_meta.relations` and merging
 * legacy title markers (`[!xxx]`, `[>xxx]`, `[<xxx]`) with deduplication.
 */
export function resolveEffectiveRelations(
  entryName: string,
  meta: DestinedMeta | null | undefined,
): DestinedMetaRelations {
  const sourced = resolveSourcedRelations(entryName, meta);
  return {
    dependencies: sourced.dependencies.map(({ source: _source, ...dep }) => dep),
    conflicts: sourced.conflicts.map(({ source: _source, ...conflict }) => conflict),
  };
}
