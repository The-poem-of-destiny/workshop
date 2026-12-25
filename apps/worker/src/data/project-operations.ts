import type { ProjectPreviewKind } from "@workshop/contracts";
import { acquisitionResponseSchema, regexKeysSchema, storedRequirementsSchema } from "@workshop/contracts";
import { deleteAdminRecommendation, updateAdminRecommendation } from "../storage/admin-recommendations.js";
import {
  parseAuthorTokenEstimate,
  parseIncludedTypes,
  parseTags,
  summarizeAuthorTokenEstimate,
} from "../storage/authoring-model.js";
import { getProjectEntryIndex, resolveProjectPreviewTarget } from "../storage/content-index.js";
import {
  getClientChannel,
  getReleaseAssets,
  recordAcquisition,
  releaseDownloads,
  verifyClientBuildToken,
} from "../storage/distribution.js";
import { recordProjectChange } from "../storage/project-change-signals.js";
import {
  getPublishedProject,
  getPublishedVariablePreview,
  isValidProjectListCursor,
  listPublishedProjects,
} from "../storage/projects.js";
import { getSessionByToken } from "../storage/sessions.js";
import { parseStoredJson } from "../storage/stored-json.js";
import type { DataEnv } from "./storage-guard";

export async function projectList(env: DataEnv, query: Parameters<typeof listPublishedProjects>[1]) {
  if (!(await isValidProjectListCursor(query))) return { ok: false as const, error: "invalid_cursor" as const };
  return { ok: true as const, data: await listPublishedProjects(env.DB, query, env.PUBLIC_ASSETS_BASE_URL) };
}
export function projectDetail(env: DataEnv, projectId: string) {
  return getPublishedProject(env.DB, projectId, env.PUBLIC_ASSETS_BASE_URL);
}
export function projectEntries(env: DataEnv, projectId: string) {
  return getProjectEntryIndex(env.DB, projectId);
}

export async function projectRecommendation(
  env: DataEnv,
  token: string,
  projectId: string,
  input: { projectVersionId: string; comment?: string; durationDays?: 14 | 30 },
  remove: boolean,
) {
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  if (!session) return { kind: "unauthorized" as const };
  if (session.banned) return { kind: "banned" as const };
  if (!session.policyAccepted) return { kind: "policy_required" as const };
  return remove
    ? deleteAdminRecommendation(env.DB, projectId, session.userId, input.projectVersionId)
    : updateAdminRecommendation(env.DB, projectId, session.userId, session.role, input);
}

export async function projectChangeSignal(
  env: DataEnv,
  token: string,
  input: Parameters<typeof recordProjectChange>[2],
) {
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  if (!session) return { kind: "unauthorized" as const };
  if (session.banned) return { kind: "banned" as const };
  if (!session.policyAccepted) return { kind: "policy_required" as const };
  return recordProjectChange(env.DB, session.userId, input);
}

export async function projectPreviewTarget(
  env: DataEnv,
  token: string,
  projectId: string,
  kind: ProjectPreviewKind | "variables" | null,
) {
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  if (!session) return { ok: false as const, error: "unauthorized" as const };
  if (session.banned) return { ok: false as const, error: "account_banned" as const };
  if (!session.policyAccepted) return { ok: false as const, error: "forbidden" as const };
  if (!kind) return { ok: false as const, error: "invalid_kind" as const };
  if (kind === "variables") {
    const variables = await getPublishedVariablePreview(env.DB, projectId);
    return variables ? { ok: true as const, variables } : { ok: false as const, error: "not_found" as const };
  }
  const target = await resolveProjectPreviewTarget(env.DB, projectId, kind);
  return target ? { ok: true as const, target } : { ok: false as const, error: "not_found" as const };
}

export async function projectAcquisition(
  env: DataEnv,
  token: string,
  projectId: string,
  clientVersion: string | undefined,
  clientChannel: string | undefined,
  clientBuildToken: string | undefined,
  acquisitionId: string,
  selectedVersionId?: string,
) {
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  if (!session) return { ok: false as const, error: "unauthorized" as const };
  if (session.banned) return { ok: false as const, error: "account_banned" as const };
  if (!session.policyAccepted) return { ok: false as const, error: "forbidden" as const };
  if (
    !clientVersion ||
    (clientChannel !== "stable" && clientChannel !== "staging" && clientChannel !== "compatibility")
  ) {
    return {
      ok: false as const,
      error: "upgrade_required" as const,
      message: "Client version and channel are required",
      details: { required: null, received: clientVersion ?? null },
    };
  }
  const current = await getClientChannel(env.DB, clientChannel);
  if (!current || current.version !== clientVersion) {
    return {
      ok: false as const,
      error: "upgrade_required" as const,
      message: "Client version does not match the current channel",
      details: {
        required: current?.version ?? null,
        received: clientVersion,
        publishedAt: current?.publishedAt ?? null,
      },
    };
  }
  if (!(await verifyClientBuildToken(current.buildTokenHash, clientBuildToken))) {
    return {
      ok: false as const,
      error: "upgrade_required" as const,
      message: "Client build cannot be verified for the current channel",
      details: {
        required: current.version,
        received: clientVersion,
        publishedAt: current.publishedAt ?? null,
      },
    };
  }
  const release = await getReleaseAssets(env.DB, projectId, null, session);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(acquisitionId))
    return { ok: false as const, error: "bad_request" as const };
  if (!release) {
    const recorded = await recordAcquisition(env.DB, session, projectId, null, acquisitionId);
    return { ok: false as const, error: recorded === "conflict" ? ("conflict" as const) : ("not_found" as const) };
  }
  if (selectedVersionId !== undefined && selectedVersionId !== release.versionId) {
    return { ok: false as const, error: "conflict" as const };
  }
  const project = await env.DB.prepare(`
    SELECT p.id, r.title, r.project_type, r.included_types,
           COALESCE(p.published_updated_at, p.published_at, r.created_at) AS updated_at, r.tags,
           r.author_token_estimate, r.requirements, r.regex_count, r.regex_keys
    FROM projects p JOIN project_versions r ON r.project_id = p.id
    WHERE p.id = ? AND r.id = ?
  `)
    .bind(projectId, release.versionId)
    .first<{
      id: string;
      title: string;
      project_type: string;
      included_types: string;
      updated_at: string;
      tags: string;
      author_token_estimate: string | null;
      requirements: string | null;
      regex_count: number;
      regex_keys: string | null;
    }>();
  if (!project) return { ok: false as const, error: "not_found" as const };
  let regexKeys: string[] | undefined;
  if (project.regex_keys !== null) {
    const keys = parseStoredJson(project.regex_keys, regexKeysSchema, {
      table: "project_versions",
      column: "regex_keys",
      rowId: release.versionId,
      versionId: release.versionId,
    });
    if (keys.length !== project.regex_count || !release.files.some((f) => f.kind === "regex")) {
      return { ok: false as const, error: "conflict" as const };
    }
    regexKeys = keys;
  }
  const recorded = await recordAcquisition(env.DB, session, projectId, release.versionId, acquisitionId);
  if (recorded !== "ok") return { ok: false as const, error: recorded };
  const parsedRequirements =
    project.requirements === null
      ? null
      : parseStoredJson(
          project.requirements,
          storedRequirementsSchema,
          {
            table: "project_versions",
            column: "requirements",
            rowId: release.versionId,
            versionId: release.versionId,
          },
          { fallback: null },
        );
  const conflicts = parsedRequirements?.conflicts.length ? parsedRequirements.conflicts : undefined;
  return {
    ok: true as const,
    data: acquisitionResponseSchema.parse({
      project: {
        id: project.id,
        title: project.title,
        projectType: project.project_type,
        includedTypes: parseIncludedTypes(project.included_types, {
          table: "project_versions",
          column: "included_types",
          rowId: release.versionId,
          versionId: release.versionId,
        }),
        version: release.versionId,
        manifestHash: release.manifestHash,
        updatedAt: project.updated_at,
        tags: parseTags(project.tags),
        authorTokenEstimate: summarizeAuthorTokenEstimate(
          parseAuthorTokenEstimate(project.author_token_estimate, {
            table: "project_versions",
            column: "author_token_estimate",
            rowId: release.versionId,
            versionId: release.versionId,
          }),
        ),
        ...(conflicts ? { conflicts } : {}),
      },
      release: {
        versionId: release.versionId,
        manifestHash: release.manifestHash,
        ...(regexKeys && { regexKeys }),
        files: release.files.map(({ kind, sha256, bytes, mime }) => ({ kind, sha256, bytes, mime })),
      },
      downloads: releaseDownloads(projectId, release.versionId, release.files),
    }),
  };
}
