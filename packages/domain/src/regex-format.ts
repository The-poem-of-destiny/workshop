import { sanitizeWorldbookGroupName } from "./worldbook-format.js";

export interface RegexFormatContext {
  projectTitle?: string | null;
}

const LEADING_WORKSHOP_PREFIX = /^(?:(?:\[工坊\]|\[WS\])\s*)+/;
const LEADING_BRACKET_GROUP = /^\[[^[\]]+\]\s*/;
const LEADING_LEGACY_TITLE_SEP = /^.+?\s+-\s+/;

/** Normalize a character regex script name into canonical Workshop bracket format: `[工坊][<项目名>]<原正则名>`. */
export function formatRegexScriptName(rawName: string, context?: RegexFormatContext): string {
  const groupName = sanitizeWorldbookGroupName(context?.projectTitle);
  const groupPrefix = `[${groupName}]`;
  const raw = typeof rawName === "string" ? rawName.trim() : "";
  const hadWorkshopPrefix = LEADING_WORKSHOP_PREFIX.test(raw);
  let rest = raw.replace(LEADING_WORKSHOP_PREFIX, "").trim();

  if (hadWorkshopPrefix && rest) {
    const rawTitle = (context?.projectTitle ?? "").trim();
    const legacyTitles = [rawTitle, groupName].filter(
      (title, index, arr) => title.length > 0 && arr.indexOf(title) === index,
    );
    for (const title of legacyTitles) {
      const prefix = `${title} - `;
      if (rest.startsWith(prefix)) {
        rest = rest.slice(prefix.length).trim();
        break;
      }
      if (rest === `${title} -`) {
        rest = "";
        break;
      }
    }
  }

  if (!rest) return `[工坊]${groupPrefix}未命名正则`;
  if (rest.startsWith(groupPrefix)) {
    const afterGroup = rest.slice(groupPrefix.length).trim();
    return afterGroup ? `[工坊]${groupPrefix}${afterGroup}` : `[工坊]${groupPrefix}未命名正则`;
  }
  return `[工坊]${groupPrefix}${rest}`;
}

/** Return true when a regex script name uses a leading `[工坊]`/`[WS]` prefix tag. */
export function hasWorkshopRegexPrefix(name: string): boolean {
  if (typeof name !== "string") return false;
  return LEADING_WORKSHOP_PREFIX.test(name.trim());
}

/** Extract the bracket group name from a `[工坊][group]...` regex script name, or null when ungrouped. */
export function extractWorkshopRegexGroup(name: string): string | null {
  if (!hasWorkshopRegexPrefix(name)) return null;
  const rest = name.trim().replace(LEADING_WORKSHOP_PREFIX, "").trim();
  const bracketMatch = /^\[([^[\]]+)\]/.exec(rest);
  if (bracketMatch) {
    const group = bracketMatch[1]!.trim();
    return group || null;
  }
  const legacySep = /^(.+?)\s+-\s+/.exec(rest);
  if (legacySep) {
    const group = legacySep[1]!.trim();
    return group || null;
  }
  return null;
}

/** Strip leading `[工坊]`/`[WS]` and its group or legacy title prefix for duplicate-name warning comparisons. */
export function normalizeRegexBaseName(name: string): string {
  if (typeof name !== "string") return "";
  const trimmed = name.trim();
  if (!LEADING_WORKSHOP_PREFIX.test(trimmed)) return trimmed;
  let rest = trimmed.replace(LEADING_WORKSHOP_PREFIX, "").trim();
  if (LEADING_BRACKET_GROUP.test(rest)) {
    rest = rest.replace(LEADING_BRACKET_GROUP, "").trim();
  } else if (LEADING_LEGACY_TITLE_SEP.test(rest)) {
    rest = rest.replace(LEADING_LEGACY_TITLE_SEP, "").trim();
  }
  return rest;
}

/** Canonical rule name within its project; remove only the generated project wrapper, not author groups. */
export function regexIdentityName(rawName: string, context: RegexFormatContext, priorTitle?: string): string {
  if (!hasWorkshopRegexPrefix(rawName)) return rawName.trim();
  const rest = rawName.trim().replace(LEADING_WORKSHOP_PREFIX, "").trim();
  // Recognize complete known wrappers, not a generic bracket/dash group. The
  // longest matching wrapper wins when the current and previous titles overlap.
  let length = 0;
  const titles = [context.projectTitle, ...(priorTitle ? [priorTitle] : [])];
  for (const title of titles) {
    const group = sanitizeWorldbookGroupName(title);
    const canonical = `[${group}]`;
    if (rest.startsWith(canonical)) length = Math.max(length, canonical.length);
    for (const legacyTitle of [(title ?? "").trim(), group]) {
      if (!legacyTitle) continue;
      const legacy = `${legacyTitle} -`;
      if (rest === legacy || rest.startsWith(`${legacy} `)) length = Math.max(length, legacy.length);
    }
  }
  return rest.slice(length).trim() || "未命名正则";
}
