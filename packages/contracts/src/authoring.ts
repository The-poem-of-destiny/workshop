import {
  COLLECTION_LIMITS,
  MAX_CHANGELOG_LENGTH,
  parseDiscordThreadUrl,
  SUBMISSION_TOKEN_DEFAULT_DAYS,
  SUBMISSION_TOKEN_MAX_DAYS,
  SUBMISSION_TOKEN_MIN_DAYS,
  SUBMISSION_TOKEN_PREFIX,
} from "@workshop/domain";
import { z } from "zod";
import {
  authorTokenEstimateSchema,
  includedTypesSchema,
  projectSummarySchema,
  projectTagsSchema,
  projectTaxonomySchema,
  projectTitleInputSchema,
  projectTypeSchema,
  requirementsSchema,
  storedAuthorTokenEstimateSchema,
  storedRequirementsSchema,
  storedVariableUsageSchema,
  storedWorldbookTokenEstimateSchema,
  variableUsageSchema,
} from "./catalog.js";
import { visibilitySchema } from "./common.js";

// ---------------------------------------------------------------------------
// Project authoring & submissions
// ---------------------------------------------------------------------------

const discordThreadUrlSchema = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .superRefine((value, ctx) => {
    if (!value) return;
    const parsed = parseDiscordThreadUrl(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: `Discord 线程地址无效：${parsed.reason}` });
    }
  });

const optionalText = z.string().max(100_000).nullable().optional();
const optionalSummary = z
  .string()
  .trim()
  .max(200)
  .refine((value) => Array.from(value).length <= 50, "卡片简介不能超过 50 个字符")
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional();
const optionalChangelog = z
  .string()
  .trim()
  .max(MAX_CHANGELOG_LENGTH * 2, `更新日志不能超过 ${MAX_CHANGELOG_LENGTH} 个字符`)
  .refine(
    (value) => Array.from(value).length <= MAX_CHANGELOG_LENGTH,
    `更新日志不能超过 ${MAX_CHANGELOG_LENGTH} 个字符`,
  )
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional();

const projectMetadataFields = z
  .object({
    title: projectTitleInputSchema,
    summary: optionalSummary,
    changelog: optionalChangelog,
    description: optionalText,
    projectType: projectTypeSchema,
    includedTypes: includedTypesSchema.default([]),
    schemaVersion: z.string().trim().max(32).nullable().optional(),
    versionLabel: z.string().trim().max(80).nullable().optional(),
    requirements: requirementsSchema.nullable().optional(),
    variableUsage: variableUsageSchema.nullable().optional(),
    authorTokenEstimate: authorTokenEstimateSchema.nullable().optional(),
    coverPositionX: z.number().min(0).max(100).optional(),
    coverPositionY: z.number().min(0).max(100).optional(),
    coverZoom: z.number().min(1).max(3).optional(),
    discordThreadUrl: discordThreadUrlSchema,
    tags: projectTagsSchema.default([]),
  })
  .strict();

export const coverCropSchema = projectMetadataFields
  .pick({ coverPositionX: true, coverPositionY: true, coverZoom: true })
  .required();
export type CoverCrop = z.infer<typeof coverCropSchema>;

export const createProjectSchema = projectMetadataFields.superRefine((value, ctx) => {
  const taxonomy = projectTaxonomySchema.safeParse(value);
  if (!taxonomy.success) for (const issue of taxonomy.error.issues) ctx.addIssue({ ...issue });
});
export type CreateProject = z.infer<typeof createProjectSchema>;

export const patchProjectSchema = projectMetadataFields
  .partial()
  .extend({
    includedTypes: includedTypesSchema.optional(),
    tags: projectTagsSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.projectType && value.includedTypes?.includes(value.projectType)) {
      ctx.addIssue({ code: "custom", path: ["includedTypes"], message: "包含分类不能与主分类相同" });
    }
  });
export type PatchProject = z.infer<typeof patchProjectSchema>;

export const visibilityUpdateSchema = z.object({ visibility: visibilitySchema });
export type VisibilityUpdate = z.infer<typeof visibilityUpdateSchema>;

export const archiveUpdateSchema = z.object({ archived: z.boolean() });
export type ArchiveUpdate = z.infer<typeof archiveUpdateSchema>;

export const uploadKindSchema = z.enum(["worldbook", "regex", "start", "cover"]);

export const submitProjectSchema = z.object({
  gate: z.enum(["pass", "warn", "block", "missing"]).optional(),
  checkerVersion: z.string().min(1).max(200).optional(),
  warningCount: z.number().int().min(0).max(10_000).default(0),
  acknowledged: z.boolean().optional(),
});
export type SubmitProject = z.infer<typeof submitProjectSchema>;

export const authoringProjectResponseSchema = z.object({
  project: projectSummarySchema,
  rowVersion: z.number().int().positive(),
  workingVersionId: z.string(),
});

export const authoringVersionResponseSchema = z.object({
  rowVersion: z.number().int().positive(),
  versionId: z.string(),
});

export const deleteProjectEntryResponseSchema = authoringVersionResponseSchema.extend({
  entryCount: z.number().int().nonnegative(),
  authorTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
});
export type DeleteProjectEntryResponse = z.infer<typeof deleteProjectEntryResponseSchema>;

export const uploadResponseSchema = z.object({
  kind: uploadKindSchema,
  sha256: z.string().length(64),
  bytes: z.number().int().nonnegative(),
  mime: z.string(),
  r2Key: z.string(),
  coverCrop: coverCropSchema.optional(),
  rowVersion: z.number().int().positive(),
  authorTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
  unmatchedTokenEntries: z.number().int().positive().optional(),
});
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

export const submitResponseSchema = z.object({
  submissionId: z.string(),
  status: z.enum(["pending", "checking"]),
  checkStatus: z.enum(["queued", "needs_human"]),
  rowVersion: z.number().int().positive(),
});
export type SubmitResponse = z.infer<typeof submitResponseSchema>;

export const authorSubmissionSchema = z.object({
  id: z.string(),
  versionId: z.string(),
  status: z.enum(["pending", "checking", "approved", "rejected", "superseded"]),
  gate: z.string().nullable(),
  checkerVersion: z.string().nullable(),
  submittedAt: z.string(),
  resolvedAt: z.string().nullable(),
  withdrawnAt: z.string().nullable().default(null),
  decision: z.enum(["approve", "reject"]).nullable(),
  reason: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  checkStatus: z.enum(["queued", "running", "done", "needs_human", "failed"]),
  checkError: z.string().nullable(),
  checkedAt: z.string().nullable(),
});
export type AuthorSubmission = z.infer<typeof authorSubmissionSchema>;

export const publishedBaselineSchema = z.object({
  versionId: z.string(),
  title: z.string(),
  projectType: projectTypeSchema,
  variableUsage: storedVariableUsageSchema.nullable(),
  contentHashes: z.object({
    worldbook: z.string().nullable(),
    regex: z.string().nullable(),
    start: z.string().nullable(),
  }),
});
export type PublishedBaseline = z.infer<typeof publishedBaselineSchema>;

export const authorProjectSchema = z.object({
  project: projectSummarySchema,
  rowVersion: z.number().int().positive(),
  workingVersionId: z.string().nullable(),
  canDeleteUnsubmittedDraft: z.boolean().optional(),
  latestSubmission: authorSubmissionSchema.nullable(),
  requirements: storedRequirementsSchema.nullable().optional(),
  variableUsage: storedVariableUsageSchema.nullable().optional(),
  tokenEstimate: storedWorldbookTokenEstimateSchema.nullable().optional(),
  authorTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
  collectionIds: z.array(z.string()).default([]),
  publishedBaseline: publishedBaselineSchema.nullable().optional(),
  remoteCheckerEnabled: z.boolean().optional(),
});
export type AuthorProject = z.infer<typeof authorProjectSchema>;

export const authorProjectListResponseSchema = z.object({
  items: z.array(authorProjectSchema),
});
export type AuthorProjectListResponse = z.infer<typeof authorProjectListResponseSchema>;

export const authorSubmissionListResponseSchema = z.object({
  items: z.array(authorSubmissionSchema),
});
export type AuthorSubmissionListResponse = z.infer<typeof authorSubmissionListResponseSchema>;

// ---------------------------------------------------------------------------
// Author collections
// ---------------------------------------------------------------------------

export const authorCollectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  projectIds: z.array(z.string()),
  publicProjectCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AuthorCollection = z.infer<typeof authorCollectionSchema>;

export const authorCollectionListResponseSchema = z.object({
  items: z.array(authorCollectionSchema),
});
export type AuthorCollectionListResponse = z.infer<typeof authorCollectionListResponseSchema>;

export const createCollectionSchema = z
  .object({
    title: z.string().trim().min(1).max(COLLECTION_LIMITS.title),
    description: z.string().max(COLLECTION_LIMITS.description).default(""),
    projectIds: z
      .array(z.string().trim().min(1).max(80))
      .max(COLLECTION_LIMITS.maxProjectsPerCollection)
      .default([])
      .transform((ids) => [...new Set(ids)]),
  })
  .strict();
export type CreateCollection = z.infer<typeof createCollectionSchema>;

export const patchCollectionSchema = z
  .object({
    expected: z
      .object({
        title: z.string().max(COLLECTION_LIMITS.title),
        description: z.string().max(COLLECTION_LIMITS.description),
        projectIds: z.array(z.string().min(1).max(80)).max(COLLECTION_LIMITS.maxProjectsPerCollection),
      })
      .strict()
      .optional(),
    title: z.string().trim().min(1).max(COLLECTION_LIMITS.title).optional(),
    description: z.string().max(COLLECTION_LIMITS.description).optional(),
    projectIds: z
      .array(z.string().trim().min(1).max(80))
      .max(COLLECTION_LIMITS.maxProjectsPerCollection)
      .transform((ids) => [...new Set(ids)])
      .optional(),
  })
  .strict();
export type PatchCollection = z.infer<typeof patchCollectionSchema>;

const collectionIdsSchema = z
  .array(z.string().trim().min(1).max(80))
  .max(COLLECTION_LIMITS.maxCollectionsPerAuthor)
  .transform((ids) => [...new Set(ids)]);

export const projectCollectionsUpdateSchema = z
  .object({
    collectionIds: collectionIdsSchema,
    expectedCollectionIds: collectionIdsSchema.optional(),
  })
  .strict();

export const submissionTokenMetadataSchema = z
  .object({
    tokenPrefix: z.string().min(1).max(40),
    expiresAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    expired: z.boolean(),
  })
  .strict();
export type SubmissionTokenMetadata = z.infer<typeof submissionTokenMetadataSchema>;

export const submissionTokenStatusResponseSchema = z
  .object({
    token: submissionTokenMetadataSchema.nullable(),
  })
  .strict();
export type SubmissionTokenStatusResponse = z.infer<typeof submissionTokenStatusResponseSchema>;

export const rotateSubmissionTokenInputSchema = z
  .object({
    expiresInDays: z
      .number()
      .int()
      .min(SUBMISSION_TOKEN_MIN_DAYS)
      .max(SUBMISSION_TOKEN_MAX_DAYS)
      .default(SUBMISSION_TOKEN_DEFAULT_DAYS),
  })
  .strict();

export const rotateSubmissionTokenResponseSchema = z
  .object({
    token: z.string().startsWith(SUBMISSION_TOKEN_PREFIX),
    status: submissionTokenMetadataSchema,
  })
  .strict();
export type RotateSubmissionTokenResponse = z.infer<typeof rotateSubmissionTokenResponseSchema>;

export const agentSubmissionFileEntrySchema = z
  .object({
    url: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    contentType: z.string().min(1),
    bytes: z.number().int().nonnegative().optional(),
  })
  .strict();

export const agentSubmissionReferenceEntrySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string().min(1).max(160),
    layer: z.enum(["workshop-spec", "card-authoring"]),
    projectTypes: z.array(projectTypeSchema),
    topics: z.array(z.string().min(1).max(40)),
    whenToRead: z.string().min(1).max(240),
    targetCardVersion: z.string().min(1).max(80),
    updatedAt: z.string().min(1).max(40),
    url: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    contentType: z.literal("text/markdown; charset=utf-8"),
    bytes: z.number().int().nonnegative(),
  })
  .strict();

export const agentSubmissionSchemaEntrySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string().min(1).max(160),
    description: z.string().min(1).max(240),
    targetCardVersion: z.string().min(1).max(80),
    url: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    contentType: z.literal("application/schema+json; charset=utf-8"),
    bytes: z.number().int().nonnegative(),
  })
  .strict();

export const agentSubmissionManifestSchema = z
  .object({
    skillVersion: z.string().min(1).max(64),
    updatedAt: z.iso.datetime(),
    apiBaseUrl: z.string().min(1),
    cardCompatibility: z
      .object({
        cardName: z.string().min(1).max(120),
        version: z.string().min(1).max(40),
        hostBaseline: z
          .object({
            sillyTavern: z.string().min(1).max(40),
            tavernHelper: z.string().min(1).max(40),
            ejs: z.string().min(1).max(40),
          })
          .strict(),
      })
      .strict(),
    tokenPolicy: z
      .object({
        prefix: z.literal(SUBMISSION_TOKEN_PREFIX),
        defaultDays: z.number().int().positive(),
        maxDays: z.number().int().positive(),
        scope: z.literal("author:submit"),
      })
      .strict(),
    files: z
      .object({
        skill: agentSubmissionFileEntrySchema,
        script: agentSubmissionFileEntrySchema,
        pack: agentSubmissionFileEntrySchema,
        meta: agentSubmissionFileEntrySchema,
        checker: z
          .object({
            revision: z.string().min(1),
            url: z.string().min(1),
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
            contentType: z.string().min(1),
          })
          .strict(),
      })
      .strict(),
    references: z.array(agentSubmissionReferenceEntrySchema),
    schemas: z.array(agentSubmissionSchemaEntrySchema),
  })
  .strict();
