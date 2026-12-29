import type {
  InstallIntent,
  InstallPreview,
  InstallPreviewAnomaly,
  InstallPreviewNotice,
} from "@workshop/contracts/install";
import { legacyInstallWarnings } from "@workshop/domain/conflict-detection";
import { formatRegexScriptName, normalizeRegexBaseName } from "@workshop/domain/regex-format";
import {
  normalizeStartContentPack,
  PACK_SLOTS,
  parseStartContentPack,
  type StartContentPack,
} from "@workshop/domain/start-pack";
import { formatWorldbookEntryName } from "@workshop/domain/worldbook-format";
import { findPeerRegexCopy, planOpening, planRuleRemoval, retainReferencedCopy } from "./card-ownership.js";
import { checkCharacterFilename } from "./character-target.js";
import { hasIncomingWorldbookRegexConflict, prepareConflictPlan } from "./conflict-disable.js";
import { coerceOptionalDepth, coerceSubstituteRegex, projectRegex, projectWorldbook } from "./host-projection.js";
import {
  bookInstanceId,
  capture,
  discover,
  hasCharacterRegexFailure,
  hasCharacterStartFailure,
  installedDifferences,
} from "./install-discovery.js";
import { startInstanceId } from "./install-discovery-helpers.js";
import { extractDiagnostic, InstallDiagnosticError } from "./install-error.js";
import {
  type CleanupTargets,
  copy,
  countStartEntries,
  type Discovery,
  differences,
  type Group,
  type InstallHost,
  identity,
  isBookHistory,
  isRow,
  MANIFEST,
  type Plan,
  REGEX_RECORD,
  type Row,
  requireOpeningWriter,
  type SessionComparison,
  type Snapshot,
  stable,
  startDifferences,
} from "./install-model.js";
import { regexEntries, worldbookEntries } from "./lib.js";
import { inspectExternalPackContainer } from "./pack-host.js";
import {
  classifyRegexRow,
  cleanLegacyRegexManifestRows,
  collectProjectCleanupTargets,
  REGEX_PANEL_GUIDANCE,
} from "./project-ownership.js";
import { planRuleIds, regexBehavior, ruleIdentity, standaloneRegexTarget, verifyRuleScope } from "./regex-identity.js";
import { finalizeRegexDuplicateOverwrites, prepareDuplicateOverwrites } from "./unmanaged-duplicate.js";
import {
  cleanIncomingLegacy,
  indexProject,
  isIndex,
  readIndex,
  updateIndex,
  updateIndexAutoHeal,
  worldbookUidAllocator,
  writeEntry,
} from "./workshop-yaml.js";
import { worldbookFilenameError } from "./worldbook-filename.js";

const COMPAT_DLC_ENTRY = /^\[工坊\]\[DLC\]\[([^!><[\]]+)\]\[([^!><[\]][^\]]*)\](.*)$/;
const RAW_EVENT_CATEGORY = /^(?:(?:\[工坊\]|\[WS\])\s*)*\[DLC\]\s*(?:(?:\[工坊\]|\[WS\])\s*)*\[事件\]/;

export interface InstallPlanOptions {
  compatibilityMode?: boolean;
}

export function formatCompatibilityWorldbookEntryName(
  entryOrRaw: string | Record<string, unknown>,
  context?: { projectType?: string | null; projectTitle?: string | null },
): string {
  const raw =
    typeof entryOrRaw === "string"
      ? entryOrRaw.trim()
      : typeof entryOrRaw.comment === "string" && entryOrRaw.comment.trim()
        ? entryOrRaw.comment.trim()
        : typeof entryOrRaw.name === "string"
          ? entryOrRaw.name.trim()
          : "";
  const formatted = formatWorldbookEntryName(entryOrRaw, context);
  if (formatted === "[工坊]创意工坊项目注册表" || formatted === "[WS]创意工坊项目注册表") {
    return "[WS]创意工坊项目注册表";
  }
  const match = COMPAT_DLC_ENTRY.exec(formatted);
  if (match) {
    const category = match[1]!;
    const group = match[2]!;
    const tail = match[3] ?? "";
    const compatCategory =
      category === "角色" ? "角色" : category === "世界与事件" && RAW_EVENT_CATEGORY.test(raw) ? "事件" : "扩展";
    return `[WS][DLC][${compatCategory}][${group}]${tail}`;
  }
  if (formatted.startsWith("[工坊]")) {
    return `[WS]${formatted.slice("[工坊]".length)}`;
  }
  return formatted;
}

function incomingWorldbook(intent: InstallIntent, compatibilityMode: boolean) {
  if (!("worldbook" in intent.files!)) return [];
  const text = intent.files!.worldbook;
  if (typeof text !== "string" || !text.trim()) throw new Error("世界书文件为空或格式不正确");
  const project = intent.project!;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new InstallDiagnosticError(
      "无法读取世界书文件，内容格式有误，请重新获取整个版本。",
      `世界书 JSON 解析失败：${extractDiagnostic(error) ?? "未知错误"}`,
      { cause: error },
    );
  }
  return worldbookEntries(parsed).map(({ entry, entryKey }, index) => {
    const rawName =
      entry && typeof entry === "object"
        ? String(
            (entry as Record<string, unknown>).comment || (entry as Record<string, unknown>).name || entryKey || "",
          ).trim()
        : String(entryKey || "").trim();
    let displayName = rawName || "未命名条目";
    try {
      // Source identifiers locate the entry in a release. Neither is a host row ID.
      const item = copy(entry);
      delete item.uid;
      delete item.id;
      if (item.extensions == null) delete item.extensions;
      if (item.extra == null) delete item.extra;
      if (!isRow(item)) throw new Error("世界书条目字段格式错误");
      const formatContext = {
        projectType: intent.project?.projectType,
        projectTitle: intent.project?.title,
      };
      const formattedName = compatibilityMode
        ? formatCompatibilityWorldbookEntryName(item, formatContext)
        : formatWorldbookEntryName(item, formatContext);
      if (formattedName) displayName = formattedName;
      item.name = formattedName;
      if ("comment" in item) item.comment = formattedName;
      if (typeof item.content === "string") item.content = cleanIncomingLegacy(item.content);
      return writeEntry(item, { projectId: project.id, version: project.version, key: entryKey });
    } catch (error) {
      throw new InstallDiagnosticError(
        `世界书条目「${displayName}」（第 ${index + 1} 条）格式有误，无法生成预览，请联系作者检查或重新获取版本。`,
        `世界书条目「${displayName}」（第 ${index + 1} 条）：${extractDiagnostic(error) ?? "未知错误"}`,
        { cause: error },
      );
    }
  });
}

function incomingRegex(intent: InstallIntent) {
  if (!("regex" in intent.files!)) return [];
  const text = intent.files!.regex;
  if (typeof text !== "string" || !text.trim()) throw new Error("正则文件为空或格式不正确");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new InstallDiagnosticError(
      "无法读取正则文件，请检查文件格式或重新获取整个版本。",
      `正则 JSON 解析失败：${extractDiagnostic(error) ?? "未知错误"}`,
      { cause: error },
    );
  }
  try {
    return regexEntries(raw).map((row) => {
      const placementCodes = new Set(
        Array.isArray(row.placement) ? row.placement.map((v) => Number(v)).filter(Number.isFinite) : [],
      );
      const hasSubstitute = row.substituteRegex !== undefined || row.substitute_regex !== undefined;
      const substituteRegex = hasSubstitute
        ? coerceSubstituteRegex(row.substituteRegex ?? row.substitute_regex)
        : undefined;
      return {
        script_name: formatRegexScriptName(row.scriptName, { projectTitle: intent.project?.title }),
        enabled: row.disabled !== true && row.disable !== true && row.enabled !== false,
        find_regex: String(row.findRegex ?? row.find_regex ?? ""),
        replace_string: row.replaceString,
        trim_strings: row.trimStrings ?? row.trim_strings ?? [],
        source: row.source ?? {
          user_input: placementCodes.has(1),
          ai_output: placementCodes.has(2),
          slash_command: placementCodes.has(3),
          world_info: placementCodes.has(5),
          reasoning: placementCodes.has(6),
        },
        destination: row.destination ?? { display: Boolean(row.markdownOnly), prompt: Boolean(row.promptOnly) },
        run_on_edit: Boolean(row.runOnEdit ?? row.run_on_edit),
        min_depth: coerceOptionalDepth(row.minDepth ?? row.min_depth),
        max_depth: coerceOptionalDepth(row.maxDepth ?? row.max_depth),
        ...(substituteRegex !== undefined ? { substitute_regex: substituteRegex } : {}),
      };
    });
  } catch (error) {
    throw new InstallDiagnosticError(
      "正则文件格式有误，无法解析，请重新获取整个版本。",
      `正则文件解析失败：${extractDiagnostic(error) ?? "未知错误"}`,
      { cause: error },
    );
  }
}

function incomingStart(intent: InstallIntent, compatibilityMode: boolean): StartContentPack | null {
  if (!intent.files || !("start" in intent.files)) return null;
  if (typeof intent.files.start !== "string" || !intent.files.start.trim())
    throw new Error("开局设定包为空或格式不正确");
  if (compatibilityMode) {
    throw new Error("当前角色卡兼容版本不支持开局设定包，请升级至 v4.4 及以上版本角色卡后安装");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(intent.files.start);
  } catch (error) {
    throw new InstallDiagnosticError(
      "无法读取开局设定包，内容格式有误，请重新获取整个版本。",
      `开局设定包 JSON 解析失败：${extractDiagnostic(error) ?? "未知错误"}`,
      { cause: error },
    );
  }
  let normalized: StartContentPack;
  try {
    normalized = normalizeStartContentPack(raw, intent.project!.id);
  } catch (error) {
    throw new InstallDiagnosticError(
      "开局设定包格式有误，无法解析，请重新获取整个版本。",
      `开局设定包解析失败：${extractDiagnostic(error) ?? "未知错误"}`,
      { cause: error },
    );
  }
  if (normalized.openings.length + normalized.contents.length === 0) {
    throw new Error("开局设定包没有有效条目");
  }
  return normalized;
}

function incoming(intent: InstallIntent, old: Group | null | undefined, compatibilityMode: boolean) {
  const project = intent.project;
  let book: Row[] = [];
  let regex: Row[] = [];
  let start: StartContentPack | null = null;
  if (intent.action === "migrate") {
    book = copy(old!.book).map((row) => writeEntry(row, identity(row)!));
    regex = copy(old!.regex);
    start = copy(old!.start ?? null);
  }
  if (["install", "update"].includes(intent.action)) {
    book = incomingWorldbook(intent, compatibilityMode);
    regex = incomingRegex(intent);
    start = incomingStart(intent, compatibilityMode);
    const counts = project?.entries;
    if (
      counts &&
      (counts.worldbook !== book.length || counts.regex !== regex.length || counts.start !== countStartEntries(start))
    )
      throw new Error("作品条目数量与所选版本不符，请重新获取整个版本");
  }
  book = book.map((row) => projectWorldbook(row));
  regex = regex.map((row) => {
    const projected = projectRegex(row);
    return row.substitute_regex !== undefined ? { ...projected, substitute_regex: row.substitute_regex } : projected;
  });
  return { book, regex, start };
}

function validateIntent(intent: InstallIntent, snapshot: Snapshot, old: Group | null | undefined) {
  if (intent.action !== "install" && (!old || (intent.action === "migrate" && old.invalid)))
    throw new Error("找不到对应的已装记录，请重新扫描");
  if (intent.action !== "install" && !intent.instanceId) throw new Error("缺少对应的已装记录");
  if (
    intent.action !== "migrate" &&
    old?.instance.location.character &&
    old.instance.location.character !== snapshot.character
  )
    throw new Error("当前打开的角色卡与已装记录不匹配");
  if (intent.action === "migrate" && (intent.project || intent.files)) throw new Error("迁移不能附带新版本或文件");
  if (intent.action === "install" && intent.instanceId) throw new Error("新安装不能指定已有安装记录");
  if (!["install", "update", "uninstall", "migrate"].includes(intent.action)) throw new Error("未知安装操作");
  const project = intent.project;
  if (
    ["install", "update"].includes(intent.action) &&
    (!project?.id ||
      !project.version ||
      !intent.files ||
      (!intent.files.worldbook && !intent.files.regex && !intent.files.start))
  )
    throw new Error("安装数据不完整");
  if (old && project && old.instance.projectId !== project.id) throw new Error("所选项目与已装记录不匹配");
  if (
    intent.action === "uninstall" &&
    (intent.targetWorldbook || intent.createWorldbook || intent.bindWorldbook || intent.files || intent.project)
  )
    throw new Error("卸载不能变更目标或绑定");
  if (intent.createWorldbook) {
    const name = intent.targetWorldbook;
    if (typeof name !== "string") throw new Error("请输入新建世界书名称");
    const error = worldbookFilenameError(name);
    if (error) throw new Error(error);
    if (snapshot.names.includes(name)) throw new Error("新建世界书名称已存在，请选择现有世界书");
  }
  return project;
}

function resolveTarget(
  intent: InstallIntent,
  snapshot: Snapshot,
  old: Group | null | undefined,
): InstallPreview["target"] {
  if (intent.action === "uninstall") return copy(old!.instance.location);
  if (intent.action === "migrate") {
    return {
      worldbook: intent.targetWorldbook ?? null,
      character: old?.instance.location.character ?? null,
    };
  }
  return {
    worldbook: intent.files?.worldbook ? (intent.targetWorldbook ?? old?.instance.location.worldbook ?? null) : null,
    character:
      intent.files?.regex || intent.files?.start ? (old?.instance.location.character ?? snapshot.character) : null,
  };
}

function isLegacyRegexManifest(row: Row): boolean {
  return String(row.content ?? "").startsWith(MANIFEST);
}

function legacyRegexManifestBooks(
  snapshot: Snapshot,
  old: Group | null | undefined,
  cleanup?: CleanupTargets,
): string[] {
  if (!snapshot.character || !cleanup?.manifestProjectId) return [];
  return [...snapshot.books].flatMap(([name, rows]) =>
    cleanLegacyRegexManifestRows(rows, snapshot.character, old, cleanup).changed ? [name] : [],
  );
}

export function hasLegacyRegexManifestCleanup(
  snapshot: Snapshot,
  old: Group | null | undefined,
  cleanup?: CleanupTargets,
): boolean {
  return legacyRegexManifestBooks(snapshot, old, cleanup).length > 0;
}

export function touchedBookNames(
  snapshot: Snapshot,
  old: Group | null | undefined,
  target: string | null,
  book: Row[],
  cleanup?: CleanupTargets,
): string[] {
  const source = old?.instance.location.worldbook ?? null;
  return [
    ...new Set([
      ...(book.length && target ? [target] : []),
      ...(source ? [source] : []),
      ...(cleanup ? [...cleanup.bookRowsByBook.keys()] : []),
      ...legacyRegexManifestBooks(snapshot, old, cleanup),
    ]),
  ];
}

function validateTarget(
  intent: InstallIntent,
  snapshot: Snapshot,
  found: Discovery,
  old: Group | null | undefined,
  target: InstallPreview["target"],
) {
  const needsCharacter = Boolean(intent.files?.regex || intent.files?.start || intent.bindWorldbook);
  const usesRegex = intent.action !== "migrate" && Boolean(old?.regex.length || intent.files?.regex);
  const usesStart = intent.action !== "migrate" && Boolean(old?.start || intent.files?.start);
  if (intent.files?.worldbook && !target.worldbook) throw new Error("请选择或新建世界书");
  if (needsCharacter && !snapshot.character) throw new Error("未检测到当前角色卡，请先进入角色卡聊天");
  if (snapshot.character && (usesRegex || usesStart || intent.bindWorldbook))
    checkCharacterFilename(snapshot.character);
  if (usesRegex && hasCharacterRegexFailure(snapshot)) throw new Error("当前角色卡正则扫描失败");
  if (usesStart && hasCharacterStartFailure(snapshot)) throw new Error("当前角色卡开局设定扫描失败");
  if (target.worldbook && !snapshot.names.includes(target.worldbook) && !intent.createWorldbook)
    throw new Error("目标世界书不存在");
  if (target.worldbook && snapshot.failures.some((f) => f.location === target.worldbook))
    throw new Error("目标世界书读取失败");
  const sourceBook = old?.instance.location.worldbook;
  if (sourceBook && !snapshot.names.includes(sourceBook)) throw new Error("来源世界书不存在");
  if (sourceBook && (snapshot.failures.some((f) => f.location === sourceBook) || !snapshot.books.has(sourceBook)))
    throw new Error("来源世界书读取失败");
  // Floor (2a): corrupted shared start-pack container cannot be scoped safely without risking user/other packs.
  if (usesStart && found.startContainerReasons.size > 0) {
    const shown = [...found.startContainerReasons].slice(0, 2).join("、");
    throw new Error(
      `当前角色卡的开局设定存储区异常（${shown}），为避免影响个人开局设定或其他模组，请先在「已安装模组」扫描并在「待核对内容」中确认重置后再重试。`,
    );
  }
}

function safeReadIndex(rows: Row[]) {
  try {
    return readIndex(rows);
  } catch {
    return [];
  }
}

function updateBookIndexWithContext(
  rows: Row[],
  name: string,
  removeProjectId: string | null,
  details: ReturnType<typeof indexProject> | null,
): Row[] {
  try {
    return updateIndexAutoHeal(rows, removeProjectId, details);
  } catch (error) {
    throw new InstallDiagnosticError(
      `世界书「${name}」的安装记录索引异常，请先在「已安装模组」扫描并修复后重试。`,
      `世界书「${name}」：${extractDiagnostic(error) ?? "未知错误"}`,
      { cause: error },
    );
  }
}

function applyBookIndexUpdate(
  next: Row[],
  snapshot: Snapshot,
  old: Group | null | undefined,
  intent: InstallIntent,
  name: string,
  rows: Row[],
  book: Row[],
  removingFromBook: boolean,
  adding: boolean,
): Row[] {
  const projectId = intent.project?.id ?? old?.instance.projectId;
  if (!projectId || (!removingFromBook && !adding)) return next;
  const source = old?.instance.location.worldbook;
  const sourcePrior = source
    ? safeReadIndex(snapshot.books.get(source) ?? []).find((item) => item.project_id === projectId)
    : undefined;
  const prior =
    sourcePrior && sourcePrior.version_id === old?.instance.version
      ? sourcePrior
      : safeReadIndex(rows).find((item) => item.project_id === projectId && item.version_id === old?.instance.version);
  const details = intent.project
    ? indexProject(projectId, intent.project.version, intent.project)
    : (prior ?? indexProject(projectId, old!.instance.version));
  const links = adding && book[0] ? identity(book[0]) : undefined;
  if (links?.regexCopy) details.regex_copy = links.regexCopy;
  if (links?.startSlot) details.start_slot = links.startSlot;
  if (intent.action === "uninstall") {
    try {
      return updateIndex(next, removingFromBook ? projectId : null, null);
    } catch {
      return next;
    }
  }
  return updateBookIndexWithContext(next, name, removingFromBook ? projectId : null, adding ? details : null);
}

export function plannedBookRows(
  snapshot: Snapshot,
  old: Group | null | undefined,
  intent: InstallIntent,
  target: string | null,
  book: Row[],
  name: string,
  rows: Row[],
  cleanup?: CleanupTargets,
): Row[] {
  const source = old?.instance.location.worldbook;
  const oldRows = new Set((old?.book ?? []).map((row) => stable(row)));
  const cleanupRows = new Set((cleanup?.bookRowsByBook.get(name) ?? []).map((row) => stable(row)));
  const filtered = rows.filter((row) => {
    const sig = stable(row);
    return !(name === source && oldRows.has(sig)) && !cleanupRows.has(sig);
  });
  let next = [...filtered, ...(name === target ? book : [])];
  next = applyBookIndexUpdate(
    next,
    snapshot,
    old,
    intent,
    name,
    rows,
    book,
    name === source || cleanupRows.size > 0,
    name === target && book.length > 0,
  );
  return cleanLegacyRegexManifestRows(next, snapshot.character, old, cleanup).rows;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function collectSyntheticInstanceScope(host: InstallHost, instanceId: string, books: Set<string>): string | undefined {
  const synthetic = /^(?:legacy|unrecorded[0-9]*):([^:]+):(book|regex):(.+)$/.exec(instanceId);
  if (!synthetic) return undefined;
  const projectId = safeDecodeURIComponent(synthetic[1]!);
  if (synthetic[2] === "book") {
    const bookName = safeDecodeURIComponent(synthetic[3]!);
    if (bookName) books.add(bookName);
  } else {
    const bindings = host.bindings();
    if (bindings.primary) books.add(bindings.primary);
    for (const additional of bindings.additional ?? []) {
      if (additional) books.add(additional);
    }
  }
  return projectId;
}

export function scopeWorldbooksForIntent(
  host: InstallHost,
  intent: InstallIntent,
  extraWorldbooks: readonly string[] = [],
): string[] {
  const books = new Set<string>(extraWorldbooks.filter((name) => typeof name === "string" && name.length > 0));
  if (intent.targetWorldbook) books.add(intent.targetWorldbook);
  const hasRegexConflict =
    (intent.action === "install" || intent.action === "update") &&
    (Boolean(
      intent.project?.conflicts?.some(
        (item) => item.target.kind === "original-entry" && item.target.entryKind === "regex",
      ),
    ) ||
      hasIncomingWorldbookRegexConflict(intent.files?.worldbook));
  // An unbound book can still hold a legacy manifest for the current card.
  if (hasRegexConflict) return host.names().slice().sort();
  if (intent.files?.regex) {
    const bindings = host.bindings();
    if (bindings.primary) books.add(bindings.primary);
    for (const additional of bindings.additional ?? []) {
      if (additional) books.add(additional);
    }
  }
  const records = host.records();
  const recordedInstance = intent.instanceId ? records[intent.instanceId] : undefined;
  if (recordedInstance?.instance.location.worldbook) {
    books.add(recordedInstance.instance.location.worldbook);
  }
  const syntheticProjectId = intent.instanceId
    ? collectSyntheticInstanceScope(host, intent.instanceId, books)
    : undefined;
  const projectId = intent.project?.id ?? recordedInstance?.instance.projectId ?? syntheticProjectId;
  if (projectId) {
    for (const record of Object.values(records)) {
      if (record.instance.projectId === projectId && record.instance.location.worldbook) {
        books.add(record.instance.location.worldbook);
      }
    }
  }
  return [...books].sort();
}

// An independent native book can be found at either location even if interrupted.
// Keep the journal for legacy formats, bindings or any evidence of card ownership.
function independentMove(snapshot: Snapshot, old: Group | null | undefined, target: InstallPreview["target"]) {
  if (
    !old ||
    !target.worldbook ||
    target.character ||
    old.instance.source !== "native" ||
    old.regex.length ||
    old.start ||
    old.regexCopy ||
    old.startSlot ||
    old.book.some((row) => {
      const entry = identity(row);
      return !entry || entry.regexCopy || entry.startSlot || entry.instanceId;
    })
  )
    return undefined;
  const { projectId, location, instanceId } = old.instance;
  if (!location.worldbook || old.bookFormat !== "native") return undefined;
  const indexed = safeReadIndex(snapshot.books.get(location.worldbook) ?? []).find(
    (item) => item.project_id === projectId,
  );
  if (indexed?.regex_copy || indexed?.start_slot) return undefined;
  const related = Object.entries(snapshot.records).filter(([, r]) => r.instance.projectId === projectId);
  if (
    related.some(
      ([id, r]) =>
        r.pending || (r.instance.location.worldbook === location.worldbook && (id !== instanceId || !isBookHistory(r))),
    )
  )
    return undefined;
  const targets = related.filter(([, r]) => r.instance.location.worldbook === target.worldbook);
  if (!targets.length) return bookInstanceId(projectId, target.worldbook, snapshot.records);
  const [id, record] = targets[0]!;
  return targets.length === 1 && isBookHistory(record) ? id : undefined;
}

function standaloneBookTarget(
  snapshot: Snapshot,
  intent: InstallIntent,
  old: Group | null | undefined,
  target: InstallPreview["target"],
  cleanupRecordIds: ReadonlySet<string>,
  hasLegacyRegexKeys: boolean,
) {
  const name = target.worldbook;
  if (!name || intent.bindWorldbook || intent.action === "migrate" || hasLegacyRegexKeys) return null;
  if (old && old.instance.location.worldbook !== name) return null;
  const projectId = intent.project?.id ?? old?.instance.projectId;
  if (!projectId) return null;
  const related = Object.entries(snapshot.records).filter(
    ([id, record]) =>
      !cleanupRecordIds.has(id) &&
      record.instance.projectId === projectId &&
      (record.pending || record.instance.location.worldbook === name),
  );
  if (related.length) {
    const [id, record] = related[0]!;
    if (
      related.length !== 1 ||
      !isBookHistory(record) ||
      intent.files?.regex ||
      intent.files?.start ||
      old?.regex.length ||
      old?.start ||
      old?.regexCopy ||
      old?.startSlot ||
      (old && old.instance.instanceId !== id)
    )
      return null;
    return id;
  }
  const remainingRecords = Object.fromEntries(
    Object.entries(snapshot.records).filter(([id]) => !cleanupRecordIds.has(id)),
  );
  const id = bookInstanceId(projectId, name, remainingRecords);
  return !remainingRecords[id] &&
    (!old || cleanupRecordIds.has(old.instance.instanceId) || old.instance.instanceId === id)
    ? id
    : null;
}

function standaloneStartTarget(
  snapshot: Snapshot,
  intent: InstallIntent,
  old: Group | null | undefined,
  cleanupRecordIds: ReadonlySet<string>,
) {
  const projectId = intent.project?.id ?? old?.instance.projectId;
  const character = snapshot.character;
  if (
    !projectId ||
    !character ||
    intent.action === "migrate" ||
    intent.files?.worldbook ||
    intent.files?.regex ||
    intent.bindWorldbook ||
    !(intent.files?.start || (intent.action === "uninstall" && old?.start)) ||
    old?.instance.location.worldbook ||
    old?.regex.length
  )
    return null;
  if (
    Object.entries(snapshot.records).some(
      ([id, r]) =>
        !cleanupRecordIds.has(id) && r.instance.projectId === projectId && r.instance.location.character === character,
    )
  )
    return null;
  const id = startInstanceId(projectId, character);
  return !snapshot.records[id] &&
    (!old || cleanupRecordIds.has(old.instance.instanceId) || old.instance.instanceId === id)
    ? id
    : null;
}

function linkBook(book: Row[], regex: Row[], start: StartContentPack | null) {
  const copyId = ruleIdentity(regex[0]?.id, "")?.regexCopy;
  const regexCopy = copyId && regex.every((row) => ruleIdentity(row.id, "")?.regexCopy === copyId) ? copyId : undefined;
  if (!regexCopy && !start) return book;
  return book.map((row, index) => {
    try {
      return writeEntry(row, { ...identity(row)!, regexCopy, startSlot: start?.id });
    } catch (error) {
      const entryName = String(row.comment || row.name || "").trim() || "未命名条目";
      throw new InstallDiagnosticError(
        `世界书条目「${entryName}」（第 ${index + 1} 条）格式异常，无法完成关联，请联系作者检查或重新获取版本。`,
        `世界书条目「${entryName}」（第 ${index + 1} 条）：${extractDiagnostic(error) ?? "未知错误"}`,
        { cause: error },
      );
    }
  });
}

async function inspectTargets(
  host: InstallHost,
  intent: InstallIntent,
  extraWorldbooks: readonly string[],
  comparisons?: ReadonlyMap<string, SessionComparison>,
) {
  const inspect = async (snapshot: Snapshot) => {
    const found = await discover(snapshot, comparisons, { comparisonCache: host.comparisonCache });
    const old = intent.instanceId ? found.groups.get(intent.instanceId) : null;
    return { snapshot, found, old, scopeWorldbooks: snapshot.names };
  };
  // A scoped scan cannot prove a card-wide slot or rule copy has no other owners.
  if (intent.files?.start) return inspect(await capture(host));
  const initial = await inspect(await capture(host, scopeWorldbooksForIntent(host, intent, extraWorldbooks)));
  const { old, snapshot } = initial;
  const touchesExistingRules = Boolean(intent.files?.regex && snapshot.regex.length);
  if (intent.action === "migrate" || !(old?.start || old?.regexCopy || old?.regex.length || touchesExistingRules))
    return initial;
  if (snapshot.availableNames?.length === snapshot.names.length) return initial;
  return inspect(await capture(host, undefined, snapshot));
}

function unclaimedRegexConflictNotice(
  snapshot: Snapshot,
  found: Discovery,
  cleanupRegexRows: readonly Row[],
  incoming: Row[],
): InstallPreviewNotice | null {
  if (!incoming.length || !snapshot.regex.length) return null;
  const cleanedRows = new Set(cleanupRegexRows.map(stable));

  const incomingBehaviors = new Set<string>();
  const incomingExactNames = new Set<string>();
  const incomingBaseNames = new Set<string>();
  for (const row of incoming) {
    incomingBehaviors.add(regexBehavior(projectRegex(row)));
    const exact = typeof row.script_name === "string" ? row.script_name.trim() : "";
    if (exact) incomingExactNames.add(exact);
    const base = normalizeRegexBaseName(exact);
    if (base) incomingBaseNames.add(base);
  }

  const conflicts: string[] = [];
  for (const existing of snapshot.regex) {
    if (cleanedRows.has(stable(existing))) continue;
    if (String(existing.replace_string ?? "").startsWith(REGEX_RECORD)) continue;
    const ownership = classifyRegexRow(existing, snapshot.character, found.regexClaims);
    if (ownership.kind !== "unknown") continue;
    const exact = typeof existing.script_name === "string" ? existing.script_name.trim() : "";
    const base = normalizeRegexBaseName(exact);
    const sameBehavior = incomingBehaviors.has(regexBehavior(projectRegex(existing)));
    const sameName =
      (exact.length > 0 && (incomingExactNames.has(exact) || incomingBaseNames.has(exact))) ||
      (base.length > 0 && incomingBaseNames.has(base));
    if (sameBehavior || sameName) {
      conflicts.push(exact || String(existing.id ?? "").trim() || "未命名正则");
    }
  }

  if (!conflicts.length) return null;
  const shown = conflicts
    .slice(0, 3)
    .map((name) => `「${name}」`)
    .join("、");
  const suffix = conflicts.length > 3 ? `等 ${conflicts.length} 条` : "";
  return {
    kind: "unknown_ownership",
    message: `当前角色卡已存在未绑定归属的同名或同内容正则${shown}${suffix}。工坊不会自动修改或删除这些规则，将继续正常安装。${REGEX_PANEL_GUIDANCE}`,
  };
}

function collectPlanNotices(
  host: InstallHost,
  intent: InstallIntent,
  snapshot: Snapshot,
  found: Discovery,
  cleanupRegexRows: readonly Row[],
  cleanupNotices: readonly InstallPreviewNotice[],
  opening: ReturnType<typeof planOpening>,
  rules: ReturnType<typeof planRuleRemoval>,
  regex: Row[],
  regexChanges: readonly unknown[],
  startChanges: readonly unknown[],
): InstallPreviewNotice[] {
  const notices: InstallPreviewNotice[] = [];
  const pushUnique = (notice: InstallPreviewNotice) => {
    if (!notices.some((item) => item.kind === notice.kind && item.message === notice.message)) {
      notices.push(notice);
    }
  };
  for (const message of opening.warnings) {
    pushUnique({ kind: opening.affectsPeers && startChanges.length ? "host_write_risk" : "shared_scope", message });
  }
  for (const message of rules.warnings) {
    pushUnique({ kind: rules.affectsPeers ? "host_write_risk" : "shared_scope", message });
  }
  for (const notice of cleanupNotices) {
    pushUnique(notice);
  }
  if (intent.action === "migrate") return notices;
  if (startChanges.length) requireOpeningWriter(host);
  if (regexChanges.length && snapshot.regexRewriteWarning) {
    notices.unshift({ kind: "host_write_risk", message: snapshot.regexRewriteWarning });
  }
  if (!rules.keepRegex && regex.length > 0) {
    const conflictNotice = unclaimedRegexConflictNotice(snapshot, found, cleanupRegexRows, regex);
    if (conflictNotice) pushUnique(conflictNotice);
  }
  return notices;
}

function existingValidStartPack(snapshot: Snapshot, projectId: string): StartContentPack | null {
  if (!snapshot.character) return null;
  const inspected = inspectExternalPackContainer("start", snapshot.packs?.start ?? null);
  if (!inspected.ok) return null;
  const raw = inspected.external[`${PACK_SLOTS.start.idPrefix}${projectId}`];
  if (!raw) return null;
  const parsed = parseStartContentPack(raw);
  return parsed.ok ? parsed.value : null;
}

function appendUpdateStateAnomalies(
  intent: InstallIntent,
  old: Group | null | undefined,
  playerChanges: readonly unknown[],
  anomalies: InstallPreviewAnomaly[],
) {
  if (intent.action !== "update" || !old) return;
  const scope = old.book.length ? "worldbook" : old.regex.length ? "regex" : "start";
  if (old.instance.state === "localChanged" || (old.instance.state !== "baselineUnknown" && playerChanges.length > 0)) {
    anomalies.push({
      kind: "local_modified",
      scope,
      count: playerChanges.length || undefined,
      summary: "检测到本地修改，确认更新后将按新版本覆盖旧内容，不会保留本地修改。",
    });
  } else if (old.instance.state === "baselineUnknown") {
    anomalies.push({
      kind: "baseline_unknown",
      scope,
      summary: "缺少上次安装时的原始内容基线，无法核对是否有手改；确认后将直接替换为新版本。",
    });
  }
}

function collectBeforeBookRows(
  intent: InstallIntent,
  old: Group | null | undefined,
  targetWorldbook: string | null,
  cleanup: CleanupTargets,
): Row[] {
  if (intent.action === "migrate") return old?.book ?? [];
  const sourceBook = old?.instance.location.worldbook;
  const rows = [
    ...(old?.book ?? []),
    ...((targetWorldbook ? cleanup.bookRowsByBook.get(targetWorldbook) : undefined) ?? []),
    ...((sourceBook && sourceBook !== targetWorldbook ? cleanup.bookRowsByBook.get(sourceBook) : undefined) ?? []),
  ];
  return [...new Map(rows.map((row) => [stable(row), row])).values()];
}

export async function preparePlan(
  host: InstallHost,
  intent: InstallIntent,
  extraWorldbooks: readonly string[] = [],
  options: InstallPlanOptions = {},
  comparisons?: ReadonlyMap<string, SessionComparison>,
  allocate: () => string = () => host.uuid(),
): Promise<Plan> {
  const compatibilityMode = Boolean(options.compatibilityMode);
  const { scopeWorldbooks, snapshot, found, old } = await inspectTargets(host, intent, extraWorldbooks, comparisons);
  const project = validateIntent(intent, snapshot, old);
  const target = resolveTarget(intent, snapshot, old);
  validateTarget(intent, snapshot, found, old, target);
  const projectId = project?.id ?? old!.instance.projectId;
  const content = incoming(intent, old, compatibilityMode);
  const start = content.start;
  let book = content.book;

  const collected = collectProjectCleanupTargets(snapshot, found, projectId, target, intent, old);
  const { cleanup } = collected;
  const anomalies: InstallPreviewAnomaly[] = [...collected.anomalies];
  const { collisionState, ownedCleanupRegexRows, regexDuplicateOverwrites } = prepareDuplicateOverwrites(
    snapshot,
    found,
    projectId,
    target.worldbook,
    intent,
    book,
    content.regex,
    cleanup,
    anomalies,
  );

  const peerRegex = findPeerRegexCopy(found, old, projectId, target.worldbook);
  const plannedRules =
    intent.action === "migrate"
      ? { rows: content.regex, regexRuleKeys: undefined, omittedKeysAnomaly: false }
      : planRuleIds(allocate, snapshot, found, intent, old, content.regex, {
          previousRows: cleanup.regexRows,
          ownedPreviousRows: ownedCleanupRegexRows,
          reusableCopyId: collected.reusableCopyId,
          peerCopyId: peerRegex.copyId,
          forceFreshCopy: collected.forceFreshRegexCopy,
        });
  const regex = plannedRules.rows;
  const retainedBy = retainReferencedCopy(snapshot, old, regex, cleanup);
  const regexRuleKeys = plannedRules.regexRuleKeys;
  if (plannedRules.omittedKeysAnomaly) {
    anomalies.push({
      kind: "legacy_format",
      scope: "regex",
      summary: "该版本缺少正则跟踪标识，确认后将清理原有规则并重新写入，部分正则开关可能重置。",
    });
  }
  if (intent.action !== "migrate") verifyRuleScope(host, cleanup.regexRows, regex, snapshot);

  const cleanupRecordIdSet = new Set(cleanup.recordIds);
  const movedBookId =
    intent.action === "migrate" && !intent.bindWorldbook ? independentMove(snapshot, old, target) : undefined;
  const standaloneBook = standaloneBookTarget(
    snapshot,
    intent,
    old,
    target,
    cleanupRecordIdSet,
    Boolean(regexRuleKeys),
  );
  const linkedOpening = Boolean(standaloneBook || (target.worldbook && start && old?.startSlot === start.id));
  const opening = planOpening(intent, snapshot, found, old, start, linkedOpening);
  if (intent.action !== "migrate") book = linkBook(book, regex, linkedOpening ? start : null);
  const standalone =
    standaloneBook ??
    standaloneRegexTarget(snapshot, intent, old, regex, cleanupRecordIdSet) ??
    standaloneStartTarget(snapshot, intent, old, cleanupRecordIdSet);
  const instanceId = old?.instance.instanceId ?? standalone ?? allocate();
  const bookKeys = book.map((row) => identity(row)?.key);
  if (bookKeys.some((key) => !key)) throw new Error("世界书条目缺少有效身份");
  if (new Set(bookKeys).size !== book.length) throw new Error("世界书条目身份重复");
  if (
    intent.action === "migrate" &&
    (!old!.book.length || !target.worldbook || target.worldbook === old!.instance.location.worldbook)
  )
    throw new Error("请选择不同的迁移目标");
  if (book.length && target.worldbook) {
    const nextUid = worldbookUidAllocator(snapshot.books.get(target.worldbook) ?? []);
    book = book.map((row) => ({ ...row, uid: nextUid() }));
  }

  const playerChanges = old ? (old.comparison?.changes ?? installedDifferences(old)) : [];
  appendUpdateStateAnomalies(intent, old, playerChanges, anomalies);

  const visibleBeforeRegex = cleanup.regexRows.filter(
    (row) => !String(row.replace_string ?? "").startsWith(REGEX_RECORD),
  );
  const delta = differences("regex", visibleBeforeRegex, regex, snapshot.regexSubstitutions);
  const rules = planRuleRemoval(
    intent,
    snapshot,
    old,
    delta.length > 0,
    retainedBy,
    visibleBeforeRegex,
    plannedRules.shared ? peerRegex.peerBooks : undefined,
  );
  if (rules.keepRegex) delete cleanup.manifestProjectId;
  finalizeRegexDuplicateOverwrites(rules.keepRegex, regexDuplicateOverwrites, anomalies, collisionState);
  const touched = touchedBookNames(snapshot, old, target.worldbook, book, cleanup);
  const registryChanges = touched.flatMap((name) => {
    const rows = snapshot.books.get(name) ?? [];
    const next = plannedBookRows(snapshot, old, intent, target.worldbook, book, name, rows, cleanup);
    return differences(
      "worldbook",
      rows.filter((row) => isIndex(row) || isLegacyRegexManifest(row)),
      next.filter((row) => isIndex(row) || isLegacyRegexManifest(row)),
    ).map((change) => ({ ...change, key: `${name} / 注册表 / ${change.key}` }));
  });

  const beforeBookRows = collectBeforeBookRows(intent, old, target.worldbook, cleanup);
  const regexChanges = rules.keepRegex ? [] : delta;
  const startChanges = opening.keepStart
    ? []
    : startDifferences(old?.start ?? existingValidStartPack(snapshot, projectId), start);
  const notices = collectPlanNotices(
    host,
    intent,
    snapshot,
    found,
    cleanup.regexRows,
    collected.notices,
    opening,
    rules,
    regex,
    regexChanges,
    startChanges,
  );
  const conflictPlanState = await prepareConflictPlan(host, snapshot, intent, target.worldbook, {
    found,
    incomingRegex: regex,
    incomingWorldbook: book,
  });
  const result: InstallPreview = {
    previewId: allocate(),
    instanceId,
    action: intent.action,
    instance: old?.instance ?? null,
    target,
    ...(intent.bindWorldbook && snapshot.character ? { bindingCharacter: snapshot.character } : {}),
    playerChanges,
    changes: [...differences("worldbook", beforeBookRows, book), ...registryChanges, ...regexChanges, ...startChanges],
    ...(anomalies.length > 0 ? { anomalies } : {}),
    ...(collisionState.collisions.length > 0 ? { duplicateCollisions: collisionState.collisions } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    ...(conflictPlanState ? { conflictPlan: conflictPlanState.plan } : {}),
    ...(conflictPlanState?.candidates ? { conflictCandidates: conflictPlanState.candidates } : {}),
  };
  const warnings = legacyInstallWarnings(result);
  if (warnings.size) result.warnings = [...warnings];
  return {
    keepStart: opening.keepStart,
    keepRegex: rules.keepRegex,
    standaloneId: movedBookId ?? standalone,
    regexRuleKeys,
    cleanup,
    ...(collisionState.targets.size > 0 ? { duplicateCollisionTargets: collisionState.targets } : {}),
    snapshot,
    scopeWorldbooks,
    old,
    book,
    regex,
    start,
    intent: copy(intent),
    result,
    ...(conflictPlanState ? { conflictPlanState } : {}),
  };
}
