import type {
  InstallConflictCandidate,
  InstallConflictDeclaration,
  InstallConflictEntryKind,
  InstallConflictPlanItem,
  InstallConflictSelection,
  InstallConflictTargetRef,
  InstallIntent,
} from "@workshop/contracts/install";
import { resolveEffectiveWorldbookRoles } from "@workshop/domain";
import {
  conflictRegexMatchKeys,
  type DestinedMetaMatchMode,
  extractDestinedMeta,
  matchesRegexRelationTarget,
  matchesWorldbookRelationTarget,
  normalizeConflictEntryName,
  resolveSourcedRelations,
} from "@workshop/domain/destined-meta";
import { stripWorkshopEntryWrapper } from "@workshop/domain/worldbook-format";
import { parse as parseYaml } from "yaml";
import {
  buildRegexFingerprints,
  buildRowFingerprints,
  collectProtectedRegexIds,
  isProtectedWorkshopRegex,
  isProtectedWorkshopRow,
  parseExactUid,
  readRegexRowName,
  readWorldbookRowEnabled,
  readWorldbookRowName,
} from "./host-entry-primitives.js";
import { hasCharacterRegexFailure, manualRegexClaims } from "./install-discovery.js";
import { copy, type Discovery, type InstallHost, type Row, type Snapshot } from "./install-model.js";
import { worldbookEntries } from "./lib.js";

export type ConflictWorldbookSnapshotEntry = {
  entryKind: "worldbook";
  location: string;
  uid: number;
  entryName: string;
  fingerprint: string;
  disabledFingerprint: string;
};

export type ConflictRegexSnapshotEntry = {
  entryKind: "regex";
  location: string;
  regexId: string;
  entryName: string;
  fingerprint: string;
  disabledFingerprint: string;
};

export type ConflictSnapshotEntry = ConflictWorldbookSnapshotEntry | ConflictRegexSnapshotEntry;

export type ConflictPlanState = {
  character: string | null;
  plan: InstallConflictPlanItem[];
  candidates?: InstallConflictCandidate[];
  allowedTargets: Map<string, ConflictSnapshotEntry>;
  protectedRegexIds: Set<string>;
};

type ScannedOriginalWorldbookRow = {
  entryKind: "worldbook";
  location: string;
  uid: number;
  entryName: string;
  rawNames: string[];
  normalizedNames: Set<string>;
  enabled: boolean;
  fingerprint: string;
  disabledFingerprint: string;
};

type ScannedOriginalRegexRow = {
  entryKind: "regex";
  location: string;
  regexId: string;
  entryName: string;
  rawScriptName: string;
  normalizedNames: Set<string>;
  enabled: boolean;
  fingerprint: string;
  disabledFingerprint: string;
};

type ScannedOriginalRow = ScannedOriginalWorldbookRow | ScannedOriginalRegexRow;

type EntryRelationConflictRule = {
  source: "destined_meta" | "legacy_title";
  mode: "conflict" | "override";
  kind: InstallConflictEntryKind;
  target: string;
  match: DestinedMetaMatchMode;
  reason?: string;
};

export function conflictWorldbookTargetKey(location: string, uid: number): string {
  return `worldbook:${location}\0${uid}`;
}

export function conflictRegexTargetKey(location: string, regexId: string): string {
  return `regex:${location}\0${regexId}`;
}

export function conflictTargetKey(target: InstallConflictTargetRef | InstallConflictSelection): string {
  if (target.entryKind === "regex") return conflictRegexTargetKey(target.location, target.regexId);
  return conflictWorldbookTargetKey(target.location, target.uid);
}

function rowDisplayName(row: Row, uid: number): string {
  if (typeof row.name === "string" && row.name.trim()) return row.name.trim();
  const raw = readWorldbookRowName(row).trim();
  return raw || `未命名条目 #${uid}`;
}

function regexDisplayName(row: Row, regexId: string): string {
  const raw = readRegexRowName(row).trim();
  return raw || `未命名正则 (${regexId})`;
}

/** Check whether an incoming worldbook JSON payload declares any active entry-level regex conflict via `destined_meta`. */
export function hasIncomingWorldbookRegexConflict(worldbookJson: string | undefined): boolean {
  if (typeof worldbookJson !== "string" || !worldbookJson.includes("destined_meta")) return false;
  try {
    const parsed: unknown = JSON.parse(worldbookJson);
    for (const { entry } of worldbookEntries(parsed)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      if (!readWorldbookRowEnabled(record)) continue;
      const content = typeof record.content === "string" ? record.content : "";
      if (!content.includes("destined_meta")) continue;
      const { meta } = extractDestinedMeta(content, parseYaml);
      if (meta?.relations?.conflicts.some((item) => item.kind === "regex")) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function collectConflictWorldbookNames(
  host: InstallHost,
  targetWorldbook: string | null,
  createWorldbook: boolean | undefined,
): string[] {
  const available = new Set(host.names());
  // Conflict writes retain the existing character-bound + explicit target policy.
  const { primary, additional } = host.bindings();
  const ordered = [...resolveEffectiveWorldbookRoles({ primary, additional }, available).keys()];
  if (!createWorldbook && targetWorldbook && available.has(targetWorldbook) && !ordered.includes(targetWorldbook)) {
    ordered.push(targetWorldbook);
  }
  return ordered;
}

function declarationLabel(declaration: InstallConflictDeclaration): string {
  const { target } = declaration;
  if (target.kind === "original-entry") {
    return target.name?.trim() || target.key.trim() || "未命名原卡条目";
  }
  if (target.kind === "project") {
    return target.versionConstraint
      ? `站内作品 ${target.projectId}（${target.versionConstraint}）`
      : `站内作品 ${target.projectId}`;
  }
  return target.text.trim() || "外部冲突说明";
}

function declarationMatchKeys(declaration: InstallConflictDeclaration): Set<string> {
  const keys = new Set<string>();
  if (declaration.target.kind !== "original-entry") return keys;
  const isRegex = declaration.target.entryKind === "regex";
  for (const raw of [declaration.target.name, declaration.target.key]) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    if (isRegex) {
      for (const key of conflictRegexMatchKeys(trimmed)) keys.add(key);
    } else {
      const normalized = normalizeConflictEntryName(trimmed);
      if (normalized) keys.add(normalized);
    }
  }
  return keys;
}

function collectRequirementsConflictKeys(declarations: readonly InstallConflictDeclaration[]): {
  worldbookKeys: Set<string>;
  regexKeys: Set<string>;
} {
  const worldbookKeys = new Set<string>();
  const regexKeys = new Set<string>();
  for (const decl of declarations) {
    if (decl.target.kind !== "original-entry") continue;
    const isRegex = decl.target.entryKind === "regex";
    const targetSet = isRegex ? regexKeys : worldbookKeys;
    for (const key of declarationMatchKeys(decl)) targetSet.add(key);
    if (isRegex) {
      const rawKey = decl.target.key.trim();
      const rawName = decl.target.name?.trim();
      if (rawKey) targetSet.add(rawKey);
      if (rawName) targetSet.add(rawName);
    }
  }
  return { worldbookKeys, regexKeys };
}

function normalizeBracketTag(trimmed: string): string {
  return /^\[.*\]$/.test(trimmed) ? trimmed : `[${trimmed}]`;
}

function resolveEntryConflictDedupKey(
  conflict: { kind: InstallConflictEntryKind; target: string; match: DestinedMetaMatchMode },
  reqKeys: { worldbookKeys: ReadonlySet<string>; regexKeys: ReadonlySet<string> },
): string | null {
  const trimmed = conflict.target.trim();
  if (!trimmed) return null;
  if (conflict.kind === "worldbook") {
    if (conflict.match === "exact") {
      const normalized = normalizeConflictEntryName(trimmed);
      if (!normalized || reqKeys.worldbookKeys.has(normalized)) return null;
      return `worldbook\0exact\0${normalized}`;
    }
    const key = conflict.match === "tag" ? normalizeBracketTag(trimmed) : trimmed;
    return `worldbook\0${conflict.match}\0${key}`;
  }
  if (conflict.match === "id") {
    if (reqKeys.regexKeys.has(trimmed)) return null;
    return `regex\0id\0${trimmed}`;
  }
  if (conflict.match === "exact") {
    const keys = conflictRegexMatchKeys(trimmed);
    if (keys.some((key) => reqKeys.regexKeys.has(key))) return null;
    const normKey = keys[keys.length - 1] ?? trimmed.toLowerCase();
    return `regex\0exact\0${normKey}`;
  }
  const key = conflict.match === "tag" ? normalizeBracketTag(trimmed) : trimmed;
  return `regex\0${conflict.match}\0${key}`;
}

function mergeEntryRelationRule(
  existing: EntryRelationConflictRule | undefined,
  candidate: EntryRelationConflictRule,
): EntryRelationConflictRule {
  if (!existing) return candidate;
  const candidateWinsSource = candidate.source === "destined_meta" && existing.source !== "destined_meta";
  const sameSourceOverrideWins =
    candidate.source === existing.source && candidate.mode === "override" && existing.mode !== "override";
  if (candidateWinsSource || sameSourceOverrideWins) {
    return {
      ...candidate,
      ...(candidate.reason === undefined && existing.reason !== undefined ? { reason: existing.reason } : {}),
    };
  }
  if (existing.reason === undefined && candidate.reason !== undefined) {
    return { ...existing, reason: candidate.reason };
  }
  return existing;
}

function collectIncomingEntryConflicts(
  incomingWorldbook: readonly Row[] | undefined,
  requirementsDeclarations: readonly InstallConflictDeclaration[],
): EntryRelationConflictRule[] {
  if (!Array.isArray(incomingWorldbook) || incomingWorldbook.length === 0) return [];
  const reqKeys = collectRequirementsConflictKeys(requirementsDeclarations);
  const deduped = new Map<string, EntryRelationConflictRule>();

  for (const row of incomingWorldbook) {
    if (!readWorldbookRowEnabled(row)) continue;
    const content = typeof row.content === "string" ? row.content : "";
    const rawName = stripWorkshopEntryWrapper(readWorldbookRowName(row));
    const { meta } = extractDestinedMeta(content, parseYaml);
    const relations = resolveSourcedRelations(rawName, meta);

    for (const conflict of relations.conflicts) {
      const dedupKey = resolveEntryConflictDedupKey(conflict, reqKeys);
      if (!dedupKey) continue;
      const candidate: EntryRelationConflictRule = {
        source: conflict.source,
        mode: conflict.mode,
        kind: conflict.kind,
        target: conflict.target,
        match: conflict.match,
        ...(conflict.reason !== undefined ? { reason: conflict.reason } : {}),
      };
      deduped.set(dedupKey, mergeEntryRelationRule(deduped.get(dedupKey), candidate));
    }
  }

  return Array.from(deduped.values());
}

function toTargetRef(entry: ScannedOriginalRow): InstallConflictTargetRef {
  if (entry.entryKind === "regex") {
    return { entryKind: "regex", location: entry.location, regexId: entry.regexId, entryName: entry.entryName };
  }
  return { entryKind: "worldbook", location: entry.location, uid: entry.uid, entryName: entry.entryName };
}

function scanRowsInBook(name: string, rows: readonly Row[]): ScannedOriginalWorldbookRow[] {
  const uidCounts = new Map<number, number>();
  for (const row of rows) {
    const uid = parseExactUid(row.uid);
    if (uid !== null) {
      uidCounts.set(uid, (uidCounts.get(uid) ?? 0) + 1);
    }
  }
  const result: ScannedOriginalWorldbookRow[] = [];
  for (const row of rows) {
    const uid = parseExactUid(row.uid);
    if (uid === null) continue;
    if ((uidCounts.get(uid) ?? 0) !== 1) continue;
    if (isProtectedWorkshopRow(row)) continue;
    const rawNames: string[] = [];
    const normalizedNames = new Set<string>();
    for (const raw of [row.name, row.comment]) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (!rawNames.includes(trimmed)) rawNames.push(trimmed);
      const normalized = normalizeConflictEntryName(trimmed);
      if (normalized) normalizedNames.add(normalized);
    }
    const { fingerprint, disabledFingerprint, enabled } = buildRowFingerprints(row);
    result.push({
      entryKind: "worldbook",
      location: name,
      uid,
      entryName: rowDisplayName(row, uid),
      rawNames,
      normalizedNames,
      enabled,
      fingerprint,
      disabledFingerprint,
    });
  }
  return result;
}

function scanOriginalRegexRows(
  character: string | null,
  rows: readonly Row[],
  protectedRegexIds: ReadonlySet<string>,
): ScannedOriginalRegexRow[] {
  if (!character) return [];
  const idCounts = new Map<string, number>();
  for (const row of rows) {
    if (typeof row.id === "string" && row.id.trim().length > 0) {
      idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1);
    }
  }
  const result: ScannedOriginalRegexRow[] = [];
  for (const row of rows) {
    if (typeof row.id !== "string" || row.id.trim().length === 0) continue;
    if ((idCounts.get(row.id) ?? 0) !== 1) continue;
    if (isProtectedWorkshopRegex(row, protectedRegexIds)) continue;
    const rawScriptName = readRegexRowName(row).trim();
    const normalizedNames = new Set<string>();
    if (rawScriptName) {
      for (const key of conflictRegexMatchKeys(rawScriptName)) normalizedNames.add(key);
    }
    const { fingerprint, disabledFingerprint, enabled } = buildRegexFingerprints(row);
    result.push({
      entryKind: "regex",
      location: character,
      regexId: row.id,
      entryName: regexDisplayName(row, row.id),
      rawScriptName,
      normalizedNames,
      enabled,
      fingerprint,
      disabledFingerprint,
    });
  }
  return result;
}

async function scanConflictWorldbooks(
  host: InstallHost,
  snapshot: Snapshot,
  bookNames: readonly string[],
): Promise<{ scannedRows: ScannedOriginalWorldbookRow[]; failedBooks: Map<string, string> }> {
  const scannedRows: ScannedOriginalWorldbookRow[] = [];
  const failedBooks = new Map<string, string>();
  for (const name of bookNames) {
    let rows = snapshot.books.get(name);
    if (!rows) {
      if (snapshot.failures.some((failure) => failure.location === name)) {
        failedBooks.set(name, "世界书读取失败");
        continue;
      }
      try {
        rows = copy(await host.book(name));
      } catch (error) {
        failedBooks.set(name, error instanceof Error ? error.message : String(error));
        continue;
      }
    }
    scannedRows.push(...scanRowsInBook(name, rows));
  }
  return { scannedRows, failedBooks };
}

function appendMatchedPlanItems(
  plan: InstallConflictPlanItem[],
  params: {
    mode: "conflict" | "override";
    entryKind: InstallConflictEntryKind;
    label: string;
    matched: readonly ScannedOriginalRow[];
    allowMultipleWillDisable: boolean;
    registerAllowed: (entry: ScannedOriginalRow) => void;
    plannedWillDisableByTarget: Map<string, number>;
  },
): void {
  const pushWillDisable = (targetRow: ScannedOriginalRow) => {
    const ref = toTargetRef(targetRow);
    const targetKey = conflictTargetKey(ref);
    const existingIndex = params.plannedWillDisableByTarget.get(targetKey);
    if (existingIndex !== undefined) {
      if (params.mode === "override") {
        const existing = plan[existingIndex];
        if (existing) existing.mode = "override";
      }
      return;
    }
    params.registerAllowed(targetRow);
    params.plannedWillDisableByTarget.set(targetKey, plan.length);
    plan.push({
      ruleIndex: plan.length,
      mode: params.mode,
      targetKind: "original-entry",
      entryKind: params.entryKind,
      label: params.label,
      status: "will_disable",
      matches: [ref],
    });
  };

  const enabledMatches = params.matched.filter((row) => row.enabled);
  if (enabledMatches.length === 0) {
    plan.push({
      ruleIndex: plan.length,
      mode: params.mode,
      targetKind: "original-entry",
      entryKind: params.entryKind,
      label: params.label,
      status: "already_disabled",
      matches: params.matched.map(toTargetRef),
    });
    return;
  }
  if (enabledMatches.length === 1) {
    pushWillDisable(enabledMatches[0]!);
    return;
  }
  if (params.allowMultipleWillDisable) {
    for (const targetRow of enabledMatches) {
      pushWillDisable(targetRow);
    }
    return;
  }
  for (const row of enabledMatches) params.registerAllowed(row);
  plan.push({
    ruleIndex: plan.length,
    mode: params.mode,
    targetKind: "original-entry",
    entryKind: params.entryKind,
    label: params.label,
    status: "unmatched",
    matches: enabledMatches.map(toTargetRef),
    reason:
      params.entryKind === "regex"
        ? "发现多条同名原卡正则，为避免误关未默认选中，请在下方核对并手动勾选要关闭的正则。"
        : "发现多条同名原卡条目，为避免误关未默认选中，请在下方核对并手动勾选要关闭的条目。",
  });
}

type ConflictScanContext = {
  character: string | null;
  bookCount: number;
  hasFailedBooks: boolean;
  hasRegexFailure: boolean;
  scannedWorldbookRows: readonly ScannedOriginalWorldbookRow[];
  scannedRegexRows: readonly ScannedOriginalRegexRow[];
  registerAllowed: (entry: ScannedOriginalRow) => void;
  plannedWillDisableByTarget: Map<string, number>;
};

function appendRequirementConflictDeclaration(
  plan: InstallConflictPlanItem[],
  declaration: InstallConflictDeclaration,
  context: ConflictScanContext,
): void {
  const label = declarationLabel(declaration);
  const { target, mode } = declaration;
  if (target.kind === "external") {
    plan.push({
      ruleIndex: plan.length,
      mode,
      targetKind: "external",
      label,
      status: "unsupported",
      reason: "外部说明无法自动关闭，请按作者提示手动核对。",
    });
    return;
  }
  if (target.kind === "project") {
    plan.push({
      ruleIndex: plan.length,
      mode,
      targetKind: "project",
      label,
      status: "unsupported",
      reason: "暂不支持自动关闭其他站内作品，请按需手动停用或卸载。",
    });
    return;
  }

  const entryKind: InstallConflictEntryKind = target.entryKind === "regex" ? "regex" : "worldbook";
  const matchKeys = declarationMatchKeys(declaration);
  if (matchKeys.size === 0) {
    plan.push({
      ruleIndex: plan.length,
      mode,
      targetKind: "original-entry",
      entryKind,
      label,
      status: "unmatched",
      reason:
        entryKind === "regex"
          ? "声明未提供有效正则名称，请手动核对或勾选疑似正则。"
          : "声明未提供有效条目名称，请手动核对或勾选疑似条目。",
    });
    return;
  }

  if (entryKind === "regex") {
    if (!context.character || context.hasRegexFailure) {
      plan.push({
        ruleIndex: plan.length,
        mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: !context.character
          ? "未检测到当前角色卡，无法定位原卡正则，请安装后手动检查。"
          : "无法核对当前角色卡正则或旧版归属，请安装后手动检查。",
      });
      return;
    }
    const matched = context.scannedRegexRows.filter((row) =>
      [...matchKeys].some((key) => row.normalizedNames.has(key)),
    );
    if (matched.length === 0) {
      plan.push({
        ruleIndex: plan.length,
        mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: "在当前角色卡正则中未找到同名脚本，可展开搜索勾选疑似正则或安装后手动关闭。",
      });
      return;
    }
    appendMatchedPlanItems(plan, {
      mode,
      entryKind: "regex",
      label,
      matched,
      allowMultipleWillDisable: false,
      registerAllowed: context.registerAllowed,
      plannedWillDisableByTarget: context.plannedWillDisableByTarget,
    });
    return;
  }

  if (context.bookCount === 0) {
    plan.push({
      ruleIndex: plan.length,
      mode,
      targetKind: "original-entry",
      entryKind: "worldbook",
      label,
      status: "unmatched",
      reason: context.character
        ? "当前角色卡未绑定可检查的世界书，请安装后手动检查并关闭对应条目。"
        : "未检测到当前角色卡，无法定位原卡世界书，请安装后手动检查。",
    });
    return;
  }
  const matched = context.scannedWorldbookRows.filter((row) =>
    [...matchKeys].some((key) => row.normalizedNames.has(key)),
  );
  if (matched.length === 0) {
    plan.push({
      ruleIndex: plan.length,
      mode,
      targetKind: "original-entry",
      entryKind: "worldbook",
      label,
      status: "unmatched",
      reason: context.hasFailedBooks
        ? "部分原卡世界书读取失败，且其余书中未找到同名条目；可展开勾选疑似条目或安装后手动关闭。"
        : "在当前角色卡绑定世界书中未找到同名条目，可展开搜索勾选疑似条目或安装后手动关闭。",
    });
    return;
  }
  appendMatchedPlanItems(plan, {
    mode,
    entryKind: "worldbook",
    label,
    matched,
    allowMultipleWillDisable: false,
    registerAllowed: context.registerAllowed,
    plannedWillDisableByTarget: context.plannedWillDisableByTarget,
  });
}

function withRuleReason(ruleReason: string | undefined, guidance: string): string {
  return ruleReason ? `${ruleReason}（${guidance}）` : guidance;
}

function appendEntryRelationConflict(
  plan: InstallConflictPlanItem[],
  rule: EntryRelationConflictRule,
  context: ConflictScanContext,
): void {
  const label = rule.target.trim() || "未命名冲突目标";
  const allowMultipleWillDisable = rule.match === "prefix" || rule.match === "tag";

  if (rule.kind === "regex") {
    if (!context.character || context.hasRegexFailure) {
      plan.push({
        ruleIndex: plan.length,
        mode: rule.mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: withRuleReason(
          rule.reason,
          !context.character
            ? "未检测到当前角色卡，无法定位原卡正则，请安装后手动检查。"
            : "无法核对当前角色卡正则或旧版归属，请安装后手动检查。",
        ),
      });
      return;
    }
    const matched = context.scannedRegexRows.filter((row) =>
      matchesRegexRelationTarget({ id: row.regexId, scriptName: row.rawScriptName }, rule.target, rule.match),
    );
    if (matched.length === 0) {
      plan.push({
        ruleIndex: plan.length,
        mode: rule.mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: withRuleReason(
          rule.reason,
          "在当前角色卡正则中未找到匹配脚本，可展开搜索勾选疑似正则或安装后手动关闭。",
        ),
      });
      return;
    }
    appendMatchedPlanItems(plan, {
      mode: rule.mode,
      entryKind: "regex",
      label,
      matched,
      allowMultipleWillDisable,
      registerAllowed: context.registerAllowed,
      plannedWillDisableByTarget: context.plannedWillDisableByTarget,
    });
    return;
  }

  if (context.bookCount === 0) {
    plan.push({
      ruleIndex: plan.length,
      mode: rule.mode,
      targetKind: "original-entry",
      entryKind: "worldbook",
      label,
      status: "unmatched",
      reason: withRuleReason(
        rule.reason,
        context.character
          ? "当前角色卡未绑定可检查的世界书，请安装后手动检查并关闭对应条目。"
          : "未检测到当前角色卡，无法定位原卡世界书，请安装后手动检查。",
      ),
    });
    return;
  }
  const matched = context.scannedWorldbookRows.filter((row) =>
    row.rawNames.some((rawName) => matchesWorldbookRelationTarget(rawName, rule.target, rule.match)),
  );
  if (matched.length === 0) {
    plan.push({
      ruleIndex: plan.length,
      mode: rule.mode,
      targetKind: "original-entry",
      entryKind: "worldbook",
      label,
      status: "unmatched",
      reason: withRuleReason(
        rule.reason,
        context.hasFailedBooks
          ? "部分原卡世界书读取失败，且其余书中未找到匹配条目；可展开勾选疑似条目或安装后手动关闭。"
          : "在当前角色卡绑定世界书中未找到匹配条目，可展开搜索勾选疑似条目或安装后手动关闭。",
      ),
    });
    return;
  }
  appendMatchedPlanItems(plan, {
    mode: rule.mode,
    entryKind: "worldbook",
    label,
    matched,
    allowMultipleWillDisable,
    registerAllowed: context.registerAllowed,
    plannedWillDisableByTarget: context.plannedWillDisableByTarget,
  });
}

export async function prepareConflictPlan(
  host: InstallHost,
  snapshot: Snapshot,
  intent: InstallIntent,
  targetWorldbook: string | null,
  context?: { found?: Discovery; incomingRegex?: readonly Row[]; incomingWorldbook?: readonly Row[] },
): Promise<ConflictPlanState | undefined> {
  if (intent.action !== "install" && intent.action !== "update") return undefined;
  const declarations = Array.isArray(intent.project?.conflicts) ? intent.project.conflicts : [];
  const entryRelations = collectIncomingEntryConflicts(context?.incomingWorldbook, declarations);
  if (declarations.length === 0 && entryRelations.length === 0) return undefined;

  const hasWorldbookOriginal =
    declarations.some((item) => item.target.kind === "original-entry" && item.target.entryKind !== "regex") ||
    entryRelations.some((item) => item.kind === "worldbook");
  const hasRegexOriginal =
    declarations.some((item) => item.target.kind === "original-entry" && item.target.entryKind === "regex") ||
    entryRelations.some((item) => item.kind === "regex");
  const bookNames = hasWorldbookOriginal
    ? collectConflictWorldbookNames(host, targetWorldbook, intent.createWorldbook)
    : [];
  const { scannedRows: scannedWorldbookRows, failedBooks } = await scanConflictWorldbooks(host, snapshot, bookNames);
  const protectedRegexIds = hasRegexOriginal
    ? collectProtectedRegexIds(snapshot.records, context?.found, context?.incomingRegex)
    : new Set<string>();
  let hasRegexFailure =
    hasRegexOriginal &&
    (snapshot.globalRegexIds === null ||
      hasCharacterRegexFailure(snapshot) ||
      snapshot.books.size !== snapshot.availableNames?.length);
  if (hasRegexOriginal && !hasRegexFailure) {
    try {
      for (const id of snapshot.globalRegexIds ?? []) protectedRegexIds.add(id);
      // Competing manifest claims do not form an install group, but still veto automatic edits.
      for (const id of manualRegexClaims(snapshot)) protectedRegexIds.add(id);
    } catch {
      hasRegexFailure = true;
    }
  }
  const scannedRegexRows =
    hasRegexOriginal && !hasRegexFailure
      ? scanOriginalRegexRows(snapshot.character, snapshot.regex, protectedRegexIds)
      : [];

  const allowedTargets = new Map<string, ConflictSnapshotEntry>();
  const registerAllowed = (entry: ScannedOriginalRow) => {
    if (entry.entryKind === "regex") {
      const key = conflictRegexTargetKey(entry.location, entry.regexId);
      if (!allowedTargets.has(key)) {
        allowedTargets.set(key, {
          entryKind: "regex",
          location: entry.location,
          regexId: entry.regexId,
          entryName: entry.entryName,
          fingerprint: entry.fingerprint,
          disabledFingerprint: entry.disabledFingerprint,
        });
      }
      return;
    }
    const key = conflictWorldbookTargetKey(entry.location, entry.uid);
    if (!allowedTargets.has(key)) {
      allowedTargets.set(key, {
        entryKind: "worldbook",
        location: entry.location,
        uid: entry.uid,
        entryName: entry.entryName,
        fingerprint: entry.fingerprint,
        disabledFingerprint: entry.disabledFingerprint,
      });
    }
  };

  const scanContext: ConflictScanContext = {
    character: snapshot.character,
    bookCount: bookNames.length,
    hasFailedBooks: failedBooks.size > 0,
    hasRegexFailure,
    scannedWorldbookRows,
    scannedRegexRows,
    registerAllowed,
    plannedWillDisableByTarget: new Map<string, number>(),
  };

  const plan: InstallConflictPlanItem[] = [];
  for (const declaration of declarations) {
    appendRequirementConflictDeclaration(plan, declaration, scanContext);
  }
  for (const relation of entryRelations) {
    appendEntryRelationConflict(plan, relation, scanContext);
  }

  const candidates: InstallConflictCandidate[] = [];
  if (plan.some((item) => item.status === "unmatched" && item.entryKind === "worldbook")) {
    for (const row of scannedWorldbookRows) {
      if (!row.enabled) continue;
      registerAllowed(row);
      candidates.push(toTargetRef(row));
    }
  }
  if (plan.some((item) => item.status === "unmatched" && item.entryKind === "regex")) {
    for (const row of scannedRegexRows) {
      if (!row.enabled) continue;
      registerAllowed(row);
      candidates.push(toTargetRef(row));
    }
  }

  return {
    character: snapshot.character,
    plan,
    ...(candidates.length > 0 ? { candidates } : {}),
    allowedTargets,
    protectedRegexIds,
  };
}
