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
    if (helperVersion !== "4.13.1") return false;
    const id = context?.characterId;
    if (!character || (typeof id !== "number" && !(typeof id === "string" && /^\d+$/.test(id)))) return false;
    const index = Number(id);
    const cards = context?.characters;
    if (!cards || !Number.isSafeInteger(index) || index < 0) return false;
    const card = cards[index];
    if (card?.avatar !== character || cards.filter((item) => item?.avatar === character).length !== 1) return false;
    if (card.shallow !== undefined && card.shallow !== false) return false;
    const raw = card.data?.extensions?.regex_scripts;
    if (!Array.isArray(raw) || raw.length !== visibleRows.length) return false;
    if (card.json_data !== undefined && card.json_data !== null && card.json_data !== "") {
      if (typeof card.json_data !== "string") return false;
      const mirror = JSON.parse(card.json_data)?.data?.extensions?.regex_scripts;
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

export function characterRegexHost(
  get: (options: { type: "character"; enable_state: "all" }) => Row[],
  update: (updater: (rows: Row[]) => Row[], options: { type: "character" }) => Promise<unknown>,
) {
  return {
    regex: () => get({ type: "character", enable_state: "all" }),
    updateRegex: (updater: (rows: Row[]) => Row[]) => update(updater, { type: "character" }),
  };
}
