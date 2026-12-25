import { hasOwn } from "../src/compat.js";

const YAML_NUMBER_RE = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const BLOCK_SCALAR_HEADER_RE = /^([|>])([+-])?$/;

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
 * Test-only zero-dependency ES2020 lightweight YAML parser for `destined_meta` comment blocks.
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
