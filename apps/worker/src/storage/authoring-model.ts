import {
  type AuthorTokenEstimateContract,
  authorTokenEstimateSchema,
  includedTypesSchema,
  type PatchProject,
  type ProjectType,
  projectTaxonomySchema,
  type Requirements,
  requirementsSchema,
  type Session,
  storedAuthorTokenEstimateSchema,
  storedRequirementsSchema,
  storedVariableUsageSchema,
  storedWorldbookTokenEstimateSchema,
  type VariableUsageContract,
  variableUsageSchema,
  type WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { parseStoredJson, type StoredJsonContext } from "./stored-json.js";

export interface ProjectAccessRow {
  id: string;
  author_id: string;
  title: string;
  summary: string | null;
  changelog: string | null;
  description: string | null;
  project_type: ProjectType;
  included_types: string;
  search_tags: string;
  visibility: "public" | "private";
  archived_at: string | null;
  working_version_id: string | null;
  published_version_id: string | null;
  working_version_frozen: number;
  row_version: number;
  version_label: string | null;
  requirements: string | null;
  variable_usage: string | null;
  author_token_estimate: string | null;
  cover_position_x: number;
  cover_position_y: number;
  cover_zoom: number;
}

export interface WorkingVersionRow extends ProjectAccessRow {
  version_no: number;
  version_title: string;
  version_summary: string | null;
  version_changelog: string | null;
  version_description: string | null;
  version_project_type: ProjectType;
  version_included_types: string;
  version_tags: string;
  version_schema_version: string | null;
  version_discord_thread_url: string | null;
  version_version_label: string | null;
  version_requirements: string | null;
  version_variable_usage: string | null;
  version_author_token_estimate: string | null;
  version_cover_position_x: number;
  version_cover_position_y: number;
  version_cover_zoom: number;
  version_worldbook_count: number | null;
  version_regex_count: number | null;
  version_start_count: number | null;
}

export interface VersionResult {
  rowVersion: number;
  versionId: string;
}

export function parseTags(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

export function parseGallery(value: string): Array<{ slot: number; url: string }> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is { slot: number; url: string } =>
        typeof item === "object" &&
        item !== null &&
        "slot" in item &&
        typeof item.slot === "number" &&
        "url" in item &&
        typeof item.url === "string",
    );
  } catch {
    return [];
  }
}

export function parseIncludedTypes(value: string, context: StoredJsonContext): ProjectType[] {
  return parseStoredJson(value, includedTypesSchema, context);
}

export async function getAuthoringProject(
  db: D1Database,
  projectId: string,
  session: Session,
  options?: { allowReviewer?: boolean },
): Promise<ProjectAccessRow | null> {
  const roleClause = options?.allowReviewer
    ? "(p.author_id = ? OR ? IN ('owner', 'reviewer'))"
    : "(p.author_id = ? OR ? = 'owner')";
  return db
    .prepare(`
    SELECT p.id, p.author_id, r.title, r.summary, r.changelog, r.description, r.project_type, r.included_types,
      r.tags AS search_tags, p.visibility, p.archived_at, p.working_version_id, p.published_version_id, p.row_version,
      r.version_label, r.requirements, r.variable_usage, r.author_token_estimate, r.cover_position_x, r.cover_position_y, r.cover_zoom,
      (COALESCE(p.published_version_id = p.working_version_id, 0)
        OR EXISTS (SELECT 1 FROM submissions s WHERE s.version_id = p.working_version_id)) AS working_version_frozen
    FROM projects p JOIN project_versions r ON r.id = p.working_version_id
    WHERE p.id = ? AND p.deleted_at IS NULL AND ${roleClause}
  `)
    .bind(projectId, session.userId, session.role)
    .first<ProjectAccessRow>();
}

export async function getWorkingVersion(
  db: D1Database,
  projectId: string,
  session: Session,
): Promise<WorkingVersionRow | null> {
  return db
    .prepare(`
    SELECT p.id, p.author_id, r.title, r.summary, r.changelog, r.description, r.project_type, r.included_types,
      r.tags AS search_tags, p.visibility, p.archived_at, p.working_version_id, p.published_version_id, p.row_version,
      r.version_label, r.requirements, r.variable_usage, r.author_token_estimate, r.cover_position_x, r.cover_position_y, r.cover_zoom,
      r.version_no, r.title AS version_title, r.summary AS version_summary, r.changelog AS version_changelog, r.description AS version_description,
      r.project_type AS version_project_type,
      r.included_types AS version_included_types, r.tags AS version_tags,
      r.schema_version AS version_schema_version, r.discord_thread_url AS version_discord_thread_url,
      r.version_label AS version_version_label, r.requirements AS version_requirements,
      r.variable_usage AS version_variable_usage,
      r.author_token_estimate AS version_author_token_estimate,
      r.cover_position_x AS version_cover_position_x, r.cover_position_y AS version_cover_position_y,
      r.cover_zoom AS version_cover_zoom,
      r.worldbook_count AS version_worldbook_count, r.regex_count AS version_regex_count,
      r.start_count AS version_start_count,
      (COALESCE(p.published_version_id = p.working_version_id, 0)
        OR EXISTS (SELECT 1 FROM submissions s WHERE s.version_id = p.working_version_id)) AS working_version_frozen
    FROM projects p JOIN project_versions r ON r.id = p.working_version_id
    WHERE p.id = ? AND p.deleted_at IS NULL AND (p.author_id = ? OR ? = 'owner')
  `)
    .bind(projectId, session.userId, session.role)
    .first<WorkingVersionRow>();
}

export interface VersionValues {
  title: string;
  summary: string | null;
  changelog: string | null;
  description: string | null;
  projectType: ProjectType;
  includedTypes: ProjectType[];
  schemaVersion: string | null;
  versionLabel: string | null;
  requirements: string | null;
  variableUsage: string | null;
  authorTokenEstimate: string | null;
  coverPositionX: number;
  coverPositionY: number;
  coverZoom: number;
  discordThreadUrl: string | null;
  tags: string[];
}

export function versionValues(current: WorkingVersionRow, patch: PatchProject): VersionValues {
  const versionRowId = current.working_version_id ?? current.id;
  const taxonomy = projectTaxonomySchema.parse({
    projectType: patch.projectType ?? current.version_project_type,
    includedTypes:
      patch.includedTypes ??
      parseIncludedTypes(current.version_included_types, {
        table: "project_versions",
        column: "included_types",
        rowId: versionRowId,
        versionId: current.working_version_id,
      }),
  });
  return {
    title: patch.title ?? current.version_title,
    summary: patch.summary !== undefined ? patch.summary : current.version_summary,
    changelog: patch.changelog !== undefined ? patch.changelog : current.version_changelog,
    description: patch.description !== undefined ? patch.description : current.version_description,
    ...taxonomy,
    schemaVersion: patch.schemaVersion !== undefined ? patch.schemaVersion : current.version_schema_version,
    versionLabel: patch.versionLabel !== undefined ? patch.versionLabel : current.version_version_label,
    requirements:
      patch.requirements !== undefined
        ? patch.requirements === null
          ? null
          : JSON.stringify(requirementsSchema.parse(patch.requirements))
        : current.version_requirements,
    variableUsage:
      patch.variableUsage !== undefined
        ? patch.variableUsage === null
          ? null
          : JSON.stringify(variableUsageSchema.parse(patch.variableUsage))
        : current.version_variable_usage,
    authorTokenEstimate:
      patch.authorTokenEstimate !== undefined
        ? patch.authorTokenEstimate === null
          ? null
          : JSON.stringify(authorTokenEstimateSchema.parse(patch.authorTokenEstimate))
        : current.version_author_token_estimate,
    coverPositionX: patch.coverPositionX ?? current.version_cover_position_x,
    coverPositionY: patch.coverPositionY ?? current.version_cover_position_y,
    coverZoom: patch.coverZoom ?? current.version_cover_zoom,
    discordThreadUrl:
      patch.discordThreadUrl !== undefined ? patch.discordThreadUrl : current.version_discord_thread_url,
    tags: patch.tags !== undefined ? patch.tags : parseTags(current.version_tags),
  };
}

export function parseRequirements(value: string | null, context: StoredJsonContext): Requirements | null {
  return value === null ? null : parseStoredJson(value, storedRequirementsSchema, context);
}

export function parseVariableUsage(value: string | null, context: StoredJsonContext): VariableUsageContract | null {
  return value === null ? null : parseStoredJson(value, storedVariableUsageSchema, context);
}

export function parseTokenEstimate(
  value: string | null,
  context: StoredJsonContext,
): WorldbookTokenEstimateContract | null {
  return value === null ? null : parseStoredJson(value, storedWorldbookTokenEstimateSchema, context);
}

export function summarizeAuthorTokenEstimate(
  value: AuthorTokenEstimateContract | null | undefined,
): AuthorTokenEstimateContract | null {
  if (!value || (!value.constant && !value.peak)) return null;
  return {
    schemaVersion: 1,
    ...(value.constant ? { constant: value.constant } : {}),
    ...(value.peak ? { peak: value.peak } : {}),
  };
}

export function parseAuthorTokenEstimate(
  value: string | null,
  context: StoredJsonContext,
): AuthorTokenEstimateContract | null {
  return value === null ? null : parseStoredJson(value, storedAuthorTokenEstimateSchema, context);
}

export function parseAuthorTokenEstimateForSummary(
  value: string | null,
  context: StoredJsonContext,
): AuthorTokenEstimateContract | null {
  return value === null ? null : parseStoredJson(value, storedAuthorTokenEstimateSchema, context, { fallback: null });
}
