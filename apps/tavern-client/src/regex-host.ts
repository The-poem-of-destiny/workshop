import { cloneValue, hasOwn } from "@workshop/domain";
import { CharacterWriteConflict, RegexWriteCancelled } from "./character-target.js";
import { coerceSubstituteRegex, projectRegex } from "./host-projection.js";
import { type ScopedRegexOptions, stable } from "./install-model.js";
import { type RegexPersistence, rawRule, runNativeRules, runScopedRules } from "./regex-persistence.js";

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
      return stable(source) === stable(rawRule(row));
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

export function legacyPromptWarning(context: ReturnType<RegexPersistence["context"]>) {
  const id = context?.characterId;
  const card = id != null && String(id).trim() ? context?.characters?.[Number(id)] : undefined;
  return card?.shallow || card?.data?.system_prompt !== "" || card.data.post_history_instructions !== ""
    ? "当前酒馆只能整卡保存正则，可能清空系统提示词和历史后指令。请更新酒馆后重新打开。"
    : null;
}

// A legacy helper reserializes every remaining rule. Compare against the
// original projection, so intended edits and removal of a rule remain possible.
function protectRetainedOptions(
  context: ReturnType<RegexPersistence["context"]>,
  before: Row[],
  after: Row[],
  options?: ScopedRegexOptions,
) {
  const raw = context?.characters?.[Number(context.characterId)]?.data?.extensions?.regex_scripts;
  if (raw === undefined) return;
  const conflict = new CharacterWriteConflict("当前酒馆保存正则会丢失已有规则的高级设置。请升级酒馆后重试。");
  if (!Array.isArray(raw) || raw.length !== before.length) throw conflict;
  const retained = new Set(after.map((rule) => rule.id));
  for (const [prior] of options?.renames ?? []) retained.add(prior);
  for (const [i, source] of raw.entries()) {
    const row = before[i]!;
    if (!record(source) || source.id !== row.id) throw conflict;
    if (!retained.has(row.id)) continue;
    const projected: Row = rawRule(row);
    for (const [key, value] of Object.entries(source)) {
      const visible = projected[key];
      if (
        key === "placement" &&
        Array.isArray(value) &&
        Array.isArray(visible) &&
        stable([...value].sort()) === stable([...visible].sort())
      )
        continue;
      if (!hasOwn(projected, key) || stable(value) !== stable(visible)) throw conflict;
    }
  }
}

export function characterRegexHost(
  get: (options: { type: "character" | "global"; enable_state: "all" }) => Row[],
  update: (updater: (rows: Row[]) => Row[], options: { type: "character" }) => Promise<unknown>,
  io?: RegexPersistence,
) {
  const read = () => get({ type: "character", enable_state: "all" });
  const checkFallback = (context: ReturnType<RegexPersistence["context"]>) => {
    const message = io && legacyPromptWarning(context);
    if (message) throw new CharacterWriteConflict(message);
  };
  return {
    globalRegexIds: () =>
      get({ type: "global", enable_state: "all" }).flatMap((row) =>
        typeof row.id === "string" && row.id.length ? [row.id] : [],
      ),
    regex: read,
    // Keep the TavernHelper row shape for toggles and preflight. Only the
    // native writer can change this hidden option during installation.
    regexSubstitutions(character: string) {
      const context = io?.context();
      if (!context?.writeExtensionFieldBulk || !context.getRequestHeaders) return;
      const card = context.characters?.[Number(context.characterId)];
      if (card?.avatar !== character) return;
      const raw = card.data?.extensions?.regex_scripts ?? [];
      if (!Array.isArray(raw)) return;
      return Object.fromEntries(
        raw.flatMap((row) =>
          record(row) && typeof row.id === "string" && row.id
            ? [[row.id, coerceSubstituteRegex(row.substituteRegex)]]
            : [],
        ),
      );
    },
    async preflightRegex(before: Row[], after: Row[], options?: ScopedRegexOptions): Promise<void> {
      const expected = stable(before);
      const verify = (current: Row[]) => {
        if (stable(current) !== expected) throw Error("当前角色卡的正则已变化，请重新检查");
        return after;
      };
      const context = io?.context();
      if (io && context?.writeExtensionFieldBulk && context.getRequestHeaders)
        return runNativeRules(io, context, read, verify, "preflight");
      verify(read());
      if (expected !== stable(after)) {
        checkFallback(context);
        protectRetainedOptions(context, before, after, options);
      }
    },
    async preflightScopedRegex(before: Row[], after: Row[], options?: ScopedRegexOptions) {
      const ctx = io?.context();
      if (
        !io ||
        !ctx?.writeExtensionFieldBulk ||
        !ctx.getRequestHeaders ||
        (stable(before) === stable(after) && !options?.enabledIds?.length && !options?.substituteIds?.length)
      )
        return null;
      return runScopedRules(io, ctx, before, after, undefined, undefined, options);
    },
    async applyScopedRegex(
      before: Row[],
      after: Row[],
      reviewed: string,
      checkContext?: () => void,
      options?: ScopedRegexOptions,
    ) {
      const ctx = io?.context();
      if (!io || !ctx?.writeExtensionFieldBulk || !ctx.getRequestHeaders)
        throw new RegexWriteCancelled("角色正则保存方式已变化，请重新预览。");
      await runScopedRules(io, ctx, before, after, reviewed, checkContext, options);
      return true;
    },
    updateRegex: (updater: (rows: Row[]) => Row[], options?: ScopedRegexOptions) => {
      const context = io?.context();
      if (io && context?.writeExtensionFieldBulk && context.getRequestHeaders)
        return runNativeRules(io, context, read, updater, "write");
      checkFallback(context);
      return update(
        (rows) => {
          const next = updater(cloneValue(rows));
          const current = io?.context();
          checkFallback(current);
          protectRetainedOptions(current, rows, next, options);
          return next;
        },
        { type: "character" },
      );
    },
  };
}
