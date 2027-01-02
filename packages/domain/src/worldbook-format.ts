export const WORLDBOOK_DLC_CATEGORIES = ["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "其他"] as const;

export type WorldbookDlcCategory = (typeof WORLDBOOK_DLC_CATEGORIES)[number];

export interface WorldbookFormatContext {
  projectType?: string | null;
  projectTitle?: string | null;
}

const STANDARD_CATEGORY_SET = new Set<string>(WORLDBOOK_DLC_CATEGORIES);
const LEGACY_CATEGORY_SET = new Set<string>([
  "事件",
  "美化",
  "内容扩展",
  "玩法扩展",
  "体验优化",
  "命定核心",
  "核心",
  "系统",
  "扩展",
  "拓展",
  "玩法",
  "规则",
  "机制",
]);
const REGISTRY_ENTRY_NAMES = new Set<string>(["[工坊]创意工坊项目注册表", "[WS]创意工坊项目注册表"]);

export function isInternalWorldbookEntry(row: Record<string, unknown>): boolean {
  const text = row.content;
  return (
    typeof text === "string" &&
    (text.startsWith("poem-workshop-character-regex-meta:v1\n") ||
      (REGISTRY_ENTRY_NAMES.has(readRawWorldbookEntryName(row)) &&
        /<%#(?:(?!%>)[\s\S])*?\bworkshop_index\b["']?\s*:/.test(text)))
  );
}
const PRIMARY_TO_DLC_CATEGORY: Readonly<Record<string, WorldbookDlcCategory>> = {
  系统核心: "系统核心",
  角色: "角色",
  世界与事件: "世界与事件",
  玩法机制: "玩法机制",
  美化与优化: "美化与优化",
  开局设定: "其他",
};

const LEADING_WORKSHOP_PREFIX = /^(?:(?:\[工坊\]|\[WS\])\s*)+/;
const DLC_INTERNAL_WORKSHOP_PREFIX = /^\[DLC\]\s*(?:(?:\[工坊\]|\[WS\])\s*)+/;
const DLC_CATEGORY_AND_GROUP = /^\[DLC\]\[([^!><[\]]+)\]\[([^!><[\]][^\]]*)\](.*)$/;
const DLC_GROUP_ONLY = /^\[DLC\]\[([^!><[\]]+)\](.*)$/;
const FORMATTED_DLC_ENTRY = /^\[工坊\]\[DLC\]\[([^!><[\]]+)\]\[([^!><[\]][^\]]*)\](.*)$/;
const WORKSHOP_DLC_WRAPPER = /^(?:\[工坊\]|\[WS\])\[DLC\]\[[^\]]+\]\[[^\]]+\]/;

/**
 * Strip the canonical `[工坊][DLC][category][group]` wrapper added by Workshop so legacy
 * `[!]`/`[>]`/`[<]` title relation parsing never misreads a project title starting with `!`/`>`/`<`.
 */
export function stripWorkshopEntryWrapper(rawName: string): string {
  const trimmed = rawName.trim();
  const match = WORKSHOP_DLC_WRAPPER.exec(trimmed);
  return match ? trimmed.slice(match[0].length) : trimmed;
}

const CHARACTER_PAGE = "[角色页]";

/** A DLC category or group named 角色页 is part of the wrapper, never a marker. */
export function stripWorldbookCharacterPage(name: string): string {
  if (!name.includes(CHARACTER_PAGE)) return name;
  const rest = name.replace(LEADING_WORKSHOP_PREFIX, "").replace(DLC_INTERNAL_WORKSHOP_PREFIX, "[DLC]");
  if (rest.startsWith("[角色页][DLC]")) return stripWorldbookCharacterPage(name.replace(CHARACTER_PAGE, ""));
  const tail = DLC_CATEGORY_AND_GROUP.exec(rest)?.[3] ?? DLC_GROUP_ONLY.exec(rest)?.[2] ?? rest;
  return (
    name.slice(0, name.length - tail.length) + tail.replace(/\[[^\]]*\]/g, (tag) => (tag === CHARACTER_PAGE ? "" : tag))
  );
}

export function toggleWorldbookCharacterPage(entry: Record<string, unknown>): string {
  const name = readRawWorldbookEntryName(entry);
  const stripped = stripWorldbookCharacterPage(name);
  if (stripped !== name) return stripped;
  const insert = (text: string) => text.replace(/^(?:\s*\[[^\]]*\])*/, (tags) => tags + CHARACTER_PAGE);
  const tagged = insert(name);
  // An abbreviated [DLC][类别] or [DLC][组名] would consume the marker as a group.
  // Keep the original shorthand and let upload normalization place the marker after the final wrapper.
  if (stripWorldbookCharacterPage(tagged) !== tagged) return tagged;
  const prefix = LEADING_WORKSHOP_PREFIX.exec(name)?.[0] ?? "";
  return prefix + CHARACTER_PAGE + name.slice(prefix.length);
}

/** Map project primary classification to a worldbook DLC category. */
export function resolveWorldbookDlcCategory(projectType?: string | null): WorldbookDlcCategory {
  if (!projectType) return "其他";
  return PRIMARY_TO_DLC_CATEGORY[projectType.trim()] ?? "其他";
}

/** Convert a project title into a bracket-safe fallback DLC group name. */
export function sanitizeWorldbookGroupName(projectTitle?: string | null): string {
  const cleaned = (projectTitle ?? "").replace(/\[/g, "【").replace(/\]/g, "】").trim();
  return cleaned || "未命名项目";
}

function readRawWorldbookEntryName(entryOrRaw: string | Record<string, unknown>): string {
  if (typeof entryOrRaw === "string") return entryOrRaw.trim();
  const comment = typeof entryOrRaw.comment === "string" ? entryOrRaw.comment.trim() : "";
  if (comment) return comment;
  return typeof entryOrRaw.name === "string" ? entryOrRaw.name.trim() : "";
}

function isKnownDlcCategory(token: string): boolean {
  return STANDARD_CATEGORY_SET.has(token) || LEGACY_CATEGORY_SET.has(token);
}

function normalizeDlcCategory(rawCategory: string, targetCategory: WorldbookDlcCategory): WorldbookDlcCategory {
  if (STANDARD_CATEGORY_SET.has(rawCategory)) return rawCategory as WorldbookDlcCategory;
  if (rawCategory === "事件" || rawCategory === "内容扩展") return "世界与事件";
  if (rawCategory === "美化" || rawCategory === "体验优化") return "美化与优化";
  if (rawCategory === "命定核心" || rawCategory === "核心" || rawCategory === "系统") return "系统核心";
  if (rawCategory === "玩法" || rawCategory === "规则" || rawCategory === "机制" || rawCategory === "玩法扩展") {
    return "玩法机制";
  }
  return targetCategory;
}

/** Normalize a SillyTavern worldbook entry name into canonical Workshop DLC format. */
export function formatWorldbookEntryName(
  entryOrRaw: string | Record<string, unknown>,
  context?: WorldbookFormatContext,
): string {
  const raw = readRawWorldbookEntryName(entryOrRaw);
  if (REGISTRY_ENTRY_NAMES.has(raw)) return raw;
  if (raw.includes("[命定系统]")) {
    const stripped = raw.replace(LEADING_WORKSHOP_PREFIX, "");
    return `[工坊]${stripped}`;
  }

  const targetCategory = resolveWorldbookDlcCategory(context?.projectType);
  const fallbackGroupName = sanitizeWorldbookGroupName(context?.projectTitle);

  let rest = raw.replace(LEADING_WORKSHOP_PREFIX, "");
  rest = rest.replace(DLC_INTERNAL_WORKSHOP_PREFIX, "[DLC]");

  // Keep an author-supplied DLC wrapper structural even when the marker precedes it.
  if (rest.startsWith("[角色页][DLC]")) {
    const grouped = formatWorldbookEntryName(rest.slice(CHARACTER_PAGE.length), context);
    return grouped.replace(WORKSHOP_DLC_WRAPPER, (prefix) => prefix + CHARACTER_PAGE);
  }
  if (rest.startsWith("[DLC]")) {
    const fullMatch = DLC_CATEGORY_AND_GROUP.exec(rest);
    if (fullMatch) {
      const normalizedCategory = normalizeDlcCategory(fullMatch[1]!.trim(), targetCategory);
      const subGroup = fullMatch[2]!.trim() || fallbackGroupName;
      return `[工坊][DLC][${normalizedCategory}][${subGroup}]${fullMatch[3] ?? ""}`;
    }
    const groupOnlyMatch = DLC_GROUP_ONLY.exec(rest);
    if (groupOnlyMatch) {
      const token = groupOnlyMatch[1]!.trim();
      const tail = groupOnlyMatch[2] ?? "";
      if (isKnownDlcCategory(token)) {
        const normalizedCategory = normalizeDlcCategory(token, targetCategory);
        return `[工坊][DLC][${normalizedCategory}][${fallbackGroupName}]${tail}`;
      }
      const subGroup = token || fallbackGroupName;
      return `[工坊][DLC][${targetCategory}][${subGroup}]${tail}`;
    }
    rest = rest.replace(/^\[DLC\]\s*/, "");
  }

  return rest
    ? `[工坊][DLC][${targetCategory}][${fallbackGroupName}]${rest}`
    : `[工坊][DLC][${targetCategory}][${fallbackGroupName}]`;
}

/** Return true when a worldbook entry name uses a canonical or legacy `[工坊]`/`[WS]` prefix tag. */
export function hasWorkshopWorldbookPrefix(entryOrRaw: string | Record<string, unknown>): boolean {
  const raw = readRawWorldbookEntryName(entryOrRaw);
  if (!raw || REGISTRY_ENTRY_NAMES.has(raw)) return false;
  return LEADING_WORKSHOP_PREFIX.test(raw) || DLC_INTERNAL_WORKSHOP_PREFIX.test(raw);
}

/** Extract the group label from a `[工坊]`/`[WS]` worldbook entry name, or null when ungrouped. */
export function extractWorkshopWorldbookGroup(entryOrRaw: string | Record<string, unknown>): string | null {
  const raw = readRawWorldbookEntryName(entryOrRaw);
  if (!hasWorkshopWorldbookPrefix(raw)) return null;
  if (raw.includes("[命定系统]")) return "命定系统";
  let rest = raw.replace(LEADING_WORKSHOP_PREFIX, "").trim();
  rest = rest.replace(DLC_INTERNAL_WORKSHOP_PREFIX, "[DLC]").trim();
  if (rest.startsWith("[DLC]")) {
    const fullMatch = DLC_CATEGORY_AND_GROUP.exec(rest);
    if (fullMatch) {
      const group = fullMatch[2]!.trim();
      return group || null;
    }
    const groupOnlyMatch = DLC_GROUP_ONLY.exec(rest);
    if (groupOnlyMatch) {
      const token = groupOnlyMatch[1]!.trim();
      if (!token || isKnownDlcCategory(token)) return null;
      return token;
    }
    return null;
  }
  const leadingBracket = /^\[([^!><[\]]+)\]/.exec(rest);
  if (leadingBracket) {
    const token = leadingBracket[1]!.trim();
    if (token && token !== "分割线" && !isKnownDlcCategory(token)) return token;
  }
  return null;
}

/** Re-format an entry name when draft metadata changes, updating fallback-generated [category][group] prefixes. */
export function reformatWorldbookEntryName(
  entryOrRaw: string | Record<string, unknown>,
  next: WorldbookFormatContext,
  previous?: WorldbookFormatContext,
): string {
  const raw = readRawWorldbookEntryName(entryOrRaw);
  if (REGISTRY_ENTRY_NAMES.has(raw) || raw.includes("[命定系统]")) {
    return formatWorldbookEntryName(raw, next);
  }
  if (previous) {
    const prevCategory = resolveWorldbookDlcCategory(previous.projectType);
    const prevGroup = sanitizeWorldbookGroupName(previous.projectTitle);
    const match = FORMATTED_DLC_ENTRY.exec(raw);
    if (match && match[1] === prevCategory && match[2] === prevGroup) {
      const nextCategory = resolveWorldbookDlcCategory(next.projectType);
      const nextGroup = sanitizeWorldbookGroupName(next.projectTitle);
      return `[工坊][DLC][${nextCategory}][${nextGroup}]${match[3] ?? ""}`;
    }
  }
  return formatWorldbookEntryName(raw, next);
}
