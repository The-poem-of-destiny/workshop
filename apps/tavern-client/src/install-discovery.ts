import type { InstallAmbiguousItem, InstallLocation, InstallScan } from "@workshop/contracts/install";
import { estimateWorldbookRowsTokens } from "@workshop/domain";
import type { PackKind } from "@workshop/domain/start-pack";
import {
  bookDisplayName,
  bookRowDisplayName,
  combineWarnings,
  discoverStart,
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
  regexRowDisplayName,
  type Suspect,
} from "./install-discovery-helpers.js";
import {
  copy,
  countStartEntries,
  type Discovery,
  differences,
  type Group,
  guidance,
  type Identity,
  type InstallHost,
  identity,
  isBookHistory,
  isRow,
  MANIFEST,
  REGEX_RECORD,
  REGEX_UNVERSIONED_REASON,
  type RecordSet,
  type RepairTarget,
  type Row,
  recordedBaseline,
  regexIdentity,
  type SessionComparison,
  type Snapshot,
  stable,
  startDifferences,
  unversionedRegexProject,
} from "./install-model.js";
import { reportMove } from "./move-recovery.js";
import { reportMatchingRecord } from "./record-recovery.js";
import { collectRuleClaims } from "./regex-claims.js";
import { globalRuleIds, ruleIdentity } from "./regex-identity.js";
import { isIndex, readIndex, stripEntryIdentity } from "./workshop-yaml.js";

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
    records: copy(host.records()),
    regexRewriteWarning,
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
  const recordRows = new Set<Row>();
  for (const row of regex)
    if (String(row.replace_string ?? "").startsWith(REGEX_RECORD)) {
      try {
        const record: unknown = JSON.parse(String(row.replace_string).slice(REGEX_RECORD.length));
        if (!isRow(record) || row.enabled !== false || row.id !== record.projectId)
          throw new Error("正则记录启用或身份不一致");
        assignManifest([record]);
        recordRows.add(row);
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
  const links = new Map<string, Group | null>();
  const indices = new Map<string, ReturnType<typeof readIndex>>();
  for (const group of groups.values()) {
    const { location, projectId, version } = group.instance;
    if (!location.worldbook || group.invalid || !group.book.length) continue;
    try {
      const items = indices.get(location.worldbook) ?? readIndex(snapshot.books.get(location.worldbook) ?? []);
      indices.set(location.worldbook, items);
      const indexed = items.find((entry) => entry.project_id === projectId && entry.version_id === version);
      const slot = indexed?.start_slot;
      if (slot && group.book.every((row) => identity(row)?.startSlot === slot)) group.startSlot = slot;
      const copy = indexed?.regex_copy;
      if (!copy || !group.book.every((row) => identity(row)?.regexCopy === copy)) continue;
      group.regexCopy = copy;
      const key = projectId + ":" + copy;
      links.set(key, links.has(key) ? null : group);
    } catch {
      // Invalid indices are diagnosed by the book scan. Do not infer a link.
    }
  }
  return links;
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
  const recordRows = legacyRegexAssignments(snapshot, assigned, suspect);
  for (const row of regex) {
    if (recordRows.has(row)) continue;
    try {
      const mapped = assigned.resolve(String(row.id), suspect);
      if (mapped === null) continue;
      const native = character ? ruleIdentity(row.id, character) : undefined;
      if (native && mapped && mapped.projectId !== native.projectId) {
        for (const project of [native.projectId, mapped.projectId])
          suspect(`角色:${character} / ${row.id}`, "正则编号与旧记录的项目冲突", { regexProject: project });
        continue;
      }
      const linked = native && links.get(native.projectId + ":" + native.regexCopy);
      if (native && linked === null) {
        suspect(`角色:${character} / ${row.id}`, "多本世界书使用同一正则副本，请核对世界书", {
          regexProject: native.projectId,
        });
        continue;
      }
      const id =
        native && linked
          ? { ...native, instanceId: linked.instance.instanceId, version: linked.instance.version }
          : (mapped ?? native ?? regexIdentity(row));
      if (id) add(row, id, { worldbook: null, character }, "regex");
    } catch (error) {
      const project =
        error instanceof Error && error.message === REGEX_UNVERSIONED_REASON ? unversionedRegexProject(row) : undefined;
      const scriptLabel = regexRowDisplayName(row);
      const repair = makeRegexRemovalRepair(character, row, snapshot.regexRewriteWarning);
      suspect(`角色:${character} / ${row.id}`, String(error), {
        ...(project ? { unversionedRegexProject: project } : {}),
        targetName: `当前角色卡 · 正则「${scriptLabel}」`,
        guidance:
          "这条旧版工坊正则缺少有效版本或安装记录（不影响其他无关模组安装）。预览确认后可一键移除，再按需重新安装对应模组。",
        ...(repair ? { repair } : {}),
      });
    }
  }
  return assigned.conflicted;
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
    bookProjectBlockers: Map<string, Map<string, Set<string>>>;
    regexProjectBlockers: Map<string, Set<string>>;
    startContainerReasons: Set<string>;
    startProjectBlockers: Map<string, Set<string>>;
  },
): string[] {
  const { records, character } = snapshot;
  const vacantRecords: string[] = [];
  const regexReadOk = Boolean(character) && !hasCharacterRegexFailure(snapshot);
  const startReadOk =
    Boolean(character) && !hasCharacterStartFailure(snapshot) && health.startContainerReasons.size === 0;
  for (const [id, record] of Object.entries(records)) {
    if ((!record.pending && !record.scriptSnapshot) || record.move || health.conflicted.has(id)) continue;
    if (record.instance.location.character && record.instance.location.character !== character) continue;
    const projectId = record.instance.projectId;
    const wb = record.instance.location.worldbook;
    const wbHealthy =
      !wb ||
      (snapshot.books.has(wb) &&
        !snapshot.failures.some((f) => f.location === wb) &&
        !health.bookProjectBlockers.get(wb)?.has(projectId));
    const needsRegex = Boolean(record.baseline.regex.length);
    const needsStart = Boolean(record.baseline.start);
    const regexHealthy = !needsRegex || (regexReadOk && !health.regexProjectBlockers.has(projectId.toLowerCase()));
    const startHealthy = !needsStart || (startReadOk && !health.startProjectBlockers.has(projectId));
    if (!wbHealthy || !regexHealthy || !startHealthy) continue;
    const group = groups.get(id);
    if (!group?.book.length && !group?.regex.length && !group?.start) {
      vacantRecords.push(id);
      groups.delete(id);
    }
  }
  return vacantRecords;
}

function estimateRows(rows: Iterable<Row>) {
  return estimateWorldbookRowsTokens(
    Array.from(rows, (row) =>
      typeof row.content === "string" ? { ...row, content: stripEntryIdentity(row.content) } : row,
    ),
  );
}

function pendingRepairSummary(group: Group, crossCharacter: boolean, missingBooks: readonly string[]): string {
  const parts: string[] = [];
  if (group.book.length > 0 && group.instance.location.worldbook) {
    parts.push(`世界书「${bookDisplayName(group.instance.location.worldbook)}」中 ${group.book.length} 条残留条目`);
  }
  if (!crossCharacter && group.regex.length > 0) parts.push(`当前角色卡中 ${group.regex.length} 条残留正则`);
  if (!crossCharacter && group.start) parts.push("当前角色卡中的残留开局设定");
  if (parts.length > 0) {
    return `清理未完成的安装记录及 ${parts.join("、")}，清理后可重新安装`;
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
      bookProject: { book: recordBook, projectId },
      targetName: `世界书「${bookDisplayName(recordBook)}」· 未完成的安装记录${sample}`,
      guidance: pendingGuidance,
      ...(pendingRepair ? { repair: pendingRepair } : {}),
    });
  }
  if (recordChar && recordChar === character) {
    const touchesRegex = Boolean(group.regex.length || record?.baseline.regex.length);
    const touchesStart = Boolean(group.start || record?.baseline.start);
    suspect(`角色:${character}`, recordBook ? "存在未完成的角色内容安装记录" : "上次安装中途中断，完成状态待核对", {
      ...(touchesRegex ? { regexProject: projectId } : {}),
      ...(touchesStart ? { startProject: projectId } : {}),
      targetName: "当前角色卡 · 未完成的角色内容安装记录",
      guidance: pendingGuidance,
      ...(pendingRepair ? { repair: pendingRepair } : {}),
    });
  }
}

export function installedDifferences(group: Group, baseline?: RecordSet["baseline"], bookOnly = false) {
  const changes = differences("worldbook", baseline?.book ?? [], group.book);
  if (!bookOnly)
    changes.push(
      ...differences("regex", baseline?.regex ?? [], group.regex),
      ...startDifferences(baseline?.start, group.start),
    );
  return changes;
}

// A session can explain edits only after the host has established ownership.
function compareGroup(group: Group, snapshot: Snapshot, session: SessionComparison | undefined) {
  const { instance, book, regex, start } = group;
  const record = snapshot.records[instance.instanceId];
  const remembered = record?.instance;
  let baseline = recordedBaseline(record, instance.version);
  if (remembered?.version === instance.version && remembered.authorTokenEstimate)
    instance.authorTokenEstimate = copy(remembered.authorTokenEstimate);
  else delete instance.authorTokenEstimate;
  if (session && session.character === instance.location.character && (!record || isBookHistory(record))) {
    if (!book.length && !session.book.length && (regex.length || start)) {
      if (Boolean(session.start) === Boolean(start) && Boolean(session.regex.length) === Boolean(regex.length))
        instance.version = session.version;
      baseline = session;
    } else if (book.length && session.version === instance.version) {
      baseline = session;
      if (session.authorTokenEstimate) instance.authorTokenEstimate = copy(session.authorTokenEstimate);
    }
  }
  instance.state = "baselineUnknown";
  if (baseline) {
    const crossCharacter = Boolean(instance.location.character && instance.location.character !== snapshot.character);
    const changes = installedDifferences(group, baseline, crossCharacter);
    group.comparison = { baseline, changes };
    if (changes.length) instance.state = "localChanged";
    else if (!crossCharacter) instance.state = "clean";
  }
  if (record?.scriptSnapshot && !instance.location.worldbook && regex.length && instance.state !== "clean") {
    instance.version = "unknown";
    delete instance.authorTokenEstimate;
  }
}

function finalizeGroups(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  health: {
    conflicted: Set<string>;
    bookProjectBlockers: Map<string, Map<string, Set<string>>>;
    regexProjectBlockers: Map<string, Set<string>>;
    startContainerReasons: Set<string>;
    startProjectBlockers: Map<string, Set<string>>;
    suspect: Suspect;
  },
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
    if (group.book.length > 0) {
      group.instance.tokenEstimate = estimateRows(group.book);
    } else {
      delete group.instance.tokenEstimate;
    }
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
          bookProject: { book: location.worldbook, projectId: id.projectId },
          targetName: `世界书「${displayBook}」· 重复安装记录（${bookRowDisplayName(row, 0)}）`,
          guidance:
            "该模组在本地存在多份重复安装记录（不影响其他模组安装）。预览确认后可一键清理冗余记录，保留世界书正文与现有正则。",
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
      old.source = remembered.source;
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
        ...(kind === "book" && location.worldbook
          ? { book: location.worldbook, bookProject: { book: location.worldbook, projectId: id.projectId } }
          : { regexProject: id.projectId }),
        targetName,
        guidance:
          "该条目与同模组的其他条目存在重复键或版本冲突（仅影响当前模组，不阻断其他模组安装）。预览确认后可一键移除冲突条目，或清理后重新安装。",
        ...(repair ? { repair } : {}),
      });
    }
    if (kind === "book") {
      if (group.bookFormat === undefined) group.bookFormat = source;
      old.location.worldbook = location.worldbook;
      if (location.worldbook) {
        if (!group.seenBooks) group.seenBooks = new Set();
        group.seenBooks.add(location.worldbook);
      }
    }
    if (kind === "regex") old.location.character = character;
    group[kind].push(row);
  }
  return add;
}

function conflictingBookIdentities(row: Row): boolean {
  // Keep legacy identity precedence for reading, but never rewrite a row whose
  // independent identity carriers disagree: conversion removes old carriers.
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

function summarizeScanTokens(books: Snapshot["books"], validGroups: readonly Group[]): InstallScan["tokenSummary"] {
  const installedRows = new Set<Row>();
  for (const group of validGroups) {
    for (const row of group.book) installedRows.add(row);
  }
  const allRows: Row[] = [];
  const otherRows: Row[] = [];
  for (const rows of books.values()) {
    for (const row of rows) {
      if (isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) continue;
      allRows.push(row);
      if (!installedRows.has(row)) otherRows.push(row);
    }
  }
  return {
    total: estimateRows(allRows),
    installed: estimateRows(installedRows),
    other: estimateRows(otherRows),
  };
}

// Do not send parser/host exception text or row identifiers in the install dialog.
const PREVIEW_AMBIGUITY_REASONS = new Set([
  "主世界书中的角色卡正则记录不可靠",
  REGEX_UNVERSIONED_REASON,
  "工坊开局设定键名与内部标识不一致",
  "工坊开局设定缺少有效项目标识",
  "同一角色卡存在多个开局设定安装记录",
  "开局设定安装记录冲突",
  "上次安装中途中断，完成状态待核对",
  "存在未完成的角色内容安装记录",
  "作品存在多份安装记录",
  "安装记录、版本或条目信息存在冲突",
  "条目的身份载体相互冲突",
  "同一世界书中存在重复安装的作品",
]);

function inspectWorldbookEntry(
  name: string,
  row: Row,
  index: number,
  add: ReturnType<typeof instanceAssembler>,
  suspect: Suspect,
) {
  const rowLabel = bookRowDisplayName(row, index);
  const displayBook = bookDisplayName(name);
  const targetName = `世界书「${displayBook}」· 条目「${rowLabel}」`;
  try {
    const id = identity(row);
    if (conflictingBookIdentities(row)) {
      suspect(`${name} / ${row.uid ?? index}`, "条目的身份载体相互冲突", {
        book: name,
        ...(id ? { bookProject: { book: name, projectId: id.projectId } } : {}),
        targetName,
        guidance:
          "该条目的新旧身份标记不一致，无法安全自动转换（不影响其他模组安装）。预览确认后可一键移除该条目，再重新安装对应模组。",
        repair: makeBookRemovalRepair(name, row, index),
      });
    }
    if (id) add(row, id, { worldbook: name, character: null }, "book");
  } catch (error) {
    suspect(`${name} / ${row.uid ?? index}`, String(error), {
      book: name,
      targetName,
      guidance:
        "该条目的工坊身份标记已损坏或不完整（不影响其他模组安装）。预览确认后可一键移除该异常条目，再重新安装对应模组。",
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
        bookProject: { book: name, projectId },
        targetName: `世界书「${displayBook}」· 重复副本（${sample}）`,
        guidance: `同一模组在这本世界书里存在多份副本（仅影响该模组，不阻断其他模组安装）。勾选确认后可一键移除这份多余副本并保留主副本（${primarySample}）。`,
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

export function discover(snapshot: Snapshot, comparisons?: ReadonlyMap<string, SessionComparison>): Discovery {
  const { books, character, records } = snapshot;
  const ambiguous: InstallAmbiguousItem[] = [];
  const groups = new Map<string, Group>();
  const ambiguousBooks = new Set<string>();
  const bookProjectBlockers = new Map<string, Map<string, Set<string>>>();
  const regexProjectBlockers = new Map<string, Set<string>>();
  const startContainerReasons = new Set<string>();
  const startProjectBlockers = new Map<string, Set<string>>();
  const repairTargets = new Map<string, RepairTarget>();

  const addScopedReason = (map: Map<string, Set<string>>, key: string, reason: string) => {
    const reasons = map.get(key) ?? new Set<string>();
    reasons.add(reason);
    map.set(key, reasons);
  };

  const suspect: Suspect = (location, reason, scope) => {
    const label = reason.replace(/^Error: /, "");
    const safeReason = PREVIEW_AMBIGUITY_REASONS.has(label) ? label : "安装记录无法识别";
    if (scope.book !== undefined) ambiguousBooks.add(scope.book);
    if (scope.bookProject) {
      const perBook = bookProjectBlockers.get(scope.bookProject.book) ?? new Map<string, Set<string>>();
      addScopedReason(perBook, scope.bookProject.projectId, safeReason);
      bookProjectBlockers.set(scope.bookProject.book, perBook);
    }
    if (scope.regexProject) addScopedReason(regexProjectBlockers, scope.regexProject.toLowerCase(), safeReason);
    if (scope.unversionedRegexProject) {
      addScopedReason(regexProjectBlockers, scope.unversionedRegexProject.toLowerCase(), safeReason);
    }
    if (scope.startContainer) startContainerReasons.add(safeReason);
    if (scope.startProject) addScopedReason(startProjectBlockers, scope.startProject, safeReason);
    if (scope.repair) repairTargets.set(scope.repair.descriptor.id, scope.repair.target);
    ambiguous.push({
      location,
      reason,
      guidance: scope.guidance ?? guidance,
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
      inspectWorldbookEntry(name, row, index, add, suspect);
    }
  }
  const conflicted = discoverRegex(snapshot, groups, add, suspect);
  linkCardOpenings(snapshot, groups);
  discoverStart(snapshot, groups, suspect, liveRegexIds);
  reportDuplicateBookProjects(groups, records, suspect);

  const vacantRecords = finalizeGroups(snapshot, groups, {
    conflicted,
    bookProjectBlockers,
    regexProjectBlockers,
    startContainerReasons,
    startProjectBlockers,
    suspect,
  });
  const validGroups = [...groups.values()].filter((g) => !g.invalid);
  for (const group of validGroups) compareGroup(group, snapshot, comparisons?.get(group.instance.instanceId));
  return {
    vacantRecords,
    groups,
    ambiguousBooks,
    bookProjectBlockers,
    regexProjectBlockers,
    startContainerReasons,
    startProjectBlockers,
    repairTargets,
    scan: {
      instances: validGroups.map((g) => g.instance),
      scope: {
        worldbooks: snapshot.names,
        character,
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: snapshot.failures,
      ambiguous,
      tokenSummary: summarizeScanTokens(books, validGroups),
    } as InstallScan,
  };
}
