import type {
  RegexManagerSnapshot,
  RegexManagerSummary,
  RegexToggleChange,
  RegexToggleResult,
  WorldbookManagerEntrySummary,
  WorldbookManagerSnapshot,
  WorldbookToggleChange,
  WorldbookToggleResult,
} from "@workshop/contracts";
import { hasWorkshopRegexPrefix } from "@workshop/domain";
import { type ConflictMatchItem, detectConflicts } from "@workshop/domain/conflict-detection";
import { resolveEffectiveRelations } from "@workshop/domain/destined-meta";
import {
  findIndentAttachWarnings,
  type IndentAttachWarning,
  type ParsedWorldbookEntryName,
  parseWorldbookEntrySegments,
  type WorldbookEntryOriginKind,
  type WorldbookEntryStrategyType,
  type WorldbookToggleImpact,
  type WorldbookTreeNode,
} from "@workshop/domain/worldbook-tree";
import type { UserFacingError } from "../../api";
import { displayWorldbookName, type NameLabels } from "../../lib/worldbookNames";

export type WorldbookOriginFilter = "all" | WorldbookEntryOriginKind;
export type WorldbookStatusFilter = "all" | "enabled" | "disabled" | "constant" | "selective";

export interface WorldbookFilterState {
  search: string;
  origin: WorldbookOriginFilter;
  status: WorldbookStatusFilter;
  projectId: string | null;
  projectTitle?: string;
  showInternalAndControl: boolean;
}

export interface RegexFilterState {
  search: string;
  status: "all" | "enabled" | "disabled";
  workshopOnly: boolean;
}

export interface RegexHeuristicPair {
  id: string;
  sourceName: string;
  targetName: string;
  targetScope: "character_regex" | "global_regex";
  reason: string;
}

export const ORIGIN_LABELS: Record<WorldbookEntryOriginKind, string> = {
  base: "本体",
  builtin_dlc: "内置DLC",
  workshop: "工坊模组",
  custom: "未分组",
};

export function worldbookEntryKey(bookName: string, uid: number): string {
  return `${bookName}\0${uid}`;
}

// A UID locates a row in one book. A later read can reuse it for another
// project or version. Pending switches and detail reads must agree on identity.
export function worldbookEntryIdentity(entry: WorldbookManagerEntrySummary): string {
  return JSON.stringify([entry.bookName, entry.uid, entry.name, entry.workshopProjectId, entry.workshopVersionId]);
}

export function formatStrategyLabel(strategyType: WorldbookEntryStrategyType): string {
  if (strategyType === "constant") return "常驻（蓝灯）";
  if (strategyType === "vectorized") return "向量触发";
  return "关键词触发（绿灯）";
}

export function formatRoleLabel(role: string | number | null | undefined): string | null {
  if (role === null || role === undefined || role === "") return null;
  if (role === 0 || role === "system") return "系统";
  if (role === 1 || role === "user") return "用户";
  if (role === 2 || role === "assistant" || role === "model") return "AI";
  return String(role);
}

const POSITION_LABELS: Record<string, string> = {
  before_character_definition: "角色定义前",
  after_character_definition: "角色定义后",
  before_example_messages: "示例对话前",
  after_example_messages: "示例对话后",
  before_author_note: "作者注释前",
  after_author_note: "作者注释后",
  at_depth: "按深度插入",
  outlet: "自定义插槽",
};

export function formatPositionLabel(
  positionType: string,
  role?: string | number | null,
  depth?: number | null,
  outletName?: string | null,
): string {
  const base = POSITION_LABELS[positionType] ?? (positionType || "默认位置");
  if (positionType === "at_depth") {
    const parts = [base];
    const roleLabel = formatRoleLabel(role);
    if (roleLabel) parts.push(roleLabel);
    if (typeof depth === "number" && Number.isFinite(depth)) parts.push(`深度 ${depth}`);
    return parts.join(" · ");
  }
  if (positionType === "outlet" && outletName) {
    return `${base}「${outletName}」`;
  }
  return base;
}

export function formatSecondaryLogicLabel(logic: string | number | null | undefined): string {
  if (logic === 0 || logic === "and_any" || logic === "AND_ANY") return "包含任一辅助词";
  if (logic === 1 || logic === "not_all" || logic === "NOT_ALL") return "不同时包含全部辅助词";
  if (logic === 2 || logic === "not_any" || logic === "NOT_ANY") return "不含任意辅助词";
  if (logic === 3 || logic === "and_all" || logic === "AND_ALL") return "同时包含全部辅助词";
  return logic !== null && logic !== undefined && logic !== "" ? String(logic) : "默认匹配";
}

export function formatRelationModeLabel(mode: "conflict" | "override"): string {
  return mode === "override" ? "覆盖替代" : "互斥";
}

export function formatTokenCountShort(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 10_000) return `${(tokens / 1000).toFixed(1)}k`;
  return tokens.toLocaleString("zh-CN");
}

type Row = WorldbookManagerEntrySummary | RegexManagerSummary;
type Edits = ReadonlyMap<string, boolean>;
type ToggleTarget = { bookName: string; uid: number } | { id: string };
function toggleKey(item: ToggleTarget) {
  return "uid" in item ? worldbookEntryKey(item.bookName, item.uid) : item.id;
}
// A filter can hide the second row. Resolve write targets from the entire
// original book or card, and never use the last occurrence as a tie-breaker.
export function uniqueToggleTargets<T extends Row>(rows: readonly T[]) {
  const unique = new Map<string, T>();
  const seen = new Set<string>();
  for (const row of rows) {
    const key = toggleKey(row);
    if (!key.trim()) continue;
    if (seen.has(key)) unique.delete(key);
    else {
      seen.add(key);
      unique.set(key, row);
    }
  }
  return unique;
}

// Preview, impact analysis, and the wire request share the original row order.
export function projectToggles(
  rows: readonly WorldbookManagerEntrySummary[],
  edits: Edits,
  targets?: ReadonlyMap<string, WorldbookManagerEntrySummary>,
): { rows: WorldbookManagerEntrySummary[]; changes: WorldbookToggleChange[] };
export function projectToggles(
  rows: readonly RegexManagerSummary[],
  edits: Edits,
  targets?: ReadonlyMap<string, RegexManagerSummary>,
): { rows: RegexManagerSummary[]; changes: RegexToggleChange[] };
export function projectToggles(
  rows: readonly Row[],
  edits: Edits,
  targets: ReadonlyMap<string, Row> = uniqueToggleTargets(rows),
) {
  const changes: (WorldbookToggleChange | RegexToggleChange)[] = [];
  const effective = rows.map((row) => {
    const key = toggleKey(row);
    const enabled = edits.get(key);
    if (enabled === undefined || enabled === row.enabled || !targets.has(key)) return row;
    changes.push(
      "uid" in row
        ? { bookName: row.bookName, uid: row.uid, expectedName: row.name, enabled }
        : { id: row.id, expectedName: row.scriptName, enabled },
    );
    return { ...row, enabled };
  });
  return { rows: effective, changes };
}

export function reconcilePendingToggle(
  targets: ReadonlyMap<string, Row>,
  currentPending: Edits,
  updates: ReadonlyArray<ToggleTarget & { enabled: boolean }>,
) {
  const next = new Map(currentPending);
  for (const update of updates) {
    const key = toggleKey(update);
    const row = targets.get(key);
    if (!row) continue;
    if (row.enabled === update.enabled) next.delete(key);
    else next.set(key, update.enabled);
  }
  return next;
}

export function collectSubtreeEntryKeys(node: WorldbookTreeNode): Array<{ bookName: string; uid: number }> {
  const list: Array<{ bookName: string; uid: number }> = [];
  const walk = (current: WorldbookTreeNode) => {
    for (let i = 0; i < current.entries.length; i += 1) {
      const entry = current.entries[i]!.entry;
      list.push({ bookName: entry.bookName, uid: entry.uid });
    }
    for (let i = 0; i < current.children.length; i += 1) {
      walk(current.children[i]!);
    }
  };
  walk(node);
  return list;
}

export function worldbookEntryMetadata(entries: readonly WorldbookManagerEntrySummary[]) {
  const parsedMap = new Map<string, ParsedWorldbookEntryName>();
  const relationCountMap = new Map<string, number>();
  for (const entry of entries) {
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    parsedMap.set(key, parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId }));
    const relations = resolveEffectiveRelations(entry.name, entry.destinedMeta);
    const count = relations.conflicts.length + relations.dependencies.length;
    if (count > 0) relationCountMap.set(key, count);
  }

  // Display uses the last parsed name for a repeated UID. Keep every row in
  // the counts, independent of the unique targets allowed for editing.
  const hidden = { internal: 0, control: 0 };
  const coreIndices: number[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.isInternal) {
      hidden.internal++;
      continue;
    }
    const parsed = parsedMap.get(worldbookEntryKey(entry.bookName, entry.uid))!;
    if (parsed.isControlEntry) hidden.control++;
    if (parsed.isCoreSystem) coreIndices.push(index);
  }
  return { parsedMap, relationCountMap, hidden, coreIndices };
}

// projectToggles preserves the original order even when a row is disabled.
export function findMultiCoreEntries(entries: readonly WorldbookManagerEntrySummary[], coreIndices: readonly number[]) {
  const enabled: WorldbookManagerEntrySummary[] = [];
  for (const index of coreIndices) {
    const entry = entries[index]!;
    if (entry.enabled) enabled.push(entry);
  }
  return enabled.length >= 2 ? enabled : [];
}

export function filterWorldbookEntries(
  entries: readonly WorldbookManagerEntrySummary[],
  filters: WorldbookFilterState,
  parsedMap?: ReadonlyMap<string, ParsedWorldbookEntryName>,
): WorldbookManagerEntrySummary[] {
  const query = filters.search.trim().toLowerCase();
  const out: WorldbookManagerEntrySummary[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const parsed =
      parsedMap?.get(worldbookEntryKey(entry.bookName, entry.uid)) ??
      parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
    if (!filters.showInternalAndControl && (entry.isInternal || parsed.isControlEntry)) {
      continue;
    }
    if (filters.origin !== "all" && parsed.originKind !== filters.origin) {
      continue;
    }
    if (filters.projectId && entry.workshopProjectId !== filters.projectId) {
      continue;
    }
    if (filters.status === "enabled" && !entry.enabled) continue;
    if (filters.status === "disabled" && entry.enabled) continue;
    if (filters.status === "constant" && entry.strategyType !== "constant") continue;
    if (filters.status === "selective" && entry.strategyType !== "selective") continue;

    if (query) {
      const matchedName = entry.name.toLowerCase().includes(query);
      const matchedBook = entry.bookName.toLowerCase().includes(query);
      const matchedKeys =
        entry.keys.some((key) => key.toLowerCase().includes(query)) ||
        entry.secondaryKeys.some((key) => key.toLowerCase().includes(query));
      if (!matchedName && !matchedBook && !matchedKeys) continue;
    }

    out.push(entry);
  }

  return out;
}

export function collectAllTreeNodeIds(roots: readonly WorldbookTreeNode[], maxDepth?: number): string[] {
  const ids: string[] = [];
  const walk = (nodes: readonly WorldbookTreeNode[]) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]!;
      if (maxDepth === undefined || node.depth <= maxDepth) {
        ids.push(node.id);
      }
      if (node.children.length > 0 && (maxDepth === undefined || node.depth < maxDepth)) {
        walk(node.children);
      }
    }
  };
  walk(roots);
  return ids;
}

export function findNewlyBrokenIndentWarnings(
  baseEntries: readonly WorldbookManagerEntrySummary[],
  afterWarnings: readonly IndentAttachWarning[],
): IndentAttachWarning[] {
  if (!afterWarnings.length) return [];
  const key = (w: IndentAttachWarning) => `${w.bookName}\0${w.childUid}\0${w.parentUid}`;
  const before = new Set(findIndentAttachWarnings(baseEntries).map(key));
  return afterWarnings.filter((warning) => !before.has(key(warning)));
}

export function filterRegexSummaries(
  regexes: readonly RegexManagerSummary[],
  filters: RegexFilterState,
): RegexManagerSummary[] {
  const query = filters.search.trim().toLowerCase();
  return regexes.filter((item) => {
    if (filters.status === "enabled" && !item.enabled) return false;
    if (filters.status === "disabled" && item.enabled) return false;
    if (filters.workshopOnly && !item.workshopProjectId && !hasWorkshopRegexPrefix(item.scriptName)) return false;
    if (query) {
      const nameHit = item.scriptName.toLowerCase().includes(query);
      const patternHit = item.findRegex.toLowerCase().includes(query);
      if (!nameHit && !patternHit) return false;
    }
    return true;
  });
}

export interface LinkedToggleSuggestion {
  key: string;
  bookName: string;
  uid: number;
  name: string;
  enabled: boolean;
  label: string;
}

/**
 * Build interactive linked toggle suggestions for the pre-save impact dialog.
 * Handles both forward conflicts (newly enabled entry conflicts with existing entry)
 * and reverse conflicts (existing enabled entry declared conflict with newly enabled entry)
 * so we always suggest disabling the existing conflicting entry rather than the one just turned on.
 */
export function buildWorldbookLinkedSuggestions(
  impact: WorldbookToggleImpact,
  brokenIndents: readonly IndentAttachWarning[],
  targets: ReadonlyMap<string, WorldbookManagerEntrySummary>,
  pending: Edits,
): LinkedToggleSuggestion[] {
  const seen = new Set<string>();
  const suggestions: LinkedToggleSuggestion[] = [];
  const add = (bookName: string, uid: number, name: string, targetEnabled: boolean, label: string) => {
    const key = worldbookEntryKey(bookName, uid);
    const entry = targets.get(key);
    if (!entry || seen.has(key) || (pending.get(key) ?? entry.enabled) === targetEnabled) return;
    seen.add(key);
    suggestions.push({ key, bookName, uid, name, enabled: targetEnabled, label });
  };

  for (let i = 0; i < impact.notices.length; i += 1) {
    const notice = impact.notices[i]!;
    if (!notice.targetEntry) continue;
    if (notice.kind === "conflict" || notice.kind === "override") {
      const sourceKey = worldbookEntryKey(notice.sourceEntry.bookName, notice.sourceEntry.uid);
      const targetKey = worldbookEntryKey(notice.targetEntry.bookName, notice.targetEntry.uid);
      const targetNewlyEnabled = pending.get(targetKey) === true;
      const sourceNewlyEnabled = pending.get(sourceKey) === true;
      const entryToDisable = targetNewlyEnabled && !sourceNewlyEnabled ? notice.sourceEntry : notice.targetEntry;
      add(
        entryToDisable.bookName,
        entryToDisable.uid,
        entryToDisable.name,
        false,
        `顺带关闭${notice.kind === "override" ? "被替代" : "冲突"}条目：${entryToDisable.name}`,
      );
    } else if (notice.kind === "missing_dependency") {
      add(
        notice.targetEntry.bookName,
        notice.targetEntry.uid,
        notice.targetEntry.name,
        true,
        `顺带开启前置依赖条目：${notice.targetEntry.name}`,
      );
    } else if (notice.kind === "broken_dependent") {
      add(
        notice.sourceEntry.bookName,
        notice.sourceEntry.uid,
        notice.sourceEntry.name,
        false,
        `顺带关闭依赖此项的条目：${notice.sourceEntry.name}`,
      );
    }
  }

  for (let i = 0; i < brokenIndents.length; i += 1) {
    const warn = brokenIndents[i]!;
    add(warn.bookName, warn.childUid, warn.childName, false, `顺带关闭挂靠子条目：${warn.childName}`);
  }

  return suggestions;
}

export function mergeWorldbookLinkedSuggestions(
  targets: ReadonlyMap<string, WorldbookManagerEntrySummary>,
  pending: Edits,
  suggestions: readonly LinkedToggleSuggestion[],
  checkedSuggestionKeys: ReadonlySet<string>,
): Edits {
  if (!checkedSuggestionKeys.size) return pending;
  return reconcilePendingToggle(
    targets,
    pending,
    suggestions.filter((item) => checkedSuggestionKeys.has(item.key)),
  );
}

// A book may be replaced between a partial save and its automatic reread.
// The entry number alone cannot authorize retrying an edit on a new item.
export function reconcilePendingAfterSnapshotRefresh(
  originalEntries: readonly Row[],
  refreshedEntries: readonly Row[],
  remainingPending: ReadonlyMap<string, boolean>,
) {
  const pending = new Map<string, boolean>();
  if (!remainingPending.size) return { pending, unverified: 0 };
  const identity = (row: Row) => ("uid" in row ? worldbookEntryIdentity(row) : row.scriptName);
  const original = uniqueToggleTargets(originalEntries);
  const refreshed = uniqueToggleTargets(refreshedEntries);
  let unverified = 0;
  for (const [key, enabled] of remainingPending) {
    const before = original.get(key);
    const after = refreshed.get(key);
    if (!before || !after || identity(before) !== identity(after)) {
      unverified++;
      continue;
    }
    if (after.enabled !== enabled) pending.set(key, enabled);
  }
  return { pending, unverified };
}

// Only annotate errors the host generated for this exact request.
export function formatEntryReadError(message: string, bookName: string, uid: number) {
  const book = `世界书「${bookName}」`;
  if (message !== `${book}不存在` && message !== `${book}中未找到条目（UID ${uid}）`) return message;
  return `世界书「${displayWorldbookName(bookName)}」${message.slice(book.length)}`;
}

export function toggleSaveFeedback(
  result: WorldbookToggleResult | RegexToggleResult,
  refreshError?: UserFacingError,
  bookLabels?: NameLabels,
) {
  const regex = "character" in result;
  const confirmed = result.updated.length;
  const skipped = result.skipped.length;
  const clean = (reason: string) => reason.trim().replace(/[。.!?！？]+$/u, "");
  const summary: string[] = [];
  if (confirmed) summary.push(`已确认 ${confirmed} 项${regex ? "角色正则" : "世界书条目"}的启用状态`);
  if (!regex && bookLabels && result.booksSaved.length > 0) {
    summary.push("已保存世界书「" + result.booksSaved.map(bookLabels.display).join("」、「") + "」");
  }
  if (!regex && bookLabels && result.skipped.length) {
    const names = [...new Set(result.skipped.map((item) => item.bookName).filter(bookLabels.ambiguous))];
    if (names.length) summary.push("同名书中有跳过项：「" + names.map(bookLabels.display).join("」、「") + "」");
  }
  if (skipped) {
    const reasons = [...new Set(result.skipped.map((item) => clean(item.reason)).filter(Boolean))].join("、");
    const brief = reasons.length > 60 ? `${reasons.slice(0, 59)}…` : reasons;
    summary.push(`跳过 ${skipped} 项${brief ? `（${brief}）` : ""}`);
  }

  const problems: string[] = [];
  if (result.failures.length) {
    // A worldbook failure can cover several entries, so report its reason without guessing an item count.
    const failures = result.failures.map((failure) => {
      if (!("bookName" in failure)) return clean(failure.reason);
      const label = bookLabels?.display(failure.bookName) ?? failure.bookName;
      if (failure.reason === `无法读取世界书「${failure.bookName}」的原生数据`)
        return `无法读取世界书「${label}」的原生数据`;
      return `「${label}」${clean(failure.reason)}`;
    });
    const reasons = [...new Set(failures.filter(Boolean))].join("，");
    problems.push(`未能确认${confirmed ? "部分改动" : "本次改动"}的保存结果${reasons ? `，${reasons}` : ""}。`);
  } else if (!confirmed && !skipped) {
    problems.push("未能确认保存结果。");
  }
  if (refreshError) {
    const action = regex ? "点击「刷新正则列表」" : "展开「世界书范围」，点击「刷新所选世界书」";
    problems.push(`列表刷新失败，请${action}核对最新状态。`);
  }
  return {
    notice: summary.length ? `${summary.join("，")}。` : null,
    error: problems.length
      ? { ...refreshError, message: problems.join(""), detail: refreshError?.detail ?? refreshError?.message ?? null }
      : null,
  };
}

export type ToggleSnapshot = WorldbookManagerSnapshot | RegexManagerSnapshot;
export type ToggleReceipt = WorldbookToggleResult | RegexToggleResult;

// The host can confirm an already-correct item without saving its book.
// Never use a count of saved books or absence of failures as per-row evidence.
export function settleToggles<S extends ToggleSnapshot>(source: S, edits: Edits, result: ToggleReceipt) {
  if ("character" in result && (!("character" in source) || result.character !== source.character))
    throw new Error("保存结果来自另一张角色卡，请刷新核对。");
  const base = uniqueToggleTargets<Row>("entries" in source ? source.entries : source.characterRegexes);
  const nextPending = new Map(edits);
  const updated = new Map<string, boolean>();
  const seen = new Set<string>();
  for (const failure of result.failures) {
    if ("bookName" in failure) {
      if (failure.uid !== undefined) seen.add(worldbookEntryKey(failure.bookName, failure.uid));
    } else if (failure.id !== undefined) seen.add(failure.id);
  }
  let invalid = false;
  for (const item of [...result.updated, ...result.skipped]) {
    const key = toggleKey(item);
    const row = base.get(key);
    const target = edits.get(key);
    const name = "expectedName" in item ? item.expectedName : "name" in item ? item.name : item.scriptName;
    if (
      !row ||
      target === undefined ||
      seen.has(key) ||
      ("name" in row ? row.name : row.scriptName) !== name ||
      ("enabled" in item && item.enabled !== target)
    ) {
      invalid = true;
      updated.delete(key);
      if (target !== undefined) nextPending.set(key, target);
    } else {
      if ("enabled" in item) updated.set(key, target);
      nextPending.delete(key);
    }
    seen.add(key);
  }
  function applyConfirmed<T extends Row>(row: T) {
    const enabled = updated.get(toggleKey(row));
    return enabled === undefined || enabled === row.enabled ? row : { ...row, enabled };
  }
  const nextSnapshot = !updated.size
    ? source
    : "entries" in source
      ? { ...source, entries: source.entries.map(applyConfirmed) }
      : { ...source, characterRegexes: source.characterRegexes.map(applyConfirmed) };
  return { nextSnapshot, nextPending, invalid: invalid || (!result.failures.length && nextPending.size > 0) };
}

/**
 * Detect heuristic rule/tag overlaps among active character & global regexes
 * by reusing `@workshop/domain`'s `detectConflicts`.
 */
export function detectActiveRegexConflicts(
  characterRegexes: readonly RegexManagerSummary[],
  globalRegexes: readonly RegexManagerSummary[],
): RegexHeuristicPair[] {
  const activeChar = characterRegexes.filter((item) => item.enabled);
  const activeGlobal = globalRegexes.filter((item) => item.enabled);
  if (activeChar.length === 0) return [];

  const seenPairs = new Set<string>();
  const pairs: RegexHeuristicPair[] = [];

  for (let i = 0; i < activeChar.length; i += 1) {
    const current = activeChar[i]!;
    const otherChar = activeChar.filter((candidate) => candidate.id !== current.id);
    const result = detectConflicts({
      incomingRegexes: [
        {
          id: current.id,
          scriptName: current.scriptName,
          findRegex: current.findRegex,
          source: current.source,
          destination: current.destination,
          enabled: true,
        },
      ],
      hostCharacterRegexes: otherChar,
      hostGlobalRegexes: activeGlobal,
    });

    for (let j = 0; j < result.items.length; j += 1) {
      const hit: ConflictMatchItem = result.items[j]!;
      if (hit.targetKind !== "regex" || !hit.regexId) continue;
      const a = `character_regex:${current.id}`;
      const b = `${hit.scope}:${hit.regexId}`;
      const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      pairs.push({
        id: pairKey,
        sourceName: current.scriptName,
        targetName: hit.regexName ?? hit.regexId,
        targetScope: hit.scope === "global_regex" ? "global_regex" : "character_regex",
        reason: hit.reason,
      });
    }
  }

  return pairs;
}
