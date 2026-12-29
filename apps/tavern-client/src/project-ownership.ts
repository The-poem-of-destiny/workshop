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
import { inspectEntryMetadataProjects, isIndex, readIndex } from "./workshop-yaml.js";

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
    // Any unreadable identity block could belong to a different project.
    const [projectId] = projectIds;
    if (contentMeta.hasUnparseable) {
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

// Evidence for a record-only operation: content and index membership of one project.
export function projectBookEvidence(
  rows: Row[],
  projectId: string,
  payload: (row: Row) => unknown = (row) => row,
  knownRemoved = false,
) {
  let unknownOwner = false;
  const entries = rows.filter((row) => {
    const owner = classifyWorldbookRow(row);
    if (owner.kind === "owned" && owner.projectId === projectId && owner.trust === "healthy") return true;
    if (
      (owner.kind === "owned" && owner.projectId === projectId) ||
      (owner.kind === "cross_project_conflict" && owner.projectIds.includes(projectId))
    )
      throw new Error("无法核实该作品的世界书条目归属，请重新扫描。");
    if (owner.kind === "unknown" && owner.reason) {
      const hints = [
        ...inspectEntryMetadataProjects(String(row.content ?? "")).projectIds,
        row.extra?.cw_project_id,
        row.extensions?.cw_project_id,
      ].filter(Boolean);
      if (hints.includes(projectId)) throw new Error("无法核实该作品的世界书条目归属，请重新扫描。");
      if (!hints.length) unknownOwner = true;
    }
    return false;
  });
  // Unknown unattributed metadata is not evidence against a known present copy,
  // but it also cannot prove the project is absent from a migration side.
  // knownRemoved is only valid for a writer separately verifying the actual
  // reviewed native keys were removed; record-only recovery stays strict.
  if (!entries.length && unknownOwner && !knownRemoved)
    throw new Error("无法核实该作品是否已从世界书移除，请重新扫描。");
  return stable({
    entries: entries.map((row) => stable(payload(row))).sort(),
    index: readIndex(rows).find((item) => item.project_id === projectId),
  });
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
    if (isPlainRecord(rawValue) && rawValue.id != null && rawValue.id !== key) {
      return { kind: "unknown", reason: "开局设定槽位与内部标识不一致，无法确认归属，请先备份并核对。" };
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

export function cleanLegacyRegexManifestRows(
  rows: Row[],
  character: string | null,
  old: Group | null | undefined,
  cleanup?: CleanupTargets,
  reviewedClaim?: (uid: unknown, claim: unknown) => void,
): { rows: Row[]; changed: boolean } {
  if (!character || !cleanup?.manifestProjectId || !cleanup.regexRows.length) return { rows, changed: false };
  const selectedIds = new Set(cleanup.regexRows.map((rule) => rule.id));
  const version = old?.instance.source === "legacy" && old.regex.length ? old.instance.version : undefined;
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
        record.projectId !== cleanup.manifestProjectId ||
        !Array.isArray(record.entries) ||
        !record.entries.length ||
        !record.entries.every(
          (entry) =>
            typeof entry?.regexId === "string" &&
            selectedIds.has(entry.regexId) &&
            (!version || (entry.installedVersion ?? record.installedVersion) === version),
        ),
    );
    if (remaining.length === manifest.projects.length) {
      next.push(row);
      continue;
    }
    if (reviewedClaim) {
      const kept = new Set(remaining);
      for (const claim of manifest.projects) if (!kept.has(claim)) reviewedClaim(row.uid, claim);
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
  regexRows: Row[],
  usesStart: boolean,
  anomalies: InstallPreviewAnomaly[],
): string[] {
  const cleanupIds = new Set<string>();
  let pendingCount = 0;
  let duplicateRecordCount = 0;
  const affectedBooks = new Set<string>([targetBook, sourceBook].filter((name): name is string => Boolean(name)));
  const matchedBookRecordIds: string[] = [];
  const matchedStartRecordIds: string[] = [];
  const removedRegexIds = new Set(regexRows.map((row) => row.id));

  for (const [id, record] of Object.entries(snapshot.records)) {
    if (record.instance.projectId !== projectId) continue;
    const recBook = record.instance.location.worldbook;
    const recChar = record.instance.location.character;
    const touchesAffectedBook =
      Boolean(recBook && affectedBooks.has(recBook)) || Boolean(record.move && affectedBooks.has(record.move.source));
    const sameChar = !recChar || recChar === snapshot.character;
    const touchesCurrentCard =
      snapshot.character &&
      recChar === snapshot.character &&
      !recBook &&
      (!old || id === old.instance.instanceId) &&
      (usesStart || record.baseline.regex.length > 0) &&
      (usesStart || !record.baseline.start) &&
      record.baseline.regex.every((row) => removedRegexIds.has(row.id));
    const isVacant = found.vacantRecords.includes(id);

    // Never delete records that exclusively belong to another untouched worldbook or character.
    if (!touchesAffectedBook && !touchesCurrentCard && !isVacant) continue;
    if (!sameChar && !record.pending) continue;

    if (recBook && affectedBooks.has(recBook) && !isBookHistory(record)) matchedBookRecordIds.push(id);
    if (usesStart && recChar === snapshot.character && record.baseline.start != null) matchedStartRecordIds.push(id);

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

function collectPeerRegexes(
  found: Discovery,
  projectId: string,
  targetBook: string | null,
  old: Group | null | undefined,
  oldRegexStable: ReadonlySet<string>,
): Set<string> {
  const result = new Set<string>();
  const copies = new Set<string>();
  let linkedElsewhere = false;
  for (const group of found.groups.values()) {
    if (group === old || group.instance.projectId !== projectId) continue;
    const wb = group.instance.location.worldbook;
    if (wb && wb !== targetBook && group.regex.length) linkedElsewhere = true;
    for (const row of group.regex) {
      copies.add(ruleIdentity(row.id, "")?.regexCopy ?? group.instance.instanceId);
      const sig = stable(row);
      if (!oldRegexStable.has(sig)) result.add(sig);
    }
  }
  // A fresh install can replace a single existing copy after disclosure. With
  // multiple copies there is no selected owner, so require an explicit update.
  if (!old) {
    if (copies.size > 1) throw new Error("当前角色卡有该作品的多份正则，请在「已安装」中选择要更新的副本。");
    if (!linkedElsewhere) result.clear();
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

// The pending record may be the only remaining evidence for an ordinary UUID.
// If its ownership is uncertain, keep both the rule and the claim.
export function uncertainPendingRules(snapshot: Snapshot, found: Discovery, instanceId: string) {
  const record = snapshot.records[instanceId]!;
  const rows = [...(found.groups.get(instanceId)?.regex ?? []), ...record.baseline.regex];
  if (!rows.length) return false;
  const { projectId } = record.instance;
  const { idCounts, allOwnedForId } = classifyCardRegexes(snapshot, found, projectId);
  const globalIds = new Set(snapshot.globalRegexIds ?? []);
  return rows.some(
    ({ id = "" }) =>
      isUntouchableCardRegex(id, projectId, globalIds, idCounts, allOwnedForId) ||
      (!found.legacyRegexRecords && !isSelfIdentifyingRegexId(id, projectId)) ||
      found.regexClaims.get(id)?.some((claim) => claim.instanceId !== instanceId),
  );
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

function preserveUnverifiedRule(
  snapshot: Snapshot,
  old: Group | null | undefined,
  intent: InstallIntent,
  id: string,
  projectId: string,
  row: Row,
) {
  if (isSelfIdentifyingRegexId(id, projectId)) return false;
  if (old?.regex.includes(row) && (intent.action === "uninstall" || snapshot.records[old.instance.instanceId]))
    throw new Error("部分世界书或旧版正则清单无法核实，已保留原有正则，请核对后重试。");
  return true;
}

function collectRegexCleanup(
  snapshot: Snapshot,
  found: Discovery,
  projectId: string,
  targetBook: string | null,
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
  const peerRegexStable = collectPeerRegexes(found, projectId, targetBook, old, oldRegexStable);
  const hiddenRecords = new Map<Row, string[]>();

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
    if (peerRegexStable.has(stable(row))) continue;

    if (!found.legacyRegexRecords && preserveUnverifiedRule(snapshot, old, intent, id, projectId, row)) {
      crossProjectRegexCount += 1;
      continue;
    }
    if (isUntouchableCardRegex(id, projectId, globalIds, idCounts, allOwnedForId)) {
      untouchedCollisionCount += 1;
      ambiguousDuplicateRegexIds.add(id);
      forceFreshRegexCopy = true;
      continue;
    }

    const linkedIds = found.legacyRegexRecords?.get(row);
    if (linkedIds) {
      hiddenRecords.set(row, linkedIds);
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

  // Dropping one competing claim would let the other project silently take
  // ownership of the UUID on the next install.
  const removed = new Set(regexRows.map((row) => row.id));
  const removable = [...hiddenRecords].filter(([, ids]) => ids.length && ids.every((id) => removed.has(id)));
  regexRows.push(...removable.map(([row]) => row));
  ownedLegacyCount += removable.length;
  crossProjectRegexCount += hiddenRecords.size - removable.length;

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

function inspectStartCleanup(
  snapshot: Snapshot,
  projectId: string,
  intent: InstallIntent,
  old: Group | null | undefined,
  anomalies: InstallPreviewAnomaly[],
  notices: InstallPreviewNotice[],
) {
  const usesStart = intent.action !== "migrate" && Boolean(intent.files?.start || old?.start);
  if (!usesStart || !snapshot.character) return;

  const inspected = inspectExternalPackContainer("start", snapshot.packs?.start ?? null);
  if (!inspected.ok) return;

  const canonicalSlotKey = `${PACK_SLOTS.start.idPrefix}${projectId}`;
  let hasCorruptedStart = false;
  let hasExistingStart = false;
  let hasCrossProjectStart = false;

  for (const [key, rawValue] of Object.entries(inspected.external)) {
    const ownership = classifyStartPackEntry(key, rawValue);
    if (key === canonicalSlotKey && ownership.kind === "unknown") throw new Error(ownership.reason);
    if (ownership.kind === "owned" && ownership.projectId === projectId) {
      if (key !== canonicalSlotKey) {
        hasCrossProjectStart = true;
      } else {
        hasExistingStart = true;
        if (ownership.trust === "anomalous") hasCorruptedStart = true;
      }
    } else if (ownership.kind === "cross_project_conflict" && ownership.projectIds.includes(projectId)) {
      if (key === canonicalSlotKey) {
        throw new Error("开局设定槽位与内部标识指向不同作品，请先备份并在「已安装」中核对。");
      }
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
  const regexCleanup = collectRegexCleanup(snapshot, found, projectId, targetBook, intent, old, anomalies, notices);
  inspectStartCleanup(snapshot, projectId, intent, old, anomalies, notices);

  const usesRegex = intent.action !== "migrate" && Boolean(intent.files?.regex || old?.regex.length);
  const usesStart = intent.action !== "migrate" && Boolean(intent.files?.start || old?.start);
  const recordIds = addRecordCleanupIds(
    snapshot,
    found,
    projectId,
    targetBook,
    sourceBook,
    old,
    regexCleanup.regexRows,
    usesStart,
    anomalies,
  );
  const manifestProjectId = usesRegex && snapshot.character && found.legacyRegexRecords ? projectId : undefined;

  return {
    cleanup: {
      bookRowsByBook,
      regexRows: regexCleanup.regexRows,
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
