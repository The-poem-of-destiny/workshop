import type {
  InstallAmbiguousItem,
  InstallAmbiguousRepair,
  InstallLocation,
  InstallScan,
} from "@workshop/contracts/install";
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
  type RepairTarget,
  type Row,
  regexIdentity,
  type Snapshot,
  stable,
  startDifferences,
  unversionedRegexProject,
} from "./install-model.js";
import { inspectExternalPackContainer, isPlainRecord } from "./pack-host.js";
import { isIndex, readIndex, stripEntryIdentity } from "./workshop-yaml.js";

function sanitizeDisplayText(value: string, maxLen = 48): string {
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(cleaned);
  return chars.length > maxLen ? `${chars.slice(0, maxLen).join("")}…` : cleaned;
}

function bookDisplayName(name: string): string {
  return sanitizeDisplayText(name, 40) || "未命名世界书";
}

function bookRowDisplayName(row: Row, fallbackIndex: number): string {
  const raw = String(row.name ?? row.comment ?? "").trim();
  const label = sanitizeDisplayText(raw, 48);
  return label || `未命名条目 #${row.uid ?? fallbackIndex}`;
}

function regexRowDisplayName(row: Row): string {
  const raw = String(row.script_name ?? "").trim();
  const label = sanitizeDisplayText(raw, 48);
  return label || `未命名正则 (${sanitizeDisplayText(String(row.id ?? "无编号"), 24)})`;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function groupSampleEntries(group: Group): string {
  const names = group.book.slice(0, 2).map((row, idx) => `「${bookRowDisplayName(row, idx)}」`);
  if (group.book.length > 2) names.push(`等 ${group.book.length} 条`);
  return names.join("、");
}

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

type SuspectScope = {
  book?: string;
  character?: boolean;
  unversionedRegexProject?: string;
  targetName?: string;
  guidance?: string;
  repair?: {
    descriptor: InstallAmbiguousRepair;
    target: RepairTarget;
  };
};

type Suspect = (location: string, reason: string, scope: SuspectScope) => void;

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
        suspect(name, String(error), {
          book: name,
          targetName: `世界书「${bookDisplayName(name)}」· 旧版正则清单条目`,
        });
        suspect(`角色:${character}`, "主世界书中的角色卡正则记录不可靠", {
          character: true,
          targetName: `当前角色卡 · 旧版正则清单（位于世界书「${bookDisplayName(name)}」）`,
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
        parseRecord(record);
        recordRows.add(row);
      } catch (error) {
        suspect(`角色:${character}`, String(error), {
          character: true,
          targetName: `当前角色卡 · 旧版正则记录「${regexRowDisplayName(row)}」`,
        });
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
      const scriptLabel = regexRowDisplayName(row);
      const repairId = character ? `remove-regex:${character}:${row.id ?? ""}:${fnv1aHex(stable(row))}` : null;
      suspect(`角色:${character} / ${row.id}`, String(error), {
        ...(project ? { unversionedRegexProject: project } : { character: true }),
        targetName: `当前角色卡 · 正则「${scriptLabel}」`,
        guidance:
          "这条工坊正则缺少有效版本或安装记录。预览确认后可一键移除，不影响角色卡内的其他正则；清理后可重新安装对应模组。",
        ...(character && repairId
          ? {
              repair: {
                descriptor: {
                  id: repairId,
                  kind: "remove-regex",
                  label: "预览并清理",
                  summary: `移除当前角色卡中的异常正则「${scriptLabel}」，保留其他正则`,
                  character,
                  entryName: scriptLabel,
                  ...(row.id ? { regexId: String(row.id) } : {}),
                },
                target: { kind: "remove-regex", character, row },
              },
            }
          : {}),
      });
    }
  }
}
function discoverStart(snapshot: Snapshot, groups: Map<string, Group>, suspect: Suspect) {
  const { character, records } = snapshot;
  if (!character) return;
  const slot = PACK_SLOTS.start;
  const inspected = inspectExternalPackContainer("start", snapshot.packs?.start ?? null);
  if (!inspected.ok) {
    suspect(`角色:${character} / ${slot.containerKey}`, inspected.reason, {
      character: true,
      targetName: "当前角色卡 · 开局设定存储区",
    });
    return;
  }
  for (const [key, rawValue] of Object.entries(inspected.external)) {
    if (!key.startsWith(slot.idPrefix)) {
      if (isPlainRecord(rawValue) && typeof rawValue.id === "string" && rawValue.id.startsWith(slot.idPrefix)) {
        suspect(`角色:${character} / ${key}`, "工坊开局设定键名与内部标识不一致", {
          character: true,
          targetName: `当前角色卡 · 开局设定「${sanitizeDisplayText(key, 40)}」`,
        });
      }
      continue;
    }
    const projectId = key.slice(slot.idPrefix.length);
    const packLabel =
      isPlainRecord(rawValue) && typeof rawValue.name === "string" && rawValue.name.trim()
        ? sanitizeDisplayText(rawValue.name, 48)
        : sanitizeDisplayText(key, 40);
    if (!projectId || !isPlainRecord(rawValue) || rawValue.id !== key) {
      suspect(`角色:${character} / ${key}`, "工坊开局设定缺少有效项目标识", {
        character: true,
        targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      });
      continue;
    }
    const parsed = parseStartContentPack(rawValue);
    if (!parsed.ok) {
      suspect(`角色:${character} / ${key}`, `工坊开局设定格式损坏：${parsed.error}`, {
        character: true,
        targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      });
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
      suspect(`角色:${character} / ${key}`, "同一角色卡存在多个开局设定安装记录", {
        character: true,
        targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      });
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
      suspect(`角色:${character} / ${key}`, "开局设定安装记录冲突", {
        character: true,
        targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      });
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

function pendingRepairSummary(group: Group): string {
  const parts: string[] = [];
  if (group.book.length > 0 && group.instance.location.worldbook) {
    parts.push(`世界书「${bookDisplayName(group.instance.location.worldbook)}」中 ${group.book.length} 条残留条目`);
  }
  if (group.regex.length > 0) parts.push(`当前角色卡中 ${group.regex.length} 条残留正则`);
  if (group.start) parts.push("当前角色卡中的残留开局设定");
  return parts.length > 0
    ? `清理未完成的安装记录及 ${parts.join("、")}，清理后可重新安装`
    : "清理未完成的安装记录（不含残留条目），清理后可恢复正常安装";
}

function canRepairPendingInSnapshot(snapshot: Snapshot, group: Group, record: RecordSet | undefined): boolean {
  const recordChar = group.instance.location.character;
  const recordBook = group.instance.location.worldbook;
  if (recordChar && recordChar !== snapshot.character) return false;
  const needsChar = Boolean(
    recordChar || record?.baseline.regex.length || record?.baseline.start || group.regex.length || group.start,
  );
  if (needsChar && (!snapshot.character || snapshot.failures.some((f) => f.location.startsWith("角色:")))) {
    return false;
  }
  const requiredBooks = new Set<string>();
  if (recordBook) requiredBooks.add(recordBook);
  for (const book of group.seenBooks ?? []) requiredBooks.add(book);
  for (const book of requiredBooks) {
    if (!snapshot.books.has(book) || snapshot.failures.some((f) => f.location === book)) return false;
  }
  return true;
}

function reportPendingGroup(id: string, group: Group, snapshot: Snapshot, suspect: Suspect) {
  const { character, records } = snapshot;
  const recordChar = group.instance.location.character;
  const canRepair = canRepairPendingInSnapshot(snapshot, group, records[id]);
  const repairId = `clear-pending:${id}`;
  const pendingRepair = canRepair
    ? {
        descriptor: {
          id: repairId,
          kind: "clear-pending" as const,
          label: "预览并清理残留",
          summary: pendingRepairSummary(group),
          ...(group.instance.location.worldbook ? { worldbook: group.instance.location.worldbook } : {}),
          ...(recordChar ? { character: recordChar } : {}),
          instanceId: id,
        },
        target: { kind: "clear-pending" as const, instanceId: id },
      }
    : undefined;
  const crossCharacterNote =
    recordChar && recordChar !== character
      ? "该记录还涉及另一张角色卡，请切回对应角色卡并勾选相关世界书后再扫描清理。"
      : null;
  const pendingGuidance =
    crossCharacterNote ??
    (canRepair
      ? "上次安装/更新未能完整结束。预览确认后可一键清理该中断记录及已知残留条目，再重新安装。"
      : "上次安装/更新未能完整结束，且涉及的世界书或角色卡不在本次完整扫描范围内。请勾选相关世界书后重新扫描，再进行清理。");
  const sample = group.book.length > 0 ? `（${groupSampleEntries(group)}）` : "";
  if (group.instance.location.worldbook) {
    suspect(group.instance.location.worldbook, "上次安装中途中断，完成状态待核对", {
      book: group.instance.location.worldbook,
      targetName: `世界书「${bookDisplayName(group.instance.location.worldbook)}」· 未完成的安装记录${sample}`,
      guidance: pendingGuidance,
      ...(pendingRepair ? { repair: pendingRepair } : {}),
    });
  }
  if (recordChar && recordChar === character) {
    suspect(
      `角色:${character}`,
      group.instance.location.worldbook ? "存在未完成的角色内容安装记录" : "上次安装中途中断，完成状态待核对",
      {
        character: true,
        targetName: "当前角色卡 · 未完成的角色内容安装记录",
        guidance: pendingGuidance,
        ...(pendingRepair ? { repair: pendingRepair } : {}),
      },
    );
  }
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
      reportPendingGroup(id, group, snapshot, health.suspect);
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

function rowTargetName(row: Row, location: InstallLocation, kind: "book" | "regex"): string {
  const rowLabel = kind === "book" ? bookRowDisplayName(row, 0) : regexRowDisplayName(row);
  return location.worldbook
    ? `世界书「${bookDisplayName(location.worldbook)}」· 条目「${rowLabel}」`
    : `当前角色卡 · 正则「${rowLabel}」`;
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
    const targetName = rowTargetName(row, location, kind);
    if (!id.instanceId && matchingRecords.length > 1)
      suspect(location.worldbook!, "作品存在多份安装记录", { book: location.worldbook!, targetName });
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
        suspect(location.worldbook ?? `角色:${character}`, "安装标记被复制到了其他位置", {
          ...(location.worldbook ? { book: location.worldbook } : { character: true }),
          targetName,
        });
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
      suspect(location.worldbook ?? `角色:${character}`, "安装记录、版本或条目信息存在冲突", {
        ...(location.worldbook ? { book: location.worldbook } : { character: true }),
        targetName,
      });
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
  const makeRemovalRepair = () => {
    const repairId = `remove-book-entry:${name}:${row.uid ?? index}:${fnv1aHex(stable(row))}`;
    return {
      descriptor: {
        id: repairId,
        kind: "remove-book-entry" as const,
        label: "预览并清理",
        summary: `移除世界书「${displayBook}」中的异常条目「${rowLabel}」，保留其他条目`,
        worldbook: name,
        entryName: rowLabel,
      },
      target: { kind: "remove-book-entry" as const, worldbook: name, row },
    };
  };
  try {
    const id = identity(row);
    if (conflictingBookIdentities(row)) {
      suspect(`${name} / ${row.uid ?? index}`, "条目的身份载体相互冲突", {
        book: name,
        targetName,
        guidance: "该条目的新旧身份标记不一致，无法安全自动转换。预览确认后可一键移除该条目，再重新安装对应模组。",
        repair: makeRemovalRepair(),
      });
    }
    if (id) add(row, id, { worldbook: name, character: null }, "book");
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const isMarkerOnly = msg.includes("仅有工坊标记，不能证明项目身份");
    suspect(`${name} / ${row.uid ?? index}`, String(error), {
      book: name,
      targetName,
      guidance: isMarkerOnly
        ? "该条目标题带有 [工坊]/[WS] 前缀，但缺少工坊身份信息。若为你手动创建的条目，请去掉标题前缀；若是残留模组条目，请手动删除。"
        : "该条目的工坊身份标记已损坏或不完整。预览确认后可一键移除该异常条目，再重新安装对应模组。",
      ...(isMarkerOnly ? {} : { repair: makeRemovalRepair() }),
    });
  }
}

export function discover(snapshot: Snapshot): Discovery {
  const { books, character } = snapshot;
  const ambiguous: InstallAmbiguousItem[] = [];
  const groups = new Map<string, Group>();
  const ambiguousBooks = new Set<string>();
  let ambiguousCharacter = false;
  const bookAmbiguityReasons = new Map<string, Set<string>>();
  const characterAmbiguityReasons = new Set<string>();
  const unversionedRegexProjects = new Set<string>();
  const repairTargets = new Map<string, RepairTarget>();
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
    if (scope.repair) {
      repairTargets.set(scope.repair.descriptor.id, scope.repair.target);
    }
    ambiguous.push({
      location,
      reason,
      guidance: scope.guidance ?? guidance,
      ...(scope.targetName ? { targetName: scope.targetName } : {}),
      ...(scope.repair ? { repair: scope.repair.descriptor } : {}),
    });
  };
  const add = instanceAssembler(snapshot, groups, suspect);
  for (const [name, rows] of books) {
    try {
      readIndex(rows);
    } catch (error) {
      const displayBook = bookDisplayName(name);
      const repairId = `rebuild-index:${name}`;
      suspect(name, String(error), {
        book: name,
        targetName: `世界书「${displayBook}」· 工坊项目注册表`,
        guidance: "项目注册表仅用于记录已装索引，不含正文内容。点击「重建注册表」即可按当前有效工坊条目安全重建。",
        repair: {
          descriptor: {
            id: repairId,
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
      const sample = groupSampleEntries(group);
      suspect(name, "同一世界书中存在重复安装的作品", {
        book: name,
        targetName: `世界书「${bookDisplayName(name)}」· 重复安装的模组（${sample}）`,
        guidance:
          "同一模组在这本世界书里存在多份副本（例如新旧格式并存或手动复制）。请先备份，在世界书中手动删除不需要的那份副本。",
      });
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
