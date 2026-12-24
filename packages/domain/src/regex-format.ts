import { sanitizeWorldbookGroupName } from "./worldbook-format.js";

export interface RegexFormatContext {
  projectTitle?: string | null;
}

const LEADING_WORKSHOP_PREFIX = /^(?:(?:\[工坊\]|\[WS\])\s*)+/;
const LEADING_WORKSHOP_WITH_SPACE = /^(?:(?:\[工坊\]|\[WS\])\s+)+/;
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
    const afterGroup = rest.slice(groupPrefix.length);
    return afterGroup.trim() ? `[工坊]${rest}` : `[工坊]${groupPrefix}未命名正则`;
  }
  return `[工坊]${groupPrefix}${rest}`;
}

/** Strip leading `[工坊]`/`[WS]`, `[<分组>]`, or `<项目名> - ` prefixes for duplicate-name warning comparisons. */
export function normalizeRegexBaseName(name: string): string {
  if (typeof name !== "string") return "";
  const trimmed = name.trim();
  const hasLegacyWorkshopSpace = LEADING_WORKSHOP_WITH_SPACE.test(trimmed);
  let rest = trimmed.replace(LEADING_WORKSHOP_PREFIX, "").trim();
  if (hasLegacyWorkshopSpace && LEADING_LEGACY_TITLE_SEP.test(rest)) {
    rest = rest.replace(LEADING_LEGACY_TITLE_SEP, "").trim();
  } else if (LEADING_BRACKET_GROUP.test(rest)) {
    rest = rest.replace(LEADING_BRACKET_GROUP, "").trim();
  } else if (LEADING_LEGACY_TITLE_SEP.test(rest)) {
    rest = rest.replace(LEADING_LEGACY_TITLE_SEP, "").trim();
  }
  return rest;
}
