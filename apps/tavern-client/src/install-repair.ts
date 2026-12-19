import { projectRegex, projectWorldbook } from "./host-projection.js";
import { capture, discover, hasCharacterRegexFailure, hasCharacterStartFailure } from "./install-discovery.js";
import {
  type Discovery,
  type Group,
  type InstallHost,
  type RecordSet,
  type RepairTarget,
  type Row,
  type Snapshot,
  stable,
} from "./install-model.js";
import { deleteExternalPackKey, resetExternalPackContainer, writeExternalPackSlot } from "./pack-host.js";
import { rebuildBookIndexRows } from "./workshop-yaml.js";

function normalizeRepairScope(worldbooks: unknown): string[] {
  if (!Array.isArray(worldbooks) || worldbooks.some((name) => typeof name !== "string" || !name)) {
    throw new Error("修复范围无效，请重新扫描并确认");
  }
  const confirmed = [...worldbooks].sort();
  if (new Set(confirmed).size !== confirmed.length) {
    throw new Error("修复范围无效，请重新扫描并确认");
  }
  return confirmed;
}

function normalizeRepairIds(repairIds: unknown): string[] {
  if (!Array.isArray(repairIds) || !repairIds.length || repairIds.some((id) => typeof id !== "string" || !id)) {
    throw new Error("未选择有效的修复项，请重新扫描后重试");
  }
  return [...new Set(repairIds)];
}

function checkRepairScope(host: InstallHost, confirmed: string[], expectedCharacter: string | null): void {
  const available = new Set(host.names());
  if (confirmed.some((name) => !available.has(name))) {
    throw new Error("世界书扫描范围已改变，请重新扫描并确认");
  }
  if (host.character() !== expectedCharacter) {
    throw new Error("当前角色卡已改变，请重新扫描并确认");
  }
}

function isReadableBook(snapshot: Snapshot, bookName: string): boolean {
  return snapshot.books.has(bookName) && !snapshot.failures.some((f) => f.location === bookName);
}

function isExecutableTarget(snapshot: Snapshot, found: Discovery, target: RepairTarget): boolean {
  if (target.kind === "rebuild-index" || target.kind === "remove-book-entry" || target.kind === "remove-book-group") {
    return isReadableBook(snapshot, target.worldbook);
  }
  if (target.kind === "remove-regex") {
    return (
      Boolean(snapshot.character) && target.character === snapshot.character && !hasCharacterRegexFailure(snapshot)
    );
  }
  if (target.kind === "remove-start-pack" || target.kind === "reset-start-container") {
    return (
      Boolean(snapshot.character) && target.character === snapshot.character && !hasCharacterStartFailure(snapshot)
    );
  }
  if (target.kind === "prune-records") {
    return target.pruneInstanceIds.some((id) => Boolean(snapshot.records[id]));
  }
  const record = snapshot.records[target.instanceId];
  const group = found.groups.get(target.instanceId);
  if (!record?.pending) return false;
  const recordChar = group?.instance.location.character ?? record.instance.location.character;
  const crossCharacter = Boolean(recordChar && recordChar !== snapshot.character);
  const availableSet = new Set(snapshot.availableNames ?? snapshot.names);
  const requiredBooks = new Set<string>();
  const recordBook = group?.instance.location.worldbook ?? record.instance.location.worldbook;
  if (recordBook) requiredBooks.add(recordBook);
  for (const book of group?.seenBooks ?? []) requiredBooks.add(book);
  for (const book of requiredBooks) {
    if (availableSet.has(book) && !isReadableBook(snapshot, book)) return false;
  }
  if (!crossCharacter) {
    const needsRegex = Boolean(group?.regex.length || (recordChar && record.baseline.regex.length));
    const needsStart = Boolean(group?.start || (recordChar && record.baseline.start));
    if (needsRegex && (!snapshot.character || hasCharacterRegexFailure(snapshot))) return false;
    if (
      needsStart &&
      (!snapshot.character || hasCharacterStartFailure(snapshot) || found.startContainerReasons.size > 0)
    ) {
      return false;
    }
  }
  return true;
}

async function applyBookUpdate(
  host: InstallHost,
  bookName: string,
  expectedRows: Row[],
  nextRows: Row[],
  confirmed: string[],
  expectedCharacter: string | null,
): Promise<void> {
  checkRepairScope(host, confirmed, expectedCharacter);
  await host.updateBook(bookName, (current) => {
    checkRepairScope(host, confirmed, expectedCharacter);
    if (stable(current) !== stable(expectedRows)) throw new Error("世界书已改变，请重新扫描");
    return nextRows;
  });
  const actual = await host.book(bookName);
  if (stable(actual.map(projectWorldbook)) !== stable(nextRows.map(projectWorldbook))) {
    throw new Error("世界书写入后重读不一致，请重新扫描检查");
  }
}

async function applyRegexRemoval(
  host: InstallHost,
  expectedRegex: Row[],
  rowsToRemove: readonly Row[],
  confirmed: string[],
  expectedCharacter: string | null,
): Promise<void> {
  if (!rowsToRemove.length) return;
  const removeSigs = new Set(rowsToRemove.map(stable));
  const desired = expectedRegex.filter((row) => !removeSigs.has(stable(row)));
  if (desired.length === expectedRegex.length) return;
  checkRepairScope(host, confirmed, expectedCharacter);
  await host.updateRegex((current) => {
    checkRepairScope(host, confirmed, expectedCharacter);
    if (stable(current) !== stable(expectedRegex)) throw new Error("当前角色卡正则已改变，请重新扫描");
    return desired;
  });
  if (stable(host.regex().map(projectRegex)) !== stable(desired.map(projectRegex))) {
    throw new Error("正则写入后重读不一致，请重新扫描检查");
  }
}

async function applyStartPackUpdate(
  host: InstallHost,
  expectedStart: unknown,
  transform: (current: unknown) => unknown,
  confirmed: string[],
  expectedCharacter: string | null,
): Promise<unknown> {
  if (!host.updatePack || !host.packs) return expectedStart;
  checkRepairScope(host, confirmed, expectedCharacter);
  let desiredAfter: unknown = null;
  await host.updatePack("start", (current) => {
    checkRepairScope(host, confirmed, expectedCharacter);
    if (stable(current ?? null) !== stable(expectedStart ?? null)) {
      throw new Error("角色开局设定已改变，请重新扫描");
    }
    desiredAfter = transform(current);
    return desiredAfter;
  });
  if (stable(host.packs().start ?? null) !== stable(desiredAfter)) {
    throw new Error("角色开局设定写入后重读不一致，请重新扫描检查");
  }
  return desiredAfter;
}

function collectPendingCleanup(
  group: Group | undefined,
  snapshot: Snapshot,
  bookRemovals: Map<string, Set<string>>,
  regexRemovals: Row[],
  startPackProjectIds: Set<string>,
) {
  if (!group) return;
  const availableSet = new Set(snapshot.availableNames ?? snapshot.names);
  const recordChar = group.instance.location.character;
  const crossCharacter = Boolean(recordChar && recordChar !== snapshot.character);
  if (group.book.length) {
    const books = group.seenBooks?.size
      ? [...group.seenBooks]
      : group.instance.location.worldbook
        ? [group.instance.location.worldbook]
        : [];
    for (const bookName of books) {
      if (!availableSet.has(bookName) || !snapshot.books.has(bookName)) continue;
      const bookSet = bookRemovals.get(bookName) ?? new Set<string>();
      for (const row of group.book) bookSet.add(stable(row));
      bookRemovals.set(bookName, bookSet);
    }
  }
  if (!crossCharacter && group.regex.length) {
    regexRemovals.push(...group.regex);
  }
  if (!crossCharacter && group.start) {
    startPackProjectIds.add(group.instance.projectId);
  }
}

function hasLiveRegexForRecord(
  record: RecordSet,
  currentCharacter: string | null,
  liveRegexIds: ReadonlySet<string>,
  regexReadable: boolean,
): boolean {
  if (!record.baseline.regex.length) return false;
  if (!regexReadable) return true;
  if (record.instance.location.character && record.instance.location.character !== currentCharacter) {
    // Another character may still own those regexes; do not delete them blindly.
    return true;
  }
  return record.baseline.regex.some((row) => typeof row.id === "string" && liveRegexIds.has(row.id));
}

function pruneBookFromRecord(
  record: RecordSet,
  currentCharacter: string | null,
  liveRegexIds: ReadonlySet<string>,
  regexReadable: boolean,
): RecordSet | undefined {
  const keepsRegex = hasLiveRegexForRecord(record, currentCharacter, liveRegexIds, regexReadable);
  const keepsStart = Boolean(record.baseline.start);
  if (!keepsRegex && !keepsStart) return undefined;
  return {
    ...record,
    instance: {
      ...record.instance,
      location: { ...record.instance.location, worldbook: null },
      entryCount: 0,
    },
    baseline: {
      ...record.baseline,
      book: [],
    },
  };
}

function pruneStartFromRecord(
  record: RecordSet,
  currentCharacter: string | null,
  liveRegexIds: ReadonlySet<string>,
  regexReadable: boolean,
): RecordSet | undefined {
  const keepsBook = Boolean(record.instance.location.worldbook);
  const keepsRegex = hasLiveRegexForRecord(record, currentCharacter, liveRegexIds, regexReadable);
  if (!keepsBook && !keepsRegex) return undefined;
  return {
    ...record,
    instance: {
      ...record.instance,
      location: {
        ...record.instance.location,
        character: keepsRegex ? record.instance.location.character : null,
      },
      startCount: 0,
    },
    baseline: {
      ...record.baseline,
      start: null,
    },
  };
}

interface RepairBatch {
  rebuildBooks: Set<string>;
  bookRemovals: Map<string, Set<string>>;
  regexRemovals: Row[];
  pendingIdsToDelete: Set<string>;
  startPackProjectIds: Set<string>;
  startPackRawKeys: Set<string>;
  resetStartContainer: boolean;
  bookRecordPrunes: Set<string>;
  startRecordPrunes: Set<string>;
}

function addBookRowRemovals(bookRemovals: Map<string, Set<string>>, worldbook: string, rows: readonly Row[]) {
  const set = bookRemovals.get(worldbook) ?? new Set<string>();
  for (const row of rows) set.add(stable(row));
  bookRemovals.set(worldbook, set);
}

function collectRepairBatch(
  matched: readonly { id: string; target: RepairTarget }[],
  snapshot: Snapshot,
  found: Discovery,
): RepairBatch {
  const batch: RepairBatch = {
    rebuildBooks: new Set<string>(),
    bookRemovals: new Map<string, Set<string>>(),
    regexRemovals: [],
    pendingIdsToDelete: new Set<string>(),
    startPackProjectIds: new Set<string>(),
    startPackRawKeys: new Set<string>(),
    resetStartContainer: false,
    bookRecordPrunes: new Set<string>(),
    startRecordPrunes: new Set<string>(),
  };
  for (const { target } of matched) {
    switch (target.kind) {
      case "rebuild-index":
        batch.rebuildBooks.add(target.worldbook);
        break;
      case "remove-book-entry":
        addBookRowRemovals(batch.bookRemovals, target.worldbook, [target.row]);
        break;
      case "remove-book-group":
        addBookRowRemovals(batch.bookRemovals, target.worldbook, target.rows);
        if (target.instanceId) batch.bookRecordPrunes.add(target.instanceId);
        break;
      case "remove-regex":
        batch.regexRemovals.push(target.row);
        break;
      case "clear-pending":
        batch.pendingIdsToDelete.add(target.instanceId);
        collectPendingCleanup(
          found.groups.get(target.instanceId),
          snapshot,
          batch.bookRemovals,
          batch.regexRemovals,
          batch.startPackProjectIds,
        );
        break;
      case "prune-records":
        for (const id of target.pruneInstanceIds) {
          if (target.mode === "book") batch.bookRecordPrunes.add(id);
          else batch.startRecordPrunes.add(id);
        }
        break;
      case "remove-start-pack":
        batch.startPackRawKeys.add(target.rawKey);
        for (const id of target.pruneInstanceIds ?? []) batch.startRecordPrunes.add(id);
        break;
      case "reset-start-container":
        batch.resetStartContainer = true;
        break;
    }
  }
  return batch;
}

async function applyStartRepairs(
  host: InstallHost,
  snapshot: Snapshot,
  batch: RepairBatch,
  confirmed: string[],
): Promise<void> {
  if (
    !snapshot.character ||
    (!batch.resetStartContainer && batch.startPackRawKeys.size === 0 && batch.startPackProjectIds.size === 0)
  ) {
    return;
  }
  let currentStart: unknown = snapshot.packs?.start ?? null;
  if (batch.resetStartContainer) {
    await applyStartPackUpdate(
      host,
      currentStart,
      (current) => resetExternalPackContainer("start", current),
      confirmed,
      snapshot.character,
    );
    return;
  }
  for (const rawKey of batch.startPackRawKeys) {
    currentStart = await applyStartPackUpdate(
      host,
      currentStart,
      (current) => deleteExternalPackKey("start", current, rawKey),
      confirmed,
      snapshot.character,
    );
  }
  for (const projectId of batch.startPackProjectIds) {
    currentStart = await applyStartPackUpdate(
      host,
      currentStart,
      (current) => writeExternalPackSlot("start", current, projectId, null),
      confirmed,
      snapshot.character,
    );
  }
}

async function applyRecordRepairs(host: InstallHost, snapshot: Snapshot, batch: RepairBatch): Promise<void> {
  if (batch.pendingIdsToDelete.size === 0 && batch.bookRecordPrunes.size === 0 && batch.startRecordPrunes.size === 0) {
    return;
  }
  let regexReadable = Boolean(
    snapshot.character && !hasCharacterRegexFailure(snapshot) && host.character() === snapshot.character,
  );
  const liveRegexIds = new Set<string>();
  if (regexReadable) {
    try {
      for (const row of host.regex()) {
        if (typeof row.id === "string" && row.id) liveRegexIds.add(row.id);
      }
    } catch {
      regexReadable = false;
    }
  }
  await host.saveRecords((latest: Record<string, RecordSet>) => {
    const next = { ...latest };
    for (const instanceId of batch.pendingIdsToDelete) {
      if (next[instanceId]?.pending) delete next[instanceId];
    }
    for (const instanceId of batch.bookRecordPrunes) {
      const existing = next[instanceId];
      if (!existing) continue;
      const updated = pruneBookFromRecord(existing, snapshot.character, liveRegexIds, regexReadable);
      if (updated) next[instanceId] = updated;
      else delete next[instanceId];
    }
    for (const instanceId of batch.startRecordPrunes) {
      const existing = next[instanceId];
      if (!existing) continue;
      const updated = pruneStartFromRecord(existing, snapshot.character, liveRegexIds, regexReadable);
      if (updated) next[instanceId] = updated;
      else delete next[instanceId];
    }
    return next;
  });
}

export async function executeAmbiguousRepairs(
  host: InstallHost,
  worldbooks: unknown,
  repairIds: unknown,
): Promise<{ repaired: number; skipped: number }> {
  const confirmed = normalizeRepairScope(worldbooks);
  const requestedIds = normalizeRepairIds(repairIds);
  const available = new Set(host.names());
  if (confirmed.some((name) => !available.has(name))) {
    throw new Error("世界书扫描范围已改变，请重新扫描并确认");
  }
  const snapshot = await capture(host, confirmed);
  if (stable(snapshot.names) !== stable(confirmed)) {
    throw new Error("世界书扫描范围已改变，请重新扫描并确认");
  }
  const found = discover(snapshot);
  const matched: { id: string; target: RepairTarget }[] = [];
  let skipped = 0;
  for (const id of requestedIds) {
    const target = found.repairTargets.get(id);
    if (!target || !isExecutableTarget(snapshot, found, target)) {
      skipped += 1;
      continue;
    }
    matched.push({ id, target });
  }
  if (matched.length === 0) return { repaired: 0, skipped };

  const batch = collectRepairBatch(matched, snapshot, found);

  try {
    const touchedBooks = new Set<string>([...batch.rebuildBooks, ...batch.bookRemovals.keys()]);
    for (const bookName of touchedBooks) {
      const currentRows = snapshot.books.get(bookName)!;
      const removeSigs = batch.bookRemovals.get(bookName);
      let nextRows = removeSigs ? currentRows.filter((row) => !removeSigs.has(stable(row))) : [...currentRows];
      if (batch.rebuildBooks.has(bookName)) {
        nextRows = rebuildBookIndexRows(nextRows);
      }
      if (stable(nextRows) !== stable(currentRows)) {
        await applyBookUpdate(host, bookName, currentRows, nextRows, confirmed, snapshot.character);
      }
    }

    if (batch.regexRemovals.length > 0) {
      await applyRegexRemoval(host, snapshot.regex, batch.regexRemovals, confirmed, snapshot.character);
    }

    await applyStartRepairs(host, snapshot, batch, confirmed);
    await applyRecordRepairs(host, snapshot, batch);

    return { repaired: matched.length, skipped };
  } catch (error) {
    throw new Error(`修复中途出错，部分条目可能已修改，请重新扫描检查。${String(error)}`);
  }
}
