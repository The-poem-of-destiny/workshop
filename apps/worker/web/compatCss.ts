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
const LAB_RE = /^lab\(\s*([\d.]+)%?\s+([+-]?[\d.]+)\s+([+-]?[\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i;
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
  const lab = LAB_RE.exec(value);
  if (lab) {
    return labToRgba(
      Number.parseFloat(lab[1]!),
      Number.parseFloat(lab[2]!),
      Number.parseFloat(lab[3]!),
      parseAlpha(lab[4]),
    );
  }
  return null;
}

function labToRgba(L: number, a: number, b: number, alpha: number): Rgba {
  // CSS Color 4 CIE Lab (D50) -> D50 XYZ -> Bradford D65 XYZ -> linear sRGB -> gamma sRGB
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const e = 216 / 24389;
  const k = 24389 / 27;
  const x50 = (fx ** 3 > e ? fx ** 3 : (116 * fx - 16) / k) * 0.96422;
  const y50 = L > k * e ? fy ** 3 : L / k;
  const z50 = (fz ** 3 > e ? fz ** 3 : (116 * fz - 16) / k) * 0.82521;
  const x65 = 0.9554734527 * x50 - 0.0230985369 * y50 + 0.0632593087 * z50;
  const y65 = -0.0283697069 * x50 + 1.009995458 * y50 + 0.0210413989 * z50;
  const z65 = 0.0123140017 * x50 - 0.0205076964 * y50 + 1.3303659366 * z50;
  const toSrgb = (c: number) => {
    const clamped = Math.max(0, Math.min(1, c));
    return (clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055) * 255;
  };
  return {
    r: toSrgb(3.2404542 * x65 - 1.5371385 * y65 - 0.4985314 * z65),
    g: toSrgb(-0.969266 * x65 + 1.8760108 * y65 + 0.041556 * z65),
    b: toSrgb(0.0556434 * x65 - 0.2040259 * y65 + 1.0572252 * z65),
    a: alpha,
  };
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

function scaleToTransform(value: string): string | null {
  const tokens = splitCssValueTokens(value.trim());
  if (tokens.length === 1 && tokens[0] !== "none") {
    return `scale(${tokens[0]})`;
  }
  if (tokens.length === 2) {
    return `scale(${tokens[0]},${tokens[1]})`;
  }
  return null;
}

function rotateToTransform(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "none") return null;
  return `rotate(${trimmed})`;
}

interface IndividualTransformFallback {
  guard: string;
  value: string;
}

function buildIndividualTransformFallback(
  parts: { translate?: string; rotate?: string; scale?: string },
  important: boolean,
): IndividualTransformFallback | null {
  const fns: string[] = [];
  const guards: string[] = [];
  if (parts.translate) {
    fns.push(parts.translate);
    guards.push("(translate:0)");
  }
  if (parts.rotate) {
    fns.push(parts.rotate);
    guards.push("(rotate:0deg)");
  }
  if (parts.scale) {
    fns.push(parts.scale);
    guards.push("(scale:1)");
  }
  if (fns.length === 0) return null;
  const guard = guards.length === 1 ? `not ${guards[0]!}` : `not (${guards.join(" and ")})`;
  return { guard, value: `${fns.join(" ")}${important ? "!important" : ""}` };
}

function transformRuleBody(
  body: string,
  vars: Map<string, string>,
  inColorMixSupports: boolean,
): { body: string; transformFallback: IndividualTransformFallback | null } {
  const decls = parseDeclarations(body);
  const out: ParsedDecl[] = [];
  const transformParts: { translate?: string; rotate?: string; scale?: string } = {};
  let transformImportant = false;
  for (const decl of decls) {
    const expanded = expandLogicalDeclaration(decl);
    const items = expanded ?? [decl];
    for (const item of items) {
      if (item.prop === "translate") {
        const tf = translateToTransform(item.value);
        if (tf) {
          transformParts.translate = tf;
          if (item.important) transformImportant = true;
        }
      } else if (item.prop === "rotate") {
        const rf = rotateToTransform(item.value);
        if (rf) {
          transformParts.rotate = rf;
          if (item.important) transformImportant = true;
        }
      } else if (item.prop === "scale") {
        const sf = scaleToTransform(item.value);
        if (sf) {
          transformParts.scale = sf;
          if (item.important) transformImportant = true;
        }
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
    transformFallback: buildIndividualTransformFallback(transformParts, transformImportant),
  };
}

function patchOpaqueColorMixFallbacks(nodes: CssNode[], vars: Map<string, string>): CssNode[] {
  const out: CssNode[] = [];
  // Track the preceding unpatched style rule across consecutive `@supports (color:color-mix(...))` blocks,
  // because LightningCSS can merge e.g. `.bg-warning,.bg-warning\/6{background-color:var(--warning)}`
  // ahead of one or more `@supports` overrides.
  let baseRule: CssNode | null = null;

  for (const node of nodes) {
    const isColorMixSupports =
      node.type === "atrule" &&
      node.body !== null &&
      /^@supports\b/i.test(node.header) &&
      node.header.includes("color-mix(");

    if (!isColorMixSupports) {
      baseRule = node.type === "rule" && node.body !== null ? node : null;
      out.push(node);
      continue;
    }

    if (baseRule && baseRule.body !== null) {
      const prevSelectors = splitTopLevel(baseRule.header, ",")
        .map((s) => s.trim())
        .filter(Boolean);
      const prevDecls = parseDeclarations(baseRule.body);
      const innerNodes = parseTopLevel(node.body!);
      const remainingSelectors = new Set(prevSelectors);
      const splitRules: CssNode[] = [];

      for (const inner of innerNodes) {
        if (inner.type !== "rule" || inner.body === null) continue;
        const innerSelectors = splitTopLevel(inner.header, ",")
          .map((s) => s.trim())
          .filter(Boolean);
        const matched = innerSelectors.filter((sel) => remainingSelectors.has(sel));
        if (matched.length === 0) continue;

        const replacements = new Map<string, string>();
        for (const decl of parseDeclarations(inner.body)) {
          if (!decl.value.includes("color-mix(")) continue;
          const computed = resolveColorMixInValue(decl.value, vars, true);
          if (computed) replacements.set(decl.prop, computed);
        }
        if (replacements.size === 0) continue;

        const patchedBody = prevDecls
          .map((decl) => {
            const replacement = replacements.get(decl.prop);
            return replacement ? { ...decl, value: replacement } : decl;
          })
          .map(formatDecl)
          .join(";");

        for (const sel of matched) remainingSelectors.delete(sel);
        splitRules.push({ type: "rule", header: matched.join(","), body: patchedBody });
      }

      if (splitRules.length > 0) {
        if (remainingSelectors.size === 0 && splitRules.length === 1) {
          baseRule.header = splitRules[0]!.header;
          baseRule.body = splitRules[0]!.body;
        } else {
          if (remainingSelectors.size === 0) {
            const idx = out.lastIndexOf(baseRule);
            if (idx !== -1) out.splice(idx, 1);
            baseRule = null;
          } else {
            baseRule.header = Array.from(remainingSelectors).join(",");
          }
          for (const rule of splitRules) out.push(rule);
        }
      }
    }

    out.push(node);
  }
  return out;
}

function reorderDeclaredLayers(nodes: CssNode[]): CssNode[] {
  const declaredOrder: string[] = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.body === null && /^@layer\b/i.test(node.header)) {
      const names = node.header
        .replace(/^@layer\b/i, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const name of names) {
        if (!declaredOrder.includes(name)) declaredOrder.push(name);
      }
    }
  }
  if (declaredOrder.length <= 1) return nodes;

  const byLayer = new Map<string, CssNode[]>();
  let firstLayerIndex = -1;
  const nonLayerNodes: CssNode[] = [];
  for (const node of nodes) {
    if (node.type === "atrule" && node.body !== null && /^@layer\b/i.test(node.header)) {
      const name = node.header.replace(/^@layer\b/i, "").trim();
      if (firstLayerIndex === -1) firstLayerIndex = nonLayerNodes.length;
      if (!declaredOrder.includes(name)) declaredOrder.push(name);
      const list = byLayer.get(name) ?? [];
      list.push(node);
      byLayer.set(name, list);
      continue;
    }
    nonLayerNodes.push(node);
  }
  if (firstLayerIndex === -1) return nodes;

  const orderedLayers: CssNode[] = [];
  for (const name of declaredOrder) {
    const list = byLayer.get(name);
    if (list) orderedLayers.push(...list);
  }
  return [...nonLayerNodes.slice(0, firstLayerIndex), ...orderedLayers, ...nonLayerNodes.slice(firstLayerIndex)];
}

function emitStyleRule(header: string, body: string, vars: Map<string, string>, inColorMixSupports: boolean): string {
  const { body: nextBody, transformFallback } = transformRuleBody(body, vars, inColorMixSupports);
  const { legacy, modern } = downlevelSelectorList(header);
  const chunks: string[] = [];
  if (legacy) {
    chunks.push(`${legacy}{${nextBody}}`);
    if (transformFallback) {
      chunks.push(`@supports ${transformFallback.guard}{${legacy}{transform:${transformFallback.value}}}`);
    }
  }
  if (modern) {
    chunks.push(`${modern}{${nextBody}}`);
  }
  return chunks.join("");
}

function transformNodes(rawNodes: CssNode[], vars: Map<string, string>, inColorMixSupports: boolean): string {
  const ordered = reorderDeclaredLayers(rawNodes);
  const nodes = patchOpaqueColorMixFallbacks(ordered, vars);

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
