import { hasOwn } from "./compat.js";
import { extractProjectEntries } from "./project-content.js";

export const MAX_AUTHOR_TOKEN_ESTIMATE = 1_000_000;
export const MAX_AUTHOR_TOKEN_ENTRIES = 2000;
export const MAX_AUTHOR_TOKEN_ENTRY_KEY_LENGTH = 200;

const FORBIDDEN_RECORD_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
const TOKEN_RANGE_KEYS = /* @__PURE__ */ new Set(["min", "max"]);
const ENTRY_TOKEN_OVERRIDE_KEYS = /* @__PURE__ */ new Set(["constant", "peak"]);
const AUTHOR_TOKEN_ESTIMATE_KEYS = /* @__PURE__ */ new Set(["schemaVersion", "constant", "peak", "entries"]);

export interface WorldbookTokenEstimate {
  schemaVersion: 1;
  constantTokens: number;
  conditionalTokens: number;
  disabledTokens: number;
  constantCount: number;
  conditionalCount: number;
  disabledCount: number;
  hasEjs: boolean;
  ejsEntryCount: number;
}

export interface EntryTokenEstimate {
  tokens: number;
  hasEjs: boolean;
  isPureDynamic: boolean;
}

export interface WorldbookEntryTokenSummary {
  entryKey: string;
  name: string;
  enabled: boolean;
  staticTokens: number;
  hasEjs: boolean;
  isPureDynamic: boolean;
}

export interface EntryTokenRangeInput {
  min: number;
  max: number;
}

export interface EntryTokenOverride {
  constant?: EntryTokenRangeInput;
  peak?: EntryTokenRangeInput;
}

export interface AuthorTokenEstimateSummary {
  schemaVersion: 1;
  constant?: EntryTokenRangeInput;
  peak?: EntryTokenRangeInput;
}

export interface AuthorTokenEstimate extends AuthorTokenEstimateSummary {
  entries?: Record<string, EntryTokenOverride>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto === null || proto === Object.prototype) return true;
  if (Object.getPrototypeOf(proto) !== null) return false;
  const ctor = Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
  return (
    typeof ctor === "function" && Function.prototype.toString.call(ctor) === Function.prototype.toString.call(Object)
  );
}

function hasForbiddenOwnKey(record: Record<string, unknown>): boolean {
  return hasOwn(record, "__proto__") || hasOwn(record, "constructor") || hasOwn(record, "prototype");
}

function hasOnlyAllowedKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function parseTokenRange(value: unknown): EntryTokenRangeInput | null {
  if (!isPlainObject(value) || hasForbiddenOwnKey(value) || !hasOnlyAllowedKeys(value, TOKEN_RANGE_KEYS)) {
    return null;
  }
  if (!hasOwn(value, "min") || !hasOwn(value, "max")) return null;
  const { min, max } = value;
  if (
    typeof min !== "number" ||
    !Number.isSafeInteger(min) ||
    min < 0 ||
    min > MAX_AUTHOR_TOKEN_ESTIMATE ||
    typeof max !== "number" ||
    !Number.isSafeInteger(max) ||
    max < min ||
    max > MAX_AUTHOR_TOKEN_ESTIMATE
  ) {
    return null;
  }
  return { min: min === 0 ? 0 : min, max: max === 0 ? 0 : max };
}

function parseEntryTokenOverride(value: unknown): EntryTokenOverride | null {
  if (!isPlainObject(value) || hasForbiddenOwnKey(value) || !hasOnlyAllowedKeys(value, ENTRY_TOKEN_OVERRIDE_KEYS)) {
    return null;
  }
  let constant: EntryTokenRangeInput | undefined;
  if (hasOwn(value, "constant") && value.constant !== undefined) {
    const parsed = parseTokenRange(value.constant);
    if (!parsed) return null;
    constant = parsed;
  }
  let peak: EntryTokenRangeInput | undefined;
  if (hasOwn(value, "peak") && value.peak !== undefined) {
    const parsed = parseTokenRange(value.peak);
    if (!parsed) return null;
    peak = parsed;
  }
  if (!constant && !peak) return null;
  if (constant && peak && peak.max < constant.min) return null;
  return {
    ...(constant ? { constant } : {}),
    ...(peak ? { peak } : {}),
  };
}

/**
 * Authoritative zero-dependency parser for `AuthorTokenEstimate`, aligned strictly with
 * `authorTokenEstimateSchema` in `@workshop/contracts`.
 * Returns a freshly constructed, prototype-pollution-free estimate (with null-prototype `entries`),
 * or `null` when invalid.
 */
export function parseAuthorTokenEstimate(value: unknown): AuthorTokenEstimate | null {
  if (!isPlainObject(value) || hasForbiddenOwnKey(value) || !hasOnlyAllowedKeys(value, AUTHOR_TOKEN_ESTIMATE_KEYS)) {
    return null;
  }
  if (!hasOwn(value, "schemaVersion") || value.schemaVersion !== 1) return null;

  let constant: EntryTokenRangeInput | undefined;
  if (hasOwn(value, "constant") && value.constant !== undefined) {
    const parsed = parseTokenRange(value.constant);
    if (!parsed) return null;
    constant = parsed;
  }
  let peak: EntryTokenRangeInput | undefined;
  if (hasOwn(value, "peak") && value.peak !== undefined) {
    const parsed = parseTokenRange(value.peak);
    if (!parsed) return null;
    peak = parsed;
  }
  if (constant && peak && peak.max < constant.min) return null;

  let entries: Record<string, EntryTokenOverride> | undefined;
  if (hasOwn(value, "entries") && value.entries !== undefined) {
    if (!isPlainObject(value.entries) || hasForbiddenOwnKey(value.entries)) return null;
    const keys = Object.keys(value.entries);
    if (keys.length > MAX_AUTHOR_TOKEN_ENTRIES) return null;
    if (keys.length > 0) {
      const parsedEntries = Object.create(null) as Record<string, EntryTokenOverride>;
      for (const key of keys) {
        if (key.length < 1 || key.length > MAX_AUTHOR_TOKEN_ENTRY_KEY_LENGTH || FORBIDDEN_RECORD_KEYS.has(key)) {
          return null;
        }
        const parsedEntry = parseEntryTokenOverride(value.entries[key]);
        if (!parsedEntry) return null;
        parsedEntries[key] = parsedEntry;
      }
      entries = parsedEntries;
    }
  }

  if (!constant && !peak && !entries) return null;
  return {
    schemaVersion: 1,
    ...(constant ? { constant } : {}),
    ...(peak ? { peak } : {}),
    ...(entries ? { entries } : {}),
  };
}

/**
 * Projects a validated `AuthorTokenEstimate` onto its top-level `constant`/`peak` summary,
 * explicitly dropping per-entry `entries`. Returns `null` when only `entries` were present.
 */
export function projectAuthorTokenEstimateSummary(
  estimate: AuthorTokenEstimate | null | undefined,
): AuthorTokenEstimateSummary | null {
  if (!estimate || (!estimate.constant && !estimate.peak)) return null;
  return {
    schemaVersion: 1,
    ...(estimate.constant ? { constant: { min: estimate.constant.min, max: estimate.constant.max } } : {}),
    ...(estimate.peak ? { peak: { min: estimate.peak.min, max: estimate.peak.max } } : {}),
  };
}

export const TOKEN_PEAK_BOUND_ERROR = "最高占用的上限不能低于常态占用上限（单值即上限）。";

export function changedTokenPeakIsTooLow(value: EntryTokenOverride, previous?: EntryTokenOverride | null): boolean {
  const { constant, peak } = value;
  return (
    !!constant &&
    !!peak &&
    peak.max < constant.max &&
    (constant.min !== previous?.constant?.min ||
      constant.max !== previous?.constant?.max ||
      peak.min !== previous?.peak?.min ||
      peak.max !== previous?.peak?.max)
  );
}

type AuthorTokenOverrides = EntryTokenOverride & { entries?: Record<string, EntryTokenOverride> };

export function invalidTokenPeakField(
  value?: AuthorTokenOverrides | null,
  previous?: AuthorTokenOverrides | null,
): string | null {
  if (!value) return null;
  for (const [key, entry] of Object.entries(value.entries ?? {})) {
    if (changedTokenPeakIsTooLow(entry, previous?.entries?.[key])) return `authorTokenEstimate.entries.${key}.peak`;
  }
  return changedTokenPeakIsTooLow(value, previous) ? "authorTokenEstimate.peak" : null;
}

export interface MergedProjectTokenEstimate {
  constant: EntryTokenRangeInput;
  peak: EntryTokenRangeInput;
  enabledCount: number;
  totalCount: number;
  annotatedCount: number;
  constantDynamic: boolean;
  peakDynamic: boolean;
}

export interface StrippedEjsResult {
  staticText: string;
  hasEjs: boolean;
  hasDynamicOutput: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Strips EJS comments (`<%# ... %>`) and control/expression tags (`<% ... %>`, `<%= ... %>`, `<%- ... %>`)
 * so static token estimation only measures template text instead of JavaScript control flow.
 */
export function stripEjsForTokenEstimate(content: string): StrippedEjsResult {
  let staticText = "";
  let hasEjs = false;
  let hasDynamicOutput = false;
  let index = 0;

  while (index < content.length) {
    const open = content.indexOf("<%", index);
    if (open === -1) {
      staticText += content.slice(index);
      break;
    }

    staticText += content.slice(index, open);

    // Literal escaped `<%%` renders as `<%`
    if (content[open + 2] === "%") {
      staticText += "<%";
      index = open + 3;
      continue;
    }

    hasEjs = true;
    const tagType = content[open + 2];
    if (tagType === "=" || tagType === "-") {
      hasDynamicOutput = true;
    }

    // Scan to closing `%>` while respecting quoted strings inside JS expressions.
    let cursor = open + 2;
    let quote: string | null = null;
    let closed = false;
    while (cursor < content.length) {
      const ch = content[cursor]!;
      if (quote) {
        if (ch === "\\") {
          cursor += 2;
          continue;
        }
        if (ch === quote) quote = null;
        cursor += 1;
        continue;
      }
      if (tagType !== "#" && (ch === "'" || ch === '"' || ch === "`")) {
        quote = ch;
        cursor += 1;
        continue;
      }
      if (ch === "%" && content[cursor + 1] === ">") {
        index = cursor + 2;
        closed = true;
        break;
      }
      cursor += 1;
    }

    if (!closed) {
      // Unclosed EJS tag: do not count trailing unparsed script as static output.
      break;
    }
  }

  return { staticText, hasEjs, hasDynamicOutput };
}

function isCjkIdeographOrKana(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK Extension A
    (cp >= 0x3040 && cp <= 0x30ff) || // Hiragana & Katakana
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul Syllables
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0x20000 && cp <= 0x2ebef) // CJK Extensions B-F
  );
}

function isCjkPunctuation(cp: number): boolean {
  return (cp >= 0x3000 && cp <= 0x303f) || (cp >= 0xff00 && cp <= 0xffef);
}

function isAsciiWordChar(cp: number): boolean {
  return (
    (cp >= 0x30 && cp <= 0x39) || // 0-9
    (cp >= 0x41 && cp <= 0x5a) || // A-Z
    (cp >= 0x61 && cp <= 0x7a) || // a-z
    cp === 0x5f // _
  );
}

function isWhitespace(cp: number): boolean {
  return cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0c || cp === 0x0b;
}

/**
 * Lightweight zero-dependency token estimator for mixed CJK/English/Markdown text.
 * Calibrated as a middle-ground approximation across mainstream LLM tokenizers.
 */
export function estimateTextTokens(text: string): number {
  if (!text || text.trim().length === 0) return 0;

  let estimate = 0;
  let asciiWordLen = 0;

  const flushAsciiWord = () => {
    if (asciiWordLen > 0) {
      estimate += Math.max(0.75, asciiWordLen / 4);
      asciiWordLen = 0;
    }
  };

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;

    if (isAsciiWordChar(cp)) {
      asciiWordLen += 1;
      i += step;
      continue;
    }

    flushAsciiWord();

    if (isCjkIdeographOrKana(cp)) {
      estimate += 0.85;
    } else if (isCjkPunctuation(cp)) {
      estimate += 0.65;
    } else if (cp === 0x0a) {
      estimate += 0.4;
    } else if (isWhitespace(cp)) {
      estimate += 0.1;
    } else if (cp > 0xffff) {
      estimate += 1.5;
    } else if (cp < 0x80) {
      // ASCII punctuation / Markdown / HTML / JSON syntax characters
      estimate += 0.6;
    } else {
      // Other non-ASCII letters/symbols (Latin extended, Cyrillic, etc.)
      estimate += 0.55;
    }

    i += step;
  }

  flushAsciiWord();
  return Math.max(1, Math.round(estimate));
}

export function estimateWorldbookEntryTokens(content: string): EntryTokenEstimate {
  const { staticText, hasEjs } = stripEjsForTokenEstimate(content);
  const tokens = estimateTextTokens(staticText);
  return {
    tokens,
    hasEjs,
    isPureDynamic: hasEjs && tokens === 0,
  };
}

export function resolveWorldbookEntryEnabled(entry: Record<string, unknown>): boolean {
  if (typeof entry.enabled === "boolean") return entry.enabled;
  if (typeof entry.disable === "boolean") return !entry.disable;
  return true;
}

export function resolveWorldbookEntryStrategy(entry: Record<string, unknown>): "constant" | "selective" | "vectorized" {
  const strategyObj = asRecord(entry.strategy);
  const rawStrategy =
    typeof strategyObj?.type === "string"
      ? strategyObj.type
      : typeof entry.strategy === "string"
        ? entry.strategy
        : null;
  if (rawStrategy === "constant") return "constant";
  if (rawStrategy === "vectorized") return "vectorized";
  if (rawStrategy === "selective") return "selective";
  if (entry.vectorized === true) return "vectorized";
  if (entry.constant === true) return "constant";
  return "selective";
}

export interface WorldbookRowTokenContribution {
  tokens: number;
  bucket: "constant" | "conditional" | "disabled";
  hasEjs: boolean;
}

export function createWorldbookTokenEstimate(): WorldbookTokenEstimate {
  return {
    schemaVersion: 1,
    constantTokens: 0,
    conditionalTokens: 0,
    disabledTokens: 0,
    constantCount: 0,
    conditionalCount: 0,
    disabledCount: 0,
    hasEjs: false,
    ejsEntryCount: 0,
  };
}

export function estimateWorldbookRowTokenContribution(
  entry: Record<string, unknown>,
  contentOverride?: string,
): WorldbookRowTokenContribution & Pick<EntryTokenEstimate, "isPureDynamic"> {
  const content = contentOverride ?? (typeof entry.content === "string" ? entry.content : "");
  const estimate = estimateWorldbookEntryTokens(content);
  if (!resolveWorldbookEntryEnabled(entry)) {
    return { ...estimate, bucket: "disabled", hasEjs: false };
  }
  const strategy = resolveWorldbookEntryStrategy(entry);
  return {
    ...estimate,
    bucket: strategy === "constant" ? "constant" : "conditional",
  };
}

export function addWorldbookRowTokenContribution(
  target: WorldbookTokenEstimate,
  contribution: WorldbookRowTokenContribution,
): void {
  if (contribution.bucket === "disabled") {
    target.disabledTokens += contribution.tokens;
    target.disabledCount += 1;
    return;
  }
  if (contribution.hasEjs) {
    target.ejsEntryCount += 1;
    target.hasEjs = true;
  }
  if (contribution.bucket === "constant") {
    target.constantTokens += contribution.tokens;
    target.constantCount += 1;
  } else {
    target.conditionalTokens += contribution.tokens;
    target.conditionalCount += 1;
  }
}

export function estimateWorldbookRowsTokens(rows: Iterable<Record<string, unknown>>): WorldbookTokenEstimate {
  const estimate = createWorldbookTokenEstimate();
  for (const entry of rows) {
    addWorldbookRowTokenContribution(estimate, estimateWorldbookRowTokenContribution(entry));
  }
  return estimate;
}

interface WorldbookTokenPreview {
  entries: WorldbookEntryTokenSummary[];
  estimate: WorldbookTokenEstimate;
}

export function summarizeWorldbookTokens(raw: unknown): WorldbookTokenPreview {
  const estimate = createWorldbookTokenEstimate();
  const entries: WorldbookEntryTokenSummary[] = [];

  for (const { entry, entryKey } of extractProjectEntries(raw, "worldbook")) {
    const content = typeof entry.content === "string" ? entry.content : "";
    const { tokens, hasEjs, isPureDynamic } = estimateWorldbookEntryTokens(content);
    const enabled = resolveWorldbookEntryEnabled(entry);
    const bucket = !enabled
      ? "disabled"
      : resolveWorldbookEntryStrategy(entry) === "constant"
        ? "constant"
        : "conditional";
    addWorldbookRowTokenContribution(estimate, { tokens, bucket, hasEjs: enabled && hasEjs });
    const name =
      [entry.comment, entry.name].find(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      ) ?? entryKey;
    entries.push({ entryKey, name: name.trim(), enabled, staticTokens: tokens, hasEjs, isPureDynamic });
  }

  return { entries, estimate };
}

export function estimateWorldbookTokens(raw: unknown): WorldbookTokenEstimate {
  return estimateWorldbookRowsTokens(extractProjectEntries(raw, "worldbook").map(({ entry }) => entry));
}

export function extractWorldbookEntryTokenSummaries(raw: unknown): WorldbookEntryTokenSummary[] {
  return summarizeWorldbookTokens(raw).entries;
}

export function resolveWorldbookEntryTokenRanges(
  staticTokens: number,
  override?: EntryTokenOverride,
  isPureDynamic = false,
) {
  const constant = override?.constant ?? { min: staticTokens, max: staticTokens };
  const constantDynamic = isPureDynamic && !override?.constant;
  return {
    constant,
    peak: override?.peak ?? constant,
    constantDynamic,
    peakDynamic: constantDynamic && !override?.peak,
  };
}

// Project totals are independent estimates. A peak-only annotation does not describe normal usage.
export function resolveProjectTokenRanges(
  system?: WorldbookTokenEstimate | null,
  author?: AuthorTokenEstimateSummary | null,
) {
  const normal = (system?.constantTokens ?? 0) + (system?.conditionalTokens ?? 0);
  const peak = normal + (system?.disabledTokens ?? 0);
  return {
    constant: author?.constant ?? (system ? { min: normal, max: normal } : undefined),
    peak: author?.peak ?? (system ? { min: peak, max: peak } : undefined),
  };
}

/**
 * Merges per-entry token estimates (author overrides falling back to static estimates)
 * into project-level Normal (constant) and Peak ranges:
 * - Normal (constant): sums enabled entries only, regardless of blue/green activation mode.
 * - Peak: sums ALL entries regardless of enabled/disabled state or activation mode.
 */
export function mergeWorldbookEntryTokenEstimates(
  entries: readonly (Pick<WorldbookEntryTokenSummary, "entryKey" | "enabled" | "staticTokens" | "isPureDynamic"> & {
    contentMatches?: boolean;
  })[],
  overrides?: Readonly<Record<string, EntryTokenOverride | undefined>>,
): MergedProjectTokenEstimate {
  let constantMin = 0;
  let constantMax = 0;
  let peakMin = 0;
  let peakMax = 0;
  let enabledCount = 0;
  let annotatedCount = 0;
  let constantDynamic = false;
  let peakDynamic = false;

  for (const entry of entries) {
    const override = entry.contentMatches === false ? undefined : overrides?.[entry.entryKey];
    const hasOverride = Boolean(override && (override.constant || override.peak));
    if (hasOverride) annotatedCount += 1;

    const ranges = resolveWorldbookEntryTokenRanges(entry.staticTokens, override, entry.isPureDynamic);
    if (entry.enabled) {
      enabledCount += 1;
      constantMin += ranges.constant.min;
      constantMax += ranges.constant.max;
      constantDynamic ||= ranges.constantDynamic;
    }

    peakMin += ranges.peak.min;
    peakMax += ranges.peak.max;
    peakDynamic ||= ranges.peakDynamic;
  }

  return {
    constant: { min: constantMin, max: constantMax },
    peak: { min: peakMin, max: peakMax },
    enabledCount,
    totalCount: entries.length,
    annotatedCount,
    constantDynamic,
    peakDynamic,
  };
}
