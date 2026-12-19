import { projectRegex } from "./host-projection.js";
import { stable } from "./install-model.js";

type Row = Record<string, unknown>;
type RegexContext = {
  characterId?: number | string;
  characters?: {
    avatar?: string;
    shallow?: unknown;
    json_data?: unknown;
    data?: { extensions?: { regex_scripts?: unknown } };
  }[];
};

const PLACEMENT = [
  ["user_input", 1],
  ["ai_output", 2],
  ["slash_command", 3],
  ["world_info", 5],
  ["reasoning", 6],
] as const;

const record = (value: unknown): value is Row => Boolean(value && typeof value === "object" && !Array.isArray(value));
const depth = (value: unknown) => value === null || (typeof value === "number" && Number.isFinite(value));

const MIN_AUDITED_HELPER_VERSION = "4.13.1";

function parseSemver(
  version: string | undefined,
): { major: number; minor: number; patch: number; prerelease: boolean } | null {
  if (typeof version !== "string") return null;
  const trimmed = version.trim();
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(trimmed);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: Boolean(match[4]),
  };
}

export function isTavernHelperVersionAtLeast(
  version: string | undefined,
  minVersion = MIN_AUDITED_HELPER_VERSION,
): boolean {
  const current = parseSemver(version);
  const minimum = parseSemver(minVersion);
  if (!current || !minimum) return false;
  if (current.major !== minimum.major) return current.major > minimum.major;
  if (current.minor !== minimum.minor) return current.minor > minimum.minor;
  if (current.patch !== minimum.patch) return current.patch > minimum.patch;
  if (current.prerelease && !minimum.prerelease) return false;
  return true;
}

// Compare the selected card's raw persisted rows to the known TavernHelper character
// writer (95e70517:tavern_regex.ts). getTavernRegexes alone hides raw fields such as
// substituteRegex, which that writer resets. Never return raw card data to the caller.
export function canRoundTripCharacterRegex(
  context: RegexContext | undefined,
  character: string | null,
  visibleRows: readonly Row[],
  helperVersion: string | undefined,
): boolean {
  try {
    if (!isTavernHelperVersionAtLeast(helperVersion, MIN_AUDITED_HELPER_VERSION)) return false;
    const id = context?.characterId;
    if (!character || (typeof id !== "number" && !(typeof id === "string" && /^\d+$/.test(id)))) return false;
    const index = Number(id);
    const cards = context?.characters;
    if (!cards || !Number.isSafeInteger(index) || index < 0) return false;
    const card = cards[index];
    if (card?.avatar !== character || cards.filter((item) => item?.avatar === character).length !== 1) return false;
    if (card.shallow !== undefined && card.shallow !== false) return false;
    const rawValue = card.data?.extensions?.regex_scripts;
    const raw = rawValue === undefined ? [] : rawValue;
    if (!Array.isArray(raw) || raw.length !== visibleRows.length) return false;
    if (card.json_data !== undefined && card.json_data !== null && card.json_data !== "") {
      if (typeof card.json_data !== "string") return false;
      const mirrorValue = JSON.parse(card.json_data)?.data?.extensions?.regex_scripts;
      const mirror = mirrorValue === undefined ? [] : mirrorValue;
      if (!Array.isArray(mirror) || stable(mirror) !== stable(raw)) return false;
    }
    const seen = new Set<string>();
    return Array.from(raw).every((source, index) => {
      const row = visibleRows[index];
      if (
        !record(source) ||
        !record(row) ||
        typeof row.id !== "string" ||
        !row.id ||
        seen.has(row.id) ||
        typeof row.script_name !== "string" ||
        !row.script_name ||
        typeof row.find_regex !== "string" ||
        typeof row.replace_string !== "string" ||
        !Array.isArray(row.trim_strings) ||
        !Array.from(row.trim_strings).every((value) => typeof value === "string") ||
        !depth(row.min_depth) ||
        !depth(row.max_depth) ||
        !depth(source.minDepth) ||
        !depth(source.maxDepth) ||
        !record(row.source) ||
        !record(row.destination) ||
        stable(row) !== stable(projectRegex(row))
      )
        return false;
      seen.add(row.id);
      const placement = row.source;
      const expected = {
        id: row.id,
        scriptName: row.script_name,
        disabled: !row.enabled,
        runOnEdit: row.run_on_edit,
        findRegex: row.find_regex,
        trimStrings: row.trim_strings,
        replaceString: row.replace_string,
        placement: PLACEMENT.filter(([key]) => placement[key] === true).map(([, value]) => value),
        substituteRegex: 0,
        minDepth: row.min_depth,
        maxDepth: row.max_depth,
        markdownOnly: row.destination.display,
        promptOnly: row.destination.prompt,
      };
      return stable(source) === stable(expected);
    });
  } catch {
    return false;
  }
}

export function characterRegexRewriteWarning(
  context: RegexContext | undefined,
  character: string | null,
  visibleRows: readonly Row[],
  helperVersion: string | undefined,
): string | null {
  const trimmedVersion = typeof helperVersion === "string" ? helperVersion.trim() : "";
  if (!trimmedVersion || !parseSemver(trimmedVersion)) {
    return `无法确认当前酒馆助手版本（建议 ${MIN_AUDITED_HELPER_VERSION} 及以上），改写角色卡正则列表时可能重置部分正则的高级设置；建议先备份角色卡。`;
  }
  if (!isTavernHelperVersionAtLeast(trimmedVersion, MIN_AUDITED_HELPER_VERSION)) {
    return `当前酒馆助手版本（${trimmedVersion}）低于 ${MIN_AUDITED_HELPER_VERSION}，改写角色卡正则列表时可能重置其他正则的宏替换等高级设置；建议先备份角色卡并升级酒馆助手。`;
  }
  if (!canRoundTripCharacterRegex(context, character, visibleRows, trimmedVersion)) {
    return "检测到当前角色卡包含特殊正则设置（例如启用了正则宏替换），改写正则列表时酒馆助手可能会重置这些高级字段；建议先备份角色卡。";
  }
  return null;
}

export function characterRegexHost(
  get: (options: { type: "character"; enable_state: "all" }) => Row[],
  update: (updater: (rows: Row[]) => Row[], options: { type: "character" }) => Promise<unknown>,
) {
  return {
    regex: () => get({ type: "character", enable_state: "all" }),
    updateRegex: (updater: (rows: Row[]) => Row[]) => update(updater, { type: "character" }),
  };
}
