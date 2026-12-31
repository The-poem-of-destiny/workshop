import type { InstallAmbiguousItem, InstallLocation, InstallScan } from "@workshop/contracts/install";
import type { WorldbookRowTokenContribution } from "@workshop/domain";
import type { PackKind } from "@workshop/domain/start-pack";
import {
  activeLegacyRecords,
  bookDisplayName,
  bookRowDisplayName,
  combineWarnings,
  compareGroup,
  createRowTokenEstimator,
  createTimeSlicer,
  type DiscoverOptions,
  discoverStart,
  estimateGroupTokens,
  fnv1aHex,
  groupSampleEntries,
  hasCharacterRegexFailure,
  hasCharacterStartFailure,
  includeRecordedGroups,
  makeBookRemovalRepair,
  makeRegexRemovalRepair,
  matchingBookRecords,
  pickBestRecordId,
  rankDuplicateBookGroup,
  readFingerprint,
  regexRowDisplayName,
  type Suspect,
  scannedInstance,
  summarizeScanTokens,
  YIELD_CHECK_STRIDE,
} from "./install-discovery-helpers.js";
import {
  copy,
  countStartEntries,
  type Discovery,
  type Group,
  guidance,
  type Identity,
  type InstallHost,
  identity,
  isPendingCard,
  isRow,
  MANIFEST,
  REGEX_RECORD,
  REGEX_UNVERSIONED_REASON,
  type RecordSet,
  type RepairTarget,
  type Row,
  regexIdentity,
  type SessionComparison,
  type Snapshot,
  stable,
  unversionedRegexProject,
} from "./install-model.js";
import { reportMove } from "./move-recovery.js";
import { inspectExternalPackContainer } from "./pack-host.js";
import {
  classifyRegexRow,
  classifyStartPackEntry,
  classifyWorldbookRow,
  conflictingBookIdentities,
} from "./project-ownership.js";
import { reportMatchingRecord } from "./record-recovery.js";
import { collectRuleClaims } from "./regex-claims.js";
import { globalRuleIds, ruleIdentity } from "./regex-identity.js";
import { collectUnmanagedGroups } from "./unmanaged-duplicate.js";
import { isIndex, readIndex } from "./workshop-yaml.js";

export { hasCharacterRegexFailure, hasCharacterStartFailure };

// A chat display name can be the system speaker. Scans and bindings use the selected card's avatar.
export function selectedCharacter(context: ReturnType<NonNullable<typeof SillyTavern.getContext>> | undefined) {
  const id = context?.characterId;
  if (typeof id !== "number" && !(typeof id === "string" && /^\d+$/.test(id))) return null;
  const index = Number(id);
  if (!Number.isSafeInteger(index) || index < 0) return null;
  const card = context?.characters?.[index];
  if (!card?.avatar?.trim()) return null;
  return { avatar: card.avatar, name: card.name?.trim() || card.avatar };
}

export async function capture(
  host: InstallHost,
  selectedWorldbooks?: string[],
  expandingPreview?: Snapshot,
): Promise<Snapshot> {
  const allNames = [...host.names()].sort();
  const names =
    selectedWorldbooks === undefined
      ? allNames
      : (() => {
          const available = new Set(allNames);
          return [...new Set(selectedWorldbooks.filter((name) => available.has(name)))].sort();
        })();
  const character = host.character();
  if (expandingPreview && character !== expandingPreview.character) throw new Error("扫描期间角色已改变，请重新扫描");
  const books = new Map<string, Row[]>();
  const failures: InstallScan["failures"] = [];
  for (const name of names) {
    try {
      // Reuse only within a single preview. Confirmation reads every book independently.
      books.set(name, expandingPreview?.books.get(name) ?? copy(await host.book(name)));
    } catch (error) {
      failures.push({ location: name, reason: String(error) });
    }
  }
  let regex: Row[] = [];
  let regexFailed = false;
  try {
    if (character) regex = copy(host.regex());
  } catch (error) {
    regexFailed = true;
    failures.push({ location: `角色:${character} / 正则`, reason: String(error) });
  }
  let packs: Partial<Record<PackKind, unknown>> = { start: null };
  try {
    if (character && host.packs) packs = copy(host.packs());
  } catch (error) {
    failures.push({ location: `角色:${character} / 开局设定`, reason: String(error) });
  }
  // A move of a legacy UUID leaves its old book in the read-only record.
  // Verify that exact source without adding unrelated books to the player's scan.
  const extra = new Map<string, Row[] | undefined>();
  const records = await activeLegacyRecords(copy(host.records()), books, regex, character, async (source) => {
    if (!allNames.includes(source)) return [];
    if (names.includes(source)) return books.get(source);
    if (!extra.has(source)) {
      try {
        extra.set(source, await host.book(source));
      } catch (error) {
        extra.set(source, undefined);
        failures.push({ location: source, reason: String(error) });
      }
    }
    return extra.get(source);
  });
  if (character !== host.character()) throw new Error("扫描期间角色已改变，请重新扫描");
  const regexRewriteWarning = character && !regexFailed ? (host.regexRewriteWarning?.(character, regex) ?? null) : null;
  return {
    names,
    availableNames: allNames,
    character,
    books,
    regex,
    packs,
    failures,
    bindings: copy(host.bindings()),
    records,
    regexRewriteWarning,
    regexSubstitutions: character && !regexFailed ? host.regexSubstitutions?.(character) : undefined,
    globalRegexIds: character ? globalRuleIds(host) : [],
  };
}

function legacyRegexAssignments(snapshot: Snapshot, assigned: ReturnType<typeof collectRuleClaims>, suspect: Suspect) {
  const { books, character, regex } = snapshot;
  const parseRecord = (input: unknown, staged: Map<string, Identity>) => {
    if (!isRow(input)) throw new Error("正则记录格式错误");
    const record = input;
    if (
      record.schemaVersion !== 1 ||
      typeof record.projectId !== "string" ||
      !record.projectId ||
      !Array.isArray(record.entries) ||
      typeof record.installedVersion !== "string" ||
      !record.installedVersion
    )
      throw new Error("正则记录缺少可靠身份或版本");
    const keys = new Set<string>();
    for (const entry of record.entries) {
      if (
        typeof entry?.regexId !== "string" ||
        !entry.regexId.trim() ||
        ruleIdentity(entry.regexId, character ?? "") ||
        typeof entry.entryKey !== "string" ||
        !entry.entryKey.trim() ||
        (entry.installedVersion != null &&
          (typeof entry.installedVersion !== "string" || !entry.installedVersion.trim())) ||
        keys.has(entry.entryKey) ||
        staged.has(entry.regexId)
      )
        throw new Error("正则记录存在重复身份");
      keys.add(entry.entryKey);
      staged.set(entry.regexId, {
        projectId: record.projectId,
        version: entry.installedVersion ?? record.installedVersion,
        key: entry.entryKey,
        format: "legacy",
      });
    }
  };
  // A rejected manifest must not grant ownership of any earlier entries.
  const assignManifest = (projects: unknown[]) => {
    const staged = new Map<string, Identity>();
    for (const record of projects) parseRecord(record, staged);
    for (const [key, identity] of staged) assigned.add(key, identity);
    return [...staged.keys()];
  };
  for (const [name, rows] of books)
    for (const [index, row] of rows.entries()) {
      if (!String(row.content ?? "").startsWith(MANIFEST)) continue;
      try {
        const manifest: unknown = JSON.parse(String(row.content).slice(MANIFEST.length));
        if (!isRow(manifest)) throw new Error("角色卡正则记录格式错误");
        if (manifest.characterAvatar !== character) continue;
        if (
          row.enabled !== false ||
          manifest.schemaVersion !== 1 ||
          !Array.isArray(manifest.pending) ||
          manifest.pending.length ||
          !Array.isArray(manifest.projects)
        )
          throw new Error("角色卡正则记录异常或写入未完成");
        assignManifest(manifest.projects);
      } catch (error) {
        const displayBook = bookDisplayName(name);
        suspect(`${name} / ${row.uid ?? index}`, String(error), {
          targetName: `世界书「${displayBook}」· 旧版正则清单条目`,
          guidance:
            "这是一条已损坏的旧版隐藏正则清单，不含剧情正文且不会阻断正常安装。预览确认后可一键移除，不影响其他条目。",
          repair: makeBookRemovalRepair(
            name,
            row,
            index,
            `移除世界书「${displayBook}」中损坏的旧版正则清单，保留其他条目`,
          ),
        });
      }
    }
  const recordRows = new Map<Row, string[]>();
  for (const row of regex)
    if (String(row.replace_string ?? "").startsWith(REGEX_RECORD)) {
      try {
        const record: unknown = JSON.parse(String(row.replace_string).slice(REGEX_RECORD.length));
        if (!isRow(record) || row.enabled !== false || row.id !== record.projectId)
          throw new Error("正则记录启用或身份不一致");
        recordRows.set(row, assignManifest([record]));
      } catch (error) {
        const scriptLabel = regexRowDisplayName(row);
        const repair = makeRegexRemovalRepair(
          character,
          row,
          snapshot.regexRewriteWarning,
          `移除当前角色卡中损坏的旧版正则记录「${scriptLabel}」，保留其他正则`,
        );
        suspect(`角色:${character} / ${row.id ?? ""}`, String(error), {
          targetName: `当前角色卡 · 旧版正则记录「${scriptLabel}」`,
          guidance: "这是一条已损坏的旧版隐藏正则记录，不会阻断其他模组安装。预览确认后可一键移除，保留其他正则。",
          ...(repair ? { repair } : {}),
        });
      }
    }
  return recordRows;
}

/** Read-only ownership evidence for manual association. Conflicts never grant ownership. */
export function manualRegexClaims(snapshot: Snapshot): Set<string> {
  const assigned = collectRuleClaims(snapshot);
  let unreadable = false;
  legacyRegexAssignments(snapshot, assigned, () => {
    unreadable = true;
  });
  if (unreadable) throw new Error("当前角色有无法核对的旧版正则记录，请先在已安装模组中检查。");
  return new Set(
    snapshot.regex.flatMap((row) => (row.id && assigned.resolve(row.id, () => {}) !== undefined ? [row.id] : [])),
  );
}

// A matching index alone cannot authorize touching a rule on this card.
// Require the same copy in every live entry, the book index and the actual rule ID.
function linkedRules(snapshot: Snapshot, groups: Map<string, Group>) {
  const links = new Map<string, Group[]>();
  const indices = new Map<string, ReturnType<typeof readIndex>>();
  for (const group of groups.values()) {
    const { location, projectId, version } = group.instance;
    if (!location.worldbook || group.invalid || !group.book.length) continue;
    try {
      const items = indices.get(location.worldbook) ?? readIndex(snapshot.books.get(location.worldbook) ?? []);
      indices.set(location.worldbook, items);
      const indexed = items.find((entry) => entry.project_id === projectId && entry.version_id === version);
      group.comparison = readFingerprint(indexed?.fingerprint);
      const slot = indexed?.start_slot;
      if (slot && group.book.every((row) => identity(row)?.startSlot === slot)) group.startSlot = slot;
      const copy = indexed?.regex_copy;
      if (!copy || !group.book.every((row) => identity(row)?.regexCopy === copy)) continue;
      group.regexCopy = copy;
      const key = projectId + ":" + copy;
      const list = links.get(key) ?? [];
      list.push(group);
      links.set(key, list);
    } catch {
      // Invalid indices are diagnosed by the book scan. Do not infer a link.
    }
  }
  return links;
}

function selectRuleIdentity(
  row: Row,
  native: Identity | undefined,
  mapped: Identity | undefined,
  snapshot: Snapshot,
  groups: Map<string, Group>,
) {
  const record = mapped?.instanceId ? snapshot.records[mapped.instanceId] : undefined;
  // Old book → card transitions could leave a card-only pair under a former
  // book ID. The exact card rule claim still joins that opening to its rules.
  if (
    native &&
    (!record || (!record.pending && record.instance.location.worldbook && !groups.has(record.instance.instanceId)))
  )
    return native;
  return mapped ?? native ?? regexIdentity(row);
}

function discoverRegex(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  add: (row: Row, id: Identity, location: InstallLocation, kind: "book" | "regex") => void,
  suspect: Suspect,
) {
  const { character, regex } = snapshot;
  const assigned = collectRuleClaims(snapshot);
  const links = linkedRules(snapshot, groups);
  let complete = snapshot.books.size === (snapshot.availableNames ?? snapshot.names).length;
  const recordRows = legacyRegexAssignments(snapshot, assigned, (...args) => {
    complete = false;
    suspect(...args);
  });
  for (const row of regex) {
    if (recordRows.has(row)) continue;
    try {
      const mapped = assigned.resolve(String(row.id), suspect);
      if (mapped === null) continue;
      const native = character ? ruleIdentity(row.id, character) : undefined;
      if (native && mapped && mapped.projectId !== native.projectId) {
        suspect(`角色:${character} / ${row.id}`, "正则编号与旧记录的项目冲突", {
          guidance:
            "多份不同作品的旧记录同时引用了这条正则。工坊会原样保留该正则，请核对后在酒馆「正则」面板手动处理。",
        });
        continue;
      }
      const linkedGroups = native ? links.get(native.projectId + ":" + native.regexCopy) : undefined;
      if (native && linkedGroups && linkedGroups.length > 0) {
        for (const linked of linkedGroups) {
          add(
            row,
            { ...native, instanceId: linked.instance.instanceId, version: linked.instance.version },
            { worldbook: null, character },
            "regex",
          );
        }
        continue;
      }
      const id = selectRuleIdentity(row, native, mapped, snapshot, groups);
      if (id) add(row, id, { worldbook: null, character }, "regex");
    } catch (error) {
      const project =
        error instanceof Error && error.message === REGEX_UNVERSIONED_REASON ? unversionedRegexProject(row) : undefined;
      const scriptLabel = regexRowDisplayName(row);
      const repair = makeRegexRemovalRepair(character, row, snapshot.regexRewriteWarning);
      suspect(`角色:${character} / ${row.id}`, String(error), {
        ...(project ? { projectId: project } : {}),
        targetName: `当前角色卡 · 正则「${scriptLabel}」`,
        guidance: project
          ? "这条旧版工坊正则缺少有效版本或安装记录。重新安装或更新对应模组时会自动清理并覆盖，也可在此预览确认后一键移除。"
          : "这条旧版工坊正则无法确认归属，工坊不会自动删除或阻断安装。如需清理，请核对后在酒馆「正则」面板手动移除或在此预览清理。",
        ...(repair ? { repair } : {}),
      });
    }
  }
  return { ...assigned, legacyRegexRecords: complete ? recordRows : null };
}

function linkCardOpenings(snapshot: Snapshot, groups: Map<string, Group>) {
  const { character } = snapshot;
  for (const group of groups.values()) {
    const { instanceId, projectId, location } = group.instance;
    if (!character || location.worldbook || snapshot.records[instanceId] || !group.regex.length) continue;
    const slot = "cw:" + projectId;
    if (group.regex.every((row) => ruleIdentity(row.id, character)?.startSlot === slot)) group.startSlot = slot;
  }
}

function collectVacantRecords(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  health: {
    conflicted: Set<string>;
    regexClaims: Map<string, Identity[]>;
    startContainerReasons: Set<string>;
  },
): string[] {
  const { records, character } = snapshot;
  const vacantRecords: string[] = [];
  const regexReadOk = Boolean(character) && !hasCharacterRegexFailure(snapshot);
  const startReadOk =
    Boolean(character) && !hasCharacterStartFailure(snapshot) && health.startContainerReasons.size === 0;
  const inspectedStart = startReadOk ? inspectExternalPackContainer("start", snapshot.packs?.start ?? null) : null;
  for (const [id, record] of Object.entries(records)) {
    if ((!record.pending && !record.scriptSnapshot) || record.move || health.conflicted.has(id)) continue;
    // Card installs have no book index to supersede an interrupted claim.
    // Keep its existing clear-pending action even when the player removed all rows.
    if (isPendingCard(record)) continue;
    if (record.instance.location.character && record.instance.location.character !== character) continue;
    const projectId = record.instance.projectId;
    const wb = record.instance.location.worldbook;
    const bookRows = wb ? snapshot.books.get(wb) : undefined;
    const hasOwnedBookRow = Boolean(
      bookRows?.some((row) => {
        const owned = classifyWorldbookRow(row);
        return owned.kind === "owned" && owned.projectId === projectId;
      }),
    );
    const wbHealthy =
      !wb || (snapshot.books.has(wb) && !snapshot.failures.some((f) => f.location === wb) && !hasOwnedBookRow);
    const needsRegex = Boolean(record.baseline.regex.length);
    const needsStart = Boolean(record.baseline.start);
    const hasOwnedRegexRow = Boolean(
      regexReadOk &&
        snapshot.regex.some((row) => {
          const owned = classifyRegexRow(row, character, health.regexClaims);
          return owned.kind === "owned" && owned.projectId === projectId;
        }),
    );
    const hasOwnedStartSlot = Boolean(
      inspectedStart?.ok &&
        Object.entries(inspectedStart.external).some(([key, val]) => {
          const owned = classifyStartPackEntry(key, val);
          return owned.kind === "owned" && owned.projectId === projectId;
        }),
    );
    const regexHealthy = !needsRegex || (regexReadOk && !hasOwnedRegexRow);
    const startHealthy = !needsStart || (startReadOk && !hasOwnedStartSlot);
    if (!wbHealthy || !regexHealthy || !startHealthy) continue;
    const group = groups.get(id);
    if (!group?.book.length && !group?.regex.length && !group?.start) {
      vacantRecords.push(id);
      groups.delete(id);
    }
  }
  return vacantRecords;
}

function pendingRepairSummary(group: Group, crossCharacter: boolean, missingBooks: readonly string[]): string {
  const parts: string[] = [];
  if (group.book.length > 0 && group.instance.location.worldbook) {
    parts.push(`世界书「${bookDisplayName(group.instance.location.worldbook)}」中 ${group.book.length} 条残留条目`);
  }
  if (!crossCharacter && group.regex.length > 0) parts.push(`当前角色卡中 ${group.regex.length} 条残留正则`);
  if (!crossCharacter && group.start) parts.push("当前角色卡中的残留开局设定");
  if (parts.length > 0) {
    const sharing = !crossCharacter && (group.regex.length || group.start) ? "，保留可能共用的正则和开局设定" : "";
    return `清理未完成的安装记录及 ${parts.join("、")}${sharing}，清理后可重新安装`;
  }
  if (missingBooks.length > 0) {
    return "清理原世界书已删除的失效中断记录，清理后可恢复正常安装";
  }
  return "清理未完成的安装记录（不含残留条目），清理后可恢复正常安装";
}

function canRepairPendingInSnapshot(
  snapshot: Snapshot,
  group: Group,
  record: RecordSet | undefined,
  startContainerReasons: ReadonlySet<string>,
): { canRepair: boolean; crossCharacter: boolean; missingBooks: string[] } {
  const recordChar = group.instance.location.character;
  const recordBook = group.instance.location.worldbook;
  const crossCharacter = Boolean(recordChar && recordChar !== snapshot.character);
  const availableSet = new Set(snapshot.availableNames ?? snapshot.names);

  const requiredBooks = new Set<string>();
  if (recordBook) requiredBooks.add(recordBook);
  for (const book of group.seenBooks ?? []) requiredBooks.add(book);
  const missingBooks: string[] = [];
  for (const book of requiredBooks) {
    if (!availableSet.has(book)) {
      missingBooks.push(book);
      continue;
    }
    if (!snapshot.books.has(book) || snapshot.failures.some((f) => f.location === book)) {
      return { canRepair: false, crossCharacter, missingBooks };
    }
  }

  if (!crossCharacter) {
    const needsRegex = Boolean(group.regex.length || (recordChar && record?.baseline.regex.length));
    const needsStart = Boolean(group.start || (recordChar && record?.baseline.start));
    if (needsRegex && (!snapshot.character || hasCharacterRegexFailure(snapshot))) {
      return { canRepair: false, crossCharacter, missingBooks };
    }
    if (needsStart && (!snapshot.character || hasCharacterStartFailure(snapshot) || startContainerReasons.size > 0)) {
      return { canRepair: false, crossCharacter, missingBooks };
    }
  }

  return { canRepair: true, crossCharacter, missingBooks };
}

function reportPendingGroup(
  id: string,
  group: Group,
  snapshot: Snapshot,
  startContainerReasons: ReadonlySet<string>,
  suspect: Suspect,
) {
  const { character, records } = snapshot;
  const record = records[id];
  if (record?.move) return reportMove(id, record, snapshot, suspect);
  const recordChar = group.instance.location.character;
  const projectId = group.instance.projectId;
  const { canRepair, crossCharacter, missingBooks } = canRepairPendingInSnapshot(
    snapshot,
    group,
    record,
    startContainerReasons,
  );
  if (
    record &&
    canRepair &&
    !crossCharacter &&
    !missingBooks.length &&
    reportMatchingRecord(id, record, group, snapshot, suspect)
  )
    return;
  const repairId = `clear-pending:${id}`;
  const warning = combineWarnings(
    crossCharacter
      ? "该记录原关联另一张角色卡；清理只会移除当前可见世界书残留并删除中断记录，不会改动当前角色卡，若原角色卡仍存在请切回核对。"
      : undefined,
    missingBooks.length > 0
      ? `原世界书「${bookDisplayName(missingBooks[0]!)}」已不存在或已改名，清理将移除失效的中断记录；若原书仅被改名，请另行核对改名后的世界书。`
      : undefined,
    !crossCharacter && group.regex.length > 0 ? snapshot.regexRewriteWarning : undefined,
  );
  const pendingRepair = canRepair
    ? {
        descriptor: {
          id: repairId,
          kind: "clear-pending" as const,
          label: "预览并清理残留",
          summary: pendingRepairSummary(group, crossCharacter, missingBooks),
          ...(warning ? { warning } : {}),
          ...(group.instance.location.worldbook ? { worldbook: group.instance.location.worldbook } : {}),
          ...(recordChar ? { character: recordChar } : {}),
          instanceId: id,
        },
        target: { kind: "clear-pending" as const, instanceId: id },
      }
    : undefined;
  const pendingGuidance = canRepair
    ? crossCharacter
      ? "上次安装/更新在另一张角色卡上中途中断。预览确认后可清理当前可见的世界书残留并移除该中断记录，不会改动当前角色卡。"
      : missingBooks.length > 0
        ? "上次安装/更新中途中断，且原世界书已不存在或已改名。预览确认后可一键清理该失效记录及当前角色卡残留。"
        : "上次安装/更新未能完整结束（仅影响同一模组，不阻断其他模组安装）。预览确认后可一键清理该中断记录及已知残留条目，再重新安装。"
    : "上次安装/更新未能完整结束，且涉及的世界书不在本次完整扫描范围内。请勾选相关世界书后重新扫描，再进行清理。";
  const sample = group.book.length > 0 ? `（${groupSampleEntries(group)}）` : "";
  const recordBook = group.instance.location.worldbook;
  if (recordBook) {
    suspect(recordBook, "上次安装中途中断，完成状态待核对", {
      book: recordBook,
      projectId,
      targetName: `世界书「${bookDisplayName(recordBook)}」· 未完成的安装记录${sample}`,
      guidance: pendingGuidance,
      ...(pendingRepair ? { repair: pendingRepair } : {}),
    });
  }
  if (recordChar && recordChar === character) {
    suspect(`角色:${character}`, recordBook ? "存在未完成的角色内容安装记录" : "上次安装中途中断，完成状态待核对", {
      projectId,
      targetName: "当前角色卡 · 未完成的角色内容安装记录",
      guidance: pendingGuidance,
      ...(pendingRepair ? { repair: pendingRepair } : {}),
    });
  }
}

async function finalizeGroups(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  health: {
    conflicted: Set<string>;
    regexClaims: Map<string, Identity[]>;
    startContainerReasons: Set<string>;
    suspect: Suspect;
  },
  getRowContribution: (row: Row) => WorldbookRowTokenContribution,
  maybeYield: () => Promise<void>,
) {
  const { records } = snapshot;
  includeRecordedGroups(snapshot, groups);
  const vacantRecords = collectVacantRecords(snapshot, groups, health);
  for (const [id, group] of groups) {
    if (health.conflicted.has(id)) {
      group.invalid = true;
      continue;
    }
    if (records[id]?.pending) {
      reportPendingGroup(id, group, snapshot, health.startContainerReasons, health.suspect);
      group.invalid = true;
    }
    group.instance.entryCount = group.book.length;
    group.instance.regexCount = group.regex.length;
    group.instance.enabledRegexCount = group.regex.filter((row) => row.enabled !== false).length;
    group.instance.startCount = countStartEntries(group.start);
    // Derive source from live artifacts so converted/migrated groups reflect native format immediately.
    if (group.book.length > 0 || group.regex.length > 0 || group.start) {
      group.instance.source = group.bookFormat === "legacy" || group.regexFormat === "legacy" ? "legacy" : "native";
    }
    if (group.book.length > 0) {
      group.instance.tokenEstimate = await estimateGroupTokens(group.book, getRowContribution, maybeYield);
    } else {
      delete group.instance.tokenEstimate;
    }
    await maybeYield();
  }
  return vacantRecords;
}

function resolveInstanceId(
  id: Identity,
  source: "native" | "legacy",
  kind: "book" | "regex",
  location: InstallLocation,
  matchingRecords: [string, RecordSet][],
  records: Record<string, RecordSet>,
  groups: Map<string, Group>,
  character: string | null,
): string {
  if (id.instanceId) {
    const remembered = records[id.instanceId]?.instance;
    const rememberedMismatch = Boolean(
      remembered &&
        ((kind === "book" && remembered.location.worldbook !== location.worldbook) ||
          (kind === "regex" && remembered.location.character !== character)),
    );
    const existingGroup = groups.get(id.instanceId);
    const groupLocationMismatch = Boolean(
      existingGroup &&
        ((kind === "book" &&
          existingGroup.instance.location.worldbook &&
          existingGroup.instance.location.worldbook !== location.worldbook) ||
          (kind === "regex" &&
            existingGroup.instance.location.character &&
            existingGroup.instance.location.character !== character)),
    );
    if (!rememberedMismatch && !groupLocationMismatch) return id.instanceId;
  }
  if (matchingRecords.length === 1) {
    const [candidateId, candidateRecord] = matchingRecords[0]!;
    if (!(kind === "book" && candidateRecord.instance.source === "native" && source === "legacy")) {
      const existing = groups.get(candidateId);
      const sameFormatOrEmpty = !existing || existing.book.length === 0 || existing.bookFormat === source;
      if (sameFormatOrEmpty) return candidateId;
    }
  }
  if (source === "native" && kind === "book" && location.worldbook)
    return bookInstanceId(id.projectId, location.worldbook, records);
  const prefix = source === "native" ? "unrecorded" : "legacy";
  return `${prefix}:${encodeURIComponent(id.projectId)}:${kind}:${encodeURIComponent(location.worldbook ?? location.character ?? "")}`;
}

function rowTargetName(row: Row, location: InstallLocation, kind: "book" | "regex"): string {
  const rowLabel = kind === "book" ? bookRowDisplayName(row, 0) : regexRowDisplayName(row);
  return location.worldbook
    ? `世界书「${bookDisplayName(location.worldbook)}」· 条目「${rowLabel}」`
    : `当前角色卡 · 正则「${rowLabel}」`;
}

function instanceAssembler(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  suspect: Suspect,
  liveRegexIds: ReadonlySet<string>,
) {
  const { character, records } = snapshot;
  const seenKeys = new Map<string, Set<string>>();
  const reportedMultiRecords = new Set<string>();
  function reportDuplicates(
    row: Row,
    id: Identity,
    location: InstallLocation,
    instanceId: string,
    matchingRecords: [string, RecordSet][],
  ) {
    if (location.worldbook && !records[instanceId] && matchingRecords.length > 1) {
      const multiKey = `${location.worldbook}\0${id.projectId}`;
      if (!reportedMultiRecords.has(multiKey)) {
        reportedMultiRecords.add(multiKey);
        const keepInstanceId = pickBestRecordId(matchingRecords, "book", liveRegexIds);
        const pruneInstanceIds = matchingRecords
          .map(([recordId]) => recordId)
          .filter((recordId) => recordId !== keepInstanceId)
          .sort();
        const displayBook = bookDisplayName(location.worldbook);
        const repairId = `prune-records:book:${location.worldbook}:${id.projectId}:${fnv1aHex(pruneInstanceIds.join(","))}`;
        suspect(location.worldbook, "作品存在多份安装记录", {
          book: location.worldbook,
          projectId: id.projectId,
          targetName: `世界书「${displayBook}」· 重复安装记录（${bookRowDisplayName(row, 0)}）`,
          guidance:
            "该模组在本地存在多份重复安装记录，重新安装或更新时会自动清理，也可在此预览确认后一键清理冗余记录。",
          repair: {
            descriptor: {
              id: repairId,
              kind: "prune-records",
              label: "清理冗余记录",
              summary: `保留主安装记录并清理世界书「${displayBook}」中该模组的 ${pruneInstanceIds.length} 条冗余本地记录（不删正文与正则）`,
              worldbook: location.worldbook,
              entryName: bookRowDisplayName(row, 0),
            },
            target: { kind: "prune-records", keepInstanceId, pruneInstanceIds, mode: "book" },
          },
        });
      }
    }
  }
  function add(row: Row, id: Identity, location: InstallLocation, kind: "book" | "regex") {
    const matchingRecords = kind === "book" ? matchingBookRecords(records, id.projectId, location.worldbook) : [];
    const targetName = rowTargetName(row, location, kind);
    const source: "native" | "legacy" = id.format ?? (id.instanceId ? "native" : "legacy");
    const instanceId = resolveInstanceId(id, source, kind, location, matchingRecords, records, groups, character);
    reportDuplicates(row, id, location, instanceId, matchingRecords);
    let group = groups.get(instanceId);
    if (!group) {
      group = {
        instance: {
          instanceId,
          projectId: id.projectId,
          version: id.version,
          location,
          source,
          state: "baselineUnknown",
          entryCount: 0,
          regexCount: 0,
          startCount: 0,
        },
        book: [],
        regex: [],
        start: null,
      };
      groups.set(instanceId, group);
    }
    const old = group.instance;
    const remembered = records[instanceId]?.instance;
    if (remembered) {
      old.location = copy(remembered.location);
    }
    const keySet = seenKeys.get(`${instanceId}:${kind}`) ?? new Set<string>();
    const duplicate = keySet.has(id.key);
    keySet.add(id.key);
    seenKeys.set(`${instanceId}:${kind}`, keySet);
    if (
      old.projectId !== id.projectId ||
      old.version !== id.version ||
      (kind === "book" && old.location.worldbook && old.location.worldbook !== location.worldbook) ||
      duplicate
    ) {
      group.invalid = true;
      reportInstanceRowConflict(snapshot, character, row, id, location, kind, targetName, suspect);
    }
    if (kind === "book") {
      if (group.bookFormat === undefined || source === "legacy") group.bookFormat = source;
      old.location.worldbook = location.worldbook;
      if (location.worldbook) {
        if (!group.seenBooks) group.seenBooks = new Set();
        group.seenBooks.add(location.worldbook);
      }
    }
    if (kind === "regex") {
      if (group.regexFormat === undefined || source === "legacy") group.regexFormat = source;
      old.location.character = character;
    }
    group[kind].push(row);
  }
  return add;
}

function reportInstanceRowConflict(
  snapshot: Snapshot,
  character: string | null,
  row: Row,
  id: Identity,
  location: InstallLocation,
  kind: "book" | "regex",
  targetName: string,
  suspect: Suspect,
) {
  const repair =
    kind === "book" && location.worldbook
      ? makeBookRemovalRepair(
          location.worldbook,
          row,
          0,
          `移除世界书「${bookDisplayName(location.worldbook)}」中的冲突/重复条目「${bookRowDisplayName(row, 0)}」，保留其余条目`,
        )
      : makeRegexRemovalRepair(
          character,
          row,
          snapshot.regexRewriteWarning,
          `移除当前角色卡中的冲突/重复正则「${regexRowDisplayName(row)}」，保留其余正则`,
        );
  suspect(location.worldbook ?? `角色:${character}`, "安装记录、版本或条目信息存在冲突", {
    ...(kind === "book" && location.worldbook ? { book: location.worldbook } : {}),
    projectId: id.projectId,
    targetName,
    guidance:
      "该条目与同模组的其他条目存在重复键或版本冲突。重新安装或更新该模组时会自动清理并覆盖，也可在此预览确认后一键移除冲突条目。",
    ...(repair ? { repair } : {}),
  });
}

function inspectWorldbookEntry(
  name: string,
  row: Row,
  index: number,
  add: ReturnType<typeof instanceAssembler>,
  suspect: Suspect,
  entryKeys: Map<Row, string>,
) {
  const rowLabel = bookRowDisplayName(row, index);
  const displayBook = bookDisplayName(name);
  const targetName = `世界书「${displayBook}」· 条目「${rowLabel}」`;
  try {
    const id = identity(row);
    if (conflictingBookIdentities(row)) {
      const ownership = classifyWorldbookRow(row);
      const attributedProjectId = ownership.kind === "owned" ? ownership.projectId : undefined;
      suspect(`${name} / ${row.uid ?? index}`, "条目的身份载体相互冲突", {
        book: name,
        ...(attributedProjectId ? { projectId: attributedProjectId } : {}),
        targetName,
        guidance: attributedProjectId
          ? "该条目的新旧身份标记不一致，重新安装或更新对应模组时可自动清理并覆盖，也可在此预览确认后一键移除。"
          : "该条目的身份标记同时指向不同作品，工坊不会自动修改或删除，请先备份后再按需手动移除。",
        repair: makeBookRemovalRepair(name, row, index),
      });
      if (ownership.kind === "cross_project_conflict") return;
    }
    if (id) {
      entryKeys.set(row, id.key);
      add(row, id, { worldbook: name, character: null }, "book");
    }
  } catch (error) {
    const ownership = classifyWorldbookRow(row);
    const attributedProjectId = ownership.kind === "owned" ? ownership.projectId : undefined;
    suspect(`${name} / ${row.uid ?? index}`, String(error), {
      book: name,
      ...(attributedProjectId ? { projectId: attributedProjectId } : {}),
      targetName,
      guidance: attributedProjectId
        ? "该条目的工坊身份标记已损坏或不完整，重新安装或更新对应模组时可自动清理并覆盖，也可在此预览确认后一键移除。"
        : "该条目的工坊身份标记已损坏且无法确认归属，工坊不会自动修改或阻断安装，如需清理可在此预览确认后移除。",
      repair: makeBookRemovalRepair(name, row, index),
    });
  }
}

function reportDuplicateBookProjects(groups: Map<string, Group>, records: Record<string, RecordSet>, suspect: Suspect) {
  const bookGroupsByProject = new Map<string, [string, Group][]>();
  for (const [id, group] of groups) {
    const name = group.instance.location.worldbook;
    if (!name || !group.book.length) continue;
    const key = JSON.stringify([name, group.instance.projectId]);
    const list = bookGroupsByProject.get(key) ?? [];
    list.push([id, group]);
    bookGroupsByProject.set(key, list);
  }
  for (const list of bookGroupsByProject.values()) {
    if (list.length <= 1) continue;
    const ranked = [...list].sort((a, b) => {
      const sa = rankDuplicateBookGroup(a, records);
      const sb = rankDuplicateBookGroup(b, records);
      for (let i = 0; i < 4; i += 1) {
        if (sa[i] !== sb[i]) return (sb[i] as number) - (sa[i] as number);
      }
      return sa[4].localeCompare(sb[4]);
    });
    for (const [, group] of ranked) group.invalid = true;
    const [, primaryGroup] = ranked[0]!;
    const primarySample = groupSampleEntries(primaryGroup);
    for (const [extraId, extraGroup] of ranked.slice(1)) {
      const name = extraGroup.instance.location.worldbook!;
      const projectId = extraGroup.instance.projectId;
      const displayBook = bookDisplayName(name);
      const sample = groupSampleEntries(extraGroup);
      const sig = fnv1aHex(extraGroup.book.map(stable).sort().join("|"));
      const repairId = `remove-book-group:${name}:${projectId}:${sig}`;
      suspect(name, "同一世界书中存在重复安装的作品", {
        book: name,
        projectId,
        targetName: `世界书「${displayBook}」· 重复副本（${sample}）`,
        guidance: `同一模组在这本世界书里存在多份副本。重新安装或更新该模组时会自动清理并覆盖，也可在此勾选确认一键移除多余副本并保留主副本（${primarySample}）。`,
        repair: {
          descriptor: {
            id: repairId,
            kind: "remove-book-group",
            label: "预览并移除重复副本",
            summary: `移除世界书「${displayBook}」中重复副本的 ${extraGroup.book.length} 条条目（${sample}），保留主副本`,
            warning:
              "将保留系统识别为主副本的一份并删除这份多余副本；若你在这份副本里做过手动修改，请先备份世界书后再确认勾选。",
            worldbook: name,
            entryName: sample,
            ...(records[extraId] ? { instanceId: extraId } : {}),
          },
          target: {
            kind: "remove-book-group",
            worldbook: name,
            rows: extraGroup.book,
            ...(records[extraId] ? { instanceId: extraId } : {}),
          },
        },
      });
    }
  }
}

export function bookInstanceId(projectId: string, name: string, records: Snapshot["records"]) {
  // A migrated book can retain the source's former ID. Do not join the two
  // copies when the player installs again at the original location.
  const base = `unrecorded:${encodeURIComponent(projectId)}:book:${encodeURIComponent(name)}`;
  let id = base;
  for (let n = 1; records[id] && records[id]!.instance.location.worldbook !== name; n++)
    id = base.replace("unrecorded:", `unrecorded${n}:`);
  return id;
}

export async function discover(
  snapshot: Snapshot,
  comparisons?: ReadonlyMap<string, SessionComparison>,
  options?: DiscoverOptions,
): Promise<Discovery> {
  const { books, character, records } = snapshot;
  const maybeYield = createTimeSlicer(options);
  const getRowContribution = createRowTokenEstimator();
  const entryKeys = new Map<Row, string>();
  const ambiguous: InstallAmbiguousItem[] = [];
  const groups = new Map<string, Group>();
  const ambiguousBooks = new Set<string>();
  const startContainerReasons = new Set<string>();
  const repairTargets = new Map<string, RepairTarget>();

  const suspect: Suspect = (location, reason, scope) => {
    const label = reason.replace(/^Error: /, "");
    if (scope.book !== undefined) ambiguousBooks.add(scope.book);
    if (scope.startContainer) startContainerReasons.add(label || "开局设定存储区损坏");
    if (scope.repair) repairTargets.set(scope.repair.descriptor.id, scope.repair.target);
    ambiguous.push({
      location,
      reason,
      guidance: scope.guidance ?? guidance,
      ...(scope.projectId ? { projectId: scope.projectId } : {}),
      ...(scope.targetName ? { targetName: scope.targetName } : {}),
      ...(scope.repair ? { repair: scope.repair.descriptor } : {}),
    });
  };

  const liveRegexIds = new Set(snapshot.regex.map((row) => (typeof row.id === "string" ? row.id : "")).filter(Boolean));
  const add = instanceAssembler(snapshot, groups, suspect, liveRegexIds);

  for (const [name, rows] of books) {
    try {
      readIndex(rows);
    } catch (error) {
      const displayBook = bookDisplayName(name);
      suspect(name, String(error), {
        book: name,
        targetName: `世界书「${displayBook}」· 工坊项目注册表`,
        guidance:
          "项目注册表仅用于记录已装索引，不含正文内容（安装/更新时也会自动修复）。点击「重建注册表」可立即按当前有效工坊条目安全重建。",
        repair: {
          descriptor: {
            id: `rebuild-index:${name}`,
            kind: "rebuild-index",
            label: "重建注册表",
            summary: `移除世界书「${displayBook}」中损坏或重复的项目注册表，并按现有有效条目重建`,
            worldbook: name,
            entryName: "[工坊]创意工坊项目注册表",
          },
          target: { kind: "rebuild-index", worldbook: name },
        },
      });
    }
    for (const [index, row] of rows.entries()) {
      if (isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) continue;
      inspectWorldbookEntry(name, row, index, add, suspect, entryKeys);
      if ((index + 1) % YIELD_CHECK_STRIDE === 0) await maybeYield();
    }
    await maybeYield();
  }
  const regexAssigned = discoverRegex(snapshot, groups, add, suspect);
  linkCardOpenings(snapshot, groups);
  discoverStart(snapshot, groups, suspect, liveRegexIds);
  reportDuplicateBookProjects(groups, records, suspect);
  await maybeYield();

  const vacantRecords = await finalizeGroups(
    snapshot,
    groups,
    {
      conflicted: regexAssigned.conflicted,
      regexClaims: regexAssigned.claims,
      startContainerReasons,
      suspect,
    },
    getRowContribution,
    maybeYield,
  );
  const validGroups = [...groups.values()].filter((g) => !g.invalid);
  const comparisonCache = options?.comparisonCache;
  const legacy = comparisonCache?.legacyLookup?.();
  const instances: InstallScan["instances"] = [];
  for (const group of validGroups) {
    compareGroup(group, snapshot, comparisons?.get(group.instance.instanceId), comparisonCache, legacy);
    instances.push(scannedInstance(group, entryKeys, getRowContribution));
    await maybeYield();
  }
  const tokenSummary = await summarizeScanTokens(books, validGroups, getRowContribution, maybeYield);
  const unmanaged = await collectUnmanagedGroups(snapshot, regexAssigned.claims, getRowContribution, maybeYield);
  return {
    vacantRecords,
    groups,
    ambiguousBooks,
    startContainerReasons,
    regexClaims: regexAssigned.claims,
    legacyRegexRecords: regexAssigned.legacyRegexRecords,
    repairTargets,
    scan: {
      instances,
      scope: {
        worldbooks: snapshot.names,
        character,
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: snapshot.failures,
      ambiguous,
      ...(unmanaged.length > 0 ? { unmanaged } : {}),
      tokenSummary,
    } as InstallScan,
  };
}
