import {
  type ProjectEntryIndex,
  type ProjectPreview,
  type ProjectPreviewKind,
  projectEntryIndexDocumentSchema,
} from "@workshop/contracts";
import { extractProjectEntries } from "@workshop/domain";
import { stripWorkshopEntryMetadata } from "@workshop/domain/workshop-entry-metadata";
import type { ProjectPreviewTarget } from "../data/contracts.js";
import { parseStoredJson } from "./stored-json.js";

function entryName(entry: Record<string, unknown>, fallback: string): string {
  for (const value of [entry.name, entry.comment, entry.scriptName]) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return fallback;
}

function stringItems(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sourceRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type PreviewEntryBehavior = NonNullable<ProjectPreview["entries"][number]["behavior"]>;

const START_PREVIEW_ITEM_KINDS = new Set(["opening", "equipment", "item", "asset", "skill", "partner"]);

function startPreviewBehavior(entry: Record<string, unknown>): Extract<PreviewEntryBehavior, { kind: "start" }> {
  const rawKind = entry.itemKind;
  const itemKind =
    typeof rawKind === "string" && START_PREVIEW_ITEM_KINDS.has(rawKind)
      ? (rawKind as Extract<PreviewEntryBehavior, { kind: "start" }>["itemKind"])
      : "opening";
  return {
    kind: "start",
    packName: typeof entry.packName === "string" && entry.packName.trim() ? entry.packName : "[工坊]",
    itemKind,
    category: typeof entry.category === "string" ? entry.category : null,
    rarity: typeof entry.rarity === "string" ? entry.rarity : null,
    bindingSummary: typeof entry.bindingSummary === "string" ? entry.bindingSummary : null,
  };
}

function regexPreviewBehavior(entry: Record<string, unknown>): Extract<PreviewEntryBehavior, { kind: "regex" }> {
  const disabled =
    entry.disabled === true || entry.disable === true
      ? true
      : entry.disabled === false || entry.disable === false
        ? false
        : null;
  return {
    kind: "regex",
    scriptName: typeof entry.scriptName === "string" ? entry.scriptName : null,
    findRegex: typeof entry.findRegex === "string" ? entry.findRegex : null,
    disabled,
    replacementLength: typeof entry.replaceString === "string" ? Array.from(entry.replaceString).length : null,
  };
}

function previewBehavior(entry: Record<string, unknown>, kind: ProjectPreviewKind): PreviewEntryBehavior {
  if (kind === "start") return startPreviewBehavior(entry);
  if (kind === "regex") return regexPreviewBehavior(entry);
  const position = sourceRecord(entry.position);
  const strategy = sourceRecord(entry.strategy);
  const secondary = sourceRecord(strategy?.keys_secondary);
  const logic = secondary?.logic ?? entry.selectiveLogic;
  const role = position?.role ?? entry.role;
  const rawPosition = position?.type ?? entry.positionType ?? entry.position_type ?? entry.position;
  return {
    kind,
    keys: stringItems(strategy?.keys ?? (Array.isArray(entry.key) ? entry.key : entry.keys)),
    secondaryKeys: stringItems(
      secondary?.keys ?? (Array.isArray(entry.keysecondary) ? entry.keysecondary : entry.key_secondary),
    ),
    strategy:
      typeof strategy?.type === "string"
        ? strategy.type
        : typeof entry.strategy === "string"
          ? entry.strategy
          : entry.vectorized === true
            ? "vectorized"
            : null,
    constant: typeof entry.constant === "boolean" ? entry.constant : null,
    selective: typeof entry.selective === "boolean" ? entry.selective : null,
    selectiveLogic: typeof logic === "string" ? logic : finiteNumber(logic),
    role: typeof role === "string" ? role : finiteNumber(role),
    outletName: typeof entry.outletName === "string" ? entry.outletName : null,
    position: typeof rawPosition === "string" ? rawPosition : finiteNumber(rawPosition),
    order: finiteNumber(position?.order ?? entry.order),
    depth: finiteNumber(position?.depth ?? entry.depth),
    enabled:
      typeof entry.enabled === "boolean" ? entry.enabled : typeof entry.disable === "boolean" ? !entry.disable : null,
  };
}

export async function getProjectEntryIndex(db: D1Database, projectId: string): Promise<ProjectEntryIndex | null> {
  const target = await db
    .prepare(`
    SELECT p.published_version_id, r.entry_index
    FROM projects p JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
    WHERE p.id = ? AND p.deleted_at IS NULL
      AND p.visibility = 'public' AND r.entry_index IS NOT NULL
  `)
    .bind(projectId)
    .first<{ published_version_id: string; entry_index: string }>();
  if (!target) return null;

  const index = parseStoredJson(target.entry_index, projectEntryIndexDocumentSchema, {
    table: "project_versions",
    column: "entry_index",
    rowId: target.published_version_id,
    versionId: target.published_version_id,
  });
  return {
    versionId: target.published_version_id,
    entries: index.entries.map(({ kind, entryKey, name, contentLength }) => ({
      kind,
      entryKey,
      name,
      contentLength,
    })),
  };
}

export async function resolveProjectPreviewTarget(
  db: D1Database,
  projectId: string,
  kind: ProjectPreviewKind,
): Promise<ProjectPreviewTarget | null> {
  const target = await db
    .prepare(`
      SELECT p.published_version_id AS version_id, a.r2_key, a.sha256,
        CASE WHEN ? = 'regex' THEN r.regex_count WHEN ? = 'start' THEN r.start_count ELSE r.worldbook_count END AS entry_count
      FROM projects p
      JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
      LEFT JOIN assets a ON a.version_id = r.id AND a.kind = ?
      WHERE p.id = ? AND p.deleted_at IS NULL AND p.visibility = 'public'
        AND p.published_version_id IS NOT NULL AND r.entry_index IS NOT NULL
    `)
    .bind(kind, kind, kind, projectId)
    .first<{ version_id: string; r2_key: string | null; sha256: string | null; entry_count: number }>();
  if (!target || Boolean(target.r2_key) !== Boolean(target.sha256)) return null;
  if (!target.r2_key && target.entry_count !== 0) return null;
  return {
    projectId,
    versionId: target.version_id,
    kind,
    r2Key: target.r2_key,
    sha256: target.sha256,
    entryCount: target.entry_count,
  };
}

export async function loadProjectPreview(r2: R2Bucket, target: ProjectPreviewTarget): Promise<ProjectPreview | null> {
  const { kind, versionId } = target;
  if (!target.r2Key) return target.entryCount === 0 ? { versionId, kind, entries: [] } : null;
  const object = await r2.get(target.r2Key);
  if (!object) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(await object.text());
  } catch {
    return null;
  }
  const entries = extractProjectEntries(raw, kind).map((ref) => {
    const rawContent =
      kind === "regex"
        ? typeof ref.entry.replaceString === "string"
          ? ref.entry.replaceString
          : ""
        : typeof ref.entry.content === "string"
          ? ref.entry.content
          : "";
    return {
      key: ref.entryKey,
      name: entryName(ref.entry, ref.entryKey),
      behavior: previewBehavior(ref.entry, kind),
      content: kind === "worldbook" ? stripWorkshopEntryMetadata(rawContent) : rawContent,
    };
  });
  return { versionId, kind, entries };
}
