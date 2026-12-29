import { PACK_SLOTS } from "@workshop/domain/start-pack";
import { possibleOwners } from "./card-ownership.js";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import { capture, discover, hasCharacterRegexFailure, hasCharacterStartFailure } from "./install-discovery.js";
import { extractDiagnostic, InstallDiagnosticError } from "./install-error.js";
import {
  type Discovery,
  type Group,
  type InstallHost,
  type RecordSet,
  type RepairTarget,
  type Row,
  requireOpeningWriter,
  type Snapshot,
  stable,
  supersededBookHistory,
} from "./install-model.js";
import {
  deleteExternalPackKey,
  inspectExternalPackContainer,
  resetExternalPackContainer,
  writeExternalPackSlot,
} from "./pack-host.js";
import { projectBookEvidence, uncertainPendingRules } from "./project-ownership.js";
import { verifyRecordContents, verifyRecoveredProjectBook } from "./record-recovery.js";
import { ruleIdentity } from "./regex-identity.js";
import { isIndex, rebuildBookIndexRows } from "./workshop-yaml.js";

export async function captureConfirmedScope(host: InstallHost, worldbooks: unknown, action: "修复" | "转换") {
  if (
    !Array.isArray(worldbooks) ||
    (action === "转换" && !worldbooks.length) ||
    worldbooks.some((name) => typeof name !== "string" || !name) ||
    new Set(worldbooks).size !== worldbooks.length
  )
    throw new Error(action + "范围无效，请重新扫描并确认");
  const confirmed = [...worldbooks].sort();
  const snapshot = await capture(host, confirmed);
  if (stable(snapshot.names) !== stable(confirmed)) throw new Error("世界书扫描范围已改变，请重新扫描并确认");
  checkRepairScope(host, confirmed, snapshot.character);
  return snapshot;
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
  if (target.kind === "recover-move")
    return isReadableBook(snapshot, target.source) && isReadableBook(snapshot, target.destination);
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

export async function applyBookUpdate(
  host: InstallHost,
  bookName: string,
  expectedRows: Row[],
  nextRows: Row[],
  confirmed: string[],
  expectedCharacter: string | null,
): Promise<void> {
  // Both repair and legacy conversion can otherwise report a cache-only write as durable.
  const verify = async () => {
    if (!(await host.verifyBookSave?.(bookName))) throw new Error("无法核实世界书是否已保存，请重新扫描");
    checkRepairScope(host, confirmed, expectedCharacter);
  };
  checkRepairScope(host, confirmed, expectedCharacter);
  await verify();
  await host.updateBook(bookName, (current) => {
    checkRepairScope(host, confirmed, expectedCharacter);
    if (stable(current) !== stable(expectedRows)) throw new Error("世界书已改变，请重新扫描");
    return nextRows;
  });
  await verify();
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
  const removals = new Set(rowsToRemove);
  const desired = expectedRegex.filter((row) => !removals.has(row));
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

function collectPendingCleanup(group: Group | undefined, snapshot: Snapshot, owners: Snapshot, batch: RepairBatch) {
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
      addBookRowRemovals(batch.bookRemovals, bookName, group.book);
    }
  }
  if (crossCharacter) return;
  // A successful retry of a failed book read cannot expand the signed removal.
  const sources = owners === snapshot ? [snapshot] : [snapshot, owners];
  const referenced = (field: "regex_copy" | "start_slot", value: string) =>
    sources.some((source) => possibleOwners(source, group, field, value).length);
  const shared = new Map<string, boolean>();
  for (const row of group.regex) {
    const copy = ruleIdentity(row.id, "")?.regexCopy;
    if (copy && !shared.has(copy)) shared.set(copy, referenced("regex_copy", copy));
    if (!copy || !shared.get(copy)) batch.regexRemovals.push(row);
  }
  if (group.start && !referenced("start_slot", group.start.id)) {
    batch.startPackProjectIds.add(group.instance.projectId);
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
  bookRemovals: Map<string, Set<Row>>;
  regexRemovals: Row[];
  pendingIdsToDelete: Set<string>;
  startPackProjectIds: Set<string>;
  startPackRawKeys: Set<string>;
  resetStartContainer: boolean;
  bookRecordPrunes: Set<string>;
  startRecordPrunes: Set<string>;
}

// Discovery and execution share the fresh snapshot. Retain row identity so an identical
// neighbor is never implicitly added to a selected removal.
function addBookRowRemovals(bookRemovals: Map<string, Set<Row>>, worldbook: string, rows: readonly Row[]) {
  const set = bookRemovals.get(worldbook) ?? new Set<Row>();
  for (const row of rows) set.add(row);
  bookRemovals.set(worldbook, set);
}

function collectRepairBatch(
  matched: readonly RepairTarget[],
  snapshot: Snapshot,
  found: Discovery,
  owners = snapshot,
): RepairBatch {
  const batch: RepairBatch = {
    rebuildBooks: new Set<string>(),
    bookRemovals: new Map<string, Set<Row>>(),
    regexRemovals: [],
    pendingIdsToDelete: new Set<string>(),
    startPackProjectIds: new Set<string>(),
    startPackRawKeys: new Set<string>(),
    resetStartContainer: false,
    bookRecordPrunes: new Set<string>(),
    startRecordPrunes: new Set<string>(),
  };
  for (const target of matched) {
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
        collectPendingCleanup(found.groups.get(target.instanceId), snapshot, owners, batch);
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

// Only bind data this repair can remove. Other packs, books and user rows may change independently.
function repairSignature(snapshot: Snapshot, found: Discovery, target: RepairTarget): string {
  const record = (id: string) => snapshot.records[id];
  const rawStart = snapshot.packs?.start;
  const rawPack = (key: string) => {
    const inspected = inspectExternalPackContainer("start", rawStart);
    return inspected.ok ? inspected.external[key] : undefined;
  };
  function affectedContent(target: RepairTarget) {
    switch (target.kind) {
      case "rebuild-index":
        return snapshot.books.get(target.worldbook)?.filter(isIndex);
      case "remove-book-entry":
      case "remove-regex":
        return; // The target itself contains the original row.
      case "remove-book-group":
        return target.instanceId && record(target.instanceId);
      case "remove-start-pack":
        return [rawPack(target.rawKey), target.pruneInstanceIds?.map(record)];
      case "reset-start-container":
        return rawStart;
      case "prune-records":
        return target.pruneInstanceIds.map(record);
      case "recover-record": {
        const group = found.groups.get(target.instanceId);
        return [record(target.instanceId), group?.book, group?.regex, group?.start];
      }
      case "recover-move": {
        const entry = record(target.instanceId);
        const evidence = (name: string) => {
          const rows = snapshot.books.get(name);
          if (!rows || !entry) return null;
          try {
            return projectBookEvidence(rows, entry.instance.projectId);
          } catch {
            return null; // Recovery itself requires unambiguous project evidence.
          }
        };
        return [entry, evidence(target.source), evidence(target.destination)];
      }
      case "clear-pending": {
        const batch = collectRepairBatch([target], snapshot, found);
        return {
          record: record(target.instanceId),
          books: [...batch.bookRemovals].map(([name, rows]) => [
            name,
            snapshot.books.get(name)?.filter((row) => rows.has(row)),
          ]),
          regex: batch.regexRemovals,
          packs: [...batch.startPackProjectIds].map((id) => [id, rawPack(PACK_SLOTS.start.idPrefix + id)]),
        };
      }
    }
  }
  return stable([snapshot.character, target, affectedContent(target)]);
}

export type RepairPreview = { id: string; signature: string };

export function previewRepairs(
  snapshot: Snapshot,
  found: Discovery,
  previews: Map<string, RepairPreview>,
  nextId: () => string,
) {
  const previous = new Map(previews);
  previews.clear();
  for (const [key, target] of found.repairTargets) {
    const signature = repairSignature(snapshot, found, target);
    const prior = previous.get(key);
    previews.set(key, prior?.signature === signature ? prior : { id: `repair:${nextId()}`, signature });
  }
  for (const item of found.scan.ambiguous) {
    if (item.repair) item.repair = { ...item.repair, id: previews.get(item.repair.id)!.id };
  }
}

// Preview every selected deletion against the same container, then perform
// one verified write. A missing adapter must never count as a successful repair.
async function prepareStartRepair(host: InstallHost, snapshot: Snapshot, batch: RepairBatch, confirmed: string[]) {
  if (!batch.resetStartContainer && !batch.startPackRawKeys.size && !batch.startPackProjectIds.size) return;
  requireOpeningWriter(host);
  const before = snapshot.packs?.start ?? null;
  let after = before;
  if (batch.resetStartContainer) {
    after = resetExternalPackContainer("start", before);
  } else {
    for (const key of batch.startPackRawKeys) after = deleteExternalPackKey("start", after, key);
    for (const id of batch.startPackProjectIds) after = writeExternalPackSlot("start", after, id, null);
  }
  const startOptions = batch.resetStartContainer ? { allowReset: true } : undefined;
  const reviewed = (await host.preflightStart?.(before, after, startOptions)) || undefined;
  return async () => {
    checkRepairScope(host, confirmed, snapshot.character);
    await host.updatePack(
      "start",
      (current) => {
        checkRepairScope(host, confirmed, snapshot.character);
        if (stable(current ?? null) !== stable(before)) throw new Error("角色开局设定已改变，请重新扫描");
        return after;
      },
      { ...startOptions, reviewed },
    );
    if (stable(host.packs().start ?? null) !== stable(after))
      throw new Error("角色开局设定写入后重读不一致，请重新扫描检查");
  };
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
    checkRepairScope(host, snapshot.names, snapshot.character);
    for (const id of [...batch.pendingIdsToDelete, ...batch.bookRecordPrunes, ...batch.startRecordPrunes]) {
      if (stable(latest[id]) !== stable(snapshot.records[id])) throw new Error("安装记录已改变，请重新扫描");
    }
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

// Expand only the read scope. Only the signed, scoped rows can be removed.
async function checkPendingOwners(host: InstallHost, snapshot: Snapshot, found: Discovery, matched: RepairTarget[]) {
  const pending = matched
    .filter((target) => target.kind === "clear-pending" || target.kind === "recover-record")
    .filter(({ instanceId }) => {
      const { instance, baseline } = snapshot.records[instanceId]!;
      const group = found.groups.get(instanceId);
      return (
        (group?.instance.location.character ?? instance.location.character) === snapshot.character &&
        (group?.regex.length || group?.start || baseline.regex.length || baseline.start)
      );
    });
  if (!pending.length) return snapshot;
  const all = snapshot.availableNames?.length === snapshot.names.length ? snapshot : await capture(host);
  const evidence = all === snapshot ? found : await discover(all);
  if (
    all.character !== snapshot.character ||
    stable(all.regex) !== stable(snapshot.regex) ||
    pending.some(
      (target) =>
        stable(all.records[target.instanceId]) !== stable(snapshot.records[target.instanceId]) ||
        !evidence.repairTargets.has(`${target.kind}:${target.instanceId}`) ||
        (target.kind === "clear-pending" && uncertainPendingRules(all, evidence, target.instanceId)),
    )
  )
    throw new Error("正则归属已改变，请扫描全部世界书后核对");
  return all;
}

export async function executeAmbiguousRepairs(
  host: InstallHost,
  worldbooks: unknown,
  repairIds: unknown,
  previews: Map<string, RepairPreview>,
): Promise<{ repaired: number; skipped: number }> {
  const requestedIds = normalizeRepairIds(repairIds);
  const snapshot = await captureConfirmedScope(host, worldbooks, "修复");
  const confirmed = snapshot.names;
  const byId = new Map([...previews].map(([key, preview]) => [preview.id, key]));
  if (requestedIds.some((id) => id.startsWith("repair:") && !byId.has(id))) {
    throw new Error("清理预览已过期，请重新扫描并确认");
  }
  if (
    requestedIds.length > 1 &&
    requestedIds.some((id) => {
      const key = byId.get(id);
      return key?.startsWith("recover-record:") || key?.startsWith("recover-move:");
    })
  )
    throw new Error("请单独恢复安装记录，再重新扫描");
  const found = await discover(snapshot);
  const matched: RepairTarget[] = [];
  let skipped = 0;
  for (const id of requestedIds) {
    const key = byId.get(id);
    const target = key && found.repairTargets.get(key);
    const preview = key && previews.get(key);
    if (key) previews.delete(key);
    if (
      !target ||
      !preview ||
      !isExecutableTarget(snapshot, found, target) ||
      preview.signature !== repairSignature(snapshot, found, target)
    ) {
      skipped += 1;
      continue;
    }
    matched.push(target);
  }
  if (matched.length === 0) return { repaired: 0, skipped };

  const owners = await checkPendingOwners(host, snapshot, found, matched);
  const recovery = matched.find((target) => target.kind === "recover-record" || target.kind === "recover-move");
  if (recovery) {
    const id = recovery.instanceId;
    const record = snapshot.records[id]!;
    if (recovery.kind === "recover-move") {
      for (const name of [recovery.source, recovery.destination]) {
        await verifyRecoveredProjectBook(host, snapshot, name, record.instance.projectId);
      }
    } else {
      await verifyRecordContents(host, snapshot, record);
    }
    await host.saveRecords((latest) => {
      checkRepairScope(host, confirmed, snapshot.character);
      if (!record.pending || stable(latest[id]) !== stable(record)) throw new Error("安装记录已改变，请重新扫描");
      const { move: _move, pending: _pending, ...rest } = record;
      const instance = { ...rest.instance };
      if (recovery.kind === "recover-move") instance.location = { ...instance.location, worldbook: recovery.keep };
      else instance.state = "clean";
      const next = { ...latest, [id]: { ...rest, instance } };
      for (const [key, previous] of supersededBookHistory(snapshot.records, instance)) {
        if (stable(latest[key]) !== stable(previous)) throw new Error("安装记录已改变，请重新扫描");
        delete next[key];
      }
      return next;
    });
    return { repaired: 1, skipped };
  }
  const batch = collectRepairBatch(matched, snapshot, found, owners);
  const applyStart = await prepareStartRepair(host, snapshot, batch, confirmed);
  if (batch.regexRemovals.length) {
    const removals = new Set(batch.regexRemovals);
    await host.preflightRegex?.(
      snapshot.regex,
      snapshot.regex.filter((row) => !removals.has(row)),
    );
  }
  checkRepairScope(host, confirmed, snapshot.character);

  try {
    if (batch.regexRemovals.length > 0) {
      await applyRegexRemoval(host, snapshot.regex, batch.regexRemovals, confirmed, snapshot.character);
    }

    const touchedBooks = new Set<string>([...batch.rebuildBooks, ...batch.bookRemovals.keys()]);
    for (const bookName of touchedBooks) {
      const currentRows = snapshot.books.get(bookName)!;
      const removals = batch.bookRemovals.get(bookName);
      let nextRows = removals ? currentRows.filter((row) => !removals.has(row)) : [...currentRows];
      if (batch.rebuildBooks.has(bookName)) {
        nextRows = rebuildBookIndexRows(nextRows);
      }
      if (stable(nextRows) !== stable(currentRows)) {
        await applyBookUpdate(host, bookName, currentRows, nextRows, confirmed, snapshot.character);
      }
    }

    await applyStart?.();
    await applyRecordRepairs(host, snapshot, batch);

    return { repaired: matched.length, skipped };
  } catch (error) {
    throw new InstallDiagnosticError("修复中途出错，部分条目可能已修改，请重新扫描检查。", extractDiagnostic(error), {
      cause: error,
    });
  }
}
