import type {
  RegexManagerScope,
  RegexManagerSnapshot,
  RegexManagerSummary,
  RegexToggleChange,
  RegexToggleResult,
  RegexToggleSkippedItem,
  RegexToggleUpdatedItem,
  WorldbookManagerBindingRole,
  WorldbookManagerBindings,
  WorldbookManagerBookSummary,
  WorldbookManagerEntryDetail,
  WorldbookManagerEntrySummary,
  WorldbookManagerFailure,
  WorldbookManagerSnapshot,
  WorldbookToggleChange,
  WorldbookToggleFailureItem,
  WorldbookToggleResult,
  WorldbookToggleSkippedItem,
  WorldbookToggleUpdatedItem,
} from "@workshop/contracts/worldbook-manager";
import {
  cloneValue,
  estimateWorldbookEntryTokens,
  extractDestinedMeta,
  isRegExp,
  resolveWorldbookEntryStrategy,
} from "@workshop/domain";
import { parseDocument } from "yaml";
import {
  isInternalWorkshopSystemRegex,
  isInternalWorkshopSystemRow,
  isProtectedWorkshopRow,
  parseExactUid,
  readRegexRowEnabled,
  readRegexRowName,
  readWorldbookRowEnabled,
  readWorldbookRowName,
  setWorldbookRowEnabledPreservingFields,
  writeRegexRowEnabled,
} from "./host-entry-primitives.js";
import { selectedCharacter } from "./install-discovery.js";
import { type InstallHost, type Row, regexIdentity, stable } from "./install-model.js";
import { ruleIdentity } from "./regex-identity.js";
import { entryIdentity } from "./workshop-yaml.js";
import { requireVerifiedWorldbook } from "./worldbook-host.js";

const MAX_REPLACE_PREVIEW_LENGTH = 160;

const POSITION_TYPES = [
  "before_character_definition",
  "after_character_definition",
  "before_author_note",
  "after_author_note",
  "at_depth",
  "before_example_messages",
  "after_example_messages",
  "outlet",
] as const;

const SELECTIVE_LOGICS = ["and_any", "not_all", "not_any", "and_all"] as const;

const REGEX_SOURCES = [
  ["user_input", 1],
  ["ai_output", 2],
  ["slash_command", 3],
  ["world_info", 5],
  ["reasoning", 6],
] as const;

export interface WorldbookManagerHost {
  getContext(): ReturnType<NonNullable<typeof SillyTavern.getContext>> | undefined;
  getCharWorldbookNames(): { primary: string | null; additional: string[] };
  getChatWorldbookName(): string | null;
  getGlobalWorldbookNames(): string[];
  getWorldbookNames(): string[];
  getWorldbook(name: string): Promise<Row[]>;
  updateWorldbookWith(name: string, updater: (rows: Row[]) => Row[]): Promise<unknown>;
  verifyWorldbookSave(name: string): Promise<boolean>;
  isCharacterTavernRegexesEnabled(): boolean | null;
  getTavernRegexes(options: { type: "character" | "global"; enable_state: "all" }): Row[];
  preflightRegex(before: Row[], after: Row[]): Promise<void>;
  updateRegex(updater: (rows: Row[]) => Row[]): Promise<unknown>;
  regexRewriteWarning(character: string | null, rows: readonly Row[]): string | null;
  withInstallLock<T>(operation: () => Promise<T>): Promise<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseYamlStrict(raw: string): unknown {
  const doc = parseDocument(raw, { uniqueKeys: true });
  if (doc.errors.length > 0) {
    const detail = doc.errors[0]?.message.split(/\r?\n/, 1)[0]?.trim() || "YAML 语法错误";
    throw new Error(detail);
  }
  return doc.toJS();
}

function positiveOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeKeywords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (isRegExp(item)) {
      result.push(`/${item.source}/${item.flags}`);
    } else if (typeof item === "string") {
      result.push(item);
    } else if (item !== undefined && item !== null) {
      result.push(String(item));
    }
  }
  return result;
}

function resolveSecondaryLogic(row: Row, strategy: Record<string, unknown> | null): string | number | null {
  const secondary = isRecord(strategy?.keys_secondary) ? strategy.keys_secondary : null;
  if (typeof secondary?.logic === "string" || typeof secondary?.logic === "number") {
    return secondary.logic;
  }
  if (typeof row.selectiveLogic === "number" && Number.isFinite(row.selectiveLogic)) {
    return SELECTIVE_LOGICS[row.selectiveLogic] ?? row.selectiveLogic;
  }
  if (typeof row.selectiveLogic === "string" && row.selectiveLogic.length > 0) {
    return row.selectiveLogic;
  }
  return null;
}

function resolvePosition(row: Row): {
  positionType: string;
  role: string | number | null;
  depth: number | null;
  order: number;
} {
  const posObj = isRecord(row.position) ? row.position : null;
  let positionType = "at_depth";
  if (typeof posObj?.type === "string" && posObj.type.length > 0) {
    positionType = posObj.type;
  } else if (typeof row.position === "number" && Number.isFinite(row.position)) {
    positionType = POSITION_TYPES[row.position] ?? String(row.position);
  } else if (typeof row.position === "string" && row.position.length > 0) {
    positionType = row.position;
  }

  const rawRole = posObj?.role ?? row.role;
  let role: string | number | null = null;
  if (rawRole === 0 || rawRole === "0" || rawRole === "system") role = "system";
  else if (rawRole === 1 || rawRole === "1" || rawRole === "user") role = "user";
  else if (rawRole === 2 || rawRole === "2" || rawRole === "assistant") role = "assistant";
  else if (typeof rawRole === "string" || typeof rawRole === "number") role = rawRole;

  const depth = finiteNumberOrNull(posObj?.depth ?? row.depth);
  const order = finiteNumberOrNull(posObj?.order ?? row.order) ?? 100;

  return { positionType, role, depth, order };
}

function computeIndentLevel(content: string): number {
  if (!content) return 0;
  const withoutComments = content.includes("<%#") ? content.replace(/<%#[\s\S]*?-?%>/g, "") : content;
  const lines = withoutComments.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("<%#")) continue;
    let spaces = 0;
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j];
      if (ch === " ") spaces += 1;
      else if (ch === "\t") spaces += 2;
      else break;
    }
    return spaces;
  }
  return 0;
}

function readWorkshopEntryIds(content: string): { projectId: string | null; versionId: string | null } {
  if (!content || !content.includes("workshop_entry")) {
    return { projectId: null, versionId: null };
  }
  try {
    const id = entryIdentity(content);
    if (id) return { projectId: id.projectId, versionId: id.version };
  } catch {
    // Damaged workshop_entry metadata should not abort worldbook inspection.
  }
  return { projectId: null, versionId: null };
}

function resolveEntryUid(rawUid: unknown, fallbackUid: number): number {
  return parseExactUid(rawUid) ?? fallbackUid;
}

function toEntrySummary(bookName: string, row: Row, fallbackUid: number): WorldbookManagerEntrySummary {
  const uid = resolveEntryUid(row.uid, fallbackUid);
  const content = typeof row.content === "string" ? row.content : "";
  const strategy = isRecord(row.strategy) ? row.strategy : null;
  const secondary = isRecord(strategy?.keys_secondary) ? strategy.keys_secondary : null;
  const effect = isRecord(row.effect) ? row.effect : null;
  const { positionType, role, depth, order } = resolvePosition(row);
  const workshopIds = readWorkshopEntryIds(content);
  const metaResult = extractDestinedMeta(content, parseYamlStrict);
  const destinedMetaError =
    metaResult.issues.length > 0 ? metaResult.issues.map((issue) => issue.message).join("；") : null;

  return {
    bookName,
    uid,
    name: readWorldbookRowName(row),
    enabled: readWorldbookRowEnabled(row),
    strategyType: resolveWorldbookEntryStrategy(row),
    keys: normalizeKeywords(strategy?.keys ?? (Array.isArray(row.key) ? row.key : row.keys)),
    secondaryKeys: normalizeKeywords(
      secondary?.keys ?? (Array.isArray(row.keysecondary) ? row.keysecondary : row.key_secondary),
    ),
    secondaryLogic: resolveSecondaryLogic(row, strategy),
    positionType,
    role,
    depth,
    order,
    probability: finiteNumberOrNull(row.probability),
    sticky: positiveOrNull(effect?.sticky ?? row.sticky),
    cooldown: positiveOrNull(effect?.cooldown ?? row.cooldown),
    delay: positiveOrNull(effect?.delay ?? row.delay),
    tokenEstimate: estimateWorldbookEntryTokens(content).tokens,
    workshopProjectId: workshopIds.projectId,
    workshopVersionId: workshopIds.versionId,
    destinedMeta: metaResult.meta,
    destinedMetaError,
    isInternal: isInternalWorkshopSystemRow(row),
    indentLevel: computeIndentLevel(content),
  };
}

function toEntryDetail(bookName: string, row: Row, fallbackUid: number): WorldbookManagerEntryDetail {
  const summary = toEntrySummary(bookName, row, fallbackUid);
  const content = typeof row.content === "string" ? row.content : "";
  const strategy = isRecord(row.strategy) ? row.strategy : null;
  const posObj = isRecord(row.position) ? row.position : null;
  const recursion = isRecord(row.recursion) ? row.recursion : null;

  const rawOutlet = posObj?.outlet ?? row.outletName;
  const outletName = typeof rawOutlet === "string" && rawOutlet.length > 0 ? rawOutlet : null;
  const rawGroup = row.group;
  const group = typeof rawGroup === "string" && rawGroup.length > 0 ? rawGroup : null;
  const rawAutomation = row.automationId;
  const automationId = typeof rawAutomation === "string" && rawAutomation.length > 0 ? rawAutomation : null;

  return {
    ...summary,
    content,
    outletName,
    recursion: {
      preventIncoming: Boolean(recursion?.prevent_incoming ?? row.excludeRecursion ?? false),
      preventOutgoing: Boolean(recursion?.prevent_outgoing ?? row.preventRecursion ?? false),
      delayUntil: positiveOrNull(recursion?.delay_until ?? row.delayUntilRecursion),
    },
    caseSensitive: typeof row.caseSensitive === "boolean" ? row.caseSensitive : null,
    matchWholeWords: typeof row.matchWholeWords === "boolean" ? row.matchWholeWords : null,
    useGroupScoring: typeof row.useGroupScoring === "boolean" ? row.useGroupScoring : null,
    useProbability: typeof row.useProbability === "boolean" ? row.useProbability : null,
    ignoreBudget: typeof row.ignoreBudget === "boolean" ? row.ignoreBudget : null,
    scanDepth: finiteNumberOrNull(strategy?.scan_depth ?? row.scanDepth),
    group,
    groupWeight: finiteNumberOrNull(row.groupWeight),
    automationId,
  };
}

function uniqueStrings(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const item = values[i];
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

function collectBindings(host: WorldbookManagerHost): WorldbookManagerBindings {
  const charBooks = host.getCharWorldbookNames();
  const primary = typeof charBooks?.primary === "string" && charBooks.primary.trim() ? charBooks.primary : null;
  const additional = uniqueStrings(Array.isArray(charBooks?.additional) ? charBooks.additional : []);
  const chatRaw = host.getChatWorldbookName();
  const chat = typeof chatRaw === "string" && chatRaw.trim() ? chatRaw : null;
  const global = uniqueStrings(host.getGlobalWorldbookNames());
  const available = uniqueStrings(host.getWorldbookNames());
  return { primary, additional, chat, global, available };
}

function resolveTargetBooks(requestedBooks: unknown, bindings: WorldbookManagerBindings): string[] {
  const availableSet = new Set(bindings.available);
  if (Array.isArray(requestedBooks)) {
    return uniqueStrings(requestedBooks).filter((name) => availableSet.has(name));
  }
  const bound = uniqueStrings([
    ...(bindings.primary ? [bindings.primary] : []),
    ...bindings.additional,
    ...(bindings.chat ? [bindings.chat] : []),
    ...bindings.global,
  ]).filter((name) => availableSet.has(name));
  return bound.length > 0 ? bound : bindings.available.slice();
}

function computeBoundRoles(bookName: string, bindings: WorldbookManagerBindings): WorldbookManagerBindingRole[] {
  const roles: WorldbookManagerBindingRole[] = [];
  if (bindings.primary === bookName) roles.push("primary");
  if (bindings.additional.includes(bookName)) roles.push("additional");
  if (bindings.chat === bookName) roles.push("chat");
  if (bindings.global.includes(bookName)) roles.push("global");
  if (roles.length === 0) roles.push("available");
  return roles;
}

function parseWorldbookToggleChanges(rawChanges: unknown): WorldbookToggleChange[] {
  if (!Array.isArray(rawChanges)) {
    throw new Error("世界书开关变更列表无效");
  }
  const byKey = new Map<string, WorldbookToggleChange>();
  for (let i = 0; i < rawChanges.length; i += 1) {
    const item = rawChanges[i];
    if (
      !isRecord(item) ||
      typeof item.bookName !== "string" ||
      !item.bookName.trim() ||
      typeof item.uid !== "number" ||
      !Number.isSafeInteger(item.uid) ||
      item.uid < 0 ||
      typeof item.expectedName !== "string" ||
      typeof item.enabled !== "boolean"
    ) {
      throw new Error("世界书开关变更项格式无效");
    }
    const key = `${item.bookName}\0${item.uid}`;
    byKey.set(key, {
      bookName: item.bookName,
      uid: item.uid,
      expectedName: item.expectedName,
      enabled: item.enabled,
    });
  }
  return Array.from(byKey.values());
}

type NativeEntryLookup =
  { status: "found"; entry: Record<string, unknown> } | { status: "missing" } | { status: "ambiguous" };

function findNativeEntry(entries: Record<string, unknown>, uid: number): NativeEntryLookup {
  const matches: Record<string, unknown>[] = [];
  for (const [key, item] of Object.entries(entries)) {
    if (!isRecord(item)) continue;
    const entryUid = item.uid === undefined ? parseExactUid(key) : parseExactUid(item.uid);
    if (entryUid === uid) {
      matches.push(item);
    }
  }
  if (matches.length === 0) return { status: "missing" };
  if (matches.length > 1) return { status: "ambiguous" };
  return { status: "found", entry: matches[0]! };
}

// Conflict fingerprints use TavernHelper rows. Patch the matching native rows only:
// round-tripping the entire book through TavernHelper would reset unrelated extension fields.
export async function disableNativeBookEntries(
  name: string,
  context: ReturnType<WorldbookManagerHost["getContext"]>,
  readRows: () => Promise<Row[]>,
  select: (rows: Row[]) => ReadonlySet<number>,
) {
  const raw = await context?.loadWorldInfo?.(name);
  if (!context?.saveWorldInfo || !isRecord(raw) || !isRecord(raw.entries)) throw new Error("无法读取世界书原始数据");
  const rows = await readRows();
  if (stable(await context.loadWorldInfo!(name)) !== stable(raw)) throw new Error("世界书内容已变化，请重新核对。");
  const selected = select(rows);
  if (!selected.size) return;
  const next = cloneValue(raw);
  for (const uid of selected) {
    const match = findNativeEntry(next.entries as Record<string, unknown>, uid);
    if (match.status !== "found" || isProtectedWorkshopRow(match.entry)) throw new Error("无法核对原卡条目。");
    match.entry.disable = true;
  }
  await context.saveWorldInfo(name, next, true);
}

async function toggleBookNative(
  bookName: string,
  changes: readonly WorldbookToggleChange[],
  context: NonNullable<ReturnType<WorldbookManagerHost["getContext"]>>,
  verifySave: (name: string) => Promise<boolean>,
): Promise<{
  updated: WorldbookToggleUpdatedItem[];
  skipped: WorldbookToggleSkippedItem[];
  saved: boolean;
}> {
  const rawData = await context.loadWorldInfo!(bookName);
  if (!isRecord(rawData) || !isRecord(rawData.entries)) {
    throw new Error(`无法读取世界书「${bookName}」的原生数据`);
  }
  const nextData = cloneValue(rawData);
  const entries = nextData.entries as Record<string, unknown>;
  const updated: WorldbookToggleUpdatedItem[] = [];
  const skipped: WorldbookToggleSkippedItem[] = [];
  let mutated = false;

  for (let i = 0; i < changes.length; i += 1) {
    const change = changes[i]!;
    const lookup = findNativeEntry(entries, change.uid);
    if (lookup.status === "missing") {
      skipped.push({ bookName, uid: change.uid, expectedName: change.expectedName, reason: "条目不存在" });
      continue;
    }
    if (lookup.status === "ambiguous") {
      skipped.push({
        bookName,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: "存在重复 UID，无法安全切换",
      });
      continue;
    }
    const entry = lookup.entry;
    const actualName = readWorldbookRowName(entry);
    if (actualName !== change.expectedName) {
      skipped.push({
        bookName,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: `条目名称已变化（当前为「${actualName}」）`,
      });
      continue;
    }
    if (isInternalWorkshopSystemRow(entry as Row)) {
      skipped.push({
        bookName,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: "工坊内部系统条目不允许切换",
      });
      continue;
    }
    const targetDisable = !change.enabled;
    if (Boolean(entry.disable) !== targetDisable) {
      entry.disable = targetDisable;
      mutated = true;
    }
    updated.push({ bookName, uid: change.uid, name: actualName, enabled: change.enabled });
  }

  if (updated.length) {
    await requireVerifiedWorldbook(bookName, verifySave);
    if (stable(await context.loadWorldInfo!(bookName)) !== stable(rawData)) {
      throw new Error("世界书内容已变化，请刷新列表后重新核对。");
    }
  }
  if (mutated) {
    await context.saveWorldInfo!(bookName, nextData, true);
    await requireVerifiedWorldbook(bookName, verifySave);
  }
  return { updated, skipped, saved: mutated };
}

function applyFallbackBookRows(
  bookName: string,
  rows: readonly Row[],
  changes: readonly WorldbookToggleChange[],
): {
  rows: Row[];
  updated: WorldbookToggleUpdatedItem[];
  skipped: WorldbookToggleSkippedItem[];
  mutated: boolean;
} {
  const nextRows = cloneValue(rows) as Row[];
  const uidIndex = new Map<number, number[]>();
  for (let i = 0; i < nextRows.length; i += 1) {
    const uid = parseExactUid(nextRows[i]?.uid);
    if (uid === null) continue;
    const list = uidIndex.get(uid) ?? [];
    list.push(i);
    uidIndex.set(uid, list);
  }

  const updated: WorldbookToggleUpdatedItem[] = [];
  const skipped: WorldbookToggleSkippedItem[] = [];
  let mutated = false;

  for (let i = 0; i < changes.length; i += 1) {
    const change = changes[i]!;
    const indices = uidIndex.get(change.uid);
    if (!indices || indices.length === 0) {
      skipped.push({ bookName, uid: change.uid, expectedName: change.expectedName, reason: "条目不存在" });
      continue;
    }
    if (indices.length > 1) {
      skipped.push({
        bookName,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: "存在重复 UID，无法安全切换",
      });
      continue;
    }
    const row = nextRows[indices[0]!]!;
    const actualName = readWorldbookRowName(row);
    if (actualName !== change.expectedName) {
      skipped.push({
        bookName,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: `条目名称已变化（当前为「${actualName}」）`,
      });
      continue;
    }
    if (isInternalWorkshopSystemRow(row)) {
      skipped.push({
        bookName,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: "工坊内部系统条目不允许切换",
      });
      continue;
    }
    const currentEnabled = readWorldbookRowEnabled(row);
    if (currentEnabled !== change.enabled) {
      nextRows[indices[0]!] = setWorldbookRowEnabledPreservingFields(row, change.enabled);
      mutated = true;
    }
    updated.push({ bookName, uid: change.uid, name: actualName, enabled: change.enabled });
  }

  return { rows: nextRows, updated, skipped, mutated };
}

async function toggleBookFallback(
  bookName: string,
  changes: readonly WorldbookToggleChange[],
  host: WorldbookManagerHost,
): Promise<{
  updated: WorldbookToggleUpdatedItem[];
  skipped: WorldbookToggleSkippedItem[];
  saved: boolean;
}> {
  const currentRows = await host.getWorldbook(bookName);
  const planned = applyFallbackBookRows(bookName, currentRows, changes);
  if (planned.updated.length) await requireVerifiedWorldbook(bookName, host.verifyWorldbookSave);
  if (!planned.mutated) {
    return { updated: planned.updated, skipped: planned.skipped, saved: false };
  }
  let applied = planned;
  await host.updateWorldbookWith(bookName, (rows) => {
    applied = applyFallbackBookRows(bookName, rows, changes);
    return applied.rows;
  });
  await requireVerifiedWorldbook(bookName, host.verifyWorldbookSave);
  return { updated: applied.updated, skipped: applied.skipped, saved: applied.mutated };
}

function readRegexSources(row: Row): string[] {
  const sourceObj = isRecord(row.source) ? row.source : null;
  if (sourceObj) {
    const out: string[] = [];
    for (let i = 0; i < REGEX_SOURCES.length; i += 1) {
      const key = REGEX_SOURCES[i]![0];
      if (sourceObj[key] === true) out.push(key);
    }
    return out;
  }
  if (Array.isArray(row.placement)) {
    const out: string[] = [];
    for (let i = 0; i < REGEX_SOURCES.length; i += 1) {
      const [key, code] = REGEX_SOURCES[i]!;
      if (row.placement.includes(code)) out.push(key);
    }
    return out;
  }
  return [];
}

function readRegexDestinations(row: Row): string[] {
  const destObj = isRecord(row.destination) ? row.destination : null;
  if (destObj) {
    const out: string[] = [];
    if (destObj.display === true) out.push("display");
    if (destObj.prompt === true) out.push("prompt");
    return out;
  }
  const out: string[] = [];
  if (row.markdownOnly === true) out.push("display");
  if (row.promptOnly === true) out.push("prompt");
  return out;
}

function toRegexSummary(row: Row, scope: RegexManagerScope, character: string | null): RegexManagerSummary {
  const id = typeof row.id === "string" ? row.id : "";
  const scriptName = readRegexRowName(row);
  const enabled = readRegexRowEnabled(row);
  const findRegex =
    typeof row.find_regex === "string" ? row.find_regex : typeof row.findRegex === "string" ? row.findRegex : "";
  const replaceRaw =
    typeof row.replace_string === "string"
      ? row.replace_string
      : typeof row.replaceString === "string"
        ? row.replaceString
        : "";
  const replaceStringPreview =
    replaceRaw.length > MAX_REPLACE_PREVIEW_LENGTH ? `${replaceRaw.slice(0, MAX_REPLACE_PREVIEW_LENGTH)}…` : replaceRaw;

  let workshopProjectId: string | null = null;
  let workshopVersionId: string | null = null;
  const nativeRule = ruleIdentity(id, character ?? "");
  if (nativeRule) {
    workshopProjectId = nativeRule.projectId;
  } else {
    try {
      const legacyRule = regexIdentity(row);
      if (legacyRule) {
        workshopProjectId = legacyRule.projectId;
        workshopVersionId = legacyRule.version;
      }
    } catch {
      // Unversioned or legacy-ambiguous regex IDs should still remain visible in the manager.
    }
  }

  return {
    id,
    scriptName,
    enabled,
    scope,
    findRegex,
    replaceStringPreview,
    replacementLength: replaceRaw.length,
    source: readRegexSources(row),
    destination: readRegexDestinations(row),
    minDepth: finiteNumberOrNull(row.min_depth ?? row.minDepth),
    maxDepth: finiteNumberOrNull(row.max_depth ?? row.maxDepth),
    runOnEdit: typeof row.run_on_edit === "boolean" ? row.run_on_edit : Boolean(row.runOnEdit),
    workshopProjectId,
    workshopVersionId,
  };
}

function parseRegexToggleChanges(rawChanges: unknown): RegexToggleChange[] {
  if (!Array.isArray(rawChanges)) {
    throw new Error("角色正则开关变更列表无效");
  }
  const byId = new Map<string, RegexToggleChange>();
  for (let i = 0; i < rawChanges.length; i += 1) {
    const item = rawChanges[i];
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      !item.id.trim() ||
      typeof item.expectedName !== "string" ||
      typeof item.enabled !== "boolean"
    ) {
      throw new Error("角色正则开关变更项格式无效");
    }
    byId.set(item.id, {
      id: item.id,
      expectedName: item.expectedName,
      enabled: item.enabled,
    });
  }
  return Array.from(byId.values());
}

export function createWorldbookManager(host: WorldbookManagerHost) {
  return {
    async snapshotWorldbooks(requestedBooks?: unknown): Promise<WorldbookManagerSnapshot> {
      const worldbooks = collectBindings(host);
      const targetBooks = resolveTargetBooks(requestedBooks, worldbooks);
      const books: WorldbookManagerBookSummary[] = [];
      const entries: WorldbookManagerEntrySummary[] = [];
      const failures: WorldbookManagerFailure[] = [];

      for (let i = 0; i < targetBooks.length; i += 1) {
        const bookName = targetBooks[i]!;
        let rows: Row[];
        try {
          rows = await host.getWorldbook(bookName);
        } catch (error) {
          failures.push({ location: bookName, reason: errorMessage(error) });
          continue;
        }
        let enabledCount = 0;
        let constantTokens = 0;
        let conditionalTokens = 0;
        let disabledTokens = 0;
        const safeRows = Array.isArray(rows) ? rows : [];
        for (let j = 0; j < safeRows.length; j += 1) {
          const summary = toEntrySummary(bookName, safeRows[j]!, j);
          entries.push(summary);
          if (summary.enabled) {
            enabledCount += 1;
            if (summary.strategyType === "constant") {
              constantTokens += summary.tokenEstimate;
            } else {
              conditionalTokens += summary.tokenEstimate;
            }
          } else {
            disabledTokens += summary.tokenEstimate;
          }
        }
        books.push({
          name: bookName,
          entryCount: safeRows.length,
          enabledCount,
          constantTokens,
          conditionalTokens,
          disabledTokens,
          boundRoles: computeBoundRoles(bookName, worldbooks),
        });
      }

      return { books, entries, failures, worldbooks };
    },

    async readEntry(bookName: string, uid: number): Promise<WorldbookManagerEntryDetail> {
      if (typeof bookName !== "string" || !bookName.trim()) {
        throw new Error("缺少目标世界书名称");
      }
      if (typeof uid !== "number" || !Number.isSafeInteger(uid) || uid < 0) {
        throw new Error("缺少有效的条目编号");
      }
      const available = uniqueStrings(host.getWorldbookNames());
      if (!available.includes(bookName)) {
        throw new Error(`世界书「${bookName}」不存在`);
      }
      const rows = await host.getWorldbook(bookName);
      const safeRows = Array.isArray(rows) ? rows : [];
      for (let i = 0; i < safeRows.length; i += 1) {
        const row = safeRows[i]!;
        if (parseExactUid(row.uid) === uid) {
          return toEntryDetail(bookName, row, i);
        }
      }
      for (let i = 0; i < safeRows.length; i += 1) {
        const row = safeRows[i]!;
        if (resolveEntryUid(row.uid, i) === uid) {
          return toEntryDetail(bookName, row, i);
        }
      }
      throw new Error(`世界书「${bookName}」中未找到条目（UID ${uid}）`);
    },

    async toggleWorldbooks(rawChanges: unknown): Promise<WorldbookToggleResult> {
      const changes = parseWorldbookToggleChanges(rawChanges);
      if (changes.length === 0) {
        return { updated: [], skipped: [], failures: [], booksSaved: [] };
      }

      const grouped = new Map<string, WorldbookToggleChange[]>();
      for (let i = 0; i < changes.length; i += 1) {
        const change = changes[i]!;
        const list = grouped.get(change.bookName) ?? [];
        list.push(change);
        grouped.set(change.bookName, list);
      }

      return host.withInstallLock(async () => {
        const updated: WorldbookToggleUpdatedItem[] = [];
        const skipped: WorldbookToggleSkippedItem[] = [];
        const failures: WorldbookToggleFailureItem[] = [];
        const booksSaved: string[] = [];

        for (const [bookName, bookChanges] of grouped) {
          try {
            const context = host.getContext();
            const hasNative =
              typeof context?.loadWorldInfo === "function" && typeof context?.saveWorldInfo === "function";
            const outcome = hasNative
              ? await toggleBookNative(bookName, bookChanges, context!, host.verifyWorldbookSave)
              : await toggleBookFallback(bookName, bookChanges, host);
            updated.push(...outcome.updated);
            skipped.push(...outcome.skipped);
            if (outcome.saved) booksSaved.push(bookName);
          } catch (error) {
            failures.push({ bookName, reason: errorMessage(error) });
          }
        }

        return { updated, skipped, failures, booksSaved };
      });
    },

    async snapshotRegexes(): Promise<RegexManagerSnapshot> {
      const character = selectedCharacter(host.getContext())?.avatar ?? null;
      const characterRegexEnabled = host.isCharacterTavernRegexesEnabled();
      const rawCharRows = character ? host.getTavernRegexes({ type: "character", enable_state: "all" }) : [];
      let rawGlobalRows: Row[] = [];
      try {
        rawGlobalRows = host.getTavernRegexes({ type: "global", enable_state: "all" });
      } catch {
        rawGlobalRows = [];
      }
      const characterRegexes = Array.isArray(rawCharRows)
        ? rawCharRows
            .filter((row) => !isInternalWorkshopSystemRegex(row))
            .map((row) => toRegexSummary(row, "character", character))
        : [];
      const globalRegexes = Array.isArray(rawGlobalRows)
        ? rawGlobalRows
            .filter((row) => !isInternalWorkshopSystemRegex(row))
            .map((row) => toRegexSummary(row, "global", null))
        : [];
      const rewriteWarning = character ? host.regexRewriteWarning(character, rawCharRows) : null;

      return {
        character,
        characterRegexEnabled,
        characterRegexes,
        globalRegexes,
        rewriteWarning,
      };
    },

    async toggleCharacterRegexes(expectedCharacter: string, rawChanges: unknown): Promise<RegexToggleResult> {
      if (typeof expectedCharacter !== "string" || !expectedCharacter.trim()) {
        throw new Error("缺少目标角色卡标识");
      }
      const changes = parseRegexToggleChanges(rawChanges);

      return host.withInstallLock(async () => {
        const assertCharacterMatch = () => {
          const current = selectedCharacter(host.getContext())?.avatar ?? null;
          if (!current || current !== expectedCharacter) {
            throw new Error(
              `当前选中的角色卡已切换（预期「${expectedCharacter}」，当前「${current ?? "未选择"}」），已中止修改正则`,
            );
          }
        };

        assertCharacterMatch();
        if (changes.length === 0) {
          return { character: expectedCharacter, updated: [], skipped: [], failures: [] };
        }

        const before = cloneValue(host.getTavernRegexes({ type: "character", enable_state: "all" }));
        const idIndices = new Map<string, number[]>();
        for (let i = 0; i < before.length; i += 1) {
          const rowId = before[i]?.id;
          if (typeof rowId !== "string" || !rowId) continue;
          const list = idIndices.get(rowId) ?? [];
          list.push(i);
          idIndices.set(rowId, list);
        }

        const after = cloneValue(before);
        const updated: RegexToggleUpdatedItem[] = [];
        const skipped: RegexToggleSkippedItem[] = [];
        let mutated = false;

        for (let i = 0; i < changes.length; i += 1) {
          const change = changes[i]!;
          const indices = idIndices.get(change.id);
          if (!indices || indices.length === 0) {
            skipped.push({ id: change.id, expectedName: change.expectedName, reason: "正则不存在" });
            continue;
          }
          if (indices.length > 1) {
            skipped.push({
              id: change.id,
              expectedName: change.expectedName,
              reason: "存在重复正则编号，无法安全切换",
            });
            continue;
          }
          const row = after[indices[0]!]!;
          const actualName = readRegexRowName(row);
          if (actualName !== change.expectedName) {
            skipped.push({
              id: change.id,
              expectedName: change.expectedName,
              reason: `正则名称已变化（当前为「${actualName}」）`,
            });
            continue;
          }
          if (isInternalWorkshopSystemRegex(row)) {
            skipped.push({
              id: change.id,
              expectedName: change.expectedName,
              reason: "工坊内部系统正则不允许切换",
            });
            continue;
          }
          if (readRegexRowEnabled(row) !== change.enabled) {
            writeRegexRowEnabled(row, change.enabled);
            mutated = true;
          }
          updated.push({ id: change.id, scriptName: actualName, enabled: change.enabled });
        }

        if (mutated) {
          assertCharacterMatch();
          await host.preflightRegex(before, after);
          assertCharacterMatch();
          const expectedBefore = stable(before);
          await host.updateRegex((current) => {
            assertCharacterMatch();
            if (stable(current) !== expectedBefore) {
              throw new Error("当前角色卡的正则已变化，请重新检查");
            }
            return cloneValue(after);
          });
        }

        return { character: expectedCharacter, updated, skipped, failures: [] };
      });
    },
  };
}

function resolveGlobalWorldbookNames(): string[] {
  try {
    if (typeof getGlobalWorldbookNames === "function") {
      const names = getGlobalWorldbookNames();
      if (Array.isArray(names)) {
        return names.filter((name): name is string => typeof name === "string" && name.trim().length > 0);
      }
    }
  } catch {
    // Ignore when TavernHelper does not expose global worldbook names.
  }
  return [];
}

function resolveCharacterRegexEnabled(): boolean | null {
  try {
    if (typeof isCharacterTavernRegexesEnabled === "function") {
      const enabled = isCharacterTavernRegexesEnabled();
      if (typeof enabled === "boolean") return enabled;
    }
  } catch {
    // Ignore when TavernHelper does not expose character regex enable state.
  }
  return null;
}

function resolveChatWorldbookName(getContext: WorldbookManagerHost["getContext"]): string | null {
  try {
    if (typeof getChatWorldbookName === "function") {
      const fromHelper = getChatWorldbookName("current");
      if (typeof fromHelper === "string" && fromHelper.trim().length > 0) return fromHelper;
    }
  } catch {
    // Fallback to SillyTavern context when helper API is unavailable or throws.
  }
  try {
    const ctx = getContext();
    const fromMeta = ctx?.chatMetadata?.world_info;
    if (typeof fromMeta === "string" && fromMeta.trim().length > 0) return fromMeta;
  } catch {
    // Ignore unreadable chat metadata.
  }
  return null;
}

/** Read current Tavern worldbook bindings and available names for `cw:context`. */
export function readTavernWorldbookContext(getContext: WorldbookManagerHost["getContext"]) {
  const bindings = getCharWorldbookNames("current");
  return {
    primary: bindings.primary,
    additional: bindings.additional || [],
    chat: resolveChatWorldbookName(getContext),
    global: resolveGlobalWorldbookNames(),
    available: getWorldbookNames(),
  };
}

/** Construct a `WorldbookManager` wired to the live Tavern/TavernHelper host globals. */
export function createTavernWorldbookManager(
  getContext: WorldbookManagerHost["getContext"],
  installationHost: Pick<
    InstallHost,
    "updateBook" | "verifyBookSave" | "preflightRegex" | "updateRegex" | "regexRewriteWarning" | "withInstallLock"
  >,
) {
  return createWorldbookManager({
    getContext,
    getCharWorldbookNames: () => getCharWorldbookNames("current"),
    getChatWorldbookName: () => resolveChatWorldbookName(getContext),
    getGlobalWorldbookNames: resolveGlobalWorldbookNames,
    getWorldbookNames: () => getWorldbookNames(),
    getWorldbook: (name) => getWorldbook(name),
    updateWorldbookWith: installationHost.updateBook,
    verifyWorldbookSave: (name) => installationHost.verifyBookSave!(name),
    isCharacterTavernRegexesEnabled: resolveCharacterRegexEnabled,
    getTavernRegexes: (options) => getTavernRegexes(options),
    preflightRegex: installationHost.preflightRegex!,
    updateRegex: installationHost.updateRegex,
    regexRewriteWarning: (character, rows) => installationHost.regexRewriteWarning?.(character, rows) ?? null,
    withInstallLock: installationHost.withInstallLock!,
  });
}

/** Resolve a `cw:wb-*` or `cw:regex-*` host message to a WorldbookManager operation, or `null` if unrelated. */
export function dispatchWorldbookManagerAction(
  manager: ReturnType<typeof createWorldbookManager>,
  type: string,
  data: {
    worldbooks?: unknown;
    bookName?: unknown;
    uid?: unknown;
    changes?: unknown;
    expectedCharacter?: unknown;
  },
): (() => unknown) | null {
  switch (type) {
    case "cw:wb-snapshot":
      return () => manager.snapshotWorldbooks(data.worldbooks);
    case "cw:wb-read-entry":
      return () => manager.readEntry(String(data.bookName ?? ""), typeof data.uid === "number" ? data.uid : Number.NaN);
    case "cw:wb-toggle":
      return () => manager.toggleWorldbooks(data.changes);
    case "cw:regex-snapshot":
      return () => manager.snapshotRegexes();
    case "cw:regex-toggle":
      return () => manager.toggleCharacterRegexes(String(data.expectedCharacter ?? ""), data.changes);
    default:
      return null;
  }
}
