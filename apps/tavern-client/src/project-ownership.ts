import type {
  InstallAnomalyKind,
  InstallIntent,
  InstallPreviewAnomaly,
  InstallPreviewNotice,
} from "@workshop/contracts/install";
import { PACK_SLOTS, parseStartContentPack } from "@workshop/domain/start-pack";
import { bookDisplayName } from "./install-discovery-helpers.js";
import {
  type CleanupTargets,
  type Discovery,
  type Group,
  type Identity,
  identity,
  isBookHistory,
  isRow,
  MANIFEST,
  REGEX_RECORD,
  REGEX_UNVERSIONED_REASON,
  type Row,
  regexIdentity,
  type Snapshot,
  stable,
  unversionedRegexProject,
} from "./install-model.js";
import { inspectExternalPackContainer, isPlainRecord } from "./pack-host.js";
import { ruleIdentity } from "./regex-identity.js";
import { inspectEntryMetadataProjects, isIndex } from "./workshop-yaml.js";

export type ArtifactOwnership =
  | {
      kind: "owned";
      projectId: string;
      trust: "healthy" | "anomalous";
      anomalyKind?: InstallAnomalyKind;
      reason?: string;
    }
  | { kind: "cross_project_conflict"; projectIds: string[]; reason: string }
  | { kind: "unknown"; reason?: string };

export const REGEX_PANEL_GUIDANCE =
  "安装后如出现重复效果或显示异常，请打开酒馆「正则」面板自行检查并关闭或删除旧条目。";

export function conflictingBookIdentities(row: Row): boolean {
  // Keep legacy identity precedence for reading, but flag rows whose independent
  // identity carriers disagree so conversion/cleanup handles them explicitly.
  const body = identity({ content: row.content });
  const carriers = [
    body && {
      cw_project_id: body.projectId,
      cw_project_version: body.version,
      cw_entry_key: body.key,
      cw_instance_id: body.instanceId,
    },
    row.extra,
    row.extensions,
  ].filter((carrier): carrier is Row => !!carrier);
  for (const key of ["cw_project_id", "cw_project_version", "cw_entry_key", "cw_instance_id"] as const) {
    const values = new Set(
      carriers.map((carrier) => carrier[key]).filter((value) => value !== undefined && value !== null && value !== ""),
    );
    if (values.size > 1) return true;
  }
  return false;
}

export function classifyWorldbookRow(row: Row): ArtifactOwnership {
  if (isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) {
    return { kind: "unknown" };
  }
  let validId: Identity | null = null;
  let identityError: string | null = null;
  try {
    validId = identity(row);
    if (validId && !conflictingBookIdentities(row)) {
      return {
        kind: "owned",
        projectId: validId.projectId,
        trust: "healthy",
        ...(validId.format === "legacy" ? { anomalyKind: "legacy_format" as const } : {}),
      };
    }
  } catch (error) {
    identityError = error instanceof Error ? error.message : String(error);
  }

  const projectIds = new Set<string>();
  const contentMeta = inspectEntryMetadataProjects(String(row.content ?? ""));
  for (const id of contentMeta.projectIds) projectIds.add(id);
  for (const field of [row.extra, row.extensions]) {
    const id = field?.cw_project_id;
    if (typeof id === "string" && id.trim()) projectIds.add(id);
  }

  if (projectIds.size > 1) {
    return {
      kind: "cross_project_conflict",
      projectIds: [...projectIds].sort(),
      reason: "条目同时包含多个不同作品的身份标记",
    };
  }
  if (projectIds.size === 1) {
    // If an unparseable block exists alongside another carrier, only attribute ownership
    // when no unparseable text could belong to a different project.
    const [projectId] = projectIds;
    if (contentMeta.hasUnparseable && contentMeta.projectIds.length === 0) {
      return {
        kind: "unknown",
        reason: identityError ?? "条目身份标记已损坏，无法可靠确认归属",
      };
    }
    return {
      kind: "owned",
      projectId: projectId!,
      trust: "anomalous",
      anomalyKind: "corrupted_artifact",
      reason: identityError ?? "条目的新旧身份标记不一致",
    };
  }
  if (identityError || contentMeta.hasMarker) {
    return { kind: "unknown", reason: identityError ?? "条目身份标记已损坏，无法确认归属" };
  }
  return { kind: "unknown" };
}

export function classifyRegexRow(
  row: Row,
  character: string | null,
  claimedOwners?: ReadonlyMap<string, readonly Identity[]>,
): ArtifactOwnership {
  if (String(row.replace_string ?? "").startsWith(REGEX_RECORD)) {
    try {
      const parsed: unknown = JSON.parse(String(row.replace_string).slice(REGEX_RECORD.length));
      if (isRow(parsed) && typeof parsed.projectId === "string" && parsed.projectId.trim()) {
        if (typeof row.id === "string" && row.id.trim() && row.id !== parsed.projectId) {
          return {
            kind: "cross_project_conflict",
            projectIds: [parsed.projectId, row.id].sort(),
            reason: "旧版正则记录标识与内容不一致",
          };
        }
        return {
          kind: "owned",
          projectId: parsed.projectId,
          trust: "anomalous",
          anomalyKind: "legacy_format",
          reason: "旧版隐藏正则记录",
        };
      }
    } catch {
      // Unparseable record: unknown ownership.
    }
    return { kind: "unknown", reason: "旧版正则记录已损坏，无法确认归属" };
  }

  const distinctProjects = new Set<string>();
  const native = character ? ruleIdentity(row.id, character) : ruleIdentity(row.id, "");
  if (native) distinctProjects.add(native.projectId);

  let legacyId: Identity | null = null;
  let unversionedProject: string | undefined;
  let unversionedUnknown = false;
  try {
    legacyId = regexIdentity(row);
    if (legacyId) distinctProjects.add(legacyId.projectId);
  } catch (error) {
    if (error instanceof Error && error.message === REGEX_UNVERSIONED_REASON) {
      unversionedProject = unversionedRegexProject(row);
      if (unversionedProject) distinctProjects.add(unversionedProject);
      else unversionedUnknown = true;
    }
  }

  const claims = typeof row.id === "string" && row.id ? (claimedOwners?.get(row.id) ?? []) : [];
  for (const claim of claims) distinctProjects.add(claim.projectId);

  if (distinctProjects.size > 1) {
    return {
      kind: "cross_project_conflict",
      projectIds: [...distinctProjects].sort(),
      reason: "多份不同作品记录同时引用了同一条正则",
    };
  }
  if (distinctProjects.size === 1) {
    const [projectId] = distinctProjects;
    if (unversionedProject && !native) {
      return {
        kind: "owned",
        projectId: projectId!,
        trust: "anomalous",
        anomalyKind: "legacy_format",
        reason: "旧版无版本正则",
      };
    }
    const versions = new Set(claims.map((c) => c.version));
    if (versions.size > 1) {
      return {
        kind: "owned",
        projectId: projectId!,
        trust: "anomalous",
        anomalyKind: "corrupted_artifact",
        reason: "同一作品存在多份冲突的正则记录",
      };
    }
    if (!native) {
      return {
        kind: "owned",
        projectId: projectId!,
        trust: "healthy",
        anomalyKind: "legacy_format",
      };
    }
    return { kind: "owned", projectId: projectId!, trust: "healthy" };
  }
  if (unversionedUnknown) {
    return { kind: "unknown", reason: REGEX_UNVERSIONED_REASON };
  }
  return { kind: "unknown" };
}

export function classifyStartPackEntry(key: string, rawValue: unknown): ArtifactOwnership {
  const prefix = PACK_SLOTS.start.idPrefix;
  if (key.startsWith(prefix)) {
    const projectId = key.slice(prefix.length);
    if (!projectId) {
      return { kind: "unknown", reason: "工坊开局设定缺少有效项目标识" };
    }
    if (
      isPlainRecord(rawValue) &&
      typeof rawValue.id === "string" &&
      rawValue.id.startsWith(prefix) &&
      rawValue.id !== key
    ) {
      const innerProjectId = rawValue.id.slice(prefix.length);
      if (innerProjectId) {
        return {
          kind: "cross_project_conflict",
          projectIds: [projectId, innerProjectId].sort(),
          reason: "开局设定槽位键名与内部项目标识指向不同作品",
        };
      }
    }
    if (!isPlainRecord(rawValue) || rawValue.id !== key) {
      return {
        kind: "owned",
        projectId,
        trust: "anomalous",
        anomalyKind: "corrupted_artifact",
        reason: "开局设定内部标识异常",
      };
    }
    if (!parseStartContentPack(rawValue).ok) {
      return {
        kind: "owned",
        projectId,
        trust: "anomalous",
        anomalyKind: "corrupted_artifact",
        reason: "开局设定内容格式损坏",
      };
    }
    return { kind: "owned", projectId, trust: "healthy" };
  }
  if (isPlainRecord(rawValue) && typeof rawValue.id === "string" && rawValue.id.startsWith(prefix)) {
    const projectId = rawValue.id.slice(prefix.length);
    if (projectId) {
      return {
        kind: "owned",
        projectId,
        trust: "anomalous",
        anomalyKind: "corrupted_artifact",
        reason: "开局设定存储位置异常",
      };
    }
  }
  return { kind: "unknown" };
}

export function validManifestHasProject(rows: readonly Row[], character: string | null, projectId: string): boolean {
  if (!character) return false;
  for (const row of rows) {
    const content = String(row.content ?? "");
    if (!content.startsWith(MANIFEST) || row.enabled !== false) continue;
    try {
      const manifest: unknown = JSON.parse(content.slice(MANIFEST.length));
      if (
        !isRow(manifest) ||
        manifest.schemaVersion !== 1 ||
        manifest.characterAvatar !== character ||
        !Array.isArray(manifest.pending) ||
        manifest.pending.length > 0 ||
        !Array.isArray(manifest.projects)
      )
        continue;
      if (manifest.projects.some((record) => isRow(record) && record.projectId === projectId)) return true;
    } catch {
      // Corrupted manifest is unknown-ownership; do not touch automatically.
    }
  }
  return false;
}

export function shouldCleanLegacyRegexManifest(old: Group | null | undefined, intent: InstallIntent): old is Group {
  return (
    old?.instance.source === "legacy" &&
    old.regex.length > 0 &&
    (intent.action === "uninstall" || intent.action === "update")
  );
}

export function cleanLegacyRegexManifestRows(
  rows: Row[],
  character: string | null,
  old: Group,
): { rows: Row[]; changed: boolean } {
  if (!character || old.instance.location.character !== character) return { rows, changed: false };
  const selectedIds = new Set(old.regex.map((rule) => rule.id));
  let changed = false;
  const next: Row[] = [];
  for (const row of rows) {
    const content = String(row.content ?? "");
    if (!content.startsWith(MANIFEST) || row.enabled !== false) {
      next.push(row);
      continue;
    }
    let manifest: unknown;
    try {
      manifest = JSON.parse(content.slice(MANIFEST.length));
    } catch {
      next.push(row);
      continue;
    }
    if (
      !isRow(manifest) ||
      manifest.schemaVersion !== 1 ||
      manifest.characterAvatar !== character ||
      !Array.isArray(manifest.pending) ||
      manifest.pending.length > 0 ||
      !Array.isArray(manifest.projects)
    ) {
      next.push(row);
      continue;
    }
    const remaining = manifest.projects.filter(
      (record) =>
        !isRow(record) ||
        record.schemaVersion !== 1 ||
        record.projectId !== old.instance.projectId ||
        !Array.isArray(record.entries) ||
        !record.entries.length ||
        !record.entries.every(
          (entry) =>
            typeof entry?.regexId === "string" &&
            selectedIds.has(entry.regexId) &&
            (entry.installedVersion ?? record.installedVersion) === old.instance.version,
        ),
    );
    if (remaining.length === manifest.projects.length) {
      next.push(row);
      continue;
    }
    changed = true;
    if (remaining.length > 0) {
      next.push({
        ...row,
        content: `${MANIFEST}${JSON.stringify({ ...manifest, projects: remaining })}`,
      });
    }
  }
  return { rows: changed ? next : rows, changed };
}

export function cleanProjectFromManifestRows(
  rows: Row[],
  character: string | null,
  projectId: string,
  allowedRegexIds?: ReadonlySet<string>,
): { rows: Row[]; changed: boolean } {
  if (!character) return { rows, changed: false };
  let changed = false;
  const next: Row[] = [];
  for (const row of rows) {
    const content = String(row.content ?? "");
    if (!content.startsWith(MANIFEST) || row.enabled !== false) {
      next.push(row);
      continue;
    }
    let manifest: unknown;
    try {
      manifest = JSON.parse(content.slice(MANIFEST.length));
    } catch {
      next.push(row);
      continue;
    }
    if (
      !isRow(manifest) ||
      manifest.schemaVersion !== 1 ||
      manifest.characterAvatar !== character ||
      !Array.isArray(manifest.pending) ||
      manifest.pending.length > 0 ||
      !Array.isArray(manifest.projects)
    ) {
      next.push(row);
      continue;
    }
    const remaining = manifest.projects.filter((record) => {
      if (!isRow(record) || record.schemaVersion !== 1 || record.projectId !== projectId) return true;
      if (!allowedRegexIds) return false;
      if (!Array.isArray(record.entries) || !record.entries.length) return false;
      return !record.entries.every((entry) => typeof entry?.regexId === "string" && allowedRegexIds.has(entry.regexId));
    });
    if (remaining.length === manifest.projects.length) {
      next.push(row);
      continue;
    }
    changed = true;
    if (remaining.length > 0) {
      next.push({
        ...row,
        content: `${MANIFEST}${JSON.stringify({ ...manifest, projects: remaining })}`,
      });
    }
  }
  return { rows: changed ? next : rows, changed };
}

export interface ProjectCleanupCollection {
  cleanup: CleanupTargets;
  anomalies: InstallPreviewAnomaly[];
  notices: InstallPreviewNotice[];
  reusableCopyId?: string;
  forceFreshRegexCopy: boolean;
  ambiguousDuplicateRegexIds: Set<string>;
}

function addRecordCleanupIds(
  snapshot: Snapshot,
  found: Discovery,
  projectId: string,
  targetBook: string | null,
  sourceBook: string | null,
  old: Group | null | undefined,
  usesCard: boolean,
  anomalies: InstallPreviewAnomaly[],
): string[] {
  const cleanupIds = new Set<string>();
  let pendingCount = 0;
  let duplicateRecordCount = 0;
  const affectedBooks = new Set<string>([targetBook, sourceBook].filter((name): name is string => Boolean(name)));
  const matchedBookRecordIds: string[] = [];
  const matchedStartRecordIds: string[] = [];

  for (const [id, record] of Object.entries(snapshot.records)) {
    if (record.instance.projectId !== projectId) continue;
    const recBook = record.instance.location.worldbook;
    const recChar = record.instance.location.character;
    const touchesAffectedBook =
      Boolean(recBook && affectedBooks.has(recBook)) || Boolean(record.move && affectedBooks.has(record.move.source));
    const sameChar = !recChar || recChar === snapshot.character;
    const touchesCurrentCard = Boolean(usesCard && snapshot.character && recChar === snapshot.character && !recBook);
    const isVacant = found.vacantRecords.includes(id);

    // Never delete records that exclusively belong to another untouched worldbook or character.
    if (!touchesAffectedBook && !touchesCurrentCard && !isVacant) continue;
    if (!sameChar && !record.pending) continue;

    if (recBook && affectedBooks.has(recBook) && !isBookHistory(record)) matchedBookRecordIds.push(id);
    if (usesCard && recChar === snapshot.character && record.baseline.start != null) matchedStartRecordIds.push(id);

    if (record.pending) {
      pendingCount += 1;
      cleanupIds.add(id);
      continue;
    }
    if (isVacant || record.scriptSnapshot || id !== old?.instance.instanceId) {
      cleanupIds.add(id);
    }
  }

  if (matchedBookRecordIds.length > 1) duplicateRecordCount += matchedBookRecordIds.length - 1;
  if (matchedStartRecordIds.length > 1) duplicateRecordCount += matchedStartRecordIds.length - 1;

  if (pendingCount > 0) {
    anomalies.push({
      kind: "interrupted_record",
      scope: "record",
      count: pendingCount,
      summary: `检测到 ${pendingCount} 条上次中断未完成的安装记录，确认后将自动清理并重新写入。`,
    });
  }
  if (duplicateRecordCount > 0) {
    anomalies.push({
      kind: "corrupted_artifact",
      scope: "record",
      count: duplicateRecordCount,
      summary: `检测到 ${duplicateRecordCount} 条多余的本地安装记录，确认后将一并清理。`,
    });
  }
  return [...cleanupIds].sort();
}

function appendWorldbookCleanupDisclosures(
  displayBook: string,
  intent: InstallIntent,
  isNewTarget: boolean,
  counts: {
    ownedCount: number;
    extraOwnedCount: number;
    anomalousCount: number;
    legacyCount: number;
    unknownOrCrossCount: number;
  },
  anomalies: InstallPreviewAnomaly[],
  notices: InstallPreviewNotice[],
) {
  const isNotUninstall = intent.action !== "uninstall";
  if (isNewTarget && counts.ownedCount > 0 && isNotUninstall) {
    anomalies.push({
      kind: "existing_copy",
      scope: "worldbook",
      count: counts.ownedCount,
      location: displayBook,
      summary: `目标世界书「${displayBook}」已存在该作品的 ${counts.ownedCount} 条旧条目，确认后将清理旧条目并重新写入。`,
    });
  } else if (!isNewTarget && counts.extraOwnedCount > 0 && isNotUninstall) {
    anomalies.push({
      kind: "duplicate_entries",
      scope: "worldbook",
      count: counts.extraOwnedCount,
      location: displayBook,
      summary: `世界书「${displayBook}」存在 ${counts.extraOwnedCount} 条该作品的重复或异常残留条目，确认后将一并清理并重新写入。`,
    });
  }
  if (counts.anomalousCount > 0 && !(isNewTarget && counts.ownedCount === counts.anomalousCount)) {
    anomalies.push({
      kind: "corrupted_artifact",
      scope: "worldbook",
      count: counts.anomalousCount,
      location: displayBook,
      summary: `世界书「${displayBook}」存在 ${counts.anomalousCount} 条归属标记异常的旧条目，确认后将清理并替换为干净版本。`,
    });
  }
  if (counts.legacyCount > 0 && isNotUninstall && intent.action !== "migrate") {
    anomalies.push({
      kind: "legacy_format",
      scope: "worldbook",
      count: counts.legacyCount,
      location: displayBook,
      summary: `世界书「${displayBook}」包含 ${counts.legacyCount} 条旧版格式条目，确认后将自动升级为新版格式。`,
    });
  }
  if (counts.unknownOrCrossCount > 0) {
    notices.push({
      kind: "unknown_ownership",
      message: `世界书「${displayBook}」存在无法确认唯一归属的异常条目，工坊已原样保留未改动，将继续正常操作。`,
    });
  }
}

function collectWorldbookCleanup(
  snapshot: Snapshot,
  projectId: string,
  targetBook: string | null,
  sourceBook: string | null,
  intent: InstallIntent,
  old: Group | null | undefined,
  anomalies: InstallPreviewAnomaly[],
  notices: InstallPreviewNotice[],
): Map<string, Row[]> {
  const bookRowsByBook = new Map<string, Row[]>();
  const booksToClean = new Set<string>();
  if (sourceBook) booksToClean.add(sourceBook);
  if (targetBook && intent.action !== "uninstall") booksToClean.add(targetBook);
  const oldBookStable = new Set((old?.book ?? []).map(stable));

  for (const bookName of booksToClean) {
    const rows = snapshot.books.get(bookName);
    if (!rows) continue;
    const ownedRows: Row[] = [];
    let anomalousCount = 0;
    let legacyCount = 0;
    let unknownOrCrossCount = 0;

    for (const row of rows) {
      const ownership = classifyWorldbookRow(row);
      if (ownership.kind === "owned" && ownership.projectId === projectId) {
        ownedRows.push(row);
        if (ownership.trust === "anomalous") anomalousCount += 1;
        else if (ownership.anomalyKind === "legacy_format") legacyCount += 1;
      } else if (
        (ownership.kind === "cross_project_conflict" && ownership.projectIds.includes(projectId)) ||
        (ownership.kind === "unknown" && ownership.reason)
      ) {
        unknownOrCrossCount += 1;
      }
    }
    if (ownedRows.length > 0) bookRowsByBook.set(bookName, ownedRows);

    appendWorldbookCleanupDisclosures(
      bookDisplayName(bookName),
      intent,
      bookName === targetBook && bookName !== sourceBook,
      {
        ownedCount: ownedRows.length,
        extraOwnedCount: ownedRows.filter((row) => !oldBookStable.has(stable(row))).length,
        anomalousCount,
        legacyCount,
        unknownOrCrossCount,
      },
      anomalies,
      notices,
    );
  }
  return bookRowsByBook;
}

function collectOtherHealthyBookRegexes(
  found: Discovery,
  projectId: string,
  targetBook: string | null,
  sourceBook: string | null,
  intent: InstallIntent,
  old: Group | null | undefined,
  oldRegexStable: ReadonlySet<string>,
): Set<string> {
  const result = new Set<string>();
  if (intent.action !== "uninstall" && !(intent.action === "update" && old && old.regex.length > 0)) {
    return result;
  }
  for (const group of found.groups.values()) {
    if (group === old || group.invalid || group.instance.projectId !== projectId) continue;
    const wb = group.instance.location.worldbook;
    if (!wb || wb === targetBook || wb === sourceBook || !group.regex.length) continue;
    for (const row of group.regex) {
      const sig = stable(row);
      if (!oldRegexStable.has(sig)) result.add(sig);
    }
  }
  return result;
}

function classifyCardRegexes(snapshot: Snapshot, found: Discovery, projectId: string) {
  const idCounts = new Map<string, number>();
  const allOwnedForId = new Map<string, boolean>();
  const classifications = snapshot.regex.map((row) => {
    const id = typeof row.id === "string" ? row.id : "";
    idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    const ownership = classifyRegexRow(row, snapshot.character, found.regexClaims);
    const isTargetOwned = ownership.kind === "owned" && ownership.projectId === projectId;
    allOwnedForId.set(id, (allOwnedForId.get(id) ?? true) && isTargetOwned);
    return { row, id, ownership };
  });
  return { idCounts, allOwnedForId, classifications };
}

function isSelfIdentifyingRegexId(id: string, projectId: string): boolean {
  if (ruleIdentity(id, "")?.projectId === projectId) return true;
  try {
    if (regexIdentity({ id })?.projectId === projectId) return true;
  } catch {
    if (unversionedRegexProject({ id }) === projectId) return true;
  }
  return false;
}

function isUntouchableCardRegex(
  id: string,
  projectId: string,
  globalIds: ReadonlySet<string>,
  idCounts: ReadonlyMap<string, number>,
  allOwnedForId: ReadonlyMap<string, boolean>,
): boolean {
  if (!id || globalIds.has(id)) return true;
  if ((idCounts.get(id) ?? 0) > 1) {
    // Only self-identifying Workshop IDs (cw2_ / creative_workshop:<projectId>:...) prove every duplicate belongs to projectId.
    return !allOwnedForId.get(id) || !isSelfIdentifyingRegexId(id, projectId);
  }
  return false;
}

function trackNativeRuleCopy(
  id: string,
  character: string,
  seenCopyIds: Set<string>,
  seenRuleKeys: Set<string>,
): boolean {
  const native = ruleIdentity(id, character);
  if (native?.regexCopy) seenCopyIds.add(native.regexCopy);
  if (!native?.key) return false;
  const isDup = seenRuleKeys.has(native.key);
  seenRuleKeys.add(native.key);
  return isDup;
}

function collectRegexCleanup(
  snapshot: Snapshot,
  found: Discovery,
  projectId: string,
  targetBook: string | null,
  sourceBook: string | null,
  intent: InstallIntent,
  old: Group | null | undefined,
  anomalies: InstallPreviewAnomaly[],
  notices: InstallPreviewNotice[],
) {
  const regexRows: Row[] = [];
  const ambiguousDuplicateRegexIds = new Set<string>();
  let reusableCopyId: string | undefined;
  let forceFreshRegexCopy = false;

  const usesRegex = intent.action !== "migrate" && Boolean(intent.files?.regex || old?.regex.length);
  if (!usesRegex || !snapshot.character) {
    return { regexRows, reusableCopyId, forceFreshRegexCopy, ambiguousDuplicateRegexIds };
  }

  const { idCounts, allOwnedForId, classifications } = classifyCardRegexes(snapshot, found, projectId);
  const globalIds = new Set(snapshot.globalRegexIds ?? []);
  const oldRegexStable = new Set((old?.regex ?? []).map(stable));
  const otherBookRegexStable = collectOtherHealthyBookRegexes(
    found,
    projectId,
    targetBook,
    sourceBook,
    intent,
    old,
    oldRegexStable,
  );

  let ownedLegacyCount = 0;
  let ownedDuplicateCount = 0;
  let ownedExtraCount = 0;
  let ownedCorruptCount = 0;
  let untouchedCollisionCount = 0;
  let crossProjectRegexCount = 0;
  const seenCopyIds = new Set<string>();
  const seenRuleKeys = new Set<string>();
  let hasDuplicateRuleKey = false;

  for (const { row, id, ownership } of classifications) {
    if (ownership.kind === "cross_project_conflict" && ownership.projectIds.includes(projectId)) {
      crossProjectRegexCount += 1;
      continue;
    }
    if (ownership.kind !== "owned" || ownership.projectId !== projectId) continue;
    if (otherBookRegexStable.has(stable(row))) continue;

    if (isUntouchableCardRegex(id, projectId, globalIds, idCounts, allOwnedForId)) {
      untouchedCollisionCount += 1;
      ambiguousDuplicateRegexIds.add(id);
      forceFreshRegexCopy = true;
      continue;
    }

    regexRows.push(row);
    if ((idCounts.get(id) ?? 0) > 1) {
      ownedDuplicateCount += 1;
      forceFreshRegexCopy = true;
    }
    if (!oldRegexStable.has(stable(row))) ownedExtraCount += 1;
    if (ownership.trust === "anomalous" && ownership.anomalyKind === "corrupted_artifact") ownedCorruptCount += 1;
    if (ownership.anomalyKind === "legacy_format") ownedLegacyCount += 1;
    if (trackNativeRuleCopy(id, snapshot.character, seenCopyIds, seenRuleKeys)) hasDuplicateRuleKey = true;
  }

  if (seenCopyIds.size === 1 && !forceFreshRegexCopy && !hasDuplicateRuleKey) {
    reusableCopyId = seenCopyIds.values().next().value;
  } else if (seenCopyIds.size > 1 || hasDuplicateRuleKey) {
    forceFreshRegexCopy = true;
    ownedDuplicateCount += Math.max(1, seenCopyIds.size - 1);
  }

  appendRegexCleanupDisclosures(
    intent,
    old,
    {
      regexCount: regexRows.length,
      ownedDuplicateCount,
      ownedExtraCount,
      ownedLegacyCount,
      ownedCorruptCount,
      untouchedCollisionCount,
      crossProjectRegexCount,
    },
    anomalies,
    notices,
  );
  return { regexRows, reusableCopyId, forceFreshRegexCopy, ambiguousDuplicateRegexIds };
}

function appendRegexCleanupDisclosures(
  intent: InstallIntent,
  old: Group | null | undefined,
  counts: {
    regexCount: number;
    ownedDuplicateCount: number;
    ownedExtraCount: number;
    ownedLegacyCount: number;
    ownedCorruptCount: number;
    untouchedCollisionCount: number;
    crossProjectRegexCount: number;
  },
  anomalies: InstallPreviewAnomaly[],
  notices: InstallPreviewNotice[],
) {
  const isFreshInstall = intent.action === "install" && !old;
  if (isFreshInstall && counts.regexCount > 0) {
    anomalies.push({
      kind: "existing_copy",
      scope: "regex",
      count: counts.regexCount,
      summary: `当前角色卡已存在该作品的 ${counts.regexCount} 条旧正则，确认后将清理旧规则并替换为本次版本。`,
    });
  } else if (
    !isFreshInstall &&
    (counts.ownedDuplicateCount > 0 || counts.ownedExtraCount > 0) &&
    intent.action !== "uninstall"
  ) {
    anomalies.push({
      kind: "duplicate_entries",
      scope: "regex",
      count: Math.max(counts.ownedDuplicateCount, counts.ownedExtraCount),
      summary: "当前角色卡存在该作品的重复或残留正则，确认后将清理多余副本并重新写入。",
    });
  }
  if (counts.ownedLegacyCount > 0 && intent.action !== "uninstall") {
    anomalies.push({
      kind: "legacy_format",
      scope: "regex",
      count: counts.ownedLegacyCount,
      summary: `当前角色卡包含 ${counts.ownedLegacyCount} 条旧版正则或旧版记录，确认后将清理并升级为新版规则。`,
    });
  }
  if (counts.ownedCorruptCount > 0 && intent.action !== "uninstall") {
    anomalies.push({
      kind: "corrupted_artifact",
      scope: "regex",
      count: counts.ownedCorruptCount,
      summary: `当前角色卡存在 ${counts.ownedCorruptCount} 条记录异常的旧正则，确认后将一并清理并重新写入。`,
    });
  }
  if (counts.untouchedCollisionCount > 0 || counts.crossProjectRegexCount > 0) {
    notices.push({
      kind: "unknown_ownership",
      message: `当前角色卡存在与全局正则同编号或无法确认唯一归属的旧正则，工坊已原样保留未改动并新增本次规则。${REGEX_PANEL_GUIDANCE}`,
    });
  }
}

function collectStartCleanup(
  snapshot: Snapshot,
  projectId: string,
  intent: InstallIntent,
  old: Group | null | undefined,
  anomalies: InstallPreviewAnomaly[],
  notices: InstallPreviewNotice[],
): string[] {
  const startExtraKeys: string[] = [];
  const usesStart = intent.action !== "migrate" && Boolean(intent.files?.start || old?.start);
  if (!usesStart || !snapshot.character) return startExtraKeys;

  const inspected = inspectExternalPackContainer("start", snapshot.packs?.start ?? null);
  if (!inspected.ok) return startExtraKeys;

  const canonicalSlotKey = `${PACK_SLOTS.start.idPrefix}${projectId}`;
  let hasCorruptedStart = false;
  let hasExistingStart = false;
  let hasCrossProjectStart = false;

  for (const [key, rawValue] of Object.entries(inspected.external)) {
    const ownership = classifyStartPackEntry(key, rawValue);
    if (ownership.kind === "owned" && ownership.projectId === projectId) {
      if (key !== canonicalSlotKey) {
        startExtraKeys.push(key);
        hasCorruptedStart = true;
      } else {
        hasExistingStart = true;
        if (ownership.trust === "anomalous") hasCorruptedStart = true;
      }
    } else if (ownership.kind === "cross_project_conflict" && ownership.projectIds.includes(projectId)) {
      hasCrossProjectStart = true;
    }
  }
  if (hasCorruptedStart && intent.action !== "uninstall") {
    anomalies.push({
      kind: "corrupted_artifact",
      scope: "start",
      summary: "当前角色卡存在该作品损坏或位置异常的旧开局设定，确认后将清理并写入干净版本。",
    });
  } else if (intent.action === "install" && hasExistingStart) {
    anomalies.push({
      kind: "existing_copy",
      scope: "start",
      summary: "当前角色卡已存在该作品的开局设定，确认后将直接替换为本次版本。",
    });
  }
  if (hasCrossProjectStart) {
    notices.push({
      kind: "unknown_ownership",
      message: "当前角色卡存在无法确认唯一归属的开局设定槽位，工坊已原样保留未改动。",
    });
  }
  return startExtraKeys;
}

export function collectProjectCleanupTargets(
  snapshot: Snapshot,
  found: Discovery,
  projectId: string,
  target: { worldbook: string | null; character: string | null },
  intent: InstallIntent,
  old: Group | null | undefined,
): ProjectCleanupCollection {
  const anomalies: InstallPreviewAnomaly[] = [];
  const notices: InstallPreviewNotice[] = [];
  const sourceBook = old?.instance.location.worldbook ?? null;
  const targetBook = target.worldbook;

  const bookRowsByBook = collectWorldbookCleanup(
    snapshot,
    projectId,
    targetBook,
    sourceBook,
    intent,
    old,
    anomalies,
    notices,
  );
  const regexCleanup = collectRegexCleanup(
    snapshot,
    found,
    projectId,
    targetBook,
    sourceBook,
    intent,
    old,
    anomalies,
    notices,
  );
  const startExtraKeys = collectStartCleanup(snapshot, projectId, intent, old, anomalies, notices);

  const usesRegex = intent.action !== "migrate" && Boolean(intent.files?.regex || old?.regex.length);
  const usesStart = intent.action !== "migrate" && Boolean(intent.files?.start || old?.start);
  const recordIds = addRecordCleanupIds(
    snapshot,
    found,
    projectId,
    targetBook,
    sourceBook,
    old,
    usesRegex || usesStart,
    anomalies,
  );
  const manifestProjectId = usesRegex && snapshot.character ? projectId : undefined;

  return {
    cleanup: {
      bookRowsByBook,
      regexRows: regexCleanup.regexRows,
      startExtraKeys,
      recordIds,
      ...(manifestProjectId ? { manifestProjectId } : {}),
    },
    anomalies,
    notices,
    reusableCopyId: regexCleanup.reusableCopyId,
    forceFreshRegexCopy: regexCleanup.forceFreshRegexCopy,
    ambiguousDuplicateRegexIds: regexCleanup.ambiguousDuplicateRegexIds,
  };
}
