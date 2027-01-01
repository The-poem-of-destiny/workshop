import type {
  RegexManagerSnapshot,
  RegexManagerSummary,
  RegexToggleChange,
  RegexToggleResult,
  WorldbookManagerBindingRole,
  WorldbookManagerEntrySummary,
  WorldbookManagerSnapshot,
  WorldbookToggleChange,
  WorldbookToggleResult,
} from "@workshop/contracts";
import {
  hasWorkshopRegexPrefix,
  resolveEffectiveWorldbookRoles,
  resolveWorldbookEntryTokenRanges,
} from "@workshop/domain";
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
  type WorldbookTogglePendingChange,
  type WorldbookTreeEntryInput,
  type WorldbookTreeNode,
  type WorldbookTreeStats,
  type WorldbookTreeTokenRange,
} from "@workshop/domain/worldbook-tree";
import type { UserFacingError } from "../../api";
import { formatEntryTokenRanges, formatTokenRange } from "../../lib/token-format";
import type { InstalledItem } from "../installed/installedStats";
import type { HostWorldbooks } from "../installed/scanScope";

export type WorldbookOriginFilter = "all" | WorldbookEntryOriginKind;
export type WorldbookStatusFilter = "all" | "enabled" | "disabled" | "constant" | "selective";

export interface WorldbookFilterState {
  search: string;
  origin: WorldbookOriginFilter;
  status: WorldbookStatusFilter;
  projectId: string | null;
  showInternalAndControl: boolean;
}

export interface RegexFilterState {
  search: string;
  status: "all" | "enabled" | "disabled";
  workshopOnly: boolean;
  projectId: string | null;
}

export interface RegexHeuristicPair {
  id: string;
  sourceName: string;
  targetName: string;
  targetScope: "character_regex" | "global_regex";
  reason: string;
}

export const BINDING_ROLE_LABELS: Record<WorldbookManagerBindingRole, string> = {
  primary: "主世界书",
  additional: "附加世界书",
  chat: "聊天世界书",
  global: "全局世界书",
  available: "未绑定",
};

export const ORIGIN_LABELS: Record<WorldbookEntryOriginKind, string> = {
  base: "本体",
  builtin_dlc: "内置DLC",
  workshop: "工坊模组",
  custom: "未分组",
};

export function worldbookEntryKey(bookName: string, uid: number): string {
  return `${bookName}\0${uid}`;
}

export function resolveAvailableWorldbooks(worldbooks: HostWorldbooks | null | undefined): string[] {
  const set = new Set<string>();
  const add = (name: string | null | undefined) => {
    if (typeof name === "string" && name.trim().length > 0) set.add(name);
  };
  for (const name of worldbooks?.available ?? []) add(name);
  for (const name of resolveEffectiveWorldbookRoles(worldbooks).keys()) add(name);
  return Array.from(set).sort();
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

type EntryOverrides = Pick<WorldbookTreeEntryInput, "tokenOverride" | "aiTokenOverride">;
export type WorldbookTokenEntry = WorldbookManagerEntrySummary & EntryOverrides;

function tokenIdentity(entry: WorldbookManagerEntrySummary) {
  return JSON.stringify([entry.bookName, entry.workshopProjectId, entry.workshopVersionId, entry.workshopEntryKey]);
}

// The scan and the manager snapshot can come from different points in time.
// A moved, edited or ambiguous copy must not inherit another entry's annotation.
export function matchWorldbookTokenEstimates(
  entries: readonly WorldbookManagerEntrySummary[],
  items: readonly InstalledItem[],
): WorldbookTokenEntry[] {
  const candidates = new Map<string, WorldbookManagerEntrySummary | null>();
  for (const entry of entries) {
    if (!entry.workshopEntryKey) continue;
    const key = tokenIdentity(entry);
    candidates.set(key, candidates.has(key) ? null : entry);
  }
  const overrides = new Map<WorldbookManagerEntrySummary, EntryOverrides>();
  for (const { instance, authorTokenEstimate, aiTokenEstimate } of items) {
    if (!instance.location.worldbook || !instance.version || instance.version === "unknown") continue;
    for (const { entryKey, contentHash, contentMatches } of instance.tokenEntries ?? []) {
      const key = JSON.stringify([instance.location.worldbook, instance.projectId, instance.version, entryKey]);
      const entry = candidates.get(key);
      if (!entry) continue;
      const matches = !overrides.has(entry) && contentMatches && contentHash && entry.contentHash === contentHash;
      overrides.set(entry, {
        tokenOverride: matches ? authorTokenEstimate?.entries?.[entryKey] : undefined,
        aiTokenOverride: matches ? aiTokenEstimate?.entries?.[entryKey] : undefined,
      });
    }
  }
  return entries.map((entry) => {
    const match = overrides.get(entry);
    return { ...entry, tokenOverride: match?.tokenOverride, aiTokenOverride: match?.aiTokenOverride };
  });
}

export function formatWorldbookEntryTokens(summary: WorldbookTokenEntry, detail?: WorldbookManagerEntrySummary | null) {
  const item = detail ?? summary;
  const matches =
    !detail || (detail.contentHash === summary.contentHash && tokenIdentity(detail) === tokenIdentity(summary));
  const tokens = resolveWorldbookEntryTokenRanges(
    item.tokenEstimate,
    matches ? summary.tokenOverride : undefined,
    item.isPureDynamic,
    matches ? summary.aiTokenOverride : undefined,
  );
  return formatEntryTokenRanges(tokens, summary.enabled);
}

export function formatWorldbookTokenRange(range: WorldbookTreeTokenRange) {
  return formatTokenRange(range, range.dynamic);
}

export function formatWorldbookTokenTotals(stats: WorldbookTreeStats) {
  const sources = [
    stats.annotatedEntries && `作者标注 ${stats.annotatedEntries} 条`,
    stats.aiEntries && `AI 估算 ${stats.aiEntries} 条`,
  ]
    .filter(Boolean)
    .join(" · ");
  return `常态 ${formatWorldbookTokenRange(stats.normalTokens)} · 全开最高 ${formatWorldbookTokenRange(stats.peakTokens)} · ${sources || "系统估算"}`;
}

export function applyPendingWorldbookToggles(
  entries: readonly WorldbookTokenEntry[],
  pending: ReadonlyMap<string, boolean>,
): WorldbookTokenEntry[] {
  if (pending.size === 0) return entries.slice();
  return entries.map((entry) => {
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    if (!pending.has(key)) return entry;
    const nextEnabled = pending.get(key)!;
    return nextEnabled === entry.enabled ? entry : { ...entry, enabled: nextEnabled };
  });
}

export function buildWorldbookPendingChanges(
  entries: readonly WorldbookManagerEntrySummary[],
  pending: ReadonlyMap<string, boolean>,
): WorldbookTogglePendingChange[] {
  const result: WorldbookTogglePendingChange[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    if (!pending.has(key)) continue;
    const nextEnabled = pending.get(key)!;
    if (nextEnabled === entry.enabled) continue;
    result.push({ bookName: entry.bookName, uid: entry.uid, enabled: nextEnabled });
  }
  return result;
}

export function buildWorldbookTogglePayload(
  entries: readonly WorldbookManagerEntrySummary[],
  pending: ReadonlyMap<string, boolean>,
): WorldbookToggleChange[] {
  const result: WorldbookToggleChange[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    if (!pending.has(key)) continue;
    const nextEnabled = pending.get(key)!;
    if (nextEnabled === entry.enabled) continue;
    result.push({
      bookName: entry.bookName,
      uid: entry.uid,
      expectedName: entry.name,
      enabled: nextEnabled,
    });
  }
  return result;
}

export function reconcilePendingToggle(
  baseEntries: readonly WorldbookManagerEntrySummary[],
  currentPending: ReadonlyMap<string, boolean>,
  updates: ReadonlyArray<{ bookName: string; uid: number; enabled: boolean }>,
): Map<string, boolean> {
  const baseMap = new Map<string, boolean>();
  for (let i = 0; i < baseEntries.length; i += 1) {
    const entry = baseEntries[i]!;
    baseMap.set(worldbookEntryKey(entry.bookName, entry.uid), entry.enabled);
  }
  const next = new Map(currentPending);
  for (let i = 0; i < updates.length; i += 1) {
    const update = updates[i]!;
    const key = worldbookEntryKey(update.bookName, update.uid);
    const baseEnabled = baseMap.get(key);
    if (baseEnabled === undefined) continue;
    if (update.enabled === baseEnabled) {
      next.delete(key);
    } else {
      next.set(key, update.enabled);
    }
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

export function buildParsedWorldbookEntryMap(
  entries: readonly WorldbookManagerEntrySummary[],
): Map<string, ParsedWorldbookEntryName> {
  const map = new Map<string, ParsedWorldbookEntryName>();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    map.set(
      worldbookEntryKey(entry.bookName, entry.uid),
      parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId }),
    );
  }
  return map;
}

export function buildWorldbookRelationCountMap(entries: readonly WorldbookManagerEntrySummary[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const relations = resolveEffectiveRelations(entry.name, entry.destinedMeta);
    const count = relations.conflicts.length + relations.dependencies.length;
    if (count > 0) {
      map.set(worldbookEntryKey(entry.bookName, entry.uid), count);
    }
  }
  return map;
}

export function countHiddenWorldbookEntries(
  entries: readonly WorldbookManagerEntrySummary[],
  parsedMap: ReadonlyMap<string, ParsedWorldbookEntryName>,
): { internal: number; control: number } {
  let internal = 0;
  let control = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.isInternal) {
      internal += 1;
      continue;
    }
    const parsed =
      parsedMap.get(worldbookEntryKey(entry.bookName, entry.uid)) ??
      parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
    if (parsed.isControlEntry) {
      control += 1;
    }
  }
  return { internal, control };
}

export function findMultiCoreEntriesFromParsed(
  entries: readonly WorldbookManagerEntrySummary[],
  parsedMap: ReadonlyMap<string, ParsedWorldbookEntryName>,
): WorldbookManagerEntrySummary[] {
  const enabledCores: WorldbookManagerEntrySummary[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (!entry.enabled || entry.isInternal) continue;
    const parsed =
      parsedMap.get(worldbookEntryKey(entry.bookName, entry.uid)) ??
      parseWorldbookEntrySegments(entry.name, { workshopProjectId: entry.workshopProjectId });
    if (parsed.isCoreSystem) {
      enabledCores.push(entry);
    }
  }
  return enabledCores.length >= 2 ? enabledCores : [];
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

/**
 * Find indent-attached child entries whose parent is being newly disabled by pending changes.
 */
export function findNewlyBrokenIndentWarnings(
  baseEntries: readonly WorldbookManagerEntrySummary[],
  pending: ReadonlyMap<string, boolean>,
): IndentAttachWarning[] {
  if (pending.size === 0) return [];
  const beforeWarnings = findIndentAttachWarnings(baseEntries);
  const beforeKeys = new Set(beforeWarnings.map((w) => `${w.bookName}\0${w.childUid}\0${w.parentUid}`));
  const simulated = applyPendingWorldbookToggles(baseEntries, pending);
  const afterWarnings = findIndentAttachWarnings(simulated);
  return afterWarnings.filter((w) => {
    const key = `${w.bookName}\0${w.childUid}\0${w.parentUid}`;
    return !beforeKeys.has(key);
  });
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
    if (filters.projectId && item.workshopProjectId !== filters.projectId) return false;
    if (query) {
      const nameHit = item.scriptName.toLowerCase().includes(query);
      const patternHit = item.findRegex.toLowerCase().includes(query);
      if (!nameHit && !patternHit) return false;
    }
    return true;
  });
}

export function applyPendingRegexToggles(
  regexes: readonly RegexManagerSummary[],
  pending: ReadonlyMap<string, boolean>,
): RegexManagerSummary[] {
  if (pending.size === 0) return regexes.slice();
  return regexes.map((item) => {
    if (!pending.has(item.id)) return item;
    const nextEnabled = pending.get(item.id)!;
    return nextEnabled === item.enabled ? item : { ...item, enabled: nextEnabled };
  });
}

export function buildRegexTogglePayload(
  regexes: readonly RegexManagerSummary[],
  pending: ReadonlyMap<string, boolean>,
): RegexToggleChange[] {
  const changes: RegexToggleChange[] = [];
  for (let i = 0; i < regexes.length; i += 1) {
    const item = regexes[i]!;
    if (!pending.has(item.id)) continue;
    const nextEnabled = pending.get(item.id)!;
    if (nextEnabled === item.enabled) continue;
    changes.push({ id: item.id, expectedName: item.scriptName, enabled: nextEnabled });
  }
  return changes;
}

export function reconcilePendingRegexToggle(
  baseRegexes: readonly RegexManagerSummary[],
  currentPending: ReadonlyMap<string, boolean>,
  id: string,
  enabled: boolean,
): Map<string, boolean> {
  const base = baseRegexes.find((item) => item.id === id);
  const next = new Map(currentPending);
  if (!base) return next;
  if (base.enabled === enabled) next.delete(id);
  else next.set(id, enabled);
  return next;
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
  baseEntries: readonly WorldbookManagerEntrySummary[],
  pending: ReadonlyMap<string, boolean>,
): LinkedToggleSuggestion[] {
  const effectiveMap = new Map<string, boolean>();
  for (let i = 0; i < baseEntries.length; i += 1) {
    const entry = baseEntries[i]!;
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    effectiveMap.set(key, pending.has(key) ? pending.get(key)! : entry.enabled);
  }

  const seen = new Set<string>();
  const suggestions: LinkedToggleSuggestion[] = [];
  const add = (bookName: string, uid: number, name: string, targetEnabled: boolean, label: string) => {
    const key = worldbookEntryKey(bookName, uid);
    if (seen.has(key) || effectiveMap.get(key) === targetEnabled) return;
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
  baseEntries: readonly WorldbookManagerEntrySummary[],
  pending: ReadonlyMap<string, boolean>,
  suggestions: readonly LinkedToggleSuggestion[],
  checkedSuggestionKeys: ReadonlySet<string>,
): Map<string, boolean> {
  const extraUpdates = suggestions
    .filter((item) => checkedSuggestionKeys.has(item.key))
    .map((item) => ({ bookName: item.bookName, uid: item.uid, enabled: item.enabled }));
  return reconcilePendingToggle(baseEntries, pending, extraUpdates);
}

export function reconcilePendingAfterSnapshotRefresh(
  refreshedEntries: readonly WorldbookManagerEntrySummary[],
  remainingPending: ReadonlyMap<string, boolean>,
): Map<string, boolean> {
  if (remainingPending.size === 0) return new Map();
  const updates: Array<{ bookName: string; uid: number; enabled: boolean }> = [];
  for (const [key, enabled] of remainingPending.entries()) {
    const sep = key.indexOf("\0");
    if (sep <= 0) continue;
    const uid = Number(key.slice(sep + 1));
    if (!Number.isFinite(uid)) continue;
    updates.push({ bookName: key.slice(0, sep), uid, enabled });
  }
  return reconcilePendingToggle(refreshedEntries, new Map(), updates);
}

export function toggleSaveFeedback(result: WorldbookToggleResult | RegexToggleResult, refreshError?: UserFacingError) {
  const regex = "character" in result;
  const confirmed = result.updated.length;
  const skipped = result.skipped.length;
  const clean = (reason: string) => reason.trim().replace(/[。.!?！？]+$/u, "");
  const summary: string[] = [];
  if (confirmed) summary.push(`已确认 ${confirmed} 项${regex ? "角色正则" : "世界书条目"}的启用状态`);
  if (skipped) {
    const reasons = [...new Set(result.skipped.map((item) => clean(item.reason)).filter(Boolean))].join("、");
    const brief = reasons.length > 60 ? `${reasons.slice(0, 59)}…` : reasons;
    summary.push(`跳过 ${skipped} 项${brief ? `（${brief}）` : ""}`);
  }

  const problems: string[] = [];
  if (result.failures.length) {
    // A worldbook failure can cover several entries, so report its reason without guessing an item count.
    const failures = result.failures.map((f) => ("bookName" in f ? `「${f.bookName}」` : "") + clean(f.reason));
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

/**
 * Reconcile local worldbook snapshot and pending drafts immediately after `cw:wb-toggle` succeeds,
 * so a subsequent snapshot refresh failure never leaves already-saved items stuck in `pending`.
 */
export function applyWorldbookToggleResultToLocalState(
  snapshot: WorldbookManagerSnapshot | null,
  pending: ReadonlyMap<string, boolean>,
  result: Pick<WorldbookToggleResult, "updated" | "skipped">,
): {
  nextSnapshot: WorldbookManagerSnapshot | null;
  nextPending: Map<string, boolean>;
} {
  const updatedMap = new Map<string, boolean>();
  const nextPending = new Map(pending);
  for (let i = 0; i < result.updated.length; i += 1) {
    const item = result.updated[i]!;
    const key = worldbookEntryKey(item.bookName, item.uid);
    updatedMap.set(key, item.enabled);
    nextPending.delete(key);
  }
  for (let i = 0; i < result.skipped.length; i += 1) {
    const item = result.skipped[i]!;
    nextPending.delete(worldbookEntryKey(item.bookName, item.uid));
  }
  if (!snapshot || updatedMap.size === 0) {
    return { nextSnapshot: snapshot, nextPending };
  }
  const nextEntries = snapshot.entries.map((entry) => {
    const key = worldbookEntryKey(entry.bookName, entry.uid);
    if (!updatedMap.has(key)) return entry;
    const nextEnabled = updatedMap.get(key)!;
    return nextEnabled === entry.enabled ? entry : { ...entry, enabled: nextEnabled };
  });
  return { nextSnapshot: { ...snapshot, entries: nextEntries }, nextPending };
}

/**
 * Reconcile local regex snapshot and pending drafts immediately after `cw:regex-toggle` succeeds,
 * so a subsequent snapshot refresh failure never leaves already-saved items stuck in `pending`.
 */
export function applyRegexToggleResultToLocalState(
  snapshot: RegexManagerSnapshot | null,
  pending: ReadonlyMap<string, boolean>,
  result: Pick<RegexToggleResult, "updated" | "skipped">,
): {
  nextSnapshot: RegexManagerSnapshot | null;
  nextPending: Map<string, boolean>;
} {
  const updatedMap = new Map<string, boolean>();
  const nextPending = new Map(pending);
  for (let i = 0; i < result.updated.length; i += 1) {
    const item = result.updated[i]!;
    updatedMap.set(item.id, item.enabled);
    nextPending.delete(item.id);
  }
  for (let i = 0; i < result.skipped.length; i += 1) {
    nextPending.delete(result.skipped[i]!.id);
  }
  if (!snapshot || updatedMap.size === 0) {
    return { nextSnapshot: snapshot, nextPending };
  }
  const nextCharRegexes = snapshot.characterRegexes.map((item) => {
    if (!updatedMap.has(item.id)) return item;
    const nextEnabled = updatedMap.get(item.id)!;
    return nextEnabled === item.enabled ? item : { ...item, enabled: nextEnabled };
  });
  return { nextSnapshot: { ...snapshot, characterRegexes: nextCharRegexes }, nextPending };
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
