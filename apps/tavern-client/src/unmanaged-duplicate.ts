import type {
  InstallConfirmOptions,
  InstallDuplicateCollision,
  InstallIntent,
  InstallPreviewAnomaly,
  InstallUnmanagedGroup,
} from "@workshop/contracts/install";
import type { WorldbookRowTokenContribution } from "@workshop/domain";
import { extractWorkshopRegexGroup, hasWorkshopRegexPrefix } from "@workshop/domain/regex-format";
import { extractWorkshopWorldbookGroup, hasWorkshopWorldbookPrefix } from "@workshop/domain/worldbook-format";
import {
  isInternalWorkshopSystemRegex,
  readRegexRowEnabled,
  readRegexRowName,
  readWorldbookRowEnabled,
  readWorldbookRowName,
} from "./host-entry-primitives.js";
import {
  bookDisplayName,
  estimateGroupTokens,
  sortUnmanagedGroups,
  YIELD_CHECK_STRIDE,
} from "./install-discovery-helpers.js";
import {
  type CleanupTargets,
  type Discovery,
  type DuplicateCollisionTarget,
  type Identity,
  MANIFEST,
  type Plan,
  type Row,
  type Snapshot,
} from "./install-model.js";
import { classifyRegexRow, classifyWorldbookRow } from "./project-ownership.js";
import { isIndex, updateIndex } from "./workshop-yaml.js";

interface WorldbookUnmanagedBucket {
  id: string;
  bookName: string;
  groupName: string | null;
  rows: Row[];
  enabledCount: number;
  entryNames: string[];
}

interface RegexUnmanagedBucket {
  id: string;
  groupName: string | null;
  entryCount: number;
  enabledCount: number;
  entryNames: string[];
}

function readTrimmedWorldbookDisplayName(row: Row): string {
  return readWorldbookRowName(row).trim() || (typeof row.name === "string" ? row.name.trim() : "");
}

function isCleanUntaggedWorldbookPrefixRow(row: Row): boolean {
  if (isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) return false;
  const ownership = classifyWorldbookRow(row);
  return ownership.kind === "unknown" && !ownership.reason && hasWorkshopWorldbookPrefix(row);
}

async function collectUnmanagedWorldbookGroups(
  books: Snapshot["books"],
  getRowContribution: (row: Row) => WorldbookRowTokenContribution,
  maybeYield: () => Promise<void>,
): Promise<InstallUnmanagedGroup[]> {
  const buckets = new Map<string, WorldbookUnmanagedBucket>();
  for (const [bookName, rows] of books) {
    for (const [index, row] of rows.entries()) {
      if (isCleanUntaggedWorldbookPrefixRow(row)) {
        const groupName = extractWorkshopWorldbookGroup(row);
        const id = `worldbook:${bookName}\0${groupName ?? ""}`;
        let bucket = buckets.get(id);
        if (!bucket) {
          bucket = { id, bookName, groupName, rows: [], enabledCount: 0, entryNames: [] };
          buckets.set(id, bucket);
        }
        bucket.rows.push(row);
        if (readWorldbookRowEnabled(row)) bucket.enabledCount += 1;
        bucket.entryNames.push(readTrimmedWorldbookDisplayName(row));
      }
      if ((index + 1) % YIELD_CHECK_STRIDE === 0) await maybeYield();
    }
    await maybeYield();
  }

  const groups: InstallUnmanagedGroup[] = [];
  for (const bucket of buckets.values()) {
    const tokenEstimate = await estimateGroupTokens(bucket.rows, getRowContribution, maybeYield);
    groups.push({
      id: bucket.id,
      kind: "worldbook",
      location: { worldbook: bucket.bookName, character: null },
      groupName: bucket.groupName,
      entryCount: bucket.rows.length,
      enabledCount: bucket.enabledCount,
      entryNames: bucket.entryNames,
      tokenEstimate,
    });
  }
  return groups;
}

function collectUnmanagedRegexGroups(
  snapshot: Snapshot,
  regexClaims: ReadonlyMap<string, readonly Identity[]>,
): InstallUnmanagedGroup[] {
  const character = snapshot.character;
  if (!character) return [];

  const globalIds = new Set(snapshot.globalRegexIds ?? []);
  const buckets = new Map<string, RegexUnmanagedBucket>();

  for (const row of snapshot.regex) {
    if (isInternalWorkshopSystemRegex(row)) continue;
    if (typeof row.id === "string" && globalIds.has(row.id)) continue;
    const ownership = classifyRegexRow(row, character, regexClaims);
    if (ownership.kind !== "unknown" || ownership.reason) continue;
    const entryName = readRegexRowName(row).trim();
    if (!hasWorkshopRegexPrefix(entryName)) continue;

    const groupName = extractWorkshopRegexGroup(entryName);
    const id = `regex:${character}\0${groupName ?? ""}`;
    let bucket = buckets.get(id);
    if (!bucket) {
      bucket = { id, groupName, entryCount: 0, enabledCount: 0, entryNames: [] };
      buckets.set(id, bucket);
    }
    bucket.entryCount += 1;
    if (readRegexRowEnabled(row)) bucket.enabledCount += 1;
    bucket.entryNames.push(entryName);
  }

  return [...buckets.values()].map((bucket) => ({
    id: bucket.id,
    kind: "regex" as const,
    location: { worldbook: null, character },
    groupName: bucket.groupName,
    entryCount: bucket.entryCount,
    enabledCount: bucket.enabledCount,
    entryNames: bucket.entryNames,
  }));
}

/** Discover cleanly untagged `[工坊]`/`[WS]` worldbook and current-character regex groups. */
export async function collectUnmanagedGroups(
  snapshot: Snapshot,
  regexClaims: ReadonlyMap<string, readonly Identity[]>,
  getRowContribution: (row: Row) => WorldbookRowTokenContribution,
  maybeYield: () => Promise<void>,
): Promise<InstallUnmanagedGroup[]> {
  const worldbookGroups = await collectUnmanagedWorldbookGroups(snapshot.books, getRowContribution, maybeYield);
  const regexGroups = collectUnmanagedRegexGroups(snapshot, regexClaims);
  return sortUnmanagedGroups([...worldbookGroups, ...regexGroups]);
}

export interface DuplicateCollisionCollector {
  collisions: InstallDuplicateCollision[];
  targets: Map<string, DuplicateCollisionTarget>;
}

export interface RegexDuplicateOverwriteResult {
  untaggedAnomaly?: InstallPreviewAnomaly;
  collisions: InstallDuplicateCollision[];
  targets: Map<string, DuplicateCollisionTarget>;
}

function collectTrimmedNames(rows: readonly Row[], readName: (row: Row) => string): Set<string> {
  const names = new Set<string>();
  for (const row of rows) {
    const trimmed = readName(row).trim();
    if (trimmed) names.add(trimmed);
  }
  return names;
}

function appendCollisionGroup(
  groups: Map<string, { ownerProjectId: string; entryName: string; rows: Row[] }>,
  ownerProjectId: string,
  entryName: string,
  row: Row,
): void {
  const groupKey = `${ownerProjectId}\0${entryName}`;
  let group = groups.get(groupKey);
  if (!group) {
    group = { ownerProjectId, entryName, rows: [] };
    groups.set(groupKey, group);
  }
  group.rows.push(row);
}

function buildCollisionEntries(
  prefix: "wb" | "rx",
  kind: "worldbook" | "regex",
  location: string,
  groups: Map<string, { ownerProjectId: string; entryName: string; rows: Row[] }>,
): { collisions: InstallDuplicateCollision[]; targets: Map<string, DuplicateCollisionTarget> } {
  const collisions: InstallDuplicateCollision[] = [];
  const targets = new Map<string, DuplicateCollisionTarget>();
  for (const group of groups.values()) {
    const token = `${prefix}:${encodeURIComponent(group.ownerProjectId)}:${encodeURIComponent(group.entryName)}`;
    collisions.push({
      token,
      kind,
      location,
      entryName: group.entryName,
      ownerProjectId: group.ownerProjectId,
      count: group.rows.length,
    });
    targets.set(token, {
      kind,
      location,
      ownerProjectId: group.ownerProjectId,
      entryName: group.entryName,
      rows: group.rows,
    });
  }
  return { collisions, targets };
}

/** Match untagged or cross-project worldbook rows by exact trimmed name during install/update. */
function collectWorldbookDuplicateOverwrites(
  snapshot: Snapshot,
  projectId: string,
  targetBook: string | null,
  intent: InstallIntent,
  incomingBook: readonly Row[],
  cleanup: CleanupTargets,
  anomalies: InstallPreviewAnomaly[],
  collisionState: DuplicateCollisionCollector,
): void {
  if ((intent.action !== "install" && intent.action !== "update") || !targetBook || incomingBook.length === 0) return;
  const incomingNames = collectTrimmedNames(incomingBook, readTrimmedWorldbookDisplayName);
  const bookRows = snapshot.books.get(targetBook) ?? [];
  if (incomingNames.size === 0 || bookRows.length === 0) return;

  const existingCleanup = cleanup.bookRowsByBook.get(targetBook) ?? [];
  const alreadyCleaned = new Set<Row>(existingCleanup);
  const untaggedMatches: Row[] = [];
  const crossProjectGroups = new Map<string, { ownerProjectId: string; entryName: string; rows: Row[] }>();

  for (const row of bookRows) {
    if (alreadyCleaned.has(row) || isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) continue;
    const entryName = readTrimmedWorldbookDisplayName(row);
    if (!entryName || !incomingNames.has(entryName)) continue;

    const ownership = classifyWorldbookRow(row);
    if (ownership.kind === "unknown" && !ownership.reason) {
      untaggedMatches.push(row);
    } else if (ownership.kind === "owned" && ownership.projectId !== projectId) {
      appendCollisionGroup(crossProjectGroups, ownership.projectId, entryName, row);
    }
  }

  if (untaggedMatches.length > 0) {
    cleanup.bookRowsByBook.set(targetBook, [...existingCleanup, ...untaggedMatches]);
    const displayBook = bookDisplayName(targetBook);
    anomalies.push({
      kind: "duplicate_name_overwrite",
      scope: "worldbook",
      count: untaggedMatches.length,
      location: displayBook,
      summary: `目标世界书「${displayBook}」存在 ${untaggedMatches.length} 条无识别标记的同名条目，因同书不支持重名，确认后将直接覆盖并纳入工坊托管（其余非同名条目保持不动）。`,
    });
  }

  const built = buildCollisionEntries("wb", "worldbook", targetBook, crossProjectGroups);
  collisionState.collisions.push(...built.collisions);
  for (const [token, target] of built.targets) collisionState.targets.set(token, target);
}

/** Match untagged or cross-project character regexes by exact trimmed name during install/update. */
function collectRegexDuplicateOverwrites(
  snapshot: Snapshot,
  found: Discovery,
  projectId: string,
  intent: InstallIntent,
  incomingRegex: readonly Row[],
  cleanup: CleanupTargets,
): RegexDuplicateOverwriteResult {
  const empty: RegexDuplicateOverwriteResult = { collisions: [], targets: new Map() };
  if (
    (intent.action !== "install" && intent.action !== "update") ||
    !snapshot.character ||
    incomingRegex.length === 0
  ) {
    return empty;
  }

  const incomingNames = collectTrimmedNames(incomingRegex, readRegexRowName);
  if (incomingNames.size === 0) return empty;

  const alreadyCleaned = new Set<Row>(cleanup.regexRows);
  const globalIds = new Set(snapshot.globalRegexIds ?? []);
  const untaggedMatches: Row[] = [];
  const crossProjectGroups = new Map<string, { ownerProjectId: string; entryName: string; rows: Row[] }>();

  for (const row of snapshot.regex) {
    if (alreadyCleaned.has(row) || isInternalWorkshopSystemRegex(row)) continue;
    if (typeof row.id === "string" && globalIds.has(row.id)) continue;
    const entryName = readRegexRowName(row).trim();
    if (!entryName || !incomingNames.has(entryName)) continue;

    const ownership = classifyRegexRow(row, snapshot.character, found.regexClaims);
    if (ownership.kind === "unknown" && !ownership.reason) {
      untaggedMatches.push(row);
    } else if (ownership.kind === "owned" && ownership.projectId !== projectId) {
      appendCollisionGroup(crossProjectGroups, ownership.projectId, entryName, row);
    }
  }

  if (untaggedMatches.length > 0) {
    cleanup.regexRows.push(...untaggedMatches);
  }

  const untaggedAnomaly: InstallPreviewAnomaly | undefined =
    untaggedMatches.length > 0
      ? {
          kind: "duplicate_name_overwrite",
          scope: "regex",
          count: untaggedMatches.length,
          summary: `当前角色卡存在 ${untaggedMatches.length} 条无识别标记的同名正则，确认后将直接覆盖并纳入工坊托管。`,
        }
      : undefined;

  const built = buildCollisionEntries("rx", "regex", snapshot.character, crossProjectGroups);
  return {
    ...(untaggedAnomaly ? { untaggedAnomaly } : {}),
    collisions: built.collisions,
    targets: built.targets,
  };
}

/** Stage worldbook and pre-rule-planning regex duplicate overwrites for `preparePlan`. */
export function prepareDuplicateOverwrites(
  snapshot: Snapshot,
  found: Discovery,
  projectId: string,
  targetBook: string | null,
  intent: InstallIntent,
  incomingBook: readonly Row[],
  incomingRegex: readonly Row[],
  cleanup: CleanupTargets,
  anomalies: InstallPreviewAnomaly[],
) {
  const collisionState: DuplicateCollisionCollector = { collisions: [], targets: new Map() };
  collectWorldbookDuplicateOverwrites(
    snapshot,
    projectId,
    targetBook,
    intent,
    incomingBook,
    cleanup,
    anomalies,
    collisionState,
  );
  const ownedCleanupRegexRows = [...cleanup.regexRows];
  const regexDuplicateOverwrites = collectRegexDuplicateOverwrites(
    snapshot,
    found,
    projectId,
    intent,
    incomingRegex,
    cleanup,
  );
  return { collisionState, ownedCleanupRegexRows, regexDuplicateOverwrites };
}

/** Commit planned regex duplicate anomalies and cross-project collisions only when rules are actually written. */
export function finalizeRegexDuplicateOverwrites(
  keepRegex: boolean,
  regexDuplicateOverwrites: RegexDuplicateOverwriteResult,
  anomalies: InstallPreviewAnomaly[],
  collisionState: DuplicateCollisionCollector,
): void {
  if (keepRegex) return;
  if (regexDuplicateOverwrites.untaggedAnomaly) {
    anomalies.push(regexDuplicateOverwrites.untaggedAnomaly);
  }
  collisionState.collisions.push(...regexDuplicateOverwrites.collisions);
  for (const [token, collisionTarget] of regexDuplicateOverwrites.targets) {
    collisionState.targets.set(token, collisionTarget);
  }
}

/** Validate opt-in cross-project overwrite tokens and return a fresh shallow copy of `CleanupTargets`. */
export function resolveDuplicateOverwriteCleanup(
  plan: Plan,
  confirmOptions: InstallConfirmOptions | undefined,
  createInvalidError: (message: string) => Error,
) {
  const rawTokens = confirmOptions?.overwriteDuplicateTokens;
  const bookRowsByBook = new Map<string, Row[]>();
  for (const [bookName, rows] of plan.cleanup.bookRowsByBook) {
    bookRowsByBook.set(bookName, [...rows]);
  }
  const effectiveCleanup: CleanupTargets = {
    ...plan.cleanup,
    bookRowsByBook,
    regexRows: [...plan.cleanup.regexRows],
    recordIds: [...plan.cleanup.recordIds],
  };
  const optedInWorldbookOwners = new Set<string>();
  let optedInRowCount = 0;

  if (rawTokens === undefined) {
    return { effectiveCleanup, optedInRowCount, optedInWorldbookOwners };
  }
  if (!Array.isArray(rawTokens)) {
    throw createInvalidError("所选同名覆盖项已失效，请重新预览");
  }
  const seenTokens = new Set<string>();
  for (const token of rawTokens) {
    if (typeof token !== "string" || !token) {
      throw createInvalidError("所选同名覆盖项已失效，请重新预览");
    }
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);
    const collisionTarget = plan.duplicateCollisionTargets?.get(token);
    if (!collisionTarget) {
      throw createInvalidError("所选同名覆盖项已失效，请重新预览");
    }
    if (collisionTarget.kind === "worldbook") {
      const existing = effectiveCleanup.bookRowsByBook.get(collisionTarget.location) ?? [];
      effectiveCleanup.bookRowsByBook.set(collisionTarget.location, [...existing, ...collisionTarget.rows]);
      optedInWorldbookOwners.add(collisionTarget.ownerProjectId);
    } else {
      effectiveCleanup.regexRows.push(...collisionTarget.rows);
    }
    optedInRowCount += collisionTarget.rows.length;
  }
  return { effectiveCleanup, optedInRowCount, optedInWorldbookOwners };
}

/** Remove stale cross-project `workshop_index` entries when 0 owned rows remain in the target book. */
export function pruneRemovedCrossProjectIndices(
  rows: Row[],
  isTargetBook: boolean,
  ownerProjectIds: ReadonlySet<string>,
): Row[] {
  if (!isTargetBook || ownerProjectIds.size === 0) return rows;
  let next = rows;
  for (const ownerProjectId of ownerProjectIds) {
    const hasRemainingOwnedRow = next.some((row) => {
      const ownership = classifyWorldbookRow(row);
      return ownership.kind === "owned" && ownership.projectId === ownerProjectId;
    });
    if (hasRemainingOwnedRow) continue;
    try {
      next = updateIndex(next, ownerProjectId, null);
    } catch {
      // Ignore invalid/damaged workshop_index entries.
    }
  }
  return next;
}
