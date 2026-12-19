import type { InstallIntent, InstallPreview } from "@workshop/contracts/install";
import { normalizeStartContentPack, type StartContentPack } from "@workshop/domain/start-pack";
import { formatWorldbookEntryName } from "@workshop/domain/worldbook-format";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import { capture, discover, hasCharacterRegexFailure, hasCharacterStartFailure } from "./install-discovery.js";
import {
  copy,
  type Discovery,
  differences,
  type Group,
  type InstallHost,
  identity,
  isRow,
  MANIFEST,
  type Plan,
  type Row,
  type Snapshot,
  stable,
  startDifferences,
} from "./install-model.js";
import { entryKey, regexEntries, worldbookEntries } from "./lib.js";
import {
  indexProject,
  isIndex,
  LEGACY_META_BLOCK,
  readIndex,
  updateIndex,
  updateIndexAutoHeal,
  writeEntry,
} from "./workshop-yaml.js";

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

function incomingWorldbook(intent: InstallIntent, stamp: (key: string) => Row, compatibilityMode: boolean) {
  const book: Row[] = worldbookEntries(intent.files!.worldbook ? JSON.parse(intent.files!.worldbook) : null).map(
    (row, index) => {
      if (!isRow(row)) throw new Error("世界书条目字段格式错误");
      const item = copy(row);
      delete item.uid;
      const formatContext = {
        projectType: intent.project?.projectType,
        projectTitle: intent.project?.title,
      };
      const formattedName = compatibilityMode
        ? formatCompatibilityWorldbookEntryName(item, formatContext)
        : formatWorldbookEntryName(item, formatContext);
      item.name = formattedName;
      if ("comment" in item) item.comment = formattedName;
      if (typeof item.content === "string" && item.content.includes("poem-workshop-meta:")) {
        identity(item);
        item.content = item.content.replace(LEGACY_META_BLOCK, "");
      }
      const metadata = stamp(entryKey(item, index));
      return writeEntry(item, {
        projectId: String(metadata.cw_project_id),
        version: String(metadata.cw_project_version),
        key: String(metadata.cw_entry_key),
      });
    },
  );
  if (intent.files!.worldbook && !book.length) throw new Error("世界书没有有效条目");
  return book;
}

function incomingRegex(host: InstallHost, intent: InstallIntent) {
  const regex: Row[] = regexEntries(intent.files!.regex ? JSON.parse(intent.files!.regex) : null).map((row, index) => ({
    id: host.uuid(),
    script_name: String(row.scriptName ?? row.script_name ?? index),
    enabled: row.disabled !== true && row.disable !== true && row.enabled !== false,
    find_regex: String(row.findRegex ?? row.find_regex ?? ""),
    replace_string: String(row.replaceString ?? row.replace_string ?? ""),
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
  return regex;
}

function incomingStart(intent: InstallIntent, compatibilityMode: boolean): StartContentPack | null {
  if (!intent.files?.start) return null;
  if (compatibilityMode) {
    throw new Error("当前角色卡兼容版本不支持开局设定包，请升级至 v4.4 及以上版本角色卡后安装");
  }
  const raw: unknown = JSON.parse(intent.files.start);
  const normalized = normalizeStartContentPack(raw, intent.project!.id);
  if (normalized.openings.length + normalized.contents.length === 0) {
    throw new Error("开局设定包没有有效条目");
  }
  return normalized;
}

function incoming(
  host: InstallHost,
  intent: InstallIntent,
  old: Group | null | undefined,
  instanceId: string,
  compatibilityMode: boolean,
) {
  const project = intent.project;
  let book: Row[] = [];
  let regex: Row[] = [];
  let start: StartContentPack | null = null;
  const stamp = (key: string) => ({
    cw_instance_id: instanceId,
    cw_project_id: project!.id,
    cw_project_version: project!.version,
    cw_entry_key: key,
  });
  if (intent.action === "migrate") {
    book = copy(old!.book).map((row) => writeEntry(row, identity(row)!));
    regex = copy(old!.regex);
    start = copy(old!.start ?? null);
  }
  if (["install", "update"].includes(intent.action)) {
    book = incomingWorldbook(intent, stamp, compatibilityMode);
    regex = incomingRegex(host, intent);
    start = incomingStart(intent, compatibilityMode);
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
  if (intent.createWorldbook && intent.targetWorldbook && snapshot.names.includes(intent.targetWorldbook))
    throw new Error("新建世界书名称已存在，请选择现有世界书");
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

function shouldCleanLegacyRegexManifest(old: Group | null | undefined, intent: InstallIntent): boolean {
  return Boolean(old?.regex.length && (intent.action === "uninstall" || intent.action === "update"));
}

function cleanLegacyRegexManifestRows(
  rows: Row[],
  character: string | null,
  projectId: string | undefined,
): { rows: Row[]; changed: boolean } {
  if (!character || !projectId) return { rows, changed: false };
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
    const remaining = manifest.projects.filter((record) => !(isRow(record) && record.projectId === projectId));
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
  const projectId = intent.project?.id ?? old?.instance.projectId;
  if (!projectId) return [];
  const books: string[] = [];
  for (const [name, rows] of snapshot.books) {
    if (cleanLegacyRegexManifestRows(rows, snapshot.character, projectId).changed) {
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
    if (intent.action === "uninstall") {
      try {
        next = updateIndex(next, name === source ? projectId : null, null);
      } catch {
        // Uninstalling a valid mod must not be blocked by an unrelated damaged index entry.
      }
    } else {
      next = updateIndexAutoHeal(next, name === source ? projectId : null, adding ? details : null);
    }
  }
  if (projectId && shouldCleanLegacyRegexManifest(old, intent)) {
    next = cleanLegacyRegexManifestRows(next, snapshot.character, projectId).rows;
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
  const synthetic = /^(?:legacy|unrecorded):([^:]+):(book|regex):(.+)$/.exec(instanceId);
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

export async function preparePlan(
  host: InstallHost,
  intent: InstallIntent,
  extraWorldbooks: readonly string[] = [],
  options: InstallPlanOptions = {},
): Promise<Plan> {
  const compatibilityMode = Boolean(options.compatibilityMode);
  const scopeWorldbooks = scopeWorldbooksForIntent(host, intent, extraWorldbooks);
  const snapshot = await capture(host, scopeWorldbooks);
  const found = discover(snapshot);
  const old = intent.instanceId ? found.groups.get(intent.instanceId) : null;
  const project = validateIntent(intent, snapshot, old);
  const instanceId = old?.instance.instanceId ?? host.uuid();
  const target = resolveTarget(intent, snapshot, old);
  validateTarget(intent, snapshot, found, old, target);
  let { book, regex, start } = incoming(host, intent, old, instanceId, compatibilityMode);
  const bookKeys = book.map((row) => identity(row)?.key);
  if (bookKeys.some((key) => !key)) throw new Error("世界书条目缺少有效身份");
  if (new Set(bookKeys).size !== book.length) throw new Error("世界书条目身份重复");
  if (
    intent.action === "migrate" &&
    (!old!.book.length || !target.worldbook || target.worldbook === old!.instance.location.worldbook)
  )
    throw new Error("请选择不同的迁移目标");
  if (
    target.worldbook &&
    found.scan.instances.some(
      (i) =>
        i.instanceId !== instanceId &&
        i.projectId === (project?.id ?? old?.instance.projectId) &&
        i.location.worldbook === target.worldbook &&
        !(
          intent.action === "install" &&
          i.entryCount === 0 &&
          i.regexCount === 0 &&
          i.startCount === 0 &&
          !i.location.character
        ),
    )
  )
    throw new Error("目标世界书已安装过此作品");
  if (
    start &&
    found.scan.instances.some(
      (i) =>
        i.instanceId !== instanceId && i.projectId === (project?.id ?? old?.instance.projectId) && i.startCount > 0,
    )
  )
    throw new Error("当前角色卡已安装此作品的开局设定，请直接更新");
  if (book.length && target.worldbook) {
    const targetRows = snapshot.books.get(target.worldbook) ?? [];
    const maxUid = Math.max(
      0,
      ...targetRows.map((row) => Number(row.uid)).filter((value) => Number.isSafeInteger(value) && value >= 0),
    );
    if (!Number.isSafeInteger(maxUid + book.length)) throw new Error("目标世界书条目编号已耗尽");
    book = book.map((row, index) => ({ ...row, uid: maxUid + index + 1 }));
  }
  const baseline = snapshot.records[instanceId]?.baseline;
  const playerChanges =
    baseline && old
      ? [
          ...differences("worldbook", baseline.book, old.book),
          ...differences("regex", baseline.regex, old.regex),
          ...startDifferences(baseline.start ?? null, old.start),
        ]
      : old
        ? [
            ...differences("worldbook", [], old.book),
            ...differences("regex", [], old.regex),
            ...startDifferences(null, old.start),
          ]
        : [];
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
  const warnings: string[] = [];
  if (intent.action !== "migrate" && (old?.regex.length || regex.length) && snapshot.regexRewriteWarning) {
    warnings.push(snapshot.regexRewriteWarning);
  }
  const result: InstallPreview = {
    previewId: host.uuid(),
    instanceId,
    action: intent.action,
    instance: old?.instance ?? null,
    target,
    playerChanges,
    changes: [
      ...differences("worldbook", old?.book ?? [], book),
      ...registryChanges,
      ...differences("regex", old?.regex ?? [], regex),
      ...startDifferences(old?.start ?? null, start),
    ],
    ...(warnings.length > 0 ? { warnings } : {}),
  };
  return { snapshot, scopeWorldbooks, old, book, regex, start, intent: copy(intent), result };
}
