import type { InstallProject } from "@workshop/contracts/install";
import { type Document, isMap, isNode, isScalar, parseDocument, visit } from "yaml";
import { projectWorldbook } from "./host-projection.js";
import type { Identity, Row } from "./install-model.js";

const INDEX_NAME = "[工坊]创意工坊项目注册表";
const LEGACY_INDEX_NAME = "[WS]创意工坊项目注册表";
const BLOCK = /<%#([\s\S]*?)%>/g;
export const LEGACY_META_START = /<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n/g;
export const LEGACY_META_END = /\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>/g;
export const LEGACY_META_BLOCK =
  /<%#[ \t]*poem-workshop-meta:v1-start[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*poem-workshop-meta:v1-end[ \t]*%>/g;

type IndexProject = {
  project_id: string;
  version_id: string;
  title: string | null;
  description: string | null;
  author: { id: string | null; name: string | null } | null;
  version_label: string | null;
};
function documentFor(content: string, namespace: string) {
  let found: { start: number; end: number; doc: Document } | null = null;
  for (const match of content.matchAll(BLOCK)) {
    const raw = match[1]!;
    const doc = parseDocument(raw, { uniqueKeys: true });
    if (doc.errors.length > 0 && raw.includes(namespace)) {
      throw new Error(`${namespace} YAML 损坏或重复`);
    }
    if (!isMap(doc.contents) || !doc.contents.items.some((pair) => isScalar(pair.key) && pair.key.value === namespace))
      continue;
    if (doc.errors.length || found) throw new Error(`${namespace} YAML 损坏或重复`);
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
function setNamespace(content: string, namespace: string, value: unknown) {
  const existing = documentFor(content, namespace);
  const doc = existing?.doc ?? parseDocument("{}");
  doc.set(namespace, doc.createNode(value));
  const block = encode(doc);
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
  const value = (block.doc.toJS() as Record<string, unknown>).workshop_entry as Record<string, unknown> | undefined;
  if (
    !value ||
    value.version !== 1 ||
    typeof value.project_id !== "string" ||
    !value.project_id ||
    typeof value.entry_key !== "string" ||
    !value.entry_key ||
    typeof value.version_id !== "string" ||
    !value.version_id
  )
    throw new Error("workshop_entry 身份字段不完整");
  return { projectId: value.project_id, key: value.entry_key, version: value.version_id };
}
export function stripEntryIdentity(content: string): string {
  const withoutLegacy = content.replace(LEGACY_META_BLOCK, "");
  let block: ReturnType<typeof documentFor> = null;
  try {
    block = documentFor(withoutLegacy, "workshop_entry");
  } catch {
    return withoutLegacy;
  }
  if (!block) return withoutLegacy;
  const doc = block.doc;
  if (isMap(doc.contents) && doc.contents.items.length === 1) {
    return `${withoutLegacy.slice(0, block.start)}${withoutLegacy.slice(block.end)}`;
  }
  return withoutLegacy;
}
export function writeEntry(row: Row, id: Identity): Row {
  const result = structuredClone(row);
  result.content = setNamespace(String(result.content ?? "").replace(LEGACY_META_BLOCK, ""), "workshop_entry", {
    version: 1,
    project_id: id.projectId,
    entry_key: id.key,
    version_id: id.version,
  });
  for (const field of [result.extra, result.extensions])
    if (field)
      for (const key of ["cw_project_id", "cw_project_version", "cw_entry_key", "cw_instance_id"]) delete field[key];
  return result;
}
export function isIndex(row: Row) {
  const name = String(row.name ?? row.comment ?? "");
  return name === INDEX_NAME || name === LEGACY_INDEX_NAME;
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
      !item.version_id ||
      ids.has(item.project_id)
    )
      throw new Error("工坊安装记录存在冲突");
    ids.add(item.project_id);
  }
  return index.projects as IndexProject[];
}
export function updateIndex(rows: Row[], remove: string | null, project: IndexProject | null): Row[] {
  const projects = readIndex(rows).filter(
    (item) => item.project_id !== remove && item.project_id !== project?.project_id,
  );
  if (project) projects.push(project);
  const old = rows.find(isIndex);
  if (!old && !project) return rows;
  const maxUid = Math.max(
    0,
    ...rows.map((row) => (typeof row.uid === "number" && Number.isSafeInteger(row.uid) && row.uid >= 0 ? row.uid : 0)),
  );
  if (!old && !Number.isSafeInteger(maxUid + 1)) throw new Error("目标世界书条目编号已耗尽");
  const uid = maxUid + 1;
  const row: Row = old
    ? structuredClone(old)
    : projectWorldbook({ uid, name: INDEX_NAME, enabled: false, content: "" });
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

export function rebuildBookIndexRows(rows: Row[]): Row[] {
  const harvested = harvestIndexMetadata(rows);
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
