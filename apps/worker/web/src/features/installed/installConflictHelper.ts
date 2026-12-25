import type { InstallPreview, RegexToggleChange, WorldbookToggleChange } from "@workshop/contracts";
import type {
  ConflictIncomingRegex,
  ConflictIncomingWorldbookEntry,
  ConflictMatchItem,
  ConflictProjectRequirements,
} from "@workshop/domain/conflict-detection";
import {
  extractDestinedMeta,
  extractLegacyTitleRelations,
  parseSimpleDestinedMetaYaml,
} from "@workshop/domain/destined-meta";
import { isInternalWorldbookEntry } from "@workshop/domain/worldbook-format";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";

const PLACEMENT_TO_SOURCE: Record<number, string> = {
  1: "user_input",
  2: "ai_output",
  3: "slash_command",
  5: "world_info",
  6: "reasoning",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  }
  if (typeof value === "string" && value.trim().length > 0) {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function firstNonEmptyString(...values: unknown[]): string {
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
  }
  return "";
}

function normalizeRegexSource(row: Record<string, unknown>): string[] | undefined {
  if (Array.isArray(row.source)) {
    const out = row.source.filter((item): item is string => typeof item === "string");
    return out.length > 0 ? out : undefined;
  }
  if (!Array.isArray(row.placement)) return undefined;
  const out: string[] = [];
  for (let i = 0; i < row.placement.length; i += 1) {
    const code = row.placement[i];
    if (typeof code === "number" && PLACEMENT_TO_SOURCE[code]) {
      out.push(PLACEMENT_TO_SOURCE[code]!);
    } else if (typeof code === "string" && code.trim()) {
      out.push(code.trim());
    }
  }
  return out.length > 0 ? out : undefined;
}

function normalizeRegexDestination(row: Record<string, unknown>): string[] | undefined {
  if (Array.isArray(row.destination)) {
    const out = row.destination.filter((item): item is string => typeof item === "string");
    return out.length > 0 ? out : undefined;
  }
  const dest: string[] = [];
  if (row.markdownOnly === true) dest.push("display");
  if (row.promptOnly === true) dest.push("prompt");
  return dest.length > 0 ? dest : undefined;
}

function extractWorldbookRows(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (!isRecord(parsed)) return [];
  if (Array.isArray(parsed.entries)) return parsed.entries;
  if (isRecord(parsed.entries)) return Object.values(parsed.entries);
  return [];
}

function parseWorldbookEntryRow(row: unknown): ConflictIncomingWorldbookEntry | null {
  if (!isRecord(row) || isInternalWorldbookEntry(row)) return null;
  const rawName = firstNonEmptyString(row.comment, row.name);
  if (!rawName) return null;
  const content = typeof row.content === "string" ? row.content : "";
  const enabled = row.disable !== true && row.enabled !== false;
  const order = typeof row.order === "number" && Number.isFinite(row.order) ? row.order : undefined;
  const positionType =
    typeof row.position === "string"
      ? row.position
      : typeof row.position === "number"
        ? String(row.position)
        : undefined;
  return {
    name: rawName,
    destinedMeta: extractDestinedMeta(content, parseSimpleDestinedMetaYaml).meta,
    keys: readStringArray(row.key ?? row.keys),
    enabled,
    ...(order !== undefined ? { order } : {}),
    ...(positionType !== undefined ? { positionType } : {}),
  };
}

/**
 * Parse incoming SillyTavern worldbook release JSON into lightweight conflict-detection entries,
 * including `destined_meta` extraction via the zero-dependency parser.
 */
export function parseIncomingWorldbookEntries(rawJson: string | undefined): ConflictIncomingWorldbookEntry[] {
  if (!rawJson || !rawJson.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const rows = extractWorldbookRows(parsed);
  const out: ConflictIncomingWorldbookEntry[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const entry = parseWorldbookEntryRow(rows[i]);
    if (entry) out.push(entry);
  }
  return out;
}

function extractRegexRows(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (!isRecord(parsed)) return [];
  return Array.isArray(parsed.regexes) ? parsed.regexes : [parsed];
}

function parseRegexRow(row: unknown): ConflictIncomingRegex | null {
  if (!isRecord(row)) return null;
  const scriptName = firstNonEmptyString(row.scriptName, row.script_name, row.name);
  const findRegex =
    typeof row.findRegex === "string" ? row.findRegex : typeof row.find_regex === "string" ? row.find_regex : "";
  if (!scriptName && !findRegex) return null;
  const id = firstNonEmptyString(row.id) || undefined;
  const source = normalizeRegexSource(row);
  const destination = normalizeRegexDestination(row);
  return {
    ...(id ? { id } : {}),
    scriptName: scriptName || findRegex,
    findRegex,
    enabled: row.disabled !== true && row.enabled !== false,
    ...(source ? { source } : {}),
    ...(destination ? { destination } : {}),
  };
}

/**
 * Parse incoming SillyTavern regex release JSON into conflict-detection regex descriptors.
 */
export function parseIncomingRegexes(rawJson: string | undefined): ConflictIncomingRegex[] {
  if (!rawJson || !rawJson.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const rows = extractRegexRows(parsed);
  const out: ConflictIncomingRegex[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const item = parseRegexRow(rows[i]);
    if (item) out.push(item);
  }
  return out;
}

export function buildInitialSelectedConflictIds(items: readonly ConflictMatchItem[]): Set<string> {
  const selected = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.canAutoDisable && item.defaultChecked) {
      selected.add(item.id);
    }
  }
  return selected;
}

export function buildConflictDisablePayloads(
  items: readonly ConflictMatchItem[],
  selectedIds: ReadonlySet<string>,
): {
  worldbookChanges: WorldbookToggleChange[];
  regexChanges: RegexToggleChange[];
} {
  const wbSeen = new Set<string>();
  const regexSeen = new Set<string>();
  const worldbookChanges: WorldbookToggleChange[] = [];
  const regexChanges: RegexToggleChange[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (!item.canAutoDisable || !selectedIds.has(item.id)) continue;
    if (item.scope === "worldbook" && item.bookName && item.uid !== undefined && item.entryName) {
      const key = `${item.bookName}\0${item.uid}`;
      if (wbSeen.has(key)) continue;
      wbSeen.add(key);
      worldbookChanges.push({
        bookName: item.bookName,
        uid: item.uid,
        expectedName: item.entryName,
        enabled: false,
      });
    } else if (item.scope === "character_regex" && item.regexId && item.regexName) {
      if (regexSeen.has(item.regexId)) continue;
      regexSeen.add(item.regexId);
      regexChanges.push({
        id: item.regexId,
        expectedName: item.regexName,
        enabled: false,
      });
    }
  }

  return { worldbookChanges, regexChanges };
}

/**
 * Determine whether an uninstalling project declared any `override` relations
 * (so we can show a gentle reminder to re-enable overridden base items in Worldbook Manager).
 */
export function hasOverrideRelationInPreview(
  preview: InstallPreview,
  requirements?: ConflictProjectRequirements | null,
): boolean {
  if (requirements?.conflicts?.some((item) => item.mode === "override")) {
    return true;
  }
  for (let i = 0; i < preview.changes.length; i += 1) {
    const change = preview.changes[i]!;
    if (change.kind !== "worldbook" || !change.before) continue;
    const trimmed = change.before.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const name = firstNonEmptyString(parsed.comment, parsed.name);
      const content = typeof parsed.content === "string" ? parsed.content : "";
      const meta = extractDestinedMeta(content, parseSimpleDestinedMetaYaml).meta;
      if (meta?.relations?.conflicts.some((item) => item.mode === "override")) {
        return true;
      }
      if (extractLegacyTitleRelations(name).conflicts.some((item) => item.mode === "override")) {
        return true;
      }
    } catch {
      // ignore non-JSON diff snippets
    }
  }
  return false;
}

/**
 * Format text-only conflict notices for older SillyTavern hosts that lack `worldbookManagerProtocol`.
 */
export function formatLegacyRequirementConflictHints(requirements?: ConflictProjectRequirements | null): string[] {
  const conflicts = requirements?.conflicts;
  if (!conflicts || conflicts.length === 0) return [];
  const hints: string[] = [];
  for (let i = 0; i < conflicts.length; i += 1) {
    const item = conflicts[i]!;
    const modeLabel = item.mode === "override" ? "将覆盖替代" : "存在互斥";
    const target = item.target;
    if (target.kind === "original-entry") {
      const kindLabel = target.entryKind === "regex" ? "本体正则" : "本体世界书条目";
      const label = target.name?.trim() || target.key;
      hints.push(`与${kindLabel}「${label}」${modeLabel}`);
    } else if (target.kind === "project") {
      hints.push(`与工坊作品「${target.projectId}」${modeLabel}`);
    } else {
      hints.push(`与「${target.text}」${modeLabel}`);
    }
  }
  return hints;
}

export interface ConflictDisableExecutionSummary {
  disabledCount: number;
  failedItems: Array<{ label: string; reason: string }>;
}

async function applyWorldbookConflictDisables(
  bridge: Pick<WorldbookBridge, "toggleWorldbooks">,
  worldbookChanges: readonly WorldbookToggleChange[],
): Promise<ConflictDisableExecutionSummary> {
  if (worldbookChanges.length === 0) return { disabledCount: 0, failedItems: [] };
  const failedItems: Array<{ label: string; reason: string }> = [];
  try {
    const result = await bridge.toggleWorldbooks([...worldbookChanges]);
    for (let i = 0; i < result.skipped.length; i += 1) {
      const item = result.skipped[i]!;
      failedItems.push({
        label: `${item.expectedName}（${item.bookName}）`,
        reason: item.reason || "条目状态已变化，未自动关闭",
      });
    }
    for (let i = 0; i < result.failures.length; i += 1) {
      const item = result.failures[i]!;
      failedItems.push({ label: item.bookName, reason: item.reason || "关闭失败" });
    }
    return { disabledCount: result.updated.length, failedItems };
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    return {
      disabledCount: 0,
      failedItems: worldbookChanges.map((item) => ({
        label: `${item.expectedName}（${item.bookName}）`,
        reason: message,
      })),
    };
  }
}

async function applyRegexConflictDisables(
  bridge: Pick<WorldbookBridge, "toggleCharacterRegexes">,
  regexChanges: readonly RegexToggleChange[],
  expectedCharacter: string | null,
): Promise<ConflictDisableExecutionSummary> {
  if (regexChanges.length === 0) return { disabledCount: 0, failedItems: [] };
  if (!expectedCharacter) {
    return {
      disabledCount: 0,
      failedItems: regexChanges.map((item) => ({
        label: `角色正则「${item.expectedName}」`,
        reason: "当前未识别到角色卡，请前往世界书管理手动关闭",
      })),
    };
  }
  const failedItems: Array<{ label: string; reason: string }> = [];
  try {
    const result = await bridge.toggleCharacterRegexes(expectedCharacter, [...regexChanges]);
    for (let i = 0; i < result.skipped.length; i += 1) {
      const item = result.skipped[i]!;
      failedItems.push({
        label: `角色正则「${item.expectedName}」`,
        reason: item.reason || "正则状态已变化，未自动关闭",
      });
    }
    for (let i = 0; i < result.failures.length; i += 1) {
      const item = result.failures[i]!;
      failedItems.push({
        label: item.id ? `角色正则 ${item.id}` : "角色正则",
        reason: item.reason || "关闭失败",
      });
    }
    return { disabledCount: result.updated.length, failedItems };
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    return {
      disabledCount: 0,
      failedItems: regexChanges.map((item) => ({
        label: `角色正则「${item.expectedName}」`,
        reason: message,
      })),
    };
  }
}

/**
 * Execute player-selected conflict disables after a confirmed install/update.
 * Never throws or rolls back the completed installation; partial failures are returned clearly.
 */
export async function applyConflictDisables({
  bridge,
  worldbookChanges,
  regexChanges,
  expectedCharacter,
}: {
  bridge: Pick<WorldbookBridge, "toggleWorldbooks" | "toggleCharacterRegexes">;
  worldbookChanges: readonly WorldbookToggleChange[];
  regexChanges: readonly RegexToggleChange[];
  expectedCharacter: string | null;
}): Promise<ConflictDisableExecutionSummary> {
  const wbSummary = await applyWorldbookConflictDisables(bridge, worldbookChanges);
  const regexSummary = await applyRegexConflictDisables(bridge, regexChanges, expectedCharacter);
  return {
    disabledCount: wbSummary.disabledCount + regexSummary.disabledCount,
    failedItems: [...wbSummary.failedItems, ...regexSummary.failedItems],
  };
}
