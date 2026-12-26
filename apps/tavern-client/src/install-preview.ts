import type { InstallIntent, InstallPreview } from "@workshop/contracts/install";
import { formatRegexScriptName, normalizeRegexBaseName } from "@workshop/domain/regex-format";
import { normalizeStartContentPack, type StartContentPack } from "@workshop/domain/start-pack";
import { formatWorldbookEntryName } from "@workshop/domain/worldbook-format";
import { planOpening, planRuleRemoval } from "./card-ownership.js";
import { checkCharacterFilename } from "./character-target.js";
import { hasIncomingWorldbookRegexConflict, prepareConflictPlan } from "./conflict-disable.js";
import { projectRegex, projectWorldbook } from "./host-projection.js";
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
  regexIdentity,
  requireOpeningWriter,
  type SessionComparison,
  type Snapshot,
  stable,
  startDifferences,
  unversionedRegexProject,
} from "./install-model.js";
import { regexEntries, worldbookEntries } from "./lib.js";
import { planRuleIds, regexBehavior, ruleIdentity, standaloneRegexTarget, verifyRuleScope } from "./regex-identity.js";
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
    return regexEntries(raw).map((row) => ({
      script_name: formatRegexScriptName(row.scriptName, { projectTitle: intent.project?.title }),
      enabled: row.disabled !== true && row.disable !== true && row.enabled !== false,
      find_regex: String(row.findRegex ?? row.find_regex ?? ""),
      replace_string: row.replaceString,
      trim_strings: row.trimStrings ?? row.trim_strings ?? [],
      source: row.source ?? {
        user_input: Array.isArray(row.placement) && row.placement.includes(1),
        ai_output: Array.isArray(row.placement) && row.placement.includes(2),
        slash_command: Array.isArray(row.placement) && row.placement.includes(3),
        world_info: Array.isArray(row.placement) && row.placement.includes(5),
        reasoning: Array.isArray(row.placement) && row.placement.includes(6),
      },
      destination: row.destination ?? { display: Boolean(row.markdownOnly), prompt: Boolean(row.promptOnly) },
      run_on_edit: Boolean(row.runOnEdit ?? row.run_on_edit),
      min_depth: row.minDepth ?? row.min_depth ?? null,
      max_depth: row.maxDepth ?? row.max_depth ?? null,
    }));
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
  regex = regex.map((row) => projectRegex(row));
  return { book, regex, start };
}

function validateIntent(intent: InstallIntent, snapshot: Snapshot, old: Group | null | undefined) {
  if (intent.action !== "install" && (!old || old.invalid)) throw new Error("找不到对应的已装记录，请重新扫描");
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

function shouldCleanLegacyRegexManifest(old: Group | null | undefined, intent: InstallIntent): old is Group {
  return (
    old?.instance.source === "legacy" &&
    old.regex.length > 0 &&
    (intent.action === "uninstall" || intent.action === "update")
  );
}

function cleanLegacyRegexManifestRows(
  rows: Row[],
  character: string | null,
  old: Group,
): { rows: Row[]; changed: boolean } {
  if (!character || old.instance.location.character !== character) return { rows, changed: false };
  const selectedIds = new Set(old.regex.map((rule) => rule.id));
  let changed = false;
  const next: Row[] = [];
  for (const row of rows) {
    const content = String(row.content ?? "");
    if (!content.startsWith(MANIFEST) || row.enabled !== false) {
      next.push(row);
      continue;
    }
    let manifest: unknown;
    try {
      manifest = JSON.parse(content.slice(MANIFEST.length));
    } catch {
      next.push(row);
      continue;
    }
    if (
      !isRow(manifest) ||
      manifest.schemaVersion !== 1 ||
      manifest.characterAvatar !== character ||
      !Array.isArray(manifest.pending) ||
      manifest.pending.length > 0 ||
      !Array.isArray(manifest.projects)
    ) {
      next.push(row);
      continue;
    }
    // The same project can have another copy on this card. Keep its ownership evidence intact.
    const remaining = manifest.projects.filter(
      (record) =>
        !isRow(record) ||
        record.schemaVersion !== 1 ||
        record.projectId !== old.instance.projectId ||
        !Array.isArray(record.entries) ||
        !record.entries.length ||
        !record.entries.every(
          (entry) =>
            typeof entry?.regexId === "string" &&
            selectedIds.has(entry.regexId) &&
            (entry.installedVersion ?? record.installedVersion) === old.instance.version,
        ),
    );
    if (remaining.length === manifest.projects.length) {
      next.push(row);
      continue;
    }
    changed = true;
    if (remaining.length > 0) {
      next.push({
        ...row,
        content: `${MANIFEST}${JSON.stringify({ ...manifest, projects: remaining })}`,
      });
    }
  }
  return { rows: changed ? next : rows, changed };
}

function legacyRegexManifestBooks(snapshot: Snapshot, old: Group | null | undefined, intent: InstallIntent): string[] {
  if (!shouldCleanLegacyRegexManifest(old, intent) || !snapshot.character) return [];
  const books: string[] = [];
  for (const [name, rows] of snapshot.books) {
    if (cleanLegacyRegexManifestRows(rows, snapshot.character, old).changed) {
      books.push(name);
    }
  }
  return books;
}

export function hasLegacyRegexManifestCleanup(
  snapshot: Snapshot,
  old: Group | null | undefined,
  intent: InstallIntent,
): boolean {
  return legacyRegexManifestBooks(snapshot, old, intent).length > 0;
}

export function touchedBookNames(
  snapshot: Snapshot,
  old: Group | null | undefined,
  intent: InstallIntent,
  target: string | null,
  book: Row[],
): string[] {
  const source = old?.instance.location.worldbook ?? null;
  return [
    ...new Set([
      ...(book.length && target ? [target] : []),
      ...(source ? [source] : []),
      ...legacyRegexManifestBooks(snapshot, old, intent),
    ]),
  ];
}

function characterBlockerMessage(
  intent: InstallIntent,
  found: Discovery,
  old: Group | null | undefined,
  usesRegex: boolean,
  usesStart: boolean,
): string | null {
  const isUninstall = intent.action === "uninstall";
  const projectId = intent.project?.id ?? old?.instance.projectId;
  const reasons = new Set<string>();
  if (usesRegex && projectId) {
    for (const reason of found.regexProjectBlockers.get(projectId.toLowerCase()) ?? []) {
      reasons.add(reason);
    }
  }
  if (usesStart) {
    for (const reason of found.startContainerReasons) {
      reasons.add(reason);
    }
    if (!isUninstall && projectId) {
      for (const reason of found.startProjectBlockers.get(projectId) ?? []) {
        reasons.add(reason);
      }
    }
  }
  if (reasons.size === 0) return null;
  const shown = [...reasons].slice(0, 2).join("、");
  return `当前角色卡${shown ? `（${shown}）` : ""}`;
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
  const isUninstall = intent.action === "uninstall";
  const projectId = intent.project?.id ?? old?.instance.projectId;
  const blockers: string[] = [];
  const seenBooks = new Set<string>();
  const addBook = (name: string | null | undefined, label: string) => {
    if (!name || !projectId || seenBooks.has(name)) return;
    const projectReasons = found.bookProjectBlockers.get(name)?.get(projectId);
    if (!projectReasons || projectReasons.size === 0) return;
    seenBooks.add(name);
    // Render a limited display label only; use the exact book name for all matching above.
    const clean = name.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
    const chars = Array.from(clean);
    const displayName = chars.length > 48 ? `${chars.slice(0, 48).join("")}…` : clean || "未命名";
    const reasons = [...projectReasons].slice(0, 2).join("、");
    blockers.push(`${label}「${displayName}」${reasons ? `（${reasons}）` : ""}`);
  };
  if (!isUninstall) {
    addBook(target.worldbook, sourceBook === target.worldbook ? "来源和目标世界书" : "目标世界书");
    addBook(sourceBook, "来源世界书");
  }
  const characterBlocker = characterBlockerMessage(intent, found, old, usesRegex, usesStart);
  if (characterBlocker) blockers.push(characterBlocker);
  if (blockers.length) {
    const shown = blockers.slice(0, 3).join("；");
    const extra = blockers.length > 3 ? `；另有 ${blockers.length - 3} 处` : "";
    const scan = seenBooks.size > 0 ? "在「已安装模组」勾选涉及的世界书并开始扫描" : "在「已安装模组」开始扫描";
    const context = snapshot.character ? "请在同一张角色卡中，" : "请";
    throw new Error(
      `安装位置存在冲突或无法识别的记录：${shown}${extra}。${context}${scan}，在「待核对内容」中查看具体条目名称并勾选确认一键修复或清理。`,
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

export function plannedBookRows(
  snapshot: Snapshot,
  old: Group | null | undefined,
  intent: InstallIntent,
  target: string | null,
  book: Row[],
  name: string,
  rows: Row[],
): Row[] {
  const source = old?.instance.location.worldbook;
  const oldRows = new Set((old?.book ?? []).map((row) => stable(row)));
  let next = [
    ...rows.filter((row) => !(name === source && oldRows.has(stable(row)))),
    ...(name === target ? book : []),
  ];
  const projectId = intent.project?.id ?? old?.instance.projectId;
  const adding = name === target && book.length > 0;
  if (projectId && (name === source || adding)) {
    const sourcePrior = source
      ? safeReadIndex(snapshot.books.get(source) ?? []).find((item) => item.project_id === projectId)
      : undefined;
    const prior =
      sourcePrior && sourcePrior.version_id === old?.instance.version
        ? sourcePrior
        : safeReadIndex(rows).find(
            (item) => item.project_id === projectId && item.version_id === old?.instance.version,
          );
    const details = intent.project
      ? indexProject(projectId, intent.project.version, intent.project)
      : (prior ?? indexProject(projectId, old!.instance.version));
    const links = adding && book[0] ? identity(book[0]) : undefined;
    if (links?.regexCopy) details.regex_copy = links.regexCopy;
    if (links?.startSlot) details.start_slot = links.startSlot;
    if (intent.action === "uninstall") {
      try {
        next = updateIndex(next, name === source ? projectId : null, null);
      } catch {
        // Uninstalling a valid mod must not be blocked by an unrelated damaged index entry.
      }
    } else {
      next = updateBookIndexWithContext(next, name, name === source ? projectId : null, adding ? details : null);
    }
  }
  if (shouldCleanLegacyRegexManifest(old, intent)) {
    next = cleanLegacyRegexManifestRows(next, snapshot.character, old).rows;
  }
  return next;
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

// Saving a new pending record also copies script snapshots into shared storage.
// Replace a vacant claim in place so an interrupted write has only one owner.
function vacantScriptTarget(
  snapshot: Snapshot,
  found: Discovery,
  intent: InstallIntent,
  target: InstallPreview["target"],
) {
  if (intent.action !== "install") return;
  let replacement: string | undefined;
  for (const [id, record] of Object.entries(snapshot.records)) {
    if (
      !record.scriptSnapshot ||
      record.pending ||
      isBookHistory(record) ||
      record.instance.projectId !== intent.project?.id ||
      found.groups.has(id)
    )
      continue;
    const { worldbook, character } = record.instance.location;
    const sameBook = worldbook && worldbook === target.worldbook;
    const sameSlot = intent.files?.start && record.baseline.start && character === target.character;
    if (!sameBook && !sameSlot) continue;
    if (replacement || worldbook !== target.worldbook || !found.vacantRecords.includes(id))
      throw new Error("无法核实旧安装记录，请在原角色卡重新扫描并核对世界书和开局设定");
    replacement = id;
  }
  return replacement;
}

function standaloneBookTarget(
  snapshot: Snapshot,
  intent: InstallIntent,
  old: Group | null | undefined,
  target: InstallPreview["target"],
) {
  const name = target.worldbook;
  if (!name || intent.bindWorldbook || intent.action === "migrate") return null;
  if (intent.files?.regex && !intent.project?.regexKeys) return null;
  if (old?.regex.some((row) => !ruleIdentity(row.id, ""))) return null;
  if (old && (old.instance.location.worldbook !== name || old.instance.source !== "native")) return null;
  const projectId = intent.project?.id ?? old?.instance.projectId;
  if (!projectId) return null;
  const related = Object.entries(snapshot.records).filter(
    ([, record]) =>
      record.instance.projectId === projectId && (record.pending || record.instance.location.worldbook === name),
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
  const id = bookInstanceId(projectId, name, snapshot.records);
  return !snapshot.records[id] && (!old || old.instance.instanceId === id) ? id : null;
}

function standaloneStartTarget(snapshot: Snapshot, intent: InstallIntent, old: Group | null | undefined) {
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
    Object.values(snapshot.records).some(
      (r) => r.instance.projectId === projectId && r.instance.location.character === character,
    )
  )
    return null;
  const id = startInstanceId(projectId, character);
  return !snapshot.records[id] && (!old || old.instance.instanceId === id) ? id : null;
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
  if (intent.action === "migrate" || !(old?.start || old?.regexCopy || old?.regex.length)) return initial;
  if (snapshot.availableNames?.length === snapshot.names.length) return initial;
  return inspect(await capture(host, undefined, snapshot));
}

function isRecognizedWorkshopRegex(row: Row): boolean {
  if (ruleIdentity(row.id, "")) return true;
  try {
    if (regexIdentity(row)) return true;
  } catch {
    if (unversionedRegexProject(row)) return true;
  }
  return false;
}

function unclaimedRegexConflictWarning(
  snapshot: Snapshot,
  found: Discovery,
  old: Group | null | undefined,
  incoming: Row[],
): string | null {
  if (!incoming.length || !snapshot.regex.length) return null;
  const claimedIds = new Set<string>();
  const claimedRows = new Set<string>();
  const markClaimed = (rows: readonly Row[]) => {
    for (const row of rows) {
      if (row.id) claimedIds.add(row.id);
      claimedRows.add(stable(row));
    }
  };
  markClaimed(old?.regex ?? []);
  for (const group of found.groups.values()) {
    if (group.regex.length) markClaimed(group.regex);
  }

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
    if ((existing.id && claimedIds.has(existing.id)) || claimedRows.has(stable(existing))) continue;
    if (String(existing.replace_string ?? "").startsWith(REGEX_RECORD)) continue;
    if (isRecognizedWorkshopRegex(existing)) continue;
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
  return `当前角色卡已存在未绑定的同名或同内容正则${shown}${suffix}。继续安装会保留原规则并新增一条；如果它们是此前安装的旧版，建议先在角色正则中删除旧规则后再安装，以免重复生效。`;
}

function collectPlanWarnings(
  host: InstallHost,
  intent: InstallIntent,
  snapshot: Snapshot,
  found: Discovery,
  old: Group | null | undefined,
  openingWarnings: readonly string[],
  rules: { keepRegex: boolean; warnings: readonly string[] },
  regex: Row[],
  regexChanges: readonly unknown[],
  startChanges: readonly unknown[],
): string[] {
  const warnings = [...openingWarnings, ...rules.warnings];
  if (intent.action === "migrate") return warnings;
  if (startChanges.length) requireOpeningWriter(host);
  if (regexChanges.length && snapshot.regexRewriteWarning) warnings.unshift(snapshot.regexRewriteWarning);
  if (!rules.keepRegex && regex.length > 0) {
    const conflictWarning = unclaimedRegexConflictWarning(snapshot, found, old, regex);
    if (conflictWarning) warnings.push(conflictWarning);
  }
  return warnings;
}

function assertNotAlreadyInTargetWorldbook(
  intent: InstallIntent,
  found: Discovery,
  old: Group | null | undefined,
  projectId: string | undefined,
  targetWorldbook: string | null,
) {
  if (!targetWorldbook) return;
  const duplicate = found.scan.instances.some(
    (i) =>
      i.instanceId !== old?.instance.instanceId &&
      i.projectId === projectId &&
      i.location.worldbook === targetWorldbook &&
      !(
        intent.action === "install" &&
        i.entryCount === 0 &&
        i.regexCount === 0 &&
        i.startCount === 0 &&
        !i.location.character
      ),
  );
  if (duplicate) throw new Error("目标世界书已安装过此作品");
}

export async function preparePlan(
  host: InstallHost,
  intent: InstallIntent,
  extraWorldbooks: readonly string[] = [],
  options: InstallPlanOptions = {},
  comparisons?: ReadonlyMap<string, SessionComparison>,
): Promise<Plan> {
  const compatibilityMode = Boolean(options.compatibilityMode);
  const { scopeWorldbooks, snapshot, found, old } = await inspectTargets(host, intent, extraWorldbooks, comparisons);
  const project = validateIntent(intent, snapshot, old);
  const target = resolveTarget(intent, snapshot, old);
  validateTarget(intent, snapshot, found, old, target);
  const content = incoming(intent, old, compatibilityMode);
  const start = content.start;
  let book = content.book;
  const { rows: regex, regexRuleKeys } =
    intent.action === "migrate"
      ? { rows: content.regex, regexRuleKeys: undefined }
      : planRuleIds(host, snapshot, found, intent, old, content.regex);
  if (intent.action !== "migrate") verifyRuleScope(host, old?.regex ?? [], regex, snapshot);
  const movedBookId =
    intent.action === "migrate" && !intent.bindWorldbook ? independentMove(snapshot, old, target) : undefined;
  const replacement = vacantScriptTarget(snapshot, found, intent, target);
  const standaloneBook = standaloneBookTarget(snapshot, intent, old, target);
  // A migration journal changes persistence, not an already verified book-to-opening link.
  const linkedOpening = Boolean(standaloneBook || (target.worldbook && start && old?.startSlot === start.id));
  const opening = planOpening(intent, snapshot, found, old, start, linkedOpening);
  if (intent.action !== "migrate") book = linkBook(book, regex, linkedOpening ? start : null);
  const standalone = replacement
    ? null
    : (standaloneBook ??
      standaloneRegexTarget(snapshot, intent, old, regex) ??
      standaloneStartTarget(snapshot, intent, old));
  const instanceId = standalone ?? old?.instance.instanceId ?? replacement ?? host.uuid();
  const bookKeys = book.map((row) => identity(row)?.key);
  if (bookKeys.some((key) => !key)) throw new Error("世界书条目缺少有效身份");
  if (new Set(bookKeys).size !== book.length) throw new Error("世界书条目身份重复");
  if (
    intent.action === "migrate" &&
    (!old!.book.length || !target.worldbook || target.worldbook === old!.instance.location.worldbook)
  )
    throw new Error("请选择不同的迁移目标");
  assertNotAlreadyInTargetWorldbook(intent, found, old, project?.id ?? old?.instance.projectId, target.worldbook);
  if (book.length && target.worldbook) {
    const targetRows = snapshot.books.get(target.worldbook) ?? [];
    const nextUid = worldbookUidAllocator(targetRows);
    book = book.map((row) => ({ ...row, uid: nextUid() }));
  }
  // Without a reference, show all owned content so the player can decide.
  const playerChanges = old ? (old.comparison?.changes ?? installedDifferences(old)) : [];
  const touched = touchedBookNames(snapshot, old, intent, target.worldbook, book);
  const registryChanges = touched.flatMap((name) => {
    const rows = snapshot.books.get(name) ?? [];
    const next = plannedBookRows(snapshot, old, intent, target.worldbook, book, name, rows);
    return differences(
      "worldbook",
      rows.filter((row) => isIndex(row) || isLegacyRegexManifest(row)),
      next.filter((row) => isIndex(row) || isLegacyRegexManifest(row)),
    ).map((change) => ({
      ...change,
      key: `${name} / 注册表 / ${change.key}`,
    }));
  });
  const delta = differences("regex", old?.regex ?? [], regex);
  const rules = planRuleRemoval(intent, snapshot, old, delta.length > 0);
  const regexChanges = rules.keepRegex ? [] : delta;
  const startChanges = opening.keepStart ? [] : startDifferences(old?.start, start);
  const warnings = collectPlanWarnings(
    host,
    intent,
    snapshot,
    found,
    old,
    opening.warnings,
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
    previewId: host.uuid(),
    instanceId,
    action: intent.action,
    instance: old?.instance ?? null,
    target,
    ...(intent.bindWorldbook && snapshot.character ? { bindingCharacter: snapshot.character } : {}),
    playerChanges,
    changes: [...differences("worldbook", old?.book ?? [], book), ...registryChanges, ...regexChanges, ...startChanges],
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(conflictPlanState ? { conflictPlan: conflictPlanState.plan } : {}),
    ...(conflictPlanState?.candidates ? { conflictCandidates: conflictPlanState.candidates } : {}),
  };
  return {
    keepStart: opening.keepStart,
    keepRegex: rules.keepRegex,
    journalFree: standalone !== null || !!movedBookId,
    movedBookId,
    regexRuleKeys,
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
