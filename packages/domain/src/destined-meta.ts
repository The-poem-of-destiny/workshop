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
const BLOCK_SCALAR_HEADER_RE = /^([|>])([+-])?$/;
const TOP_LEVEL_META_KEY_RE = /^(?:destined_meta|"destined_meta"|'destined_meta')\s*:(?:\s|$)/;
const FLOW_META_KEY_RE = /(?:^|[{,\s])(?:destined_meta|"destined_meta"|'destined_meta')\s*:/;
const FRONTMATTER_DELIMITER_RE = /^---[ \t]*$/;

type FlowOverrideStage = "root" | "destined_meta" | "relations" | "conflicts" | "conflict_item" | "skip";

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

interface OverrideScanState {
  docBaseIndent: number;
  blockScalarParentIndent: number | null;
  metaIndent: number | null;
  metaChildIndent: number | null;
  relationsIndent: number | null;
  relationsChildIndent: number | null;
  conflictsIndent: number | null;
  conflictsSeqIndent: number | null;
  conflictItemIndent: number | null;
}

function findUnquotedMappingColon(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") i = scanQuotedEnd(text, i);
    else if (ch === "{" || ch === "[") depth += 1;
    else if ((ch === "}" || ch === "]") && depth > 0) depth -= 1;
    else if (ch === ":" && depth === 0 && (!text[i + 1] || text[i + 1] === " " || text[i + 1] === "\t")) return i;
  }
  return -1;
}

function isFlowCollectionClosed(input: string): boolean {
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '"' || ch === "'") {
      const end = scanQuotedEnd(input, i);
      if (end >= input.length) return false;
      i = end;
    } else if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") depth -= 1;
  }
  return depth <= 0;
}

function isSequenceMarker(text: string): boolean {
  return text === "-" || text.startsWith("- ") || text.startsWith("-\t");
}

function stripSimpleQuotes(raw: string): string {
  const s = raw.trim();
  return s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))
    ? s.slice(1, -1)
    : s;
}

function skipFlowSpaces(input: string, pos: number): number {
  let p = pos;
  while (p < input.length && (input[p] === " " || input[p] === "\t")) p += 1;
  return p;
}

function scanFlowValueEnd(input: string, start: number): number {
  let p = skipFlowSpaces(input, start);
  const ch = input[p];
  if (ch === '"' || ch === "'") return Math.min(scanQuotedEnd(input, p) + 1, input.length);
  if (ch === "{" || ch === "[") {
    let depth = 0;
    for (; p < input.length; p += 1) {
      const c = input[p]!;
      if (c === '"' || c === "'") p = Math.min(scanQuotedEnd(input, p), input.length);
      else if (c === "{" || c === "[") depth += 1;
      else if (c === "}" || c === "]") {
        depth -= 1;
        if (depth === 0) return p + 1;
      }
    }
    return input.length;
  }
  while (p < input.length && input[p] !== "," && input[p] !== "}" && input[p] !== "]") p += 1;
  return p;
}

function scanFlowForOverride(
  input: string,
  start: number,
  stage: FlowOverrideStage,
): { matched: boolean; next: number } {
  let p = skipFlowSpaces(input, start);
  const ch = input[p];
  if (stage === "skip" || (ch !== "{" && ch !== "[")) return { matched: false, next: scanFlowValueEnd(input, p) };
  if (ch === "[") {
    const itemStage: FlowOverrideStage = stage === "conflicts" ? "conflict_item" : "skip";
    p = skipFlowSpaces(input, p + 1);
    while (p < input.length && input[p] !== "]") {
      const item = scanFlowForOverride(input, p, itemStage);
      if (item.matched) return { matched: true, next: item.next };
      p = skipFlowSpaces(input, item.next);
      if (input[p] !== ",") break;
      p = skipFlowSpaces(input, p + 1);
    }
    return { matched: false, next: input[p] === "]" ? p + 1 : p };
  }
  return scanFlowObjectForOverride(input, p, stage);
}

function scanFlowObjectForOverride(
  input: string,
  start: number,
  stage: FlowOverrideStage,
): { matched: boolean; next: number } {
  let p = skipFlowSpaces(input, start + 1);
  while (p < input.length && input[p] !== "}") {
    let key: string;
    if (input[p] === '"' || input[p] === "'") {
      const end = scanQuotedEnd(input, p);
      if (end >= input.length) return { matched: false, next: input.length };
      key = input.slice(p + 1, end);
      p = end + 1;
    } else {
      let kEnd = p;
      while (kEnd < input.length && !":,}]".includes(input[kEnd]!)) kEnd += 1;
      key = input.slice(p, kEnd).trim();
      p = kEnd;
    }
    p = skipFlowSpaces(input, p);
    if (input[p] !== ":") return { matched: false, next: scanFlowValueEnd(input, p) };
    const valStart = skipFlowSpaces(input, p + 1);
    if (stage === "conflict_item" && key === "mode") {
      const valEnd = scanFlowValueEnd(input, valStart);
      if (stripSimpleQuotes(input.slice(valStart, valEnd)) === "override") return { matched: true, next: valEnd };
      p = valEnd;
    } else {
      let nextStage: FlowOverrideStage = "skip";
      if (stage === "root" && key === "destined_meta") nextStage = "destined_meta";
      else if (stage === "destined_meta" && key === "relations") nextStage = "relations";
      else if (stage === "relations" && key === "conflicts") nextStage = "conflicts";
      const val = scanFlowForOverride(input, valStart, nextStage);
      if (val.matched) return { matched: true, next: val.next };
      p = val.next;
    }
    p = skipFlowSpaces(input, p);
    if (input[p] !== ",") break;
    p = skipFlowSpaces(input, p + 1);
  }
  return { matched: false, next: input[p] === "}" ? p + 1 : p };
}

function collectFlowFromLines(rawLines: readonly string[], startIdx: number, initial: string, docBaseIndent: number) {
  let combined = initial;
  let idx = startIdx + 1;
  for (; !isFlowCollectionClosed(combined) && idx < rawLines.length; idx += 1) {
    const stripped = stripYamlInlineComment(rawLines[idx]!);
    const trimmed = stripped.trim();
    if (trimmed === "..." && countLeadingSpaces(stripped) <= docBaseIndent) break;
    if (trimmed) combined = `${combined} ${trimmed}`;
  }
  return { text: combined, nextIdx: idx };
}

function syncOverrideScanScope(s: OverrideScanState, indent: number, trimmed: string): void {
  if (s.metaIndent !== null && indent <= s.metaIndent) s.metaIndent = s.metaChildIndent = null;
  if (s.metaIndent === null || (s.relationsIndent !== null && indent <= s.relationsIndent)) {
    s.relationsIndent = s.relationsChildIndent = null;
  }
  const exitsConflicts =
    s.relationsIndent === null ||
    (s.conflictsIndent !== null &&
      (indent < s.conflictsIndent ||
        (indent === s.conflictsIndent && !isSequenceMarker(trimmed)) ||
        (s.conflictsSeqIndent !== null && indent < s.conflictsSeqIndent)));
  if (exitsConflicts) s.conflictsIndent = s.conflictsSeqIndent = s.conflictItemIndent = null;
}

function advanceBlockOrFlowValue(
  state: OverrideScanState,
  rawLines: readonly string[],
  i: number,
  val: string,
  parentIndent: number,
): number {
  if (BLOCK_SCALAR_HEADER_RE.test(val)) {
    state.blockScalarParentIndent = parentIndent;
    return i + 1;
  }
  return val[0] === "{" || val[0] === "[" ? collectFlowFromLines(rawLines, i, val, state.docBaseIndent).nextIdx : i + 1;
}

function handleOverrideFlowLine(
  s: OverrideScanState,
  rawLines: readonly string[],
  i: number,
  indent: number,
  trimmed: string,
): { matched: boolean; nextIdx: number } {
  const flow = collectFlowFromLines(rawLines, i, trimmed, s.docBaseIndent);
  const first = trimmed[0];
  let stage: FlowOverrideStage = "skip";
  if (s.conflictsIndent !== null) {
    if (s.conflictsSeqIndent === null && first === "[") stage = "conflicts";
    else if (s.conflictsSeqIndent !== null && indent > s.conflictsSeqIndent && first === "{") stage = "conflict_item";
  } else if (first === "{") {
    if (s.relationsIndent !== null && s.relationsChildIndent === null) stage = "relations";
    else if (s.metaIndent !== null && s.metaChildIndent === null) stage = "destined_meta";
  }
  return { matched: stage !== "skip" && scanFlowForOverride(flow.text, 0, stage).matched, nextIdx: flow.nextIdx };
}

function handleOverrideSequenceLine(
  s: OverrideScanState,
  rawLines: readonly string[],
  i: number,
  indent: number,
  trimmed: string,
): { matched: boolean; nextIdx: number } {
  const afterDash = trimmed.slice(1);
  const rest = afterDash.trim();
  const isDirectConflict =
    s.conflictsIndent !== null && (s.conflictsSeqIndent === null || indent === s.conflictsSeqIndent);
  if (isDirectConflict) {
    s.conflictsSeqIndent = indent;
    s.conflictItemIndent = null;
  }
  if (!rest) return { matched: false, nextIdx: i + 1 };
  if (rest[0] === "{" || rest[0] === "[") {
    const flow = collectFlowFromLines(rawLines, i, rest, s.docBaseIndent);
    const matched = isDirectConflict && rest[0] === "{" && scanFlowForOverride(flow.text, 0, "conflict_item").matched;
    return { matched, nextIdx: flow.nextIdx };
  }
  if (BLOCK_SCALAR_HEADER_RE.test(rest)) {
    s.blockScalarParentIndent = indent;
    return { matched: false, nextIdx: i + 1 };
  }
  const colonIdx = findUnquotedMappingColon(rest);
  if (colonIdx === -1) return { matched: false, nextIdx: i + 1 };
  const itemIndent = indent + 1 + (afterDash.length - afterDash.trimStart().length);
  const val = rest.slice(colonIdx + 1).trim();
  if (isDirectConflict) {
    s.conflictItemIndent = itemIndent;
    if (stripSimpleQuotes(rest.slice(0, colonIdx)) === "mode" && stripSimpleQuotes(val) === "override") {
      return { matched: true, nextIdx: i + 1 };
    }
  }
  return { matched: false, nextIdx: advanceBlockOrFlowValue(s, rawLines, i, val, itemIndent) };
}

function enterNestedSection(s: OverrideScanState, indent: number, key: string): FlowOverrideStage | null {
  if (s.relationsIndent !== null && indent > s.relationsIndent && s.conflictsIndent === null) {
    if (s.relationsChildIndent === null) s.relationsChildIndent = indent;
    return indent === s.relationsChildIndent && key === "conflicts" ? "conflicts" : null;
  }
  if (s.metaIndent !== null && indent > s.metaIndent && s.relationsIndent === null) {
    if (s.metaChildIndent === null) s.metaChildIndent = indent;
    return indent === s.metaChildIndent && key === "relations" ? "relations" : null;
  }
  return s.metaIndent === null && indent === s.docBaseIndent && key === "destined_meta" ? "destined_meta" : null;
}

function handleOverrideMappingLine(
  s: OverrideScanState,
  rawLines: readonly string[],
  i: number,
  indent: number,
  trimmed: string,
): { matched: boolean; nextIdx: number } {
  const colonIdx = findUnquotedMappingColon(trimmed);
  if (colonIdx === -1) return { matched: false, nextIdx: i + 1 };
  const key = stripSimpleQuotes(trimmed.slice(0, colonIdx));
  const val = trimmed.slice(colonIdx + 1).trim();
  if (s.conflictsSeqIndent !== null && indent > s.conflictsSeqIndent) {
    if (s.conflictItemIndent === null) s.conflictItemIndent = indent;
    if (indent === s.conflictItemIndent && key === "mode" && stripSimpleQuotes(val) === "override") {
      return { matched: true, nextIdx: i + 1 };
    }
    return { matched: false, nextIdx: advanceBlockOrFlowValue(s, rawLines, i, val, indent) };
  }
  const section = enterNestedSection(s, indent, key);
  if (section !== null && !val) {
    if (section === "conflicts") s.conflictsIndent = indent;
    else if (section === "relations") s.relationsIndent = indent;
    else s.metaIndent = indent;
    return { matched: false, nextIdx: i + 1 };
  }
  if (section !== null && val[0] === (section === "conflicts" ? "[" : "{")) {
    const flow = collectFlowFromLines(rawLines, i, val, s.docBaseIndent);
    return { matched: scanFlowForOverride(flow.text, 0, section).matched, nextIdx: flow.nextIdx };
  }
  return { matched: false, nextIdx: advanceBlockOrFlowValue(s, rawLines, i, val, indent) };
}

function yamlPartHasOverride(yamlPart: string): boolean {
  const rawLines = yamlPart.replace(/\r\n?/g, "\n").split("\n");
  const state: OverrideScanState = {
    docBaseIndent: -1,
    blockScalarParentIndent: null,
    metaIndent: null,
    metaChildIndent: null,
    relationsIndent: null,
    relationsChildIndent: null,
    conflictsIndent: null,
    conflictsSeqIndent: null,
    conflictItemIndent: null,
  };
  let i = 0;
  while (i < rawLines.length) {
    const rawLine = rawLines[i]!;
    if (
      state.blockScalarParentIndent !== null &&
      (!rawLine.trim() || countLeadingSpaces(rawLine) > state.blockScalarParentIndent)
    ) {
      i += 1;
      continue;
    }
    state.blockScalarParentIndent = null;
    const stripped = stripYamlInlineComment(rawLine);
    const trimmed = stripped.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    const indent = countLeadingSpaces(stripped);
    if (stripped[indent] === "\t") return false;
    if (state.docBaseIndent === -1) {
      if (indent === 0 && trimmed === "---") {
        i += 1;
        continue;
      }
      state.docBaseIndent = indent;
      if (trimmed[0] === "{")
        return scanFlowForOverride(collectFlowFromLines(rawLines, i, trimmed, indent).text, 0, "root").matched;
      if (trimmed[0] === "[") return false;
    } else if (trimmed === "..." && indent <= state.docBaseIndent) break;

    syncOverrideScanScope(state, indent, trimmed);
    const step =
      trimmed[0] === "{" || trimmed[0] === "["
        ? handleOverrideFlowLine(state, rawLines, i, indent, trimmed)
        : isSequenceMarker(trimmed)
          ? handleOverrideSequenceLine(state, rawLines, i, indent, trimmed)
          : handleOverrideMappingLine(state, rawLines, i, indent, trimmed);
    if (step.matched) return true;
    i = step.nextIdx;
  }
  return false;
}

/**
 * Lightweight production-safe check for whether an entry's `destined_meta`
 * declares any `relations.conflicts` item with `mode: override`, without pulling
 * the full YAML parser into client bundles.
 */
export function hasDestinedMetaOverride(content: string): boolean {
  if (!content || !content.includes("destined_meta") || !content.includes("override")) return false;
  const blocks = findEjsCommentBlocks(content);
  for (let i = 0; i < blocks.length; i += 1) {
    const raw = blocks[i]!.raw;
    if (!raw.includes("destined_meta") || !raw.includes("override")) continue;
    const { yamlPart } = splitDestinedMetaFrontmatter(raw);
    if (yamlPart.includes("override") && hasTopLevelDestinedMetaKey(yamlPart) && yamlPartHasOverride(yamlPart)) {
      return true;
    }
  }
  return false;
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
