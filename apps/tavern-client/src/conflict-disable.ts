import type {
  InstallConflictCandidate,
  InstallConflictDeclaration,
  InstallConflictEntryKind,
  InstallConflictPlanItem,
  InstallConflictSelection,
  InstallConflictTargetRef,
  InstallIntent,
} from "@workshop/contracts/install";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import { hasCharacterRegexFailure } from "./install-discovery.js";
import {
  copy,
  type Discovery,
  type InstallHost,
  identity,
  MANIFEST,
  REGEX_RECORD,
  type RecordSet,
  type Row,
  regexIdentity,
  type Snapshot,
  stable,
  unversionedRegexProject,
} from "./install-model.js";
import { ruleIdentity } from "./regex-identity.js";
import { isIndex } from "./workshop-yaml.js";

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
  normalizedNames: Set<string>;
  enabled: boolean;
  fingerprint: string;
  disabledFingerprint: string;
};

type ScannedOriginalRow = ScannedOriginalWorldbookRow | ScannedOriginalRegexRow;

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

export function normalizeConflictEntryName(raw: string): string {
  let value = raw.trim().replace(/\s+/g, " ");
  while (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    const pair = first === "「" && last === "」" ? ["「", "」"] : first === "《" && last === "》" ? ["《", "》"] : null;
    if (!pair) break;
    // Strip outer wrappers only when the opening bracket actually matches the closing one at the end.
    let depth = 0;
    let wrapsWhole = true;
    for (let index = 0; index < value.length; index++) {
      const ch = value[index];
      if (ch === pair[0]) depth++;
      else if (ch === pair[1]) depth--;
      if (depth === 0 && index < value.length - 1) {
        wrapsWhole = false;
        break;
      }
      if (depth < 0) {
        wrapsWhole = false;
        break;
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    value = value.slice(1, -1).trim().replace(/\s+/g, " ");
  }
  return value.toLowerCase();
}

export function conflictRegexMatchKeys(raw: string): string[] {
  const keys = new Set<string>();
  const base = normalizeConflictEntryName(raw);
  if (base) keys.add(base);
  const stripped = base.replace(/^\[本体\]\s*/u, "").trim();
  if (stripped && stripped !== base) {
    const normalizedStripped = normalizeConflictEntryName(stripped);
    if (normalizedStripped) keys.add(normalizedStripped);
  }
  return [...keys];
}

function rowDisplayName(row: Row, uid: number): string {
  if (typeof row.name === "string" && row.name.trim()) return row.name.trim();
  if (typeof row.comment === "string" && row.comment.trim()) return row.comment.trim();
  return `未命名条目 #${uid}`;
}

function regexDisplayName(row: Row, regexId: string): string {
  if (typeof row.script_name === "string" && row.script_name.trim()) return row.script_name.trim();
  return `未命名正则 (${regexId})`;
}

export function isProtectedWorkshopRow(row: Row): boolean {
  if (isIndex(row)) return true;
  if (String(row.content ?? "").startsWith(MANIFEST)) return true;
  try {
    return identity(row) !== null;
  } catch {
    return true;
  }
}

export function collectProtectedRegexIds(
  records: Readonly<Record<string, RecordSet>>,
  found?: Discovery,
  incomingRegex?: readonly Row[],
): Set<string> {
  const ids = new Set<string>();
  const addId = (id: unknown) => {
    if (typeof id === "string" && id.trim().length > 0) ids.add(id);
  };
  for (const record of Object.values(records)) {
    for (const row of record.baseline?.regex ?? []) addId(row.id);
    for (const id of Object.keys(record.regexRuleKeys ?? {})) addId(id);
  }
  if (found) {
    for (const group of found.groups.values()) {
      for (const row of group.regex) addId(row.id);
    }
  }
  for (const row of incomingRegex ?? []) addId(row.id);
  return ids;
}

export function isProtectedWorkshopRegex(row: Row, protectedRegexIds?: ReadonlySet<string>): boolean {
  if (typeof row.id === "string" && protectedRegexIds?.has(row.id)) return true;
  if (String(row.replace_string ?? "").startsWith(REGEX_RECORD)) return true;
  if (ruleIdentity(row.id, "")) return true;
  try {
    if (regexIdentity(row)) return true;
  } catch {
    return true;
  }
  return Boolean(unversionedRegexProject(row));
}

export function buildRowFingerprints(row: Row): {
  fingerprint: string;
  disabledFingerprint: string;
  enabled: boolean;
} {
  const projected = projectWorldbook(row);
  const enabled = projected.enabled !== false;
  return {
    fingerprint: stable(projected),
    disabledFingerprint: stable({ ...projected, enabled: false }),
    enabled,
  };
}

export function buildRegexFingerprints(row: Row): {
  fingerprint: string;
  disabledFingerprint: string;
  enabled: boolean;
} {
  const projected = projectRegex(row);
  const enabled = Boolean(projected.enabled);
  return {
    fingerprint: stable(projected),
    disabledFingerprint: stable({ ...projected, enabled: false }),
    enabled,
  };
}

function collectConflictWorldbookNames(
  host: InstallHost,
  targetWorldbook: string | null,
  createWorldbook: boolean | undefined,
): string[] {
  const available = new Set(host.names());
  const bindings = host.bindings();
  const ordered: string[] = [];
  const add = (name: string | null | undefined) => {
    if (!name || !available.has(name) || ordered.includes(name)) return;
    ordered.push(name);
  };
  add(bindings.primary);
  for (const additional of bindings.additional ?? []) add(additional);
  if (!createWorldbook) add(targetWorldbook);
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

function toTargetRef(entry: ScannedOriginalRow): InstallConflictTargetRef {
  if (entry.entryKind === "regex") {
    return { entryKind: "regex", location: entry.location, regexId: entry.regexId, entryName: entry.entryName };
  }
  return { entryKind: "worldbook", location: entry.location, uid: entry.uid, entryName: entry.entryName };
}

function scanRowsInBook(name: string, rows: readonly Row[]): ScannedOriginalWorldbookRow[] {
  const uidCounts = new Map<number, number>();
  for (const row of rows) {
    if (typeof row.uid === "number" && Number.isSafeInteger(row.uid)) {
      uidCounts.set(row.uid, (uidCounts.get(row.uid) ?? 0) + 1);
    }
  }
  const result: ScannedOriginalWorldbookRow[] = [];
  for (const row of rows) {
    if (typeof row.uid !== "number" || !Number.isSafeInteger(row.uid)) continue;
    if ((uidCounts.get(row.uid) ?? 0) !== 1) continue;
    if (isProtectedWorkshopRow(row)) continue;
    const normalizedNames = new Set<string>();
    for (const raw of [row.name, row.comment]) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      const normalized = normalizeConflictEntryName(raw);
      if (normalized) normalizedNames.add(normalized);
    }
    const { fingerprint, disabledFingerprint, enabled } = buildRowFingerprints(row);
    result.push({
      entryKind: "worldbook",
      location: name,
      uid: row.uid,
      entryName: rowDisplayName(row, row.uid),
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
    const normalizedNames = new Set<string>();
    if (typeof row.script_name === "string" && row.script_name.trim()) {
      for (const key of conflictRegexMatchKeys(row.script_name)) normalizedNames.add(key);
    }
    const { fingerprint, disabledFingerprint, enabled } = buildRegexFingerprints(row);
    result.push({
      entryKind: "regex",
      location: character,
      regexId: row.id,
      entryName: regexDisplayName(row, row.id),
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

function classifyMatchedRows(
  ruleIndex: number,
  mode: "conflict" | "override",
  entryKind: InstallConflictEntryKind,
  label: string,
  matched: readonly ScannedOriginalRow[],
  registerAllowed: (entry: ScannedOriginalRow) => void,
): InstallConflictPlanItem {
  const enabledMatches = matched.filter((row) => row.enabled);
  if (enabledMatches.length === 0) {
    return {
      ruleIndex,
      mode,
      targetKind: "original-entry",
      entryKind,
      label,
      status: "already_disabled",
      matches: matched.map(toTargetRef),
    };
  }
  if (enabledMatches.length === 1) {
    const targetRow = enabledMatches[0]!;
    registerAllowed(targetRow);
    return {
      ruleIndex,
      mode,
      targetKind: "original-entry",
      entryKind,
      label,
      status: "will_disable",
      matches: [toTargetRef(targetRow)],
    };
  }
  for (const row of enabledMatches) registerAllowed(row);
  return {
    ruleIndex,
    mode,
    targetKind: "original-entry",
    entryKind,
    label,
    status: "unmatched",
    matches: enabledMatches.map(toTargetRef),
    reason:
      entryKind === "regex"
        ? "发现多条同名原卡正则，为避免误关未默认选中，请在下方核对并手动勾选要关闭的正则。"
        : "发现多条同名原卡条目，为避免误关未默认选中，请在下方核对并手动勾选要关闭的条目。",
  };
}

function classifyConflictDeclaration(
  declaration: InstallConflictDeclaration,
  ruleIndex: number,
  context: {
    character: string | null;
    bookCount: number;
    hasFailedBooks: boolean;
    hasRegexFailure: boolean;
    scannedWorldbookRows: readonly ScannedOriginalWorldbookRow[];
    scannedRegexRows: readonly ScannedOriginalRegexRow[];
    registerAllowed: (entry: ScannedOriginalRow) => void;
  },
): InstallConflictPlanItem {
  const label = declarationLabel(declaration);
  const { target, mode } = declaration;
  if (target.kind === "external") {
    return {
      ruleIndex,
      mode,
      targetKind: "external",
      label,
      status: "unsupported",
      reason: "外部说明无法自动关闭，请按作者提示手动核对。",
    };
  }
  if (target.kind === "project") {
    return {
      ruleIndex,
      mode,
      targetKind: "project",
      label,
      status: "unsupported",
      reason: "暂不支持自动关闭其他站内作品，请按需手动停用或卸载。",
    };
  }

  const entryKind: InstallConflictEntryKind = target.entryKind === "regex" ? "regex" : "worldbook";
  const matchKeys = declarationMatchKeys(declaration);
  if (matchKeys.size === 0) {
    return {
      ruleIndex,
      mode,
      targetKind: "original-entry",
      entryKind,
      label,
      status: "unmatched",
      reason:
        entryKind === "regex"
          ? "声明未提供有效正则名称，请手动核对或勾选疑似正则。"
          : "声明未提供有效条目名称，请手动核对或勾选疑似条目。",
    };
  }

  if (entryKind === "regex") {
    if (!context.character) {
      return {
        ruleIndex,
        mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: "未检测到当前角色卡，无法定位原卡正则，请安装后手动检查。",
      };
    }
    if (context.hasRegexFailure) {
      return {
        ruleIndex,
        mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: "当前角色卡正则读取失败，无法定位原卡正则，请安装后手动检查。",
      };
    }
    const matched = context.scannedRegexRows.filter((row) =>
      [...matchKeys].some((key) => row.normalizedNames.has(key)),
    );
    if (matched.length === 0) {
      return {
        ruleIndex,
        mode,
        targetKind: "original-entry",
        entryKind: "regex",
        label,
        status: "unmatched",
        reason: "在当前角色卡正则中未找到同名脚本，可展开搜索勾选疑似正则或安装后手动关闭。",
      };
    }
    return classifyMatchedRows(ruleIndex, mode, "regex", label, matched, context.registerAllowed);
  }

  if (context.bookCount === 0) {
    return {
      ruleIndex,
      mode,
      targetKind: "original-entry",
      entryKind: "worldbook",
      label,
      status: "unmatched",
      reason: context.character
        ? "当前角色卡未绑定可检查的世界书，请安装后手动检查并关闭对应条目。"
        : "未检测到当前角色卡，无法定位原卡世界书，请安装后手动检查。",
    };
  }
  const matched = context.scannedWorldbookRows.filter((row) =>
    [...matchKeys].some((key) => row.normalizedNames.has(key)),
  );
  if (matched.length === 0) {
    return {
      ruleIndex,
      mode,
      targetKind: "original-entry",
      entryKind: "worldbook",
      label,
      status: "unmatched",
      reason: context.hasFailedBooks
        ? "部分原卡世界书读取失败，且其余书中未找到同名条目；可展开勾选疑似条目或安装后手动关闭。"
        : "在当前角色卡绑定世界书中未找到同名条目，可展开搜索勾选疑似条目或安装后手动关闭。",
    };
  }
  return classifyMatchedRows(ruleIndex, mode, "worldbook", label, matched, context.registerAllowed);
}

export async function prepareConflictPlan(
  host: InstallHost,
  snapshot: Snapshot,
  intent: InstallIntent,
  targetWorldbook: string | null,
  context?: { found?: Discovery; incomingRegex?: readonly Row[] },
): Promise<ConflictPlanState | undefined> {
  if (intent.action !== "install" && intent.action !== "update") return undefined;
  const declarations = intent.project?.conflicts;
  if (!Array.isArray(declarations) || declarations.length === 0) return undefined;

  const hasWorldbookOriginal = declarations.some(
    (item) => item.target.kind === "original-entry" && item.target.entryKind !== "regex",
  );
  const hasRegexOriginal = declarations.some(
    (item) => item.target.kind === "original-entry" && item.target.entryKind === "regex",
  );
  const bookNames = hasWorldbookOriginal
    ? collectConflictWorldbookNames(host, targetWorldbook, intent.createWorldbook)
    : [];
  const { scannedRows: scannedWorldbookRows, failedBooks } = await scanConflictWorldbooks(host, snapshot, bookNames);
  const protectedRegexIds = hasRegexOriginal
    ? collectProtectedRegexIds(snapshot.records, context?.found, context?.incomingRegex)
    : new Set<string>();
  const hasRegexFailure = hasRegexOriginal && hasCharacterRegexFailure(snapshot);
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

  const plan = declarations.map((declaration, ruleIndex) =>
    classifyConflictDeclaration(declaration, ruleIndex, {
      character: snapshot.character,
      bookCount: bookNames.length,
      hasFailedBooks: failedBooks.size > 0,
      hasRegexFailure,
      scannedWorldbookRows,
      scannedRegexRows,
      registerAllowed,
    }),
  );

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
