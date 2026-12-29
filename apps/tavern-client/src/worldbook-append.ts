import { hasOwn } from "@workshop/domain";
import { parseExactUid, readTrimmedWorldbookDisplayName, readWorldbookRowName } from "./host-entry-primitives.js";
import { projectWorldbook } from "./host-projection.js";
import { copy, identity, type Row, stable } from "./install-model.js";
import { isPlainRecord } from "./pack-host.js";
import { classifyWorldbookRow, projectBookEvidence } from "./project-ownership.js";
import { isIndex, readIndex, updateIndex } from "./workshop-yaml.js";

export type NativeBook = Record<string, unknown> & { entries: Record<string, Row> };
export type AppendDifference = { item: string; field: string; current: unknown; saved: unknown; result: unknown };

export function isNativeBook(value: unknown): value is NativeBook {
  if (!value || typeof value !== "object" || !("entries" in value)) return false;
  const entries = value.entries;
  return Boolean(
    entries &&
      typeof entries === "object" &&
      !Array.isArray(entries) &&
      Object.values(entries).every((row) => row && typeof row === "object" && !Array.isArray(row)),
  );
}

export function appendOnlyChange(before: Row[], after: Row[]) {
  if (
    after.length <= before.length ||
    !before.every((row, index) => {
      const next = after[index]!;
      return (
        stable(row) === stable(next) ||
        (isIndex(row) && isIndex(next) && stable({ ...row, content: next.content }) === stable(next))
      );
    })
  )
    return null;
  try {
    const prior = readIndex(before),
      next = readIndex(after);
    const added = next.filter((project) => !prior.some((old) => old.project_id === project.project_id));
    if (added.length !== 1 || stable(next.filter((project) => project !== added[0])) !== stable(prior)) return null;
    const entries = after.slice(before.length).filter((row) => !isIndex(row));
    if (!entries.length || entries.some((row) => identity(row)?.projectId !== added[0]!.project_id)) return null;
    return { project: added[0]!, entries, index: after.find(isIndex)!, before };
  } catch {
    return null;
  }
}

// Encode only new Workshop entries from the existing canonical host projection.
// Existing native entries, plugin fields, and book metadata are never re-encoded.
function toNewNativeRow(row: Row, uid: number, displayIndex: number): Row {
  const { name, enabled, strategy, position, recursion, effect, ...rest } = projectWorldbook(row);
  const s = strategy as Row,
    secondary = s.keys_secondary as Row,
    p = position as Row,
    r = recursion as Row,
    e = effect as Row;
  return {
    ...rest,
    uid,
    displayIndex,
    comment: String(name),
    disable: !enabled,
    constant: s.type === "constant",
    selective: s.type === "selective",
    vectorized: s.type === "vectorized",
    key: (s.keys as unknown[]).map(String),
    keysecondary: (secondary.keys as unknown[]).map(String),
    selectiveLogic: ["and_any", "not_all", "not_any", "and_all"].indexOf(String(secondary.logic)),
    scanDepth: s.scan_depth === "same_as_global" ? null : s.scan_depth,
    position: [
      "before_character_definition",
      "after_character_definition",
      "before_author_note",
      "after_author_note",
      "at_depth",
      "before_example_messages",
      "after_example_messages",
      "outlet",
    ].indexOf(String(p.type)),
    role: ["system", "user", "assistant"].indexOf(String(p.role)),
    depth: p.depth,
    order: p.order,
    useProbability: true,
    excludeRecursion: r.prevent_incoming,
    preventRecursion: r.prevent_outgoing,
    delayUntilRecursion: r.delay_until ?? false,
    sticky: e.sticky,
    cooldown: e.cooldown,
    delay: e.delay,
  };
}

function allocate(book: NativeBook) {
  const used = new Set([...Object.keys(book.entries), ...Object.values(book.entries).map((row) => String(row.uid))]);
  let index = Object.values(book.entries).reduce((max, row) => Math.max(max, Number(row.displayIndex) || 0), -1) + 1;
  return (row: Row) => {
    let uid = parseExactUid(row.uid) ?? 0;
    while (used.has(String(uid))) uid = uid === Number.MAX_SAFE_INTEGER ? 0 : uid + 1;
    used.add(String(uid));
    return toNewNativeRow(row, uid, index++);
  };
}

const fieldLabels: Record<string, string> = {
  content: "正文",
  comment: "名称",
  disable: "停用状态",
  key: "主关键词",
  keysecondary: "次关键词",
  order: "插入顺序",
  position: "插入位置",
  useProbability: "概率开关",
  probability: "触发概率",
};

// Only known optional null/default fields with matching meanings in both
// the existing projection and SillyTavern's entry template are harmless.
const implicitDefaults = projectWorldbook({});
const defaultFields = new Set([
  "caseSensitive",
  "matchWholeWords",
  "useGroupScoring",
  "ignoreBudget",
  "group",
  "groupWeight",
  "groupOverride",
]);

function differences(
  item: string,
  current: Row,
  saved: Row,
  result: Row | undefined,
  entry = false,
  skipDisable = false,
): AppendDifference[] {
  return [...new Set([...Object.keys(current), ...Object.keys(saved)])].flatMap((key) => {
    if (skipDisable && key === "disable") return [];
    if (stable(current[key]) === stable(saved[key]) && (current[key] === undefined) === (saved[key] === undefined))
      return [];
    if (
      entry &&
      defaultFields.has(key) &&
      (current[key] === undefined || saved[key] === undefined) &&
      stable(current[key] === undefined ? implicitDefaults[key] : current[key]) ===
        stable(saved[key] === undefined ? implicitDefaults[key] : saved[key])
    )
      return [];
    return [{ item, field: fieldLabels[key] ?? key, current: current[key], saved: saved[key], result: result?.[key] }];
  });
}

// A newly introduced name collision was not part of the player's reviewed install.
function verifyIncomingNames(before: Row[], incoming: Row[], ...books: NativeBook[]) {
  const names = new Set(incoming.map(readTrimmedWorldbookDisplayName).filter(Boolean));
  const key = (row: Row) => stable([parseExactUid(row.uid), readTrimmedWorldbookDisplayName(row)]);
  const reviewed = new Set(before.map(key));
  if (
    books.some((book) =>
      Object.values(book.entries).some(
        (row) => names.has(readTrimmedWorldbookDisplayName(row)) && !reviewed.has(key(row)),
      ),
    )
  )
    throw new Error("发现本次预览中没有的同名条目，请重新预览。");
}

export function planNativeAppend(
  name: string,
  current: NativeBook,
  saved: NativeBook,
  change: NonNullable<ReturnType<typeof appendOnlyChange>>,
) {
  const target = copy(saved);
  const originalRows = Object.values(saved.entries);
  // A still-existing project on disk cannot be treated as a fresh install.
  const projectId = change.project.project_id;
  const ownsProject = (row: Row) => {
    const owner = classifyWorldbookRow(row);
    return (
      (owner.kind === "owned" && owner.projectId === projectId) ||
      (owner.kind === "cross_project_conflict" && owner.projectIds.includes(projectId))
    );
  };
  if (
    [originalRows, Object.values(current.entries)].some(
      (rows) => rows.some(ownsProject) || readIndex(rows).some((p) => p.project_id === projectId),
    )
  ) {
    throw new Error("已保存世界书中已有此作品，请重新加载酒馆并扫描后操作。");
  }
  verifyIncomingNames(change.before, change.entries, current, saved);
  const indices = Object.entries(saved.entries).filter(([, row]) => isIndex(row));
  if (indices.length > 1) throw new Error("已保存世界书的工坊安装记录有冲突，请重新扫描。");
  const nextNative = allocate(target);
  const written = new Map<string, Row>();
  for (const row of change.entries) {
    const native = nextNative(row);
    written.set(String(native.uid), native);
  }
  if (indices[0]) {
    const [key, index] = indices[0];
    const updated = updateIndex([index], null, change.project)[0]!;
    written.set(key, { ...index, content: updated.content });
  } else {
    // There was no saved index. New index contains only this install's project.
    const [index] = updateIndex([], null, change.project);
    const native = nextNative({ ...index, uid: change.index.uid });
    written.set(String(native.uid), native);
  }
  Object.assign(target.entries, Object.fromEntries(written));
  const conflicts = nativeBookDifferences(name, current, saved, target);
  return { target, conflicts, written };
}

/** Describe only current/saved discrepancies that the host's whole-file
 * save resolves. A selected toggle already authorizes its own disable bit. */
export function nativeBookDifferences(
  name: string,
  current: NativeBook,
  saved: NativeBook,
  target: NativeBook,
  toggledKeys: ReadonlySet<string> = new Set(),
) {
  const { entries: _currentRows, ...currentHeader } = current;
  const { entries: _savedRows, ...savedHeader } = saved;
  const { entries: _targetRows, ...targetHeader } = target;
  const conflicts = differences(`世界书「${name}」`, currentHeader, savedHeader, targetHeader);
  for (const key of new Set([...Object.keys(current.entries), ...Object.keys(saved.entries)])) {
    const live = current.entries[key],
      disk = saved.entries[key],
      result = target.entries[key];
    const item = `世界书「${name}」 / ${readWorldbookRowName(live ?? disk ?? {})}`;
    if (!live || !disk) conflicts.push({ item, field: "条目是否存在", current: live, saved: disk, result });
    else conflicts.push(...differences(item, live, disk, result, true, toggledKeys.has(key)));
  }
  return conflicts;
}

function hasLegacyCarrier(row: Row) {
  return [row.extra, row.extensions].some((field) =>
    ["cw_project_id", "cw_project_version", "cw_entry_key", "cw_instance_id"].some((key) => field?.[key]),
  );
}

// A normal overwrite/removal is eligible only when the reviewed plan changes one
// already registered, unambiguous project's rows and its index membership.
export function existingProjectChange(before: Row[], after: Row[]) {
  try {
    const prior = readIndex(before);
    const next = readIndex(after);
    const group = (rows: Row[]) => {
      const groups = new Map<string, Row[]>();
      for (const row of rows) {
        const owner = classifyWorldbookRow(row);
        if (owner.kind !== "owned" || owner.trust !== "healthy") continue;
        const members = groups.get(owner.projectId) ?? [];
        members.push(row);
        groups.set(owner.projectId, members);
      }
      return groups;
    };
    const oldGroups = group(before),
      newGroups = group(after);
    const changed = prior.filter(
      (p) =>
        stable(p) !== stable(next.find((n) => n.project_id === p.project_id)) ||
        stable(oldGroups.get(p.project_id)) !== stable(newGroups.get(p.project_id)),
    );
    if (changed.length !== 1) return null;
    const projectId = changed[0]!.project_id;
    const oldRows = oldGroups.get(projectId) ?? [];
    const newRows = newGroups.get(projectId) ?? [];
    const others = (rows: Row[], selected: Row[]) => {
      const set = new Set(selected);
      return rows.filter((row) => !isIndex(row) && !set.has(row));
    };
    if (stable(others(before, oldRows)) !== stable(others(after, newRows))) return null;
    const otherIndex = (rows: typeof prior) => rows.filter((p) => p.project_id !== projectId);
    if (stable(otherIndex(prior)) !== stable(otherIndex(next))) return null;
    const project = next.find((p) => p.project_id === projectId) ?? null;
    if (!oldRows.length || Boolean(project) !== Boolean(newRows.length)) return null;
    if ([...oldRows, ...newRows].some((row) => identity(row)?.format !== "native" || hasLegacyCarrier(row)))
      return null;
    // Explicit duplicate cleanup and version reconciliation still use the
    // existing planner; this small path only replaces unique logical entries.
    if ([oldRows, newRows].some((rows) => new Set(rows.map((row) => identity(row)!.key)).size !== rows.length))
      return null;
    if (oldRows.some((row) => identity(row)!.version !== changed[0]!.version_id)) return null;
    return { projectId, project, newRows, before };
  } catch {
    return null;
  }
}

type ExistingProjectChange = NonNullable<ReturnType<typeof existingProjectChange>>;

function selectedNativeRows(book: NativeBook, change: ExistingProjectChange) {
  const rows = Object.values(book.entries);
  const selected = Object.entries(book.entries).filter(([, row]) => {
    const owner = classifyWorldbookRow(row);
    return owner.kind === "owned" && owner.projectId === change.projectId;
  });
  // Require a positive match to reviewed UIDs and identities, not merely a project name.
  const evidence = (rows: Row[]) =>
    projectBookEvidence(rows, change.projectId, (row) => ({ uid: row.uid, id: identity(row) }));
  if (
    evidence(rows) !== evidence(change.before) ||
    selected.some(
      ([key, row]) =>
        rows.filter((other) => String(other.uid) === String(row.uid)).length !== 1 ||
        parseExactUid(row.uid) === null ||
        key !== String(row.uid) ||
        // Don't preserve stale ownership carriers from legacy mixed-format rows.
        hasLegacyCarrier(row),
    )
  ) {
    throw new Error("当前或已保存世界书的所选作品归属已变化，请重新预览。");
  }
  return selected;
}

// Retain host/plugin object fields that the new author payload does not address.
// Arrays, nulls and scalar leaves are explicit replacements, not merge targets.
function overlayExtra(previous: Row, next: Row): Row {
  return Object.fromEntries(
    [...new Set([...Object.keys(previous), ...Object.keys(next)])].map((key) => [
      key,
      !hasOwn(next, key)
        ? previous[key]
        : isPlainRecord(previous[key]) && isPlainRecord(next[key])
          ? overlayExtra(previous[key], next[key])
          : next[key],
    ]),
  );
}

export function planNativeProjectChange(
  name: string,
  current: NativeBook,
  saved: NativeBook,
  change: ExistingProjectChange,
) {
  selectedNativeRows(current, change);
  const actualContent = (rows: Row[]) =>
    projectBookEvidence(rows, change.projectId, (row) => ({
      uid: row.uid,
      id: identity(row),
      name: readTrimmedWorldbookDisplayName(row),
      content: row.content,
    }));
  if (actualContent(Object.values(current.entries)) !== actualContent(change.before))
    throw new Error("当前条目内容与已审阅作品不同，请重新预览。");
  const prior = new Map(selectedNativeRows(saved, change));
  const target = copy(saved);
  const removed = new Set(prior.keys());
  const written = new Map<string, Row>();
  for (const key of removed) delete target.entries[key];
  // Allocate new UIDs without reusing an old row's key before matching logical entries.
  const nextNative = allocate(saved);
  verifyIncomingNames(change.before, change.newRows, current, saved);
  const byEntry = new Map<string, [string, Row]>();
  for (const [key, row] of prior) {
    const logical = identity(row)!.key;
    if (byEntry.has(logical)) throw new Error("所选作品条目身份重复，请重新扫描。");
    byEntry.set(logical, [key, row]);
  }
  for (const row of change.newRows) {
    const matched = byEntry.get(identity(row)!.key);
    const native = matched
      ? toNewNativeRow(
          row,
          parseExactUid(matched[1].uid)!,
          typeof matched[1].displayIndex === "number" ? matched[1].displayIndex : 0,
        )
      : nextNative(row);
    const key = matched?.[0] ?? String(native.uid);
    if (written.has(key)) throw new Error("所选作品条目身份重复，请重新扫描。");
    // A new author revision replaces Workshop's fields for the same logical row;
    // native fields outside that projection remain intact.
    if (matched && isPlainRecord(matched[1].extra) && isPlainRecord(native.extra))
      native.extra = overlayExtra(matched[1].extra, native.extra);
    written.set(key, matched ? { ...matched[1], ...native } : native);
    removed.delete(key);
  }
  const index = Object.entries(saved.entries).find(([, row]) => isIndex(row));
  if (!index) throw new Error("无法核实已保存的作品注册表，请重新扫描。");
  const [indexKey, indexRow] = index;
  const updated = updateIndex([indexRow], change.projectId, change.project)[0]!;
  written.set(indexKey, { ...indexRow, content: updated.content });
  Object.assign(target.entries, Object.fromEntries(written));
  return { target, conflicts: nativeBookDifferences(name, current, saved, target), written, removed };
}
