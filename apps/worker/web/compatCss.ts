/**
 * Post-processes emitted Vite + Tailwind CSS v4 stylesheets so they render cleanly
 * on Chromium 83+ (legacy Android WebView) and Safari 14+ without breaking modern browsers.
 */

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface CssNode {
  type: "atrule" | "rule" | "raw";
  header: string;
  body: string | null;
}

const NAMED_COLORS: Record<string, Rgba> = {
  transparent: { r: 0, g: 0, b: 0, a: 0 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 255, g: 255, b: 255, a: 1 },
};

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COMMA_RE = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+%?))?\s*\)$/i;
const RGB_SPACE_RE = /^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i;
const VAR_RE = /^var\(\s*(--[a-z0-9_-]+)\s*(?:,\s*(.+))?\)$/i;
const DVH_RE = /\b(\d+(?:\.\d+)?)[dsl]vh\b/g;
const UNKNOWN_LEGACY_PSEUDO_RE = /:(?:popover-open|open|has|modal|user-valid|user-invalid)\b/;

function skipString(css: string, start: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < css.length) {
    if (css[i] === "\\") {
      i += 2;
      continue;
    }
    if (css[i] === quote) return i + 1;
    i += 1;
  }
  return css.length;
}

function skipComment(css: string, start: number): number {
  const end = css.indexOf("*/", start + 2);
  return end === -1 ? css.length : end + 2;
}

function findMatchingBrace(css: string, openIndex: number): number {
  let depth = 1;
  let i = openIndex + 1;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "'" || ch === '"') {
      i = skipString(css, i);
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      i = skipComment(css, i);
      continue;
    }
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return css.length;
}

function findMatchingParen(text: string, openIndex: number): number {
  let depth = 1;
  let i = openIndex + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      i = skipString(text, i);
      continue;
    }
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function parseTopLevel(css: string): CssNode[] {
  const nodes: CssNode[] = [];
  let i = 0;
  let start = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "'" || ch === '"') {
      i = skipString(css, i);
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      i = skipComment(css, i);
      continue;
    }
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === ";") {
      const header = css.slice(start, i).trim();
      if (header) {
        nodes.push({ type: header.startsWith("@") ? "atrule" : "raw", header, body: null });
      }
      i += 1;
      start = i;
      continue;
    }
    if (ch === "{") {
      const header = css.slice(start, i).trim();
      const close = findMatchingBrace(css, i);
      const body = css.slice(i + 1, close);
      nodes.push({ type: header.startsWith("@") ? "atrule" : "rule", header, body });
      i = close + 1;
      start = i;
      continue;
    }
    i += 1;
  }
  const tail = css.slice(start).trim();
  if (tail) nodes.push({ type: "raw", header: tail, body: null });
  return nodes;
}

function splitTopLevel(text: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      i = skipString(text, i) - 1;
      continue;
    }
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "(") depthParen += 1;
    else if (ch === ")" && depthParen > 0) depthParen -= 1;
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]" && depthBracket > 0) depthBracket -= 1;
    else if (ch === delimiter && depthParen === 0 && depthBracket === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function splitCssValueTokens(value: string): string[] {
  const tokens: string[] = [];
  let depthParen = 0;
  let current = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === "'" || ch === '"') {
      const end = skipString(value, i);
      current += value.slice(i, end);
      i = end - 1;
      continue;
    }
    if (ch === "(") {
      depthParen += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      if (depthParen > 0) depthParen -= 1;
      current += ch;
      continue;
    }
    if (/\s/.test(ch) && depthParen === 0) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1;
  const trimmed = raw.trim();
  const n = trimmed.endsWith("%") ? Number.parseFloat(trimmed) / 100 : Number.parseFloat(trimmed);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

function parseColorLiteral(raw: string): Rgba | null {
  const value = raw.trim().toLowerCase();
  if (value in NAMED_COLORS) return NAMED_COLORS[value]!;
  const hex = HEX_RE.exec(value);
  if (hex) {
    const digits = hex[1]!;
    if (digits.length === 3 || digits.length === 4) {
      const r = Number.parseInt(digits[0]! + digits[0]!, 16);
      const g = Number.parseInt(digits[1]! + digits[1]!, 16);
      const b = Number.parseInt(digits[2]! + digits[2]!, 16);
      const a = digits.length === 4 ? Number.parseInt(digits[3]! + digits[3]!, 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = Number.parseInt(digits.slice(0, 2), 16);
    const g = Number.parseInt(digits.slice(2, 4), 16);
    const b = Number.parseInt(digits.slice(4, 6), 16);
    const a = digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const rgb = RGB_COMMA_RE.exec(value) ?? RGB_SPACE_RE.exec(value);
  if (rgb) {
    return {
      r: Number.parseFloat(rgb[1]!),
      g: Number.parseFloat(rgb[2]!),
      b: Number.parseFloat(rgb[3]!),
      a: parseAlpha(rgb[4]),
    };
  }
  return null;
}

function formatRgba(color: Rgba): string {
  const r = Math.round(Math.max(0, Math.min(255, color.r)));
  const g = Math.round(Math.max(0, Math.min(255, color.g)));
  const b = Math.round(Math.max(0, Math.min(255, color.b)));
  const a = Math.round(Math.max(0, Math.min(1, color.a)) * 1000) / 1000;
  if (a >= 1) return `rgb(${r},${g},${b})`;
  return `rgba(${r},${g},${b},${a})`;
}

function resolveColor(expr: string, vars: Map<string, string>, depth = 0): Rgba | null {
  if (depth > 5) return null;
  const trimmed = expr.trim();
  const literal = parseColorLiteral(trimmed);
  if (literal) return literal;
  const varMatch = VAR_RE.exec(trimmed);
  if (!varMatch) return null;
  const target = vars.get(varMatch[1]!);
  if (target) {
    const resolved = resolveColor(target, vars, depth + 1);
    if (resolved) return resolved;
  }
  if (varMatch[2]) return resolveColor(varMatch[2], vars, depth + 1);
  return null;
}

function collectRootVars(nodes: CssNode[], vars: Map<string, string>): void {
  for (const node of nodes) {
    if (node.type === "atrule" && node.body !== null) {
      if (/^@layer\b/i.test(node.header)) {
        collectRootVars(parseTopLevel(node.body), vars);
      }
      continue;
    }
    if (node.type !== "rule" || node.body === null) continue;
    const selectors = splitTopLevel(node.header, ",").map((s) => s.trim());
    if (!selectors.some((s) => s === ":root" || s === ":host")) continue;
    for (const decl of splitTopLevel(node.body, ";")) {
      const colon = decl.indexOf(":");
      if (colon <= 0) continue;
      const prop = decl.slice(0, colon).trim();
      const val = decl.slice(colon + 1).trim();
      if (prop.startsWith("--") && val && !val.includes("color-mix(")) {
        vars.set(prop, val);
      }
    }
  }
}

function parseColorMixArg(raw: string): { color: string; pct: number | null } {
  const tokens = splitCssValueTokens(raw.trim());
  if (tokens.length === 0) return { color: "", pct: null };
  const last = tokens[tokens.length - 1]!;
  if (tokens.length >= 2 && last.endsWith("%")) {
    const pct = Number.parseFloat(last);
    if (Number.isFinite(pct)) {
      return { color: tokens.slice(0, -1).join(" "), pct };
    }
  }
  const first = tokens[0]!;
  if (tokens.length >= 2 && first.endsWith("%")) {
    const pct = Number.parseFloat(first);
    if (Number.isFinite(pct)) {
      return { color: tokens.slice(1).join(" "), pct };
    }
  }
  return { color: tokens.join(" "), pct: null };
}

function mixRgba(c1: Rgba, p1Raw: number | null, c2: Rgba, p2Raw: number | null): Rgba {
  const p1 = p1Raw !== null ? p1Raw : p2Raw !== null ? 100 - p2Raw : 50;
  const p2 = p2Raw !== null ? p2Raw : p1Raw !== null ? 100 - p1Raw : 50;
  const sum = p1 + p2;
  if (sum <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const alphaMultiplier = sum < 100 ? sum / 100 : 1;
  const w1 = p1 / sum;
  const w2 = p2 / sum;
  const outAlpha = (c1.a * w1 + c2.a * w2) * alphaMultiplier;
  if (outAlpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const unscaledAlpha = c1.a * w1 + c2.a * w2;
  return {
    r: (c1.r * c1.a * w1 + c2.r * c2.a * w2) / unscaledAlpha,
    g: (c1.g * c1.a * w1 + c2.g * c2.a * w2) / unscaledAlpha,
    b: (c1.b * c1.a * w1 + c2.b * c2.a * w2) / unscaledAlpha,
    a: outAlpha,
  };
}

function evaluateColorMix(argsText: string, vars: Map<string, string>, allowDynamicFallback: boolean): string | null {
  const parts = splitTopLevel(argsText, ",");
  if (parts.length !== 3) return null;
  const a = parseColorMixArg(parts[1]!);
  const b = parseColorMixArg(parts[2]!);
  const c1 = resolveColor(a.color, vars);
  const c2 = resolveColor(b.color, vars);
  if (c1 && c2) {
    return formatRgba(mixRgba(c1, a.pct, c2, b.pct));
  }
  if (!allowDynamicFallback) return null;
  // Dynamic CSS custom properties (e.g. --tag-hue, --chip-hue, --type-accent):
  // choose a legible static/var fallback for Chrome 83-110 while preserving color-mix for modern browsers.
  const pct1 = a.pct ?? (b.pct !== null ? 100 - b.pct : 50);
  if (!c1 && c2) {
    if (c2.a === 0) return pct1 >= 60 ? a.color : "rgba(207,169,110,0.14)";
    return pct1 > 50 ? a.color : formatRgba(c2);
  }
  if (c1 && !c2) {
    if (c1.a === 0) return pct1 <= 40 ? b.color : "rgba(207,169,110,0.14)";
    return pct1 >= 50 ? formatRgba(c1) : b.color;
  }
  return null;
}

function resolveColorMixInValue(
  value: string,
  vars: Map<string, string>,
  allowDynamicFallback: boolean,
): string | null {
  let result = "";
  let pos = 0;
  let replaced = false;
  while (pos < value.length) {
    const idx = value.indexOf("color-mix(", pos);
    if (idx === -1) {
      result += value.slice(pos);
      break;
    }
    const open = idx + "color-mix".length;
    const close = findMatchingParen(value, open);
    if (close === -1) return null;
    const inner = value.slice(open + 1, close);
    const mixed = evaluateColorMix(inner, vars, allowDynamicFallback);
    if (!mixed) return null;
    result += value.slice(pos, idx) + mixed;
    pos = close + 1;
    replaced = true;
  }
  return replaced ? result : null;
}

interface ParsedDecl {
  prop: string;
  value: string;
  important: boolean;
}

function parseDeclarations(body: string): ParsedDecl[] {
  const decls: ParsedDecl[] = [];
  for (const part of splitTopLevel(body, ";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const prop = trimmed.slice(0, colon).trim();
    let value = trimmed.slice(colon + 1).trim();
    let important = false;
    if (/!important$/i.test(value)) {
      important = true;
      value = value.replace(/\s*!important$/i, "").trim();
    }
    decls.push({ prop, value, important });
  }
  return decls;
}

function formatDecl(decl: ParsedDecl): string {
  return `${decl.prop}:${decl.value}${decl.important ? "!important" : ""}`;
}

function expandLogicalDeclaration(decl: ParsedDecl): ParsedDecl[] | null {
  const { prop, value, important } = decl;
  const make = (nextProp: string, nextValue: string): ParsedDecl => ({
    prop: nextProp,
    value: nextValue,
    important,
  });
  if (prop === "inset") {
    const t = splitCssValueTokens(value);
    if (t.length === 1) return [make("top", t[0]!), make("right", t[0]!), make("bottom", t[0]!), make("left", t[0]!)];
    if (t.length === 2) return [make("top", t[0]!), make("right", t[1]!), make("bottom", t[0]!), make("left", t[1]!)];
    if (t.length === 3) return [make("top", t[0]!), make("right", t[1]!), make("bottom", t[2]!), make("left", t[1]!)];
    if (t.length === 4) return [make("top", t[0]!), make("right", t[1]!), make("bottom", t[2]!), make("left", t[3]!)];
    return null;
  }
  if (prop === "inset-inline" || prop === "padding-inline" || prop === "margin-inline") {
    const prefix = prop.slice(0, prop.indexOf("-inline"));
    const leftProp = prefix === "inset" ? "left" : `${prefix}-left`;
    const rightProp = prefix === "inset" ? "right" : `${prefix}-right`;
    const t = splitCssValueTokens(value);
    if (t.length === 1) return [make(leftProp, t[0]!), make(rightProp, t[0]!)];
    if (t.length === 2) return [make(leftProp, t[0]!), make(rightProp, t[1]!)];
    return null;
  }
  if (prop === "inset-block" || prop === "padding-block" || prop === "margin-block") {
    const prefix = prop.slice(0, prop.indexOf("-block"));
    const topProp = prefix === "inset" ? "top" : `${prefix}-top`;
    const bottomProp = prefix === "inset" ? "bottom" : `${prefix}-bottom`;
    const t = splitCssValueTokens(value);
    if (t.length === 1) return [make(topProp, t[0]!), make(bottomProp, t[0]!)];
    if (t.length === 2) return [make(topProp, t[0]!), make(bottomProp, t[1]!)];
    return null;
  }
  const singleMap: Record<string, string> = {
    "inset-inline-start": "left",
    "inset-inline-end": "right",
    "inset-block-start": "top",
    "inset-block-end": "bottom",
    "padding-inline-start": "padding-left",
    "padding-inline-end": "padding-right",
    "padding-block-start": "padding-top",
    "padding-block-end": "padding-bottom",
    "margin-inline-start": "margin-left",
    "margin-inline-end": "margin-right",
    "margin-block-start": "margin-top",
    "margin-block-end": "margin-bottom",
    "border-inline-start": "border-left",
    "border-inline-end": "border-right",
    "border-block-start": "border-top",
    "border-block-end": "border-bottom",
    "border-inline-start-width": "border-left-width",
    "border-inline-end-width": "border-right-width",
    "border-block-start-width": "border-top-width",
    "border-block-end-width": "border-bottom-width",
    "border-inline-start-style": "border-left-style",
    "border-inline-end-style": "border-right-style",
    "border-block-start-style": "border-top-style",
    "border-block-end-style": "border-bottom-style",
    "border-inline-start-color": "border-left-color",
    "border-inline-end-color": "border-right-color",
    "border-block-start-color": "border-top-color",
    "border-block-end-color": "border-bottom-color",
  };
  if (prop in singleMap) return [make(singleMap[prop]!, value)];
  const pairMap: Record<string, [string, string]> = {
    "border-inline": ["border-left", "border-right"],
    "border-block": ["border-top", "border-bottom"],
    "border-inline-style": ["border-left-style", "border-right-style"],
    "border-block-style": ["border-top-style", "border-bottom-style"],
    "border-inline-width": ["border-left-width", "border-right-width"],
    "border-block-width": ["border-top-width", "border-bottom-width"],
    "border-inline-color": ["border-left-color", "border-right-color"],
    "border-block-color": ["border-top-color", "border-bottom-color"],
  };
  if (prop in pairMap) {
    const [first, second] = pairMap[prop]!;
    return [make(first, value), make(second, value)];
  }
  return null;
}

function expandFunctionalPseudo(selector: string, pseudoName: ":where" | ":is"): string[] {
  const idx = selector.indexOf(`${pseudoName}(`);
  if (idx === -1) return [selector];
  const open = idx + pseudoName.length;
  const close = findMatchingParen(selector, open);
  if (close === -1) return [selector];
  const before = selector.slice(0, idx);
  const inner = selector.slice(open + 1, close);
  const after = selector.slice(close + 1);
  const branches = splitTopLevel(inner, ",")
    .map((b) => b.trim())
    .filter(Boolean);
  const expanded: string[] = [];
  for (const branch of branches) {
    for (const candidate of downlevelSingleSelector(`${before}${branch}${after}`)) {
      expanded.push(candidate);
    }
  }
  return expanded;
}

function downlevelSingleSelector(selector: string): string[] {
  if (selector.includes(":where(")) {
    return expandFunctionalPseudo(selector, ":where");
  }
  if (selector.includes(":is(")) {
    return expandFunctionalPseudo(selector, ":is");
  }
  return [selector];
}

function downlevelSelectorList(header: string): { legacy: string | null; modern: string | null } {
  if (!header.includes(":where(") && !header.includes(":is(")) {
    return { legacy: header, modern: null };
  }
  const items = splitTopLevel(header, ",")
    .map((s) => s.trim())
    .filter(Boolean);
  const legacySelectors: string[] = [];
  const modernSelectors: string[] = [];
  for (const item of items) {
    for (const expanded of downlevelSingleSelector(item)) {
      if (UNKNOWN_LEGACY_PSEUDO_RE.test(expanded)) {
        modernSelectors.push(expanded);
      } else {
        legacySelectors.push(expanded);
      }
    }
  }
  return {
    legacy: legacySelectors.length > 0 ? legacySelectors.join(",") : null,
    modern: modernSelectors.length > 0 ? modernSelectors.join(",") : null,
  };
}

function downlevelMediaHeader(header: string): string {
  return header
    .replace(/\(\s*width\s*>=\s*([^)]+)\)/gi, "(min-width:$1)")
    .replace(/\(\s*width\s*<=\s*([^)]+)\)/gi, "(max-width:$1)")
    .replace(/\(\s*height\s*>=\s*([^)]+)\)/gi, "(min-height:$1)")
    .replace(/\(\s*height\s*<=\s*([^)]+)\)/gi, "(max-height:$1)");
}

function translateToTransform(value: string): string | null {
  const tokens = splitCssValueTokens(value.trim());
  if (tokens.length === 1 && tokens[0] !== "none") {
    return `translate(${tokens[0]})`;
  }
  if (tokens.length === 2) {
    return `translate(${tokens[0]},${tokens[1]})`;
  }
  return null;
}

function transformRuleBody(
  body: string,
  vars: Map<string, string>,
  inColorMixSupports: boolean,
): { body: string; translateFallback: string | null } {
  const decls = parseDeclarations(body);
  const out: ParsedDecl[] = [];
  let translateFallback: string | null = null;
  for (const decl of decls) {
    const expanded = expandLogicalDeclaration(decl);
    const items = expanded ?? [decl];
    for (const item of items) {
      if (item.prop === "translate") {
        const tf = translateToTransform(item.value);
        if (tf) translateFallback = `${tf}${item.important ? "!important" : ""}`;
      }
      if (DVH_RE.test(item.value)) {
        DVH_RE.lastIndex = 0;
        const vhValue = item.value.replace(DVH_RE, "$1vh");
        out.push({ prop: item.prop, value: vhValue, important: item.important });
      }
      DVH_RE.lastIndex = 0;
      if (!inColorMixSupports && item.value.includes("color-mix(")) {
        const fallback = resolveColorMixInValue(item.value, vars, true);
        if (fallback && fallback !== item.value) {
          out.push({ prop: item.prop, value: fallback, important: item.important });
        }
      }
      out.push(item);
    }
  }
  return {
    body: out.map(formatDecl).join(";"),
    translateFallback,
  };
}

function patchOpaqueColorMixFallback(prevNode: CssNode, supportsBody: string, vars: Map<string, string>): void {
  if (prevNode.type !== "rule" || prevNode.body === null) return;
  const innerNodes = parseTopLevel(supportsBody);
  const replacements = new Map<string, string>();
  for (const inner of innerNodes) {
    if (inner.type !== "rule" || inner.body === null) continue;
    if (inner.header.trim() !== prevNode.header.trim()) continue;
    for (const decl of parseDeclarations(inner.body)) {
      if (!decl.value.includes("color-mix(")) continue;
      const computed = resolveColorMixInValue(decl.value, vars, false);
      if (computed) replacements.set(decl.prop, computed);
    }
  }
  if (replacements.size === 0) return;
  const updated = parseDeclarations(prevNode.body).map((decl) => {
    const replacement = replacements.get(decl.prop);
    return replacement ? { ...decl, value: replacement } : decl;
  });
  prevNode.body = updated.map(formatDecl).join(";");
}

function emitStyleRule(header: string, body: string, vars: Map<string, string>, inColorMixSupports: boolean): string {
  const { body: nextBody, translateFallback } = transformRuleBody(body, vars, inColorMixSupports);
  const { legacy, modern } = downlevelSelectorList(header);
  const chunks: string[] = [];
  if (legacy) {
    chunks.push(`${legacy}{${nextBody}}`);
    if (translateFallback) {
      chunks.push(`@supports not (translate:0){${legacy}{transform:${translateFallback}}}`);
    }
  }
  if (modern) {
    chunks.push(`${modern}{${nextBody}}`);
  }
  return chunks.join("");
}

function transformNodes(nodes: CssNode[], vars: Map<string, string>, inColorMixSupports: boolean): string {
  // First pass: patch Tailwind v4 opaque fallback rules immediately preceding `@supports (color:color-mix(...))`.
  for (let i = 1; i < nodes.length; i += 1) {
    const current = nodes[i]!;
    if (
      current.type === "atrule" &&
      current.body !== null &&
      /^@supports\b/i.test(current.header) &&
      current.header.includes("color-mix(")
    ) {
      patchOpaqueColorMixFallback(nodes[i - 1]!, current.body, vars);
    }
  }

  const output: string[] = [];
  for (const node of nodes) {
    if (node.type === "raw") {
      output.push(`${node.header};`);
      continue;
    }
    if (node.type === "atrule") {
      if (/^@layer\b/i.test(node.header)) {
        if (node.body !== null) {
          output.push(transformNodes(parseTopLevel(node.body), vars, inColorMixSupports));
        }
        continue;
      }
      if (node.body === null) {
        output.push(`${node.header};`);
        continue;
      }
      // Tailwind v4 gates `--tw-*` property initialization behind Safari/Firefox `@supports`.
      // Unwrap unconditionally so Chromium 83-84 (lacking `@property`) also initializes `--tw-*`.
      if (/^@supports\b/i.test(node.header) && node.header.includes("-webkit-hyphens:none")) {
        output.push(transformNodes(parseTopLevel(node.body), vars, inColorMixSupports));
        continue;
      }
      if (/^@(?:keyframes|-webkit-keyframes|font-face|property)\b/i.test(node.header)) {
        output.push(`${node.header}{${node.body}}`);
        continue;
      }
      const nextHeader = /^@media\b/i.test(node.header) ? downlevelMediaHeader(node.header) : node.header;
      const isColorMixSupports =
        inColorMixSupports || (/^@supports\b/i.test(node.header) && node.header.includes("color-mix("));
      const inner = transformNodes(parseTopLevel(node.body), vars, isColorMixSupports);
      output.push(`${nextHeader}{${inner}}`);
      continue;
    }
    if (node.body !== null) {
      output.push(emitStyleRule(node.header, node.body, vars, inColorMixSupports));
    }
  }
  return output.join("");
}

/**
 * Downlevels emitted CSS for Chromium 83+ / Safari 14+ compatibility while keeping
 * modern browser rendering identical.
 */
export function transformCompatCss(css: string): string {
  const nodes = parseTopLevel(css);
  const vars = new Map<string, string>();
  collectRootVars(nodes, vars);
  return transformNodes(nodes, vars, false);
}
