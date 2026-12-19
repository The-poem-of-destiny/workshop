import { projectRegex, projectWorldbook } from "./host-projection.js";
import { capture, discover } from "./install-discovery.js";
import {
  type Group,
  type InstallHost,
  type RecordSet,
  type RepairTarget,
  type Row,
  type Snapshot,
  stable,
  UNSAFE_RAW_REGEX_REWRITE,
} from "./install-model.js";
import { writeExternalPackSlot } from "./pack-host.js";
import { entryIdentity, indexProject, isIndex, updateIndex } from "./workshop-yaml.js";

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

function isExecutableTarget(snapshot: Snapshot, groups: Map<string, Group>, target: RepairTarget): boolean {
  if (target.kind === "rebuild-index" || target.kind === "remove-book-entry") {
    return isReadableBook(snapshot, target.worldbook);
  }
  if (target.kind === "remove-regex") {
    return (
      Boolean(snapshot.character) &&
      target.character === snapshot.character &&
      !snapshot.failures.some((f) => f.location.startsWith("角色:"))
    );
  }
  const record = snapshot.records[target.instanceId];
  const group = groups.get(target.instanceId);
  if (!record?.pending) return false;
  const recordChar = group?.instance.location.character ?? record.instance.location.character;
  if (recordChar && recordChar !== snapshot.character) return false;
  const needsChar = Boolean(
    recordChar || record.baseline.regex.length || record.baseline.start || group?.regex.length || group?.start,
  );
  if (needsChar && (!snapshot.character || snapshot.failures.some((f) => f.location.startsWith("角色:")))) {
    return false;
  }
  const requiredBooks = new Set<string>();
  const recordBook = group?.instance.location.worldbook ?? record.instance.location.worldbook;
  if (recordBook) requiredBooks.add(recordBook);
  for (const book of group?.seenBooks ?? []) requiredBooks.add(book);
  for (const book of requiredBooks) {
    if (!isReadableBook(snapshot, book)) return false;
  }
  return true;
}

function rebuildBookIndex(rows: Row[]): Row[] {
  let next = rows.filter((row) => !isIndex(row));
  const projects = new Map<string, string>();
  for (const row of next) {
    try {
      const id = entryIdentity(String(row.content ?? ""));
      if (!id) continue;
      const existing = projects.get(id.projectId);
      if (existing === undefined) {
        projects.set(id.projectId, id.version);
      } else if (existing !== id.version) {
        // Conflicting versions for the same project in one book: omit from rebuilt index.
        projects.set(id.projectId, "");
      }
    } catch {
      // Ignore malformed rows; rebuilding index only records healthy native entries.
    }
  }
  for (const [projectId, versionId] of projects) {
    if (!versionId) continue;
    next = updateIndex(next, projectId, indexProject(projectId, versionId));
  }
  return next;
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
    if (!host.regexCanRoundTrip?.(expectedCharacter, current)) throw new Error(UNSAFE_RAW_REGEX_REWRITE);
    return desired;
  });
  if (stable(host.regex().map(projectRegex)) !== stable(desired.map(projectRegex))) {
    throw new Error("正则写入后重读不一致，请重新扫描检查");
  }
}

async function removePendingStartPack(
  host: InstallHost,
  projectId: string,
  expectedStart: unknown,
  confirmed: string[],
  expectedCharacter: string | null,
): Promise<void> {
  if (!host.updatePack || !host.packs) return;
  checkRepairScope(host, confirmed, expectedCharacter);
  let desiredAfter: unknown = null;
  await host.updatePack("start", (current) => {
    checkRepairScope(host, confirmed, expectedCharacter);
    if (stable(current ?? null) !== stable(expectedStart ?? null)) {
      throw new Error("角色开局设定已改变，请重新扫描");
    }
    desiredAfter = writeExternalPackSlot("start", current, projectId, null);
    return desiredAfter;
  });
  if (stable(host.packs().start ?? null) !== stable(desiredAfter)) {
    throw new Error("角色开局设定写入后重读不一致，请重新扫描检查");
  }
}

function collectPendingCleanup(
  group: Group | undefined,
  bookRemovals: Map<string, Set<string>>,
  regexRemovals: Row[],
  startPackProjectIds: Set<string>,
) {
  if (group?.book.length) {
    const books = group.seenBooks?.size
      ? [...group.seenBooks]
      : group.instance.location.worldbook
        ? [group.instance.location.worldbook]
        : [];
    for (const bookName of books) {
      const bookSet = bookRemovals.get(bookName) ?? new Set<string>();
      for (const row of group.book) bookSet.add(stable(row));
      bookRemovals.set(bookName, bookSet);
    }
  }
  if (group?.regex.length) {
    regexRemovals.push(...group.regex);
  }
  if (group?.start) {
    startPackProjectIds.add(group.instance.projectId);
  }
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
    if (!target || !isExecutableTarget(snapshot, found.groups, target)) {
      skipped += 1;
      continue;
    }
    matched.push({ id, target });
  }
  if (matched.length === 0) return { repaired: 0, skipped };

  const rebuildBooks = new Set<string>();
  const bookRemovals = new Map<string, Set<string>>();
  const regexRemovals: Row[] = [];
  const pendingIdsToDelete = new Set<string>();
  const startPackProjectIds = new Set<string>();

  for (const { target } of matched) {
    if (target.kind === "rebuild-index") {
      rebuildBooks.add(target.worldbook);
    } else if (target.kind === "remove-book-entry") {
      const set = bookRemovals.get(target.worldbook) ?? new Set<string>();
      set.add(stable(target.row));
      bookRemovals.set(target.worldbook, set);
    } else if (target.kind === "remove-regex") {
      regexRemovals.push(target.row);
    } else if (target.kind === "clear-pending") {
      pendingIdsToDelete.add(target.instanceId);
      collectPendingCleanup(found.groups.get(target.instanceId), bookRemovals, regexRemovals, startPackProjectIds);
    }
  }

  // Fail closed before any host writes if character regex removal would rewrite rows unsafely.
  if (regexRemovals.length > 0) {
    const removeSigs = new Set(regexRemovals.map(stable));
    const willModifyRegex = snapshot.regex.some((row) => removeSigs.has(stable(row)));
    if (willModifyRegex && !host.regexCanRoundTrip?.(snapshot.character, snapshot.regex)) {
      throw new Error(UNSAFE_RAW_REGEX_REWRITE);
    }
  }

  try {
    const touchedBooks = new Set<string>([...rebuildBooks, ...bookRemovals.keys()]);
    for (const bookName of touchedBooks) {
      const currentRows = snapshot.books.get(bookName)!;
      const removeSigs = bookRemovals.get(bookName);
      let nextRows = removeSigs ? currentRows.filter((row) => !removeSigs.has(stable(row))) : [...currentRows];
      if (rebuildBooks.has(bookName)) {
        nextRows = rebuildBookIndex(nextRows);
      }
      if (stable(nextRows) !== stable(currentRows)) {
        await applyBookUpdate(host, bookName, currentRows, nextRows, confirmed, snapshot.character);
      }
    }

    if (regexRemovals.length > 0) {
      await applyRegexRemoval(host, snapshot.regex, regexRemovals, confirmed, snapshot.character);
    }

    if (startPackProjectIds.size > 0 && snapshot.character) {
      let currentStart = snapshot.packs?.start ?? null;
      for (const projectId of startPackProjectIds) {
        await removePendingStartPack(host, projectId, currentStart, confirmed, snapshot.character);
        currentStart = host.packs?.().start ?? null;
      }
    }

    if (pendingIdsToDelete.size > 0) {
      await host.saveRecords((latest: Record<string, RecordSet>) => {
        const next = { ...latest };
        for (const instanceId of pendingIdsToDelete) {
          if (next[instanceId]?.pending) delete next[instanceId];
        }
        return next;
      });
    }

    return { repaired: matched.length, skipped };
  } catch (error) {
    throw new Error(`修复中途出错，部分条目可能已修改，请重新扫描检查。${String(error)}`);
  }
}
