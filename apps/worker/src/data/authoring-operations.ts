import {
  type AuthorTokenEstimateContract,
  type CreateCollection,
  type PatchCollection,
  projectEntryIndexDocumentSchema,
  projectTaxonomySchema,
} from "@workshop/contracts";
import { inspectProjectMetadata, invalidTokenPeakField, TOKEN_PEAK_BOUND_ERROR } from "@workshop/domain";
import { logEvent } from "../observability.js";
import {
  createProject,
  getLatestProjectSubmission,
  getProjectSummary,
  softDeleteProject,
  updateArchive,
  updateVisibility,
} from "../storage/authoring.js";
import { deleteProjectEntry } from "../storage/authoring-assets.js";
import {
  getAuthoringProject,
  parseAuthorTokenEstimate,
  parseIncludedTypes,
  parseRequirements,
  parseTags,
  parseVariableUsage,
} from "../storage/authoring-model.js";
import { submitVersion, withdrawSubmission } from "../storage/authoring-submissions.js";
import {
  countRecentMetadataMutations,
  createVersion,
  getSubmissionBaselineForVersion,
  listVersionsChangeEvidenceRows,
  patchProject,
  WorldbookMetadataSyncError,
} from "../storage/authoring-versions.js";
import {
  createAuthorCollection,
  listAuthorCollectionIdsByProjects,
  listAuthorCollections,
  patchAuthorCollection,
  setProjectCollections,
  softDeleteAuthorCollection,
} from "../storage/collections.js";
import { loadBaselineReviewMeta } from "../storage/content-reviews.js";
import { deleteGalleryImage, getAuthorGallery } from "../storage/project-gallery.js";
import { parseStoredJson, type StoredJsonContext } from "../storage/stored-json.js";
import { requireAuthorWriteSession, requirePolicySession } from "./auth-guard.js";
import {
  replicatePublicCover,
  replicatePublicGallery,
  withdrawPublicCover,
  withdrawPublicGallery,
} from "./public-images.js";
import type { DataEnv } from "./storage-guard.js";

function rejectNewInvalidTokenEstimate(
  value: AuthorTokenEstimateContract,
  stored: string | null = null,
  storedContext?: StoredJsonContext,
) {
  const previous =
    stored === null
      ? null
      : parseAuthorTokenEstimate(
          stored,
          storedContext ?? { table: "project_versions", column: "author_token_estimate", rowId: "unknown" },
        );
  const field = invalidTokenPeakField(value, previous);
  return field
    ? {
        kind: "invalid_metadata" as const,
        findings: [{ field, severity: "block" as const, message: TOKEN_PEAK_BOUND_ERROR }],
      }
    : null;
}

export async function authorCreateProject(
  env: DataEnv,
  authorization: string | undefined,
  input: Parameters<typeof createProject>[2],
  key?: string,
) {
  const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const rejected = input.authorTokenEstimate && rejectNewInvalidTokenEstimate(input.authorTokenEstimate);
  if (rejected) return rejected;
  const data = await createProject(env.DB, auth.session, input, key);
  return data ? { kind: "ok" as const, data } : { kind: "intent_conflict" as const };
}

export async function authorGetDraft(env: DataEnv, authorization: string | undefined, id: string) {
  const auth = await requirePolicySession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, id, auth.session);
  if (!project) return { kind: "not_found" as const };
  const summary = await getProjectSummary(env.DB, project.id);
  if (!summary) return { kind: "not_found" as const };
  const [latestSubmission, collectionMap, baselineMeta] = await Promise.all([
    getLatestProjectSubmission(env.DB, project.id),
    listAuthorCollectionIdsByProjects(env.DB, [project.id]),
    project.published_version_id && project.visibility === "public"
      ? loadBaselineReviewMeta(env.DB, project.id, project.published_version_id)
      : Promise.resolve(null),
  ]);
  const publishedBaseline = baselineMeta
    ? {
        versionId: baselineMeta.versionId,
        title: baselineMeta.title,
        projectType: baselineMeta.projectType,
        variableUsage: parseVariableUsage(baselineMeta.variableUsage, {
          table: "project_versions",
          column: "variable_usage",
          rowId: baselineMeta.versionId,
          versionId: baselineMeta.versionId,
        }),
        contentHashes: baselineMeta.assetHashes,
      }
    : null;
  const workingRowId = project.working_version_id ?? project.id;
  return {
    kind: "ok" as const,
    data: {
      project: summary,
      rowVersion: project.row_version,
      workingVersionId: project.working_version_id,
      latestSubmission: latestSubmission ?? null,
      requirements: parseRequirements(project.requirements, {
        table: "project_versions",
        column: "requirements",
        rowId: workingRowId,
        versionId: project.working_version_id,
      }),
      variableUsage: parseVariableUsage(project.variable_usage, {
        table: "project_versions",
        column: "variable_usage",
        rowId: workingRowId,
        versionId: project.working_version_id,
      }),
      collectionIds: collectionMap.get(project.id) ?? [],
      publishedBaseline,
    },
  };
}

export async function authorDeleteEntry(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  versionId: string,
  kind: "worldbook" | "regex" | "start",
  entryKey: string,
  expectedVersion: number,
) {
  const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  return {
    kind: "ok" as const,
    data: await deleteProjectEntry(env.DB, env.R2, auth.session, projectId, versionId, kind, entryKey, expectedVersion),
  };
}

export async function authorGetGallery(env: DataEnv, authorization: string | undefined, projectId: string) {
  const auth = await requirePolicySession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  return { kind: "ok" as const, data: await getAuthorGallery(env.DB, projectId, auth.session) };
}

export async function authorDeleteGallery(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  slot: number,
  expectedVersion: number | null,
) {
  const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, projectId, auth.session);
  if (!project) return { kind: "not_found" as const };
  if (project.archived_at !== null) return { kind: "archived" as const };
  if (expectedVersion === null) return { kind: "version_conflict" as const, actual: project.row_version };
  const result = await deleteGalleryImage(env.DB, auth.session, project.id, slot, expectedVersion, () =>
    withdrawPublicGallery(env, project.id, slot, expectedVersion),
  );
  if (result.kind === "conflict") {
    const latest = await getAuthoringProject(env.DB, project.id, auth.session);
    return { kind: "version_conflict" as const, actual: latest?.row_version ?? project.row_version };
  }
  return { kind: "ok" as const, data: result };
}

export async function refreshPublicProjectImages(env: DataEnv, projectId: string): Promise<void> {
  const results = await Promise.allSettled([
    replicatePublicCover(env, projectId),
    replicatePublicGallery(env, projectId),
  ]);
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      logEvent("warn", "public_image_replication_failed", {
        projectId,
        assetKind: index === 0 ? "cover" : "gallery",
        error: result.reason,
      });
    }
  });
}

function isPublicImageWithdrawalPending(error: unknown): boolean {
  return error instanceof Error && /public_(cover|gallery)_withdrawal_pending/.test(error.message);
}

export async function authorDeleteUnsubmittedDraft(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  workingVersionId: string,
  expectedVersion: number,
) {
  // Like whole-project deletion, cleanup is still allowed after leaving the author guild.
  const auth = await requirePolicySession(env, authorization);
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, projectId, auth.session);
  if (!project || project.author_id !== auth.session.userId) return { kind: "not_found" as const };
  if (project.row_version !== expectedVersion)
    return { kind: "version_conflict" as const, actual: project.row_version };
  // Never withdraw a public image for this shortcut. The atomic storage
  // predicate also refuses any project that has a public replica.
  if (
    await softDeleteProject(env.DB, auth.session, projectId, expectedVersion, { unsubmittedDraftId: workingVersionId })
  )
    return { kind: "ok" as const };
  const latest = await getAuthoringProject(env.DB, projectId, auth.session);
  if (!latest || latest.author_id !== auth.session.userId) return { kind: "not_found" as const };
  if (latest.row_version !== expectedVersion) return { kind: "version_conflict" as const, actual: latest.row_version };
  return { kind: "not_unsubmitted_draft" as const };
}

export async function authorDeleteProject(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  expectedVersion: number | null,
) {
  const auth = await requirePolicySession(env, authorization, { allowBanned: true });
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, projectId, auth.session, { allowReviewer: !auth.session.banned });
  if (!project) {
    if (auth.session.banned) {
      const exists = await env.DB.prepare("SELECT author_id FROM projects WHERE id = ? AND deleted_at IS NULL")
        .bind(projectId)
        .first<{ author_id: string }>();
      if (exists && exists.author_id !== auth.session.userId) return { kind: "banned" as const };
    }
    return { kind: "not_found" as const };
  }
  if (auth.session.banned && project.author_id !== auth.session.userId) return { kind: "banned" as const };
  if (expectedVersion === null || expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  if (
    !(await withdrawPublicCover(env, project.id)) ||
    !(await withdrawPublicGallery(env, project.id, undefined, expectedVersion))
  )
    return { kind: "withdrawal_pending" as const };
  try {
    if (
      !(await softDeleteProject(env.DB, auth.session, project.id, expectedVersion, {
        onlyAuthor: auth.session.banned,
      }))
    ) {
      await refreshPublicProjectImages(env, project.id);
      return { kind: "version_conflict" as const, actual: project.row_version };
    }
  } catch (error) {
    if (isPublicImageWithdrawalPending(error)) return { kind: "withdrawal_pending" as const };
    throw error;
  }
  return { kind: "ok" as const };
}

export async function authorUpdateVisibility(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  expectedVersion: number | null,
  input: Parameters<typeof updateVisibility>[4],
) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, projectId, auth.session, { allowReviewer: true });
  if (!project) return { kind: "not_found" as const };
  if (expectedVersion === null || expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  if (input.visibility !== "public") {
    if (
      !(await withdrawPublicCover(env, project.id)) ||
      !(await withdrawPublicGallery(env, project.id, undefined, expectedVersion))
    )
      return { kind: "withdrawal_pending" as const };
  }
  let rowVersion: Awaited<ReturnType<typeof updateVisibility>>;
  try {
    rowVersion = await updateVisibility(env.DB, auth.session, project.id, expectedVersion, input);
  } catch (error) {
    if (isPublicImageWithdrawalPending(error)) return { kind: "withdrawal_pending" as const };
    throw error;
  }
  if (!rowVersion) {
    if (input.visibility !== "public") await refreshPublicProjectImages(env, project.id);
    return { kind: "version_conflict" as const, actual: project.row_version };
  }
  if (input.visibility === "public") await refreshPublicProjectImages(env, project.id);
  return { kind: "ok" as const, rowVersion };
}

export async function authorUpdateArchive(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  expectedVersion: number | null,
  input: Parameters<typeof updateArchive>[4],
) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, projectId, auth.session, { allowReviewer: true });
  if (!project) return { kind: "not_found" as const };
  if (expectedVersion === null || expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  const result = await updateArchive(env.DB, auth.session, project.id, expectedVersion, input);
  if (result.kind === "not_published") return { kind: "not_published" as const };
  if (result.kind === "submission_pending") return { kind: "submission_pending" as const };
  if (result.kind !== "ok") return { kind: "version_conflict" as const, actual: project.row_version };
  return { kind: "ok" as const, rowVersion: result.rowVersion, archivedAt: result.archivedAt };
}

function mergeMetadataInput(
  project: Awaited<ReturnType<typeof getAuthoringProject>> & {},
  input: Parameters<typeof patchProject>[4],
) {
  const versionRowId = project.working_version_id ?? project.id;
  return {
    title: input.title ?? project.title,
    summary: input.summary !== undefined ? input.summary : project.summary,
    changelog: input.changelog !== undefined ? input.changelog : project.changelog,
    description: input.description !== undefined ? input.description : project.description,
    requirements:
      input.requirements !== undefined
        ? input.requirements
        : parseRequirements(project.requirements, {
            table: "project_versions",
            column: "requirements",
            rowId: versionRowId,
            versionId: project.working_version_id,
          }),
    variableUsage:
      input.variableUsage !== undefined
        ? input.variableUsage
        : parseVariableUsage(project.variable_usage, {
            table: "project_versions",
            column: "variable_usage",
            rowId: versionRowId,
            versionId: project.working_version_id,
          }),
    versionLabel: input.versionLabel !== undefined ? input.versionLabel : project.version_label,
    tags: input.tags ?? parseTags(project.search_tags),
    coverPositionX: input.coverPositionX ?? project.cover_position_x,
    coverPositionY: input.coverPositionY ?? project.cover_position_y,
    coverZoom: input.coverZoom ?? project.cover_zoom,
  };
}

async function authorEditMetadata(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  expectedVersion: number | null,
  input: Parameters<typeof patchProject>[4],
  revision: boolean,
) {
  const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const { session } = auth;
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (!project) return { kind: "not_found" as const };
  if (expectedVersion === null || expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  if (!revision && project.working_version_frozen) return { kind: "frozen" as const };
  if (project.archived_at !== null) return { kind: "archived" as const };
  if (project.published_version_id !== null && project.visibility !== "public") return { kind: "hidden" as const };
  const versionRowId = project.working_version_id ?? project.id;
  const taxonomy = projectTaxonomySchema.safeParse({
    projectType: input.projectType ?? project.project_type,
    includedTypes:
      input.includedTypes ??
      parseIncludedTypes(project.included_types, {
        table: "project_versions",
        column: "included_types",
        rowId: versionRowId,
        versionId: project.working_version_id,
      }),
  });
  if (!taxonomy.success) {
    return {
      kind: "invalid_metadata" as const,
      findings: taxonomy.error.issues.map((issue) => ({
        field: issue.path.join("."),
        severity: "block" as const,
        message: issue.message,
      })),
    };
  }
  const rejected =
    input.authorTokenEstimate &&
    rejectNewInvalidTokenEstimate(input.authorTokenEstimate, project.author_token_estimate, {
      table: "project_versions",
      column: "author_token_estimate",
      rowId: versionRowId,
      versionId: project.working_version_id,
    });
  if (rejected) return rejected;
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  if ((await countRecentMetadataMutations(env.DB, project.id, session.userId, cutoff)) >= 20) {
    return { kind: "rate_limited" as const };
  }
  const metadata = inspectProjectMetadata(mergeMetadataInput(project, input));
  if (metadata.gate === "block") return { kind: "invalid_metadata" as const, findings: metadata.findings };
  try {
    const result = revision
      ? await createVersion(env.DB, session, project.id, expectedVersion, input, env.R2)
      : await patchProject(env.DB, session, project.id, expectedVersion, input, env.R2);
    if (!result) return { kind: "cas_conflict" as const, actual: project.row_version };
    return { kind: "ok" as const, data: result };
  } catch (error) {
    if (error instanceof WorldbookMetadataSyncError) {
      const titleChanged = input.title !== undefined && input.title !== project.title;
      const typeChanged = input.projectType !== undefined && input.projectType !== project.project_type;
      const field = titleChanged
        ? "title"
        : typeChanged
          ? "projectType"
          : input.title !== undefined
            ? "title"
            : "projectType";
      return {
        kind: "invalid_metadata" as const,
        findings: [{ field, severity: "block" as const, message: error.message }],
      };
    }
    throw error;
  }
}

export function authorPatchProject(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  expectedVersion: number | null,
  input: Parameters<typeof patchProject>[4],
) {
  return authorEditMetadata(env, authorization, projectId, expectedVersion, input, false);
}

export function authorCreateVersion(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  expectedVersion: number | null,
  input: Parameters<typeof patchProject>[4],
) {
  return authorEditMetadata(env, authorization, projectId, expectedVersion, input, true);
}

export async function authorSubmit(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  versionId: string,
  expectedVersion: number,
  input: Parameters<typeof submitVersion>[6],
  prevalidated: Parameters<typeof submitVersion>[7],
) {
  const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const { session } = auth;
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (!project) return { kind: "not_found" as const, message: "Project not found" };
  if (expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  if (project.working_version_id !== versionId)
    return { kind: "not_found" as const, message: "Working revision not found" };
  if (project.archived_at !== null)
    return { kind: "conflict" as const, message: "作品已归档，提交新版本前请先取消归档" };
  if (project.published_version_id !== null && project.visibility !== "public")
    return { kind: "conflict" as const, message: "作品已设为私有，提交新版本前请先公开展示" };
  if (project.working_version_frozen)
    return { kind: "conflict" as const, message: "Revision is already submitted; create a new revision" };
  const result = await submitVersion(
    env.DB,
    session,
    project.id,
    versionId,
    expectedVersion,
    project.published_version_id,
    input,
    prevalidated,
    env.R2,
  );
  if (!result.ok) {
    if (result.code === "conflict") {
      const latest = await getAuthoringProject(env.DB, project.id, session);
      if (latest && latest.row_version !== expectedVersion)
        return { kind: "version_conflict" as const, actual: latest.row_version };
    }
    return { kind: "error" as const, code: result.code, message: result.message };
  }
  return { kind: "ok" as const, data: result };
}

export async function authorWithdraw(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  submissionId: string,
  expectedVersion: number,
) {
  const auth = await requirePolicySession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const { session } = auth;
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (!project) return { kind: "not_found" as const };
  if (expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  const result = await withdrawSubmission(env.DB, session, project.id, submissionId, expectedVersion);
  return { kind: "ok" as const, data: result };
}

export async function authorPrepareSubmission(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  versionId: string,
  expectedVersion: number,
) {
  const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const project = await getAuthoringProject(env.DB, projectId, auth.session);
  if (!project) return { kind: "not_found" as const, message: "Project not found" };
  if (expectedVersion !== project.row_version)
    return { kind: "version_conflict" as const, actual: project.row_version };
  if (project.working_version_id !== versionId)
    return { kind: "not_found" as const, message: "Working revision not found" };
  if (project.archived_at !== null)
    return { kind: "conflict" as const, message: "作品已归档，提交新版本前请先取消归档" };
  if (project.published_version_id !== null && project.visibility !== "public")
    return { kind: "conflict" as const, message: "作品已设为私有，提交新版本前请先公开展示" };
  if (project.working_version_frozen)
    return { kind: "conflict" as const, message: "Revision is already submitted; create a new revision" };
  return { kind: "ok" as const };
}

export async function authorChangeEvidence(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  versionId: string,
) {
  const auth = await requirePolicySession(env, authorization, { allowSubmissionToken: true });
  if (auth.kind !== "ok") return auth;
  const { session } = auth;
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (
    !project ||
    project.author_id !== session.userId ||
    (project.working_version_id !== versionId && project.published_version_id !== versionId)
  )
    return { kind: "not_found" as const };
  const baselineVersionId = await getSubmissionBaselineForVersion(env.DB, projectId, versionId);
  if (!baselineVersionId || baselineVersionId === versionId) return { kind: "not_found" as const };
  const rows = await listVersionsChangeEvidenceRows(env.DB, projectId, [versionId, baselineVersionId]);
  const evidence = rows.map((row) => ({
    versionId: row.id,
    manifestHash: row.manifest_hash,
    index: row.entry_index
      ? parseStoredJson(row.entry_index, projectEntryIndexDocumentSchema, {
          table: "project_versions",
          column: "entry_index",
          rowId: row.id,
          versionId: row.id,
        })
      : null,
  }));
  const current = evidence.find((row) => row.versionId === versionId);
  const previous = evidence.find((row) => row.versionId === baselineVersionId);
  if (!current?.manifestHash || !previous?.manifestHash || !current.index || !previous.index)
    return { kind: "not_found" as const };
  return { kind: "ok" as const, data: { current, previous } };
}

export async function authorListCollections(env: DataEnv, authorization: string | undefined) {
  const auth = await requirePolicySession(env, authorization, { allowRenew: false });
  if (auth.kind !== "ok") return auth;
  return { kind: "ok" as const, data: { items: await listAuthorCollections(env.DB, auth.session.userId) } };
}

export async function authorCreateCollection(env: DataEnv, authorization: string | undefined, input: CreateCollection) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  return createAuthorCollection(env.DB, auth.session, input);
}

export async function authorPatchCollection(
  env: DataEnv,
  authorization: string | undefined,
  collectionId: string,
  input: PatchCollection,
) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  return patchAuthorCollection(env.DB, auth.session, collectionId, input);
}

export async function authorDeleteCollection(env: DataEnv, authorization: string | undefined, collectionId: string) {
  const auth = await requirePolicySession(env, authorization, { allowBanned: true });
  if (auth.kind !== "ok") return auth;
  return softDeleteAuthorCollection(env.DB, auth.session, collectionId, { onlyAuthor: auth.session.banned });
}

export async function authorSetProjectCollections(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  collectionIds: string[],
  expectedCollectionIds?: string[],
) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  return setProjectCollections(env.DB, auth.session, projectId, collectionIds, expectedCollectionIds);
}
