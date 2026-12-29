import type {
  WorldbookToggleChange,
  WorldbookToggleSkippedItem,
  WorldbookToggleUpdatedItem,
} from "@workshop/contracts/worldbook-manager";
import {
  findNativeEntry,
  isInternalWorkshopSystemRow,
  isProtectedWorkshopRow,
  parseExactUid,
  readWorldbookRowName,
} from "./host-entry-primitives.js";
import { copy, identity, type Row, stable } from "./install-model.js";
import { classifyWorldbookRow } from "./project-ownership.js";
import { type NativeBook, nativeBookDifferences } from "./worldbook-append.js";

function ownedIdentity(row: Row) {
  const ownership = classifyWorldbookRow(row);
  if (ownership.kind === "owned" && ownership.trust === "healthy") return { ownership, identity: identity(row) };
  if (ownership.kind === "unknown" && !ownership.reason) return null;
  // If a selected row carries damaged/conflicting ownership metadata, only
  // identical raw identity carriers can establish that this is still that row.
  return { ownership, content: row.content, extra: row.extra, extensions: row.extensions };
}

function disabled(row: Row) {
  return row.disable === undefined ? false : typeof row.disable === "boolean" ? row.disable : null;
}

function sameTarget(row: Row, reviewed: Row, expectedName: string) {
  return (
    readWorldbookRowName(row) === expectedName &&
    readWorldbookRowName(reviewed) === expectedName &&
    stable(ownedIdentity(row)) === stable(ownedIdentity(reviewed))
  );
}

// Conflict selection is stricter than a voluntary manager toggle: the
// reviewed identity and body must match; unrelated native fields belong to the host.
function conflictMaterial(row: Row) {
  return stable([readWorldbookRowName(row), row.content, ownedIdentity(row)]);
}

export function sameSelectedRawRow(before: NativeBook, after: NativeBook, uid: number) {
  const first = findNativeEntry(before.entries, uid),
    next = findNativeEntry(after.entries, uid);
  return (
    first.status === "found" &&
    next.status === "found" &&
    first.key === next.key &&
    conflictMaterial(first.entry) === conflictMaterial(next.entry)
  );
}

// The helper read used for the reviewed fingerprint must refer to the same
// selected native body. This intentionally does not emulate Helper's codec.
export function selectedRawBodyMatches(book: NativeBook, rows: readonly Row[], uid: number) {
  const raw = findNativeEntry(book.entries, uid);
  const matching = rows.filter((row) => parseExactUid(row.uid) === uid);
  return (
    raw.status === "found" &&
    matching.length === 1 &&
    readWorldbookRowName(raw.entry) === readWorldbookRowName(matching[0]!) &&
    String(raw.entry.content ?? "") === String(matching[0]!.content ?? "")
  );
}

function selectedTargetIssue(
  live: Row,
  disk: Row,
  expectedName: string,
  singleSnapshot: boolean,
  strictConflict: boolean,
) {
  const actualName = readWorldbookRowName(live);
  if (singleSnapshot ? actualName !== expectedName : !sameTarget(live, disk, expectedName)) {
    return singleSnapshot
      ? `条目名称已变化（当前为「${actualName}」）`
      : "当前或已保存条目的名称或归属已变化，请重新核对";
  }
  if (
    strictConflict &&
    (isProtectedWorkshopRow(live) || isProtectedWorkshopRow(disk) || conflictMaterial(live) !== conflictMaterial(disk))
  ) {
    return "选中冲突条目的当前内容与已保存内容不一致或归属已变化，未自动关闭，请手动核对。";
  }
  if (isInternalWorkshopSystemRow(live) || (!singleSnapshot && isInternalWorkshopSystemRow(disk))) {
    return "工坊内部系统条目不允许切换";
  }
  return null;
}

export function planNativeToggles(
  name: string,
  changes: readonly WorldbookToggleChange[],
  current: NativeBook,
  saved?: NativeBook,
  strictConflict = false,
) {
  // Without an independently read saved book, the legacy manager must verify
  // the entire cache against disk before and after writing this plan.
  if (strictConflict && !saved) throw new Error("未读取已保存世界书，无法核实所选冲突条目。");
  const singleSnapshot = saved === undefined;
  const target = copy(saved ?? current);
  const updated: WorldbookToggleUpdatedItem[] = [],
    skipped: WorldbookToggleSkippedItem[] = [];
  const keys = new Set<string>();
  const changedUids = new Set<number>();
  // Old native hosts historically use truthiness for disable; preserve
  // this behavior rather than imposing the newer two-sided bool proof.
  const readDisabled = singleSnapshot ? (row: Row) => Boolean(row.disable) : disabled;
  for (const change of changes) {
    const live = findNativeEntry(current.entries, change.uid),
      disk = saved ? findNativeEntry(saved.entries, change.uid) : live;
    const skip = (reason: string) =>
      skipped.push({ bookName: name, uid: change.uid, expectedName: change.expectedName, reason });
    if (live.status !== "found" || disk.status !== "found") {
      skip(
        live.status === "ambiguous" || disk.status === "ambiguous"
          ? "存在重复 UID，无法安全切换"
          : singleSnapshot
            ? "条目不存在"
            : "当前或已保存世界书中缺少该条目",
      );
      continue;
    }
    const actualName = readWorldbookRowName(live.entry);
    const issue = selectedTargetIssue(live.entry, disk.entry, change.expectedName, singleSnapshot, strictConflict);
    if (issue) {
      skip(issue);
      continue;
    }
    const liveDisabled = readDisabled(live.entry),
      diskDisabled = saved ? readDisabled(disk.entry) : liveDisabled;
    if (liveDisabled === null || diskDisabled === null) {
      skip("该条目的启用状态无法核实");
      continue;
    }
    const desired = !change.enabled;
    if (liveDisabled !== desired || diskDisabled !== desired) changedUids.add(change.uid);
    if (diskDisabled !== desired) target.entries[disk.key]!.disable = desired;
    if (saved) keys.add(disk.key);
    updated.push({ bookName: name, uid: change.uid, name: actualName, enabled: change.enabled });
  }
  return {
    target,
    updated,
    skipped,
    changedUids,
    needsSave: changedUids.size > 0,
    conflicts: changedUids.size && saved ? nativeBookDifferences(name, current, saved, target, keys) : [],
  };
}

export function verifyNativeToggles(
  actual: NativeBook,
  expected: NativeBook,
  updated: readonly WorldbookToggleUpdatedItem[],
  strictConflict = false,
) {
  return updated.every((change) => {
    const entry = findNativeEntry(actual.entries, change.uid),
      target = findNativeEntry(expected.entries, change.uid);
    return (
      entry.status === "found" &&
      target.status === "found" &&
      sameTarget(entry.entry, target.entry, change.name) &&
      (!strictConflict ||
        (!isProtectedWorkshopRow(entry.entry) && conflictMaterial(entry.entry) === conflictMaterial(target.entry))) &&
      disabled(entry.entry) === !change.enabled
    );
  });
}
