import type { InstallAmbiguousRepair, InstallScan, InstallUnmanagedGroup } from "@workshop/contracts/install";
import {
  addWorldbookRowTokenContribution,
  createWorldbookTokenEstimate,
  estimateWorldbookRowTokenContribution,
  parseAuthorTokenEstimate,
  projectAuthorTokenEstimateSummary,
  type WorldbookRowTokenContribution,
  type WorldbookTokenEstimate,
} from "@workshop/domain";
import { PACK_SLOTS, parseStartContentPack } from "@workshop/domain/start-pack";
import { projectRegex } from "./host-projection.js";
import {
  type ComparisonCache,
  canonicalWorldbookPayload,
  copy,
  type Group,
  type InstallFingerprint,
  identity,
  isBookHistory,
  isPendingCard,
  type LegacyComparisonLookup,
  MANIFEST,
  type RecordSet,
  type RepairTarget,
  type Row,
  recordedBaseline,
  type SessionComparison,
  type Snapshot,
  stable,
} from "./install-model.js";
import { inspectExternalPackContainer, isPlainRecord } from "./pack-host.js";
import { ruleIdentity } from "./regex-identity.js";
import { isIndex, readIndex, stripCanonicalEntryContent } from "./workshop-yaml.js";

export function startInstanceId(projectId: string, character: string) {
  return `unrecorded:start:${encodeURIComponent(projectId)}:${encodeURIComponent(character)}`;
}

type SuspectScope = {
  book?: string;
  projectId?: string;
  startContainer?: boolean;
  targetName?: string;
  guidance?: string;
  repair?: {
    descriptor: InstallAmbiguousRepair;
    target: RepairTarget;
  };
};

export type Suspect = (location: string, reason: string, scope: SuspectScope) => void;

function sanitizeDisplayText(value: string, maxLen = 48): string {
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(cleaned);
  return chars.length > maxLen ? `${chars.slice(0, maxLen).join("")}…` : cleaned;
}

export function bookDisplayName(name: string): string {
  return sanitizeDisplayText(name, 40) || "未命名世界书";
}

export function bookRowDisplayName(row: Row, fallbackIndex: number): string {
  const raw = String(row.name ?? row.comment ?? "").trim();
  const label = sanitizeDisplayText(raw, 48);
  return label || `未命名条目 #${row.uid ?? fallbackIndex}`;
}

export function regexRowDisplayName(row: Row): string {
  const raw = String(row.script_name ?? "").trim();
  const label = sanitizeDisplayText(raw, 48);
  return label || `未命名正则 (${sanitizeDisplayText(String(row.id ?? "无编号"), 24)})`;
}

export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function groupSampleEntries(group: Group): string {
  const names = group.book.slice(0, 2).map((row, idx) => `「${bookRowDisplayName(row, idx)}」`);
  if (group.book.length > 2) names.push(`等 ${group.book.length} 条`);
  return names.join("、");
}

export function combineWarnings(...parts: (string | null | undefined)[]): string | undefined {
  const unique = [...new Set(parts.map((part) => part?.trim()).filter((part): part is string => Boolean(part)))];
  return unique.length > 0 ? unique.join(" ") : undefined;
}

export function makeBookRemovalRepair(name: string, row: Row, index: number, summary?: string) {
  const rowLabel = bookRowDisplayName(row, index);
  const displayBook = bookDisplayName(name);
  const repairId = `remove-book-entry:${name}:${row.uid ?? index}:${fnv1aHex(stable(row))}`;
  return {
    descriptor: {
      id: repairId,
      kind: "remove-book-entry" as const,
      label: "预览并清理",
      summary: summary ?? `移除世界书「${displayBook}」中的异常条目「${rowLabel}」，保留其他条目`,
      worldbook: name,
      entryName: rowLabel,
    },
    target: { kind: "remove-book-entry" as const, worldbook: name, row },
  };
}

export function makeRegexRemovalRepair(
  character: string | null,
  row: Row,
  rewriteWarning?: string | null,
  summary?: string,
) {
  if (!character) return undefined;
  const scriptLabel = regexRowDisplayName(row);
  const repairId = `remove-regex:${character}:${row.id ?? ""}:${fnv1aHex(stable(row))}`;
  const warning = combineWarnings(rewriteWarning);
  return {
    descriptor: {
      id: repairId,
      kind: "remove-regex" as const,
      label: "预览并清理",
      summary: summary ?? `移除当前角色卡中的异常正则「${scriptLabel}」，保留其他正则`,
      ...(warning ? { warning } : {}),
      character,
      entryName: scriptLabel,
      ...(row.id ? { regexId: String(row.id) } : {}),
    },
    target: { kind: "remove-regex" as const, character, row },
  };
}

function makeRemoveStartRepair(character: string, rawKey: string, packLabel: string, pruneInstanceIds?: string[]) {
  const repairId = `remove-start-pack:${character}:${fnv1aHex(rawKey)}`;
  return {
    descriptor: {
      id: repairId,
      kind: "remove-start-pack" as const,
      label: "预览并清理",
      summary: `移除当前角色卡中异常的开局设定「${packLabel}」，保留个人设定与其他开局包`,
      character,
      entryName: packLabel,
    },
    target: {
      kind: "remove-start-pack" as const,
      character,
      rawKey,
      ...(pruneInstanceIds?.length ? { pruneInstanceIds } : {}),
    },
  };
}

export function pickBestRecordId(
  entries: [string, RecordSet][],
  preferMode: "book" | "start",
  liveRegexIds: ReadonlySet<string>,
): string {
  const score = ([id, record]: [string, RecordSet]) => {
    const notPending = record.pending ? 0 : 1;
    const ownsLiveRegex = record.baseline.regex.some((row) => typeof row.id === "string" && liveRegexIds.has(row.id))
      ? 1
      : 0;
    const hasPreferredSlot =
      preferMode === "start" ? (record.baseline.start != null ? 1 : 0) : record.baseline.book.length > 0 ? 1 : 0;
    const isNative = record.instance.source === "native" ? 1 : 0;
    return [notPending, ownsLiveRegex, hasPreferredSlot, isNative, id] as const;
  };
  const sorted = [...entries].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    for (let i = 0; i < 4; i += 1) {
      if (sa[i] !== sb[i]) return (sb[i] as number) - (sa[i] as number);
    }
    return sa[4].localeCompare(sb[4]);
  });
  return sorted[0]![0];
}

export function rankDuplicateBookGroup([id, group]: [string, Group], records: Record<string, RecordSet>) {
  const healthy = !group.invalid && !records[id]?.pending ? 1 : 0;
  const isNative = group.instance.source === "native" ? 1 : 0;
  const isRecorded = records[id] ? 1 : 0;
  return [healthy, isNative, isRecorded, group.book.length, id] as const;
}

export function hasCharacterRegexFailure(snapshot: Snapshot): boolean {
  if (!snapshot.character) return false;
  const legacyLoc = `角色:${snapshot.character}`;
  const regexLoc = `角色:${snapshot.character} / 正则`;
  return snapshot.failures.some((f) => f.location === regexLoc || f.location === legacyLoc);
}

export function hasCharacterStartFailure(snapshot: Snapshot): boolean {
  if (!snapshot.character) return false;
  const legacyLoc = `角色:${snapshot.character}`;
  const startLoc = `角色:${snapshot.character} / 开局设定`;
  return snapshot.failures.some((f) => f.location === startLoc || f.location === legacyLoc);
}

function inspectStartPackEntry(
  character: string,
  key: string,
  rawValue: unknown,
  records: Record<string, RecordSet>,
  groups: Map<string, Group>,
  suspect: Suspect,
  liveRegexIds: ReadonlySet<string>,
) {
  const slot = PACK_SLOTS.start;
  const packLabel =
    isPlainRecord(rawValue) && typeof rawValue.name === "string" && rawValue.name.trim()
      ? sanitizeDisplayText(rawValue.name, 48)
      : sanitizeDisplayText(key, 40);
  if (!key.startsWith(slot.idPrefix)) {
    if (isPlainRecord(rawValue) && typeof rawValue.id === "string" && rawValue.id.startsWith(slot.idPrefix)) {
      const inferredProjectId = rawValue.id.slice(slot.idPrefix.length);
      suspect(`角色:${character} / ${key}`, "工坊开局设定键名与内部标识不一致", {
        ...(inferredProjectId ? { projectId: inferredProjectId } : {}),
        targetName: `当前角色卡 · 开局设定「${packLabel}」`,
        guidance: "开局设定的存储键名与内部标识不一致，工坊会保留此槽位。请先备份并核对归属，确认后可在此移除。",
        repair: makeRemoveStartRepair(character, key, packLabel),
      });
    }
    return;
  }
  const projectId = key.slice(slot.idPrefix.length);
  if (!projectId || !isPlainRecord(rawValue) || rawValue.id !== key) {
    suspect(`角色:${character} / ${key}`, "工坊开局设定缺少有效项目标识", {
      ...(projectId ? { projectId } : {}),
      targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      guidance: "请先备份并核对开局设定的归属。若槽位与内部标识指向不同作品，工坊不会自动覆盖，核对后可在此移除。",
      repair: makeRemoveStartRepair(character, key, packLabel),
    });
    return;
  }
  const parsed = parseStartContentPack(rawValue);
  if (!parsed.ok) {
    suspect(`角色:${character} / ${key}`, `工坊开局设定格式损坏：${parsed.error}`, {
      projectId,
      targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      guidance:
        "该工坊开局设定内容已损坏，不影响其他模组或个人开局设定。重新安装或更新对应模组时可自动清理覆盖，也可在此预览确认后一键移除。",
      repair: makeRemoveStartRepair(character, key, packLabel),
    });
    return;
  }
  const linked = [...groups.values()].filter(
    (g) =>
      !g.invalid &&
      g.startSlot === key &&
      g.instance.projectId === projectId &&
      (!g.instance.location.character || g.instance.location.character === character),
  );
  if (linked.length) {
    for (const group of linked) {
      group.start = parsed.value;
      group.instance.location.character = character;
    }
    return;
  }
  const recordEntries = Object.entries(records);
  const startRecords = recordEntries.filter(
    ([, record]) =>
      record.instance.projectId === projectId &&
      record.instance.location.character === character &&
      record.baseline.start != null &&
      (record.pending || groups.has(record.instance.instanceId)),
  );
  if (startRecords.length > 1) {
    const keepInstanceId = pickBestRecordId(startRecords, "start", liveRegexIds);
    const pruneInstanceIds = startRecords
      .map(([id]) => id)
      .filter((id) => id !== keepInstanceId)
      .sort();
    const repairId = `prune-records:start:${character}:${projectId}:${fnv1aHex(pruneInstanceIds.join(","))}`;
    suspect(`角色:${character} / ${key}`, "同一角色卡存在多个开局设定安装记录", {
      projectId,
      targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      guidance:
        "该开局设定在本地存在多份重复安装记录，不影响其他模组。重新安装或更新时会自动清理冗余记录，也可在此预览确认后一键清理。",
      repair: {
        descriptor: {
          id: repairId,
          kind: "prune-records",
          label: "清理冗余记录",
          summary: `保留主安装记录并清理「${packLabel}」的 ${pruneInstanceIds.length} 条冗余本地记录（不删开局设定正文与正则）`,
          character,
          entryName: packLabel,
        },
        target: { kind: "prune-records", keepInstanceId, pruneInstanceIds, mode: "start" },
      },
    });
    return;
  }
  const instanceId = startRecords[0]?.[0] ?? startInstanceId(projectId, character);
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
      projectId,
      targetName: `当前角色卡 · 开局设定「${packLabel}」`,
      guidance:
        "该开局设定与本地安装记录存在冲突，不影响其他模组。重新安装或更新时可自动清理覆盖，也可在此预览确认后一键移除。",
      repair: makeRemoveStartRepair(
        character,
        key,
        packLabel,
        startRecords.map(([id]) => id),
      ),
    });
  }
  group.start = parsed.value;
  group.instance.location.character = character;
}

export function discoverStart(
  snapshot: Snapshot,
  groups: Map<string, Group>,
  suspect: Suspect,
  liveRegexIds: ReadonlySet<string>,
) {
  const { character, records } = snapshot;
  if (!character) return;
  const slot = PACK_SLOTS.start;
  const inspected = inspectExternalPackContainer("start", snapshot.packs?.start ?? null);
  if (!inspected.ok) {
    const repairId = `reset-start-container:${character}:${inspected.scope}`;
    const preservesUser = inspected.scope === "external";
    suspect(`角色:${character} / ${slot.containerKey}`, inspected.reason, {
      startContainer: true,
      targetName: "当前角色卡 · 开局设定存储区",
      guidance: preservesUser
        ? "工坊外部开局设定列表结构已损坏，仅影响开局设定写入（不影响世界书和正则）。预览确认后可一键重置外部设定列表，不会改动你的个人开局设定。"
        : "角色卡开局设定变量（dp_content）结构已损坏，仅影响开局设定写入（不影响世界书和正则）。预览确认后可一键重置该变量为空对象。",
      repair: {
        descriptor: {
          id: repairId,
          kind: "reset-start-container",
          label: "预览并重置",
          summary: preservesUser
            ? "重置当前角色卡的工坊外部开局设定列表（保留个人开局设定 dp_content.user）"
            : "重置当前角色卡损坏的开局设定变量 dp_content 为空存储区",
          warning: preservesUser
            ? "将清空当前角色卡中已损坏的外部开局设定列表（dp_content.external），你的个人开局设定（dp_content.user）会完整保留。"
            : "当前 dp_content 根变量本身已损坏，重置会将其重建为空对象；操作前建议先备份角色卡。",
          character,
          entryName: `${slot.containerKey}${preservesUser ? `.${slot.externalField}` : ""}`,
        },
        target: { kind: "reset-start-container", character },
      },
    });
    return;
  }
  for (const [key, rawValue] of Object.entries(inspected.external)) {
    inspectStartPackEntry(character, key, rawValue, records, groups, suspect, liveRegexIds);
  }
}

// Comparison is advisory only. A digest is not a row ID, deletion proof or
// write receipt. Compare actual rows again under the host lock when confirming.
function digest(value: unknown) {
  const text = stable(value);
  return fnv1aHex(text) + fnv1aHex("cw:" + text);
}

export function cardFingerprint(regex: Row[], start: Group["start"]) {
  return {
    regex: regex.length ? digest(regex.map(projectRegex)) : "",
    start: start ? digest(start) : "",
  };
}

type EstimateSource = { authorTokenEstimate?: unknown; aiTokenEstimate?: unknown };

function tokenSummaries(source?: EstimateSource) {
  const authorTokenEstimate = projectAuthorTokenEstimateSummary(parseAuthorTokenEstimate(source?.authorTokenEstimate));
  const aiTokenEstimate = projectAuthorTokenEstimateSummary(parseAuthorTokenEstimate(source?.aiTokenEstimate));
  return {
    ...(authorTokenEstimate ? { authorTokenEstimate } : {}),
    ...(aiTokenEstimate ? { aiTokenEstimate } : {}),
  };
}

export function installFingerprint(
  { book, regex, start }: RecordSet["baseline"],
  estimates?: EstimateSource,
  character?: string | null,
): InstallFingerprint {
  const items = book.map((row) => [readTokenIdentity(row)?.key, canonicalWorldbookPayload(row)] as const);
  items.sort(([a], [b]) => (a === b ? 0 : (a ?? "") < (b ?? "") ? -1 : 1));
  return {
    book: digest(items),
    contents: items.map(([key, row]) => fnv1aHex(stable([key, fnv1aHex(String(row.content ?? ""))]))),
    ...(character && (regex.length || start) ? { character: digest(character) } : {}),
    ...cardFingerprint(regex, start ?? null),
    ...tokenSummaries(estimates),
  };
}

export function readFingerprint(value: unknown): InstallFingerprint | undefined {
  if (!isPlainRecord(value)) return;
  const { book, regex, start, contents } = value;
  if (
    typeof book !== "string" ||
    !book ||
    typeof regex !== "string" ||
    typeof start !== "string" ||
    !Array.isArray(contents) ||
    !contents.every((h) => typeof h === "string" && /^[a-f0-9]{8}$/.test(h))
  )
    return;
  return {
    book,
    regex,
    start,
    contents,
    ...(typeof value.character === "string" ? { character: value.character } : {}),
    ...tokenSummaries(value),
  };
}

function legacyComparison(group: Group, snapshot: Snapshot, legacy?: LegacyComparisonLookup) {
  const { instance, book, regex, start } = group;
  const record = snapshot.records[instance.instanceId];
  const baseline = recordedBaseline(record, instance.version);
  if (baseline) return installFingerprint(baseline, record?.instance, record?.instance.location.character);
  if (record && !isBookHistory(record)) return;
  const previous = legacy?.(group);
  if (previous) {
    const prior = previous.fingerprint;
    if (book.length) return prior;
    if (Boolean(prior.regex) === Boolean(regex.length) && Boolean(prior.start) === Boolean(start)) {
      instance.version = previous.version;
      return prior;
    }
  }
  // Pre-upgrade transitions to a lone opening could have retained a book
  // ID. Its snapshot can explain a live matching slot, never create one.
  if (book.length || regex.length || !start) return;
  const matches = Object.values(snapshot.records).filter(
    (r) =>
      !r.pending &&
      !r.instance.location.worldbook &&
      r.instance.location.character === snapshot.character &&
      r.instance.projectId === instance.projectId &&
      !r.baseline.regex.length &&
      stable(r.baseline.start) === stable(start),
  );
  if (matches.length !== 1) return;
  const original = matches[0]!;
  instance.version = original.instance.version;
  return installFingerprint(original.baseline, original.instance, snapshot.character);
}

export function compareGroup(
  group: Group,
  snapshot: Snapshot,
  session: SessionComparison | undefined,
  comparisonCache: ComparisonCache | undefined,
  legacy?: LegacyComparisonLookup,
) {
  const { instance, book, regex, start } = group;
  const record = snapshot.records[instance.instanceId];
  const hint = !book.length ? (session ?? comparisonCache?.get(instance.instanceId)) : undefined;
  if (!group.comparison && !hint) group.comparison = legacyComparison(group, snapshot, legacy);
  const original = group.comparison;
  instance.state = "baselineUnknown";
  delete instance.authorTokenEstimate;
  delete instance.aiTokenEstimate;
  if (original) {
    if (original.authorTokenEstimate) instance.authorTokenEstimate = copy(original.authorTokenEstimate);
    if (original.aiTokenEstimate) instance.aiTokenEstimate = copy(original.aiTokenEstimate);
    const current = installFingerprint(group);
    group.worldbookUnchanged = current.book === original.book;
    const crossCharacter = original.character && original.character !== digest(snapshot.character);
    // An older pair reduced to rules only could retain a cw2s ID.
    const missingCard = (group.startSlot && original.start && !group.start) || (group.regexCopy && !group.regex.length);
    if (!group.worldbookUnchanged) instance.state = "localChanged";
    else if (!crossCharacter && !missingCard)
      instance.state = current.regex === original.regex && current.start === original.start ? "clean" : "localChanged";
  } else if (!book.length && (regex.length || start)) {
    if (hint && Boolean(hint.start) === Boolean(start) && Boolean(hint.regex) === Boolean(regex.length)) {
      const current = cardFingerprint(regex, start);
      instance.version = hint.version;
      instance.state = current.regex === hint.regex && current.start === hint.start ? "clean" : "localChanged";
    }
  }
  if (record?.scriptSnapshot && !instance.location.worldbook && regex.length && instance.state !== "clean") {
    instance.version = "unknown";
    delete instance.authorTokenEstimate;
    delete instance.aiTokenEstimate;
  }
}

export function includeRecordedGroups(snapshot: Snapshot, groups: Map<string, Group>) {
  const { records, books, character } = snapshot;
  const availableSet = new Set(snapshot.availableNames ?? snapshot.names);
  for (const [id, record] of Object.entries(records)) {
    if (isBookHistory(record)) continue;
    const recordChar = record.instance.location.character;
    const recordBook = record.instance.location.worldbook;
    const sameCharOrNone = !recordChar || recordChar === character;
    const bookVisibleOrDeleted =
      !recordBook || books.has(recordBook) || (Boolean(record.pending) && !availableSet.has(recordBook));
    const crossCharVisiblePending = Boolean(record.pending && recordBook && books.has(recordBook));
    if (!sameCharOrNone && !crossCharVisiblePending) continue;
    // Clearing browser storage can reveal a script snapshot from before uninstall.
    // Live components were already grouped. Only a pending operation can stand alone.
    if (!record.pending) continue;
    if (!groups.has(id) && (bookVisibleOrDeleted || crossCharVisiblePending || isPendingCard(record)))
      groups.set(id, { instance: { ...copy(record.instance), startCount: 0 }, book: [], regex: [], start: null });
  }
}

// A current book identifies its own installation. Stale registry snapshots
// (including script variables reappearing after storage was cleared) must
// not reattach a removed card component, or supersede a new copy.
export async function activeLegacyRecords(
  records: Snapshot["records"],
  books: Snapshot["books"],
  regex: Row[],
  character: string | null,
  readSource: (name: string) => Promise<Row[] | undefined>,
) {
  if (!Object.keys(records).length) return records;
  const live = new Set(regex.map((row) => row.id));
  const moved = new Map<string, string | null>();
  for (const [id, record] of Object.entries(records)) {
    if (
      record.instance.location.worldbook ||
      record.instance.location.character !== character ||
      !record.pending ||
      record.baseline.start
    )
      continue;
    if (
      !record.baseline.regex.some((r) => r.id && live.has(r.id)) &&
      regex.some((row) => ruleIdentity(row.id, "")?.projectId === record.instance.projectId)
    )
      delete records[id];
  }
  for (const [name, rows] of books) {
    for (const item of currentBookClaims(rows)) {
      for (const [id, record] of Object.entries(records)) {
        if (record.instance.projectId !== item.project_id) continue;
        if (id === item.legacy_record && !record.pending && record.instance.version === item.version_id)
          moved.set(id, moved.has(id) ? null : name);
        else if (
          record.instance.location.worldbook === name &&
          !record.move &&
          (item.self_contained || !record.pending || record.instance.version !== item.version_id) &&
          (!record.instance.location.character || record.instance.location.character === character) &&
          !record.baseline.regex.some((r) => r.id && live.has(r.id) && !ruleIdentity(r.id, ""))
        )
          delete records[id];
      }
    }
  }
  return applyMoves(records, readSource, moved);
}

function currentBookClaims(rows: Row[]) {
  let index: ReturnType<typeof readIndex>;
  try {
    index = readIndex(rows);
  } catch {
    return [];
  }
  const claims = index.filter((i) => i.legacy_record || i.self_contained === true);
  if (!claims.length) return [];
  const versions = new Set(
    rows.flatMap((row) => {
      const id = readTokenIdentity(row);
      return id ? [stable([id.projectId, id.version])] : [];
    }),
  );
  return claims.filter((item) => versions.has(stable([item.project_id, item.version_id])));
}

async function applyMoves(
  records: Snapshot["records"],
  readSource: (name: string) => Promise<Row[] | undefined>,
  moved: Map<string, string | null>,
) {
  for (const [id, destination] of moved) {
    const record = records[id];
    const source = record?.instance.location.worldbook;
    if (!destination || !source || !record) continue;
    const previous = await readSource(source);
    if (!previous) continue;
    if (
      previous.some((row) => {
        try {
          return identity(row)?.projectId === record.instance.projectId;
        } catch {
          return true;
        }
      })
    )
      continue;
    record.instance.location.worldbook = destination;
  }
  return records;
}

export function matchingBookRecords(records: Snapshot["records"], projectId: string, name: string | null) {
  const matches = Object.entries(records).filter(
    ([, record]) => record.instance.projectId === projectId && record.instance.location.worldbook === name,
  );
  // A confirmed move or install may have been interrupted before replacing
  // a vacant target's old comparison. Only the pending operation is live.
  return matches.some(([, record]) => record.pending)
    ? matches.filter(([, record]) => !isBookHistory(record))
    : matches;
}

const DEFAULT_DISCOVER_SLICE_MS = 12;
export const YIELD_CHECK_STRIDE = 32;

export interface DiscoverOptions {
  sliceBudgetMs?: number;
  comparisonCache?: ComparisonCache;
}

function defaultNowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function defaultYieldToMain(): Promise<void> {
  if (typeof setTimeout === "function") {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return Promise.resolve();
}

export function createTimeSlicer(options?: DiscoverOptions): () => Promise<void> {
  const budgetMs = options?.sliceBudgetMs ?? DEFAULT_DISCOVER_SLICE_MS;
  if (!Number.isFinite(budgetMs)) {
    return async () => {};
  }
  let sliceStart = defaultNowMs();
  return async () => {
    if (defaultNowMs() - sliceStart < budgetMs) return;
    await defaultYieldToMain();
    sliceStart = defaultNowMs();
  };
}

export function readTokenIdentity(row: Row) {
  try {
    return identity(row);
  } catch {
    // Unreadable metadata can't match an annotation, but still contributes static tokens.
    return null;
  }
}

function tokenContent(row: Row) {
  return typeof row.content === "string" ? stripCanonicalEntryContent(row.content) : "";
}

export function estimateRowTokens(row: Row) {
  const content = tokenContent(row);
  return { ...estimateWorldbookRowTokenContribution(row, content), contentHash: fnv1aHex(content) };
}

export function createRowTokenEstimator() {
  const cache = new Map<Row, ReturnType<typeof estimateRowTokens>>();
  return (row: Row) => {
    let contribution = cache.get(row);
    if (!contribution) {
      contribution = estimateRowTokens(row);
      cache.set(row, contribution);
    }
    return contribution;
  };
}

export function scannedInstance(
  { instance, book, comparison, worldbookUnchanged }: Group,
  entryKeys: ReadonlyMap<Row, string>,
  getRowContribution: typeof estimateRowTokens,
) {
  if (!book.length) return instance;
  const originals = new Set(comparison?.contents);
  const tokenEntries = book.map((row) => {
    const entryKey = entryKeys.get(row)!;
    const { bucket, tokens, isPureDynamic, contentHash } = getRowContribution(row);
    return {
      entryKey,
      enabled: bucket !== "disabled",
      staticTokens: tokens,
      isPureDynamic,
      contentHash,
      contentMatches: worldbookUnchanged === true || originals.has(fnv1aHex(stable([entryKey, contentHash]))),
    };
  });
  // A migration can persist group.instance. Keep live row data on the scan response alone.
  return {
    ...instance,
    tokenEntries,
    worldbookUnchanged,
  };
}

export async function estimateGroupTokens(
  rows: readonly Row[],
  getRowContribution: (row: Row) => WorldbookRowTokenContribution,
  maybeYield: () => Promise<void>,
): Promise<WorldbookTokenEstimate> {
  const estimate = createWorldbookTokenEstimate();
  let processed = 0;
  for (const row of rows) {
    addWorldbookRowTokenContribution(estimate, getRowContribution(row));
    processed += 1;
    if (processed % YIELD_CHECK_STRIDE === 0) await maybeYield();
  }
  return estimate;
}

export async function summarizeScanTokens(
  books: Snapshot["books"],
  validGroups: readonly Group[],
  getRowContribution: (row: Row) => WorldbookRowTokenContribution,
  maybeYield: () => Promise<void>,
): Promise<InstallScan["tokenSummary"]> {
  const installedRows = new Set<Row>();
  const installed = createWorldbookTokenEstimate();
  for (const group of validGroups) {
    for (const row of group.book) {
      if (installedRows.has(row)) continue;
      installedRows.add(row);
      addWorldbookRowTokenContribution(installed, getRowContribution(row));
    }
  }
  const total = createWorldbookTokenEstimate();
  const other = createWorldbookTokenEstimate();
  let processed = 0;
  for (const rows of books.values()) {
    for (const row of rows) {
      if (isIndex(row) || String(row.content ?? "").startsWith(MANIFEST)) continue;
      const contribution = getRowContribution(row);
      addWorldbookRowTokenContribution(total, contribution);
      if (!installedRows.has(row)) {
        addWorldbookRowTokenContribution(other, contribution);
      }
      processed += 1;
      if (processed % YIELD_CHECK_STRIDE === 0) await maybeYield();
    }
    await maybeYield();
  }
  return { total, installed, other };
}

function compareNullableGroupName(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b);
}

export function sortUnmanagedGroups(groups: InstallUnmanagedGroup[]): InstallUnmanagedGroup[] {
  return groups.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "worldbook" ? -1 : 1;
    if (a.kind === "worldbook") {
      const bookCmp = (a.location.worldbook ?? "").localeCompare(b.location.worldbook ?? "");
      if (bookCmp !== 0) return bookCmp;
    } else {
      const charCmp = (a.location.character ?? "").localeCompare(b.location.character ?? "");
      if (charCmp !== 0) return charCmp;
    }
    return compareNullableGroupName(a.groupName, b.groupName);
  });
}
