import type { InstallLocation, InstallScan } from "@workshop/contracts/install";
import { estimateWorldbookRowsTokens } from "@workshop/domain";
import { PACK_SLOTS, type PackKind, parseStartContentPack } from "@workshop/domain/start-pack";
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
  isRow,
  MANIFEST,
  REGEX_RECORD,
  REGEX_UNVERSIONED_REASON,
  type RecordSet,
  type Row,
  regexIdentity,
  type Snapshot,
  startDifferences,
  unversionedRegexProject,
} from "./install-model.js";
import { inspectExternalPackContainer, isPlainRecord } from "./pack-host.js";
import { isIndex, readIndex, stripEntryIdentity } from "./workshop-yaml.js";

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

export async function capture(host: InstallHost, selectedWorldbooks?: string[]): Promise<Snapshot> {
  const allNames = [...host.names()].sort();
  const names =
    selectedWorldbooks === undefined
      ? allNames
      : (() => {
          const available = new Set(allNames);
          return [...new Set(selectedWorldbooks.filter((name) => available.has(name)))].sort();
        })();
  const character = host.character();
  const books = new Map<string, Row[]>();
  const failures: InstallScan["failures"] = [];
  for (const name of names) {
    try {
      books.set(name, copy(await host.book(name)));
    } catch (error) {
      failures.push({ location: name, reason: String(error) });
    }
  }
  let regex: Row[] = [];
  try {
    if (character) regex = copy(host.regex());
  } catch (error) {
    failures.push({ location: `角色:${character}`, reason: String(error) });
  }
  let packs: Partial<Record<PackKind, unknown>> = { start: null };
  try {
    if (character && host.packs) packs = copy(host.packs());
  } catch (error) {
    failures.push({ location: `角色:${character}`, reason: String(error) });
  }
  if (character !== host.character()) throw new Error("扫描期间角色已改变，请重新扫描");
  return {
    names,
    character,
    books,
    regex,
    packs,
    failures,
    bindings: copy(host.bindings()),
    records: copy(host.records()),
  };
}
type Suspect = (
  location: string,
  reason: string,
  scope: { book?: string; character?: boolean; unversionedRegexProject?: string },
) => void;

function legacyRegexAssignments(snapshot: Snapshot, assigned: Map<string, Identity>, suspect: Suspect) {
  const { books, character, regex } = snapshot;
  const parseRecord = (input: unknown) => {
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
      if (!entry.regexId || !entry.entryKey || keys.has(entry.entryKey) || assigned.has(entry.regexId))
        throw new Error("正则记录存在重复身份");
      keys.add(entry.entryKey);
      assigned.set(entry.regexId, {
        projectId: record.projectId,
        version: entry.installedVersion ?? record.installedVersion,
        key: entry.entryKey,
        format: "legacy",
      });
    }
  };
  for (const [name, rows] of books)
    for (const row of rows) {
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
        for (const record of manifest.projects) parseRecord(record);
      } catch (error) {
        suspect(name, String(error), { book: name });
        suspect(`角色:${character}`, "主世界书中的角色卡正则记录不可靠", { character: true });
      }
    }
  const recordRows = new Set<Row>();
  for (const row of regex)
    if (String(row.replace_string ?? "").startsWith(REGEX_RECORD)) {
      try {
        const record: unknown = JSON.parse(String(row.replace_string).slice(REGEX_RECORD.length));
        if (!isRow(record) || row.enabled !== false || row.id !== record.projectId)
          throw new Error("正则记录启用或身份不一致");
        parseRecord(record);
        recordRows.add(row);
      } catch (error) {
        suspect(`角色:${character}`, String(error), { character: true });
      }
    }
  return recordRows;
}
function discoverRegex(
  snapshot: Snapshot,
  add: (row: Row, id: Identity, location: InstallLocation, kind: "book" | "regex") => void,
  suspect: Suspect,
) {
  const { character, regex, records } = snapshot;
  const assigned = new Map<string, Identity>();
  for (const [instanceId, record] of Object.entries(records)) {
    if (record.instance.location.character !== character) continue;
    for (const [index, row] of record.baseline.regex.entries()) {
      if (row.id)
        assigned.set(row.id, {
          instanceId,
          projectId: record.instance.projectId,
          version: record.instance.version,
          key: String(row.extensions?.cw_entry_key ?? index),
          format: record.instance.source,
        });
    }
  }
  const recordRows = legacyRegexAssignments(snapshot, assigned, suspect);
  const idCounts = new Map<string, number>();
  for (const row of regex) if (row.id) idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1);
  for (const row of regex) {
    if (recordRows.has(row)) continue;
    try {
      const id = assigned.get(String(row.id)) ?? regexIdentity(row);
      if (id) add(row, id, { worldbook: null, character }, "regex");
    } catch (error) {
      const project =
        error instanceof Error && error.message === REGEX_UNVERSIONED_REASON && row.id && idCounts.get(row.id) === 1
          ? unversionedRegexProject(row)
          : undefined;
      suspect(
        `角色:${character} / ${row.id}`,
        String(error),
        project ? { unversionedRegexProject: project } : { character: true },
      );
    }
  }
}
function discoverStart(snapshot: Snapshot, groups: Map<string, Group>, suspect: Suspect) {
  const { character, records } = snapshot;
  if (!character) return;
  const slot = PACK_SLOTS.start;
  const inspected = inspectExternalPackContainer("start", snapshot.packs?.start ?? null);
  if (!inspected.ok) {
    suspect(`角色:${character} / ${slot.containerKey}`, inspected.reason, { character: true });
    return;
  }
  for (const [key, rawValue] of Object.entries(inspected.external)) {
    if (!key.startsWith(slot.idPrefix)) {
      if (isPlainRecord(rawValue) && typeof rawValue.id === "string" && rawValue.id.startsWith(slot.idPrefix)) {
        suspect(`角色:${character} / ${key}`, "工坊开局设定键名与内部标识不一致", { character: true });
      }
      continue;
    }
    const projectId = key.slice(slot.idPrefix.length);
    if (!projectId || !isPlainRecord(rawValue) || rawValue.id !== key) {
      suspect(`角色:${character} / ${key}`, "工坊开局设定缺少有效项目标识", { character: true });
      continue;
    }
    const parsed = parseStartContentPack(rawValue);
    if (!parsed.ok) {
      suspect(`角色:${character} / ${key}`, `工坊开局设定格式损坏：${parsed.error}`, { character: true });
      continue;
    }
    const recordEntries: [string, RecordSet][] = Object.entries(records);
    const startRecords: [string, RecordSet][] = recordEntries.filter(
      ([, record]) =>
        record.instance.projectId === projectId &&
        record.instance.location.character === character &&
        record.baseline.start != null,
    );
    if (startRecords.length > 1) {
      suspect(`角色:${character} / ${key}`, "同一角色卡存在多个开局设定安装记录", { character: true });
      continue;
    }
    const charRecords: [string, RecordSet][] = recordEntries.filter(
      ([, record]) => record.instance.projectId === projectId && record.instance.location.character === character,
    );
    const instanceId =
      startRecords[0]?.[0] ??
      (charRecords.length === 1 ? charRecords[0]![0] : undefined) ??
      `unrecorded:start:${encodeURIComponent(projectId)}:${encodeURIComponent(character)}`;
    let group = groups.get(instanceId);
    if (!group) {
      const remembered = records[instanceId]?.instance;
      group = {
        instance: remembered
          ? copy(remembered)
          : {
              instanceId,
              projectId,
              version: "unknown",
              location: { worldbook: null, character },
              source: "native",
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
    if (group.instance.projectId !== projectId || group.start !== null) {
      group.invalid = true;
      suspect(`角色:${character} / ${key}`, "开局设定安装记录冲突", { character: true });
    }
    group.start = parsed.value;
    group.instance.location.character = character;
  }
}
function collectClearedPending(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  ambiguousBooks: Set<string>,
  ambiguousCharacter: boolean,
): string[] {
  const { records, character } = snapshot;
  const clearedPending: string[] = [];
  const characterHealthy = !ambiguousCharacter && !snapshot.failures.some((f) => f.location.startsWith("角色:"));
  for (const [id, record] of Object.entries(records)) {
    if (!record.pending || (record.instance.location.character && record.instance.location.character !== character))
      continue;
    const wb = record.instance.location.worldbook;
    const wbHealthy = !wb || (!ambiguousBooks.has(wb) && !snapshot.failures.some((f) => f.location === wb));
    const needsCharacter = Boolean(
      record.instance.location.character || record.baseline.regex.length || record.baseline.start,
    );
    if (!wbHealthy || (needsCharacter && !characterHealthy)) continue;
    const group = groups.get(id);
    if (!group?.book.length && !group?.regex.length && !group?.start) {
      clearedPending.push(id);
      groups.delete(id);
    }
  }
  return clearedPending;
}
function estimateRows(rows: Iterable<Row>) {
  return estimateWorldbookRowsTokens(
    Array.from(rows, (row) =>
      typeof row.content === "string" ? { ...row, content: stripEntryIdentity(row.content) } : row,
    ),
  );
}

function finalizeGroups(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  health: {
    ambiguousBooks: Set<string>;
    ambiguousCharacter: boolean;
    suspect: Suspect;
  },
) {
  const { records, books, character } = snapshot;
  for (const [id, record] of Object.entries(records)) {
    if (record.instance.location.character && record.instance.location.character !== character) continue;
    if (!groups.has(id) && (!record.instance.location.worldbook || books.has(record.instance.location.worldbook)))
      groups.set(id, { instance: { ...copy(record.instance), startCount: 0 }, book: [], regex: [], start: null });
  }
  const clearedPending = collectClearedPending(snapshot, groups, health.ambiguousBooks, health.ambiguousCharacter);
  for (const [id, group] of groups) {
    if (records[id]?.pending) {
      group.invalid = true;
      if (group.instance.location.worldbook) {
        health.suspect(group.instance.location.worldbook, "上次安装中途中断，完成状态待核对", {
          book: group.instance.location.worldbook,
        });
      }
      if (group.instance.location.character) {
        health.suspect(
          `角色:${character}`,
          group.instance.location.worldbook ? "存在未完成的角色内容安装记录" : "上次安装中途中断，完成状态待核对",
          { character: true },
        );
      }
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
    const remembered = records[id]?.instance;
    if (remembered && remembered.version === group.instance.version && remembered.authorTokenEstimate) {
      group.instance.authorTokenEstimate = copy(remembered.authorTokenEstimate);
    } else {
      delete group.instance.authorTokenEstimate;
    }
    const baseline = records[id]?.baseline;
    const crossCharacter = Boolean(
      group.instance.location.character && group.instance.location.character !== character,
    );
    // A moved, previously unrecorded instance has a location but no trusted comparison.
    if (baseline && records[id]?.instance.state !== "baselineUnknown") {
      group.instance.state = crossCharacter
        ? differences("worldbook", baseline.book, group.book).length
          ? "localChanged"
          : "baselineUnknown"
        : differences("worldbook", baseline.book, group.book).length ||
            differences("regex", baseline.regex, group.regex).length ||
            startDifferences(baseline.start ?? null, group.start).length
          ? "localChanged"
          : "clean";
    }
  }
  return clearedPending;
}
function resolveInstanceId(
  id: Identity,
  source: "native" | "legacy",
  kind: "book" | "regex",
  location: InstallLocation,
  matchingRecords: [string, RecordSet][],
): string {
  if (id.instanceId) return id.instanceId;
  if (matchingRecords.length === 1) return matchingRecords[0]![0];
  const prefix = source === "native" ? "unrecorded" : "legacy";
  return `${prefix}:${encodeURIComponent(id.projectId)}:${kind}:${encodeURIComponent(location.worldbook ?? location.character ?? "")}`;
}

function instanceAssembler(snapshot: Snapshot, groups: Map<string, Group>, suspect: Suspect) {
  const { character, records } = snapshot;
  const seenKeys = new Map<string, Set<string>>();
  function add(row: Row, id: Identity, location: InstallLocation, kind: "book" | "regex") {
    const matchingRecords = Object.entries(records).filter(
      ([, record]) =>
        kind === "book" &&
        record.instance.projectId === id.projectId &&
        record.instance.location.worldbook === location.worldbook,
    );
    if (!id.instanceId && matchingRecords.length > 1)
      suspect(location.worldbook!, "作品存在多份安装记录", { book: location.worldbook! });
    const source: "native" | "legacy" = id.format ?? (id.instanceId ? "native" : "legacy");
    const instanceId = resolveInstanceId(id, source, kind, location, matchingRecords);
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
      if (
        (kind === "book" && remembered.location.worldbook !== location.worldbook) ||
        (kind === "regex" && remembered.location.character !== character)
      ) {
        group.invalid = true;
        suspect(
          location.worldbook ?? `角色:${character}`,
          "安装标记被复制到了其他位置",
          location.worldbook ? { book: location.worldbook } : { character: true },
        );
      }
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
      suspect(
        location.worldbook ?? `角色:${character}`,
        "安装记录、版本或条目信息存在冲突",
        location.worldbook ? { book: location.worldbook } : { character: true },
      );
    }
    if (kind === "book") {
      old.location.worldbook = location.worldbook;
      if (location.worldbook) {
        group.seenBooks ??= new Set();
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
  "安装标记被复制到了其他位置",
  "安装记录、版本或条目信息存在冲突",
  "条目的身份载体相互冲突",
  "同一世界书中存在重复安装的作品",
]);

export function discover(snapshot: Snapshot): Discovery {
  const { books, character } = snapshot;
  const ambiguous: InstallScan["ambiguous"] = [];
  const groups = new Map<string, Group>();
  const ambiguousBooks = new Set<string>();
  let ambiguousCharacter = false;
  const bookAmbiguityReasons = new Map<string, Set<string>>();
  const characterAmbiguityReasons = new Set<string>();
  const unversionedRegexProjects = new Set<string>();
  const suspect: Suspect = (location, reason, scope) => {
    const label = reason.replace(/^Error: /, "");
    const safeReason = PREVIEW_AMBIGUITY_REASONS.has(label) ? label : "安装记录无法识别";
    if (scope.book !== undefined) {
      ambiguousBooks.add(scope.book);
      const reasons = bookAmbiguityReasons.get(scope.book) ?? new Set<string>();
      reasons.add(safeReason);
      bookAmbiguityReasons.set(scope.book, reasons);
    }
    if (scope.character) {
      ambiguousCharacter = true;
      characterAmbiguityReasons.add(safeReason);
    }
    if (scope.unversionedRegexProject) unversionedRegexProjects.add(scope.unversionedRegexProject);
    ambiguous.push({ location, reason, guidance });
  };
  const add = instanceAssembler(snapshot, groups, suspect);
  for (const [name, rows] of books) {
    try {
      readIndex(rows);
    } catch (error) {
      suspect(name, String(error), { book: name });
    }
    for (const [index, row] of rows.entries()) {
      if (isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) continue;
      try {
        const id = identity(row);
        if (conflictingBookIdentities(row))
          suspect(`${name} / ${row.uid ?? index}`, "条目的身份载体相互冲突", { book: name });
        if (id) add(row, id, { worldbook: name, character: null }, "book");
      } catch (error) {
        suspect(`${name} / ${row.uid ?? index}`, String(error), { book: name });
      }
    }
  }
  discoverRegex(snapshot, add, suspect);
  discoverStart(snapshot, groups, suspect);
  const bookProjects = new Map<string, string>();
  for (const [id, group] of groups) {
    const name = group.instance.location.worldbook;
    if (!name || !group.book.length) continue;
    const key = JSON.stringify([name, group.instance.projectId]);
    const previous = bookProjects.get(key);
    if (previous && previous !== id) {
      group.invalid = true;
      const other = groups.get(previous);
      if (other) other.invalid = true;
      suspect(name, "同一世界书中存在重复安装的作品", { book: name });
    } else bookProjects.set(key, id);
  }
  const clearedPending = finalizeGroups(snapshot, groups, {
    ambiguousBooks,
    // Pending-write reconciliation remains fail-closed even for a project-scoped warning.
    ambiguousCharacter: ambiguousCharacter || unversionedRegexProjects.size > 0,
    suspect,
  });
  const validGroups = [...groups.values()].filter((g) => !g.invalid);
  return {
    clearedPending,
    groups,
    ambiguousBooks,
    ambiguousCharacter,
    unversionedRegexProjects,
    bookAmbiguityReasons,
    characterAmbiguityReasons,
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
