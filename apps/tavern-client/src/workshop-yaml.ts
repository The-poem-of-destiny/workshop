import type { InstallProject } from "@workshop/contracts/install";
import { cloneValue } from "@workshop/domain";
import { hasTopLevelDestinedMetaKey, splitDestinedMetaFrontmatter } from "@workshop/domain/destined-meta";
import { Document, isMap, isNode, isScalar, parseDocument, visit } from "yaml";
import { projectWorldbook } from "./host-projection.js";
import type { Identity, Row } from "./install-model.js";

const INDEX_NAME = "[工坊]创意工坊项目注册表";
const LEGACY_INDEX_NAME = "[WS]创意工坊项目注册表";
const BLOCK = /<%#([\s\S]*?)-?%>/g;
export const LEGACY_META_START = /<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n/g;
export const LEGACY_META_END = /\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>/g;
export const LEGACY_META_BLOCK =
  /<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n((?:(?!%>)[\s\S])*?)\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>/g;

// A downloaded file cannot assert ownership of this installation. Only remove
// v1 delimiters at the edges of a single, closed EJS comment. Never span body text.
const legacyFields = new Set([
  "cw_project_id",
  "cw_project_version",
  "cw_entry_key",
  "cw_project_name_display",
  "cw_name_format_version",
  "cw_instance_id",
]);
const legacyStart = /^(\s*)poem-workshop-meta:v1-start(?=\s|$)/;
const legacyEnd = /(^|\s)poem-workshop-meta:v1-end(\s*)$/;
export function cleanIncomingLegacy(content: string) {
  if (!content.includes("poem-workshop-meta:")) return content;
  return content.replace(BLOCK, (block, raw: string) => {
    const rest = raw.replace(legacyStart, "$1").replace(legacyEnd, "$1$2");
    if (rest === raw) return block;
    if (!rest.trim()) return "";
    try {
      const value: unknown = JSON.parse(rest);
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value).every((key) => legacyFields.has(key))
      )
        return "";
    } catch {
      // Keep damaged payloads and unrelated notes inside their original comment.
    }
    const close = block.endsWith("-%>") ? "-%>" : "%>";
    return "<%#" + rest + close;
  });
}

type IndexProject = {
  fingerprint?: unknown;
  legacy_record?: string;
  self_contained?: boolean;
  start_slot?: string;
  regex_copy?: string;
  project_id: string;
  version_id: string;
  title: string | null;
  description: string | null;
  author: { id: string | null; name: string | null } | null;
  version_label: string | null;
};
function yamlErrorDetail(doc: Document): string {
  const detail = doc.errors[0]?.message.split(/\r?\n/, 1)[0]?.trim();
  return detail ? `（${detail}）` : "";
}
// BLOCK only matches closed comments. A truncated second identity must
// prevent the first one from authorizing deletion of the entire row.
function hasUnclosedEntry(content: string) {
  const start = content.lastIndexOf("<%#");
  if (start < 0 || content.indexOf("%>", start) !== -1) return false;
  const { yamlPart } = splitDestinedMetaFrontmatter(content.slice(start + 3));
  return /(?:^|[{,])[ \t]*["']?workshop_entry["']?[ \t]*:/m.test(yamlPart);
}

function documentFor(content: string, namespace: string) {
  if (!content.includes(namespace)) return null;
  if (namespace === "workshop_entry" && hasUnclosedEntry(content)) throw new Error("workshop_entry 身份块未闭合");
  let found: { start: number; end: number; doc: Document } | null = null;
  for (const match of content.matchAll(BLOCK)) {
    const raw = match[1]!;
    if (!raw.includes(namespace)) continue;
    const { yamlPart, markdownBody } = splitDestinedMetaFrontmatter(raw);
    if (markdownBody !== undefined && hasTopLevelDestinedMetaKey(yamlPart) && !yamlPart.includes(namespace)) {
      continue;
    }
    const doc = parseDocument(raw, { uniqueKeys: true });
    if (doc.errors.length > 0) {
      throw new Error(`${namespace} YAML 损坏或重复${yamlErrorDetail(doc)}`);
    }
    if (!isMap(doc.contents) || !doc.contents.items.some((pair) => isScalar(pair.key) && pair.key.value === namespace))
      continue;
    if (found) throw new Error(`${namespace} YAML 损坏或重复（存在多个 ${namespace} 块）`);
    found = { start: match.index!, end: match.index! + match[0].length, doc };
  }
  return found;
}
function encode(doc: Document) {
  if (doc.comment?.includes("%>") || doc.commentBefore?.includes("%>"))
    throw new Error("YAML 注释包含无法安全保留的 EJS 结束符");
  visit(doc, (_key, node) => {
    if (isNode(node) && (node.comment?.includes("%>") || node.commentBefore?.includes("%>")))
      throw new Error("YAML 注释包含无法安全保留的 EJS 结束符");
    if (isScalar(node) && typeof node.value === "string" && node.value.includes("%>")) node.type = "QUOTE_DOUBLE";
  });
  return `<%#\n${doc.toString().replace(/%>/g, "%\\u003e")}%>`;
}
function detachNamespace(doc: Document, namespace: string) {
  if (!isMap(doc.contents)) return;
  const pair = doc.contents.items.find((item) => isScalar(item.key) && item.key.value === namespace);
  if (!pair) return;
  // YAML may attach player comments to the key or to any child of its value.
  const comments: (string | null | undefined)[] = [doc.commentBefore];
  for (const part of [pair.key, pair.value]) {
    if (!isNode(part)) continue;
    visit(part, (_key, node) => {
      if (isNode(node)) comments.push(node.commentBefore, node.comment);
    });
  }
  doc.commentBefore = comments.filter(Boolean).join("\n") || null;
  doc.delete(namespace);
  doc.toJS(); // Reject dangling aliases to the removed namespace.
}
function setNamespace(content: string, namespace: string, value: unknown) {
  const existing = documentFor(content, namespace);
  const doc = existing?.doc ?? new Document({});
  if (existing && namespace === "workshop_index") detachNamespace(doc, "workshop_index");
  if (isMap(doc.contents)) doc.contents.flow = false;
  doc.set(namespace, doc.createNode(value));
  const block = encode(doc);
  let encoded: ReturnType<typeof documentFor> = null;
  try {
    encoded = documentFor(block, namespace);
  } catch {
    encoded = null;
  }
  if (!encoded || encoded.start !== 0 || encoded.end !== block.length) {
    throw new Error("工坊元数据写入校验失败，无法安全保存");
  }
  const prefix = existing ? content.slice(0, existing.start) : content ? `${content}\n` : "";
  const suffix = existing ? content.slice(existing.end) : "";
  const nextContent = `${prefix}${block}${suffix}`;
  let verified: ReturnType<typeof documentFor> = null;
  try {
    verified = documentFor(nextContent, namespace);
  } catch {
    verified = null;
  }
  if (!verified || verified.start !== prefix.length) {
    throw new Error("条目包含未闭合的 EJS 注释，无法安全写入元数据");
  }
  return nextContent;
}
export function entryIdentity(content: string): Identity | null {
  const block = documentFor(content, "workshop_entry");
  if (!block) return null;
  const raw = (block.doc.toJS() as Record<string, unknown>).workshop_entry;
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const missing: string[] = [];
  if (!value || value.version !== 1) missing.push("version");
  if (!value || typeof value.project_id !== "string" || !value.project_id) missing.push("project_id");
  if (!value || typeof value.entry_key !== "string" || !value.entry_key) missing.push("entry_key");
  if (!value || typeof value.version_id !== "string" || !value.version_id) missing.push("version_id");
  if (missing.length) throw new Error(`workshop_entry 身份字段不完整（缺少或无效：${missing.join("、")}）`);
  const valid = value!;
  return {
    projectId: valid.project_id as string,
    key: valid.entry_key as string,
    version: valid.version_id as string,
    ...(valid.start_slot === "cw:" + (valid.project_id as string) ? { startSlot: valid.start_slot as string } : {}),
    ...(typeof valid.regex_copy === "string" && /^[0-9a-f]{32}$/.test(valid.regex_copy)
      ? { regexCopy: valid.regex_copy }
      : {}),
  };
}
export function inspectEntryMetadataProjects(content: string): {
  projectIds: string[];
  hasMarker: boolean;
  hasUnparseable: boolean;
} {
  const projectIds = new Set<string>();
  let hasUnparseable = hasUnclosedEntry(content);
  let hasMarker = hasUnparseable;

  if (content.includes("poem-workshop-meta:v1-start") || content.includes("poem-workshop-meta:v1-end")) {
    hasMarker = true;
    const blocks = [...content.matchAll(LEGACY_META_BLOCK)];
    const startCount = [...content.matchAll(LEGACY_META_START)].length;
    const endCount = [...content.matchAll(LEGACY_META_END)].length;
    if (
      !blocks.length ||
      startCount !== blocks.length ||
      endCount !== blocks.length ||
      content.split("poem-workshop-meta:v1-start").length - 1 !== blocks.length ||
      content.split("poem-workshop-meta:v1-end").length - 1 !== blocks.length
    ) {
      hasUnparseable = true;
    }
    for (const block of blocks) {
      try {
        const parsed: unknown = JSON.parse(block[1]!);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const id = (parsed as Record<string, unknown>).cw_project_id;
          if (typeof id === "string" && id.trim()) projectIds.add(id);
          else hasUnparseable = true;
        } else {
          hasUnparseable = true;
        }
      } catch {
        hasUnparseable = true;
      }
    }
  }

  for (const match of content.matchAll(BLOCK)) {
    const raw = match[1]!;
    if (!raw.includes("workshop_entry")) continue;
    const doc = parseDocument(raw, { uniqueKeys: true });
    const hasRootEntry =
      isMap(doc.contents) &&
      doc.contents.items.some((pair) => isScalar(pair.key) && pair.key.value === "workshop_entry");
    if (!hasRootEntry) {
      if (doc.errors.length > 0) {
        hasMarker = true;
        hasUnparseable = true;
      }
      continue;
    }
    hasMarker = true;
    if (doc.errors.length > 0) {
      hasUnparseable = true;
      continue;
    }
    try {
      const value = (doc.toJS() as Record<string, unknown>).workshop_entry;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const id = (value as Record<string, unknown>).project_id;
        if (typeof id === "string" && id.trim()) projectIds.add(id);
        else hasUnparseable = true;
      } else {
        hasUnparseable = true;
      }
    } catch {
      hasUnparseable = true;
    }
  }

  return { projectIds: [...projectIds], hasMarker, hasUnparseable };
}

function stripLegacyMetaBlock(content: string): string {
  // Strip a single preceding newline only when the legacy block was appended after body text;
  // preserve any newline following a top-placed legacy block (matching legacy writeEntry semantics).
  return content
    .replace(
      /\r?\n<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n(?:(?!%>)[\s\S])*?\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>/g,
      "",
    )
    .replace(LEGACY_META_BLOCK, "");
}

export function stripCanonicalEntryContent(content: string): string {
  // Strip legacy v1 metadata blocks along with one adjacent separating newline.
  const text = stripLegacyMetaBlock(content);
  let block: ReturnType<typeof documentFor> = null;
  try {
    block = documentFor(text, "workshop_entry");
  } catch {
    return text;
  }
  if (!block) return text;
  const doc = block.doc;
  if (isMap(doc.contents)) {
    if (doc.contents.items.length === 1 && !doc.comment && !doc.commentBefore) {
      let before = text.slice(0, block.start);
      const after = text.slice(block.end);
      // Strip only the single separator newline inserted by setNamespace before workshop_entry.
      if (before.endsWith("\n")) before = before.replace(/\r?\n$/, "");
      return `${before}${after}`;
    }
    doc.delete("workshop_entry");
    try {
      const replacement = encode(doc);
      return `${text.slice(0, block.start)}${replacement}${text.slice(block.end)}`;
    } catch {
      return text;
    }
  }
  return text;
}

export function stripEntryIdentity(content: string, options?: { keepLegacy?: boolean }): string {
  const base = options?.keepLegacy ? content : content.replace(LEGACY_META_BLOCK, "");
  let block: ReturnType<typeof documentFor> = null;
  try {
    block = documentFor(base, "workshop_entry");
  } catch {
    return base;
  }
  if (!block) return base;
  const doc = block.doc;
  if (isMap(doc.contents) && doc.contents.items.length === 1) {
    return `${base.slice(0, block.start)}${base.slice(block.end)}`;
  }
  if (isMap(doc.contents)) {
    try {
      detachNamespace(doc, "workshop_entry");
      const replacement = !doc.contents.items.length && !doc.comment && !doc.commentBefore ? "" : encode(doc);
      return `${base.slice(0, block.start)}${replacement}${base.slice(block.end)}`;
    } catch {
      return base;
    }
  }
  return base;
}
export function writeEntry(row: Row, id: Identity): Row {
  const result = cloneValue(row);
  const cleanedContent = stripLegacyMetaBlock(String(result.content ?? ""));
  result.content = setNamespace(cleanedContent, "workshop_entry", {
    version: 1,
    project_id: id.projectId,
    entry_key: id.key,
    version_id: id.version,
    ...(id.startSlot ? { start_slot: id.startSlot } : {}),
    ...(id.regexCopy ? { regex_copy: id.regexCopy } : {}),
  });
  for (const field of [result.extra, result.extensions])
    if (field)
      for (const key of ["cw_project_id", "cw_project_version", "cw_entry_key", "cw_instance_id"]) delete field[key];
  if (result.extra && Object.keys(result.extra).length === 0) delete result.extra;
  if (result.extensions && Object.keys(result.extensions).length === 0) delete result.extensions;
  return result;
}
export function isIndex(row: Row) {
  const name =
    (typeof row.comment === "string" && row.comment.trim()) || (typeof row.name === "string" && row.name.trim()) || "";
  if (name !== INDEX_NAME && name !== LEGACY_INDEX_NAME) return false;
  try {
    return documentFor(String(row.content ?? ""), "workshop_index") !== null;
  } catch {
    // Damaged candidates still need diagnostics. Rebuilding checks ownership before removal.
    return true;
  }
}
export function readIndex(rows: Row[]): IndexProject[] {
  const indices = rows.filter(isIndex);
  if (indices.length > 1) throw new Error("世界书包含多份工坊安装记录");
  if (!indices.length) return [];
  const block = documentFor(String(indices[0]!.content ?? ""), "workshop_index");
  const index = (block?.doc.toJS() as Record<string, unknown> | undefined)?.workshop_index as
    | { version?: unknown; projects?: unknown }
    | undefined;
  if (!index || index.version !== 1 || !Array.isArray(index.projects)) throw new Error("工坊安装记录损坏");
  const ids = new Set<string>();
  for (const item of index.projects) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.project_id !== "string" ||
      !item.project_id ||
      typeof item.version_id !== "string" ||
      !item.version_id
    )
      throw new Error("工坊安装记录存在冲突（条目缺少有效的 project_id 或 version_id）");
    if (ids.has(item.project_id)) throw new Error(`工坊安装记录存在冲突（重复的 project_id：${item.project_id}）`);
    ids.add(item.project_id);
  }
  return index.projects as IndexProject[];
}
// Keep the existing append order, then use gaps if a host row already reached the safe limit.
export function worldbookUidAllocator(rows: Row[]) {
  const occupied = new Set<number>();
  let last = 0;
  for (const row of rows) {
    const uid = Number(row.uid);
    if (!Number.isSafeInteger(uid) || uid < 0) continue;
    occupied.add(uid);
    last = Math.max(last, uid);
  }
  return () => {
    do {
      last = last === Number.MAX_SAFE_INTEGER ? 1 : last + 1;
    } while (occupied.has(last));
    occupied.add(last);
    return last;
  };
}

export function updateIndex(rows: Row[], remove: string | null, project: IndexProject | null): Row[] {
  const projects = readIndex(rows).filter(
    (item) => item.project_id !== remove && item.project_id !== project?.project_id,
  );
  if (project) projects.push(project);
  const old = rows.find(isIndex);
  if (!old && !project) return rows;
  const row: Row = old
    ? cloneValue(old)
    : projectWorldbook({ uid: worldbookUidAllocator(rows)(), name: INDEX_NAME, enabled: false, content: "" });
  row.name = INDEX_NAME;
  if ("comment" in row) row.comment = INDEX_NAME;
  row.content = setNamespace(String(row.content ?? ""), "workshop_index", { version: 1, projects });
  return old ? rows.map((item) => (item === old ? row : item)) : [...rows, row];
}
export function indexProject(id: string, version: string, project?: InstallProject | null): IndexProject {
  return {
    project_id: id,
    version_id: version,
    title: project?.title ?? null,
    description: project?.description ?? null,
    author: project?.author ?? null,
    version_label: project?.versionLabel ?? null,
  };
}

function harvestIndexMetadata(rows: Row[]): Map<string, IndexProject> {
  const harvested = new Map<string, IndexProject>();
  for (const row of rows) {
    if (!isIndex(row)) continue;
    try {
      const items = readIndex([row]);
      for (const item of items) {
        const key = `${item.project_id}\0${item.version_id}`;
        const existing = harvested.get(key);
        if (!existing || (!existing.title && item.title)) {
          harvested.set(key, item);
        }
      }
    } catch {
      // Ignore unparseable index rows while harvesting metadata from valid duplicates.
    }
  }
  return harvested;
}

function withoutIndex(row: Row): Row[] {
  if (!isIndex(row)) return [row];
  const content = String(row.content ?? "").replace(BLOCK, (block, raw: string) => {
    if (!raw.includes("workshop_index")) return block;
    const doc = parseDocument(raw);
    if (!isMap(doc.contents) || !doc.has("workshop_index")) return block;
    if (doc.errors.length) {
      // The parser may have swallowed other fields into a malformed value.
      if (/^workshop_index:[^\r\n#:]*$/.test(raw.trim())) return "";
      throw new Error("工坊安装记录损坏，无法安全保留其他内容，请先备份并手动核对");
    }
    detachNamespace(doc, "workshop_index");
    if (!doc.contents.items.length && !doc.comment && !doc.commentBefore) return "";
    return encode(doc);
  });
  const remainder = { ...row, content };
  if (isIndex(remainder)) throw new Error("无法安全识别工坊安装记录，请先备份并手动核对");
  // Discard only an empty row with the standard settings of a generated index.
  const defaults = projectWorldbook({ uid: row.uid, name: row.name, enabled: false, content: "" });
  const customized = Object.entries(remainder).some(
    ([key, value]) => JSON.stringify(value) !== JSON.stringify(defaults[key]),
  );
  return customized ? [remainder] : [];
}

export function rebuildBookIndexRows(rows: Row[]): Row[] {
  const harvested = harvestIndexMetadata(rows);
  let next = rows.flatMap(withoutIndex);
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
    const preserved = harvested.get(`${projectId}\0${versionId}`);
    next = updateIndex(next, projectId, preserved ?? indexProject(projectId, versionId));
  }
  return next;
}

export function updateIndexAutoHeal(rows: Row[], remove: string | null, project: IndexProject | null): Row[] {
  try {
    return updateIndex(rows, remove, project);
  } catch {
    const rebuilt = rebuildBookIndexRows(rows);
    return updateIndex(rebuilt, remove, project);
  }
}
