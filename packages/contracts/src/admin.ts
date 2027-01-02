import { AUDIT_ACTIONS, type AuditAction } from "@workshop/domain";
import { z } from "zod";
import {
  includedTypesSchema,
  projectTypeSchema,
  storedProjectTagsSchema,
  storedVariableUsageSchema,
} from "./catalog.js";
import { jsonValueSchema, roleSchema } from "./common.js";

// ---------------------------------------------------------------------------
// Audit events
// ---------------------------------------------------------------------------

export { AUDIT_ACTIONS, type AuditAction };
export const auditActionSchema = z.enum(AUDIT_ACTIONS);

const base = {
  id: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  actorId: z.string().nullable(),
  actorName: z.string().nullable(),
  createdAt: z.string().min(1),
};
const recommendationSnapshot = z.object({
  projectVersionId: z.string(),
  comment: z.string(),
});
const legacyIdentity = {
  legacyActorId: z.string(),
  legacyActorName: z.string().nullable(),
  legacyTargetId: z.string().nullable(),
};
const legacyAdminDetail = z.object({
  sourceTable: z.literal("admin_action_logs"),
  ...legacyIdentity,
  legacyDetail: z.string().nullable(),
});
const legacyMetadataDetail = z.object({
  sourceTable: z.enum(["project_metadata_audit_logs", "admin_action_logs"]),
  ...legacyIdentity,
  beforeValue: z.string().nullable(),
  afterValue: z.string().nullable(),
});

export const adminAuditEventSchema = z.discriminatedUnion("action", [
  z.object({
    ...base,
    action: z.literal("member.role_change"),
    detail: z.object({ from: roleSchema, to: roleSchema }),
  }),
  z.object({
    ...base,
    action: z.literal("member.policy_accept"),
    detail: z.object({ version: z.string() }),
  }),
  z.object({
    ...base,
    action: z.literal("member.ban"),
    detail: z.object({ reason: z.string().nullable() }),
  }),
  z.object({
    ...base,
    action: z.literal("member.unban"),
    detail: z.object({ previousReason: z.string().nullable() }),
  }),
  z.object({
    ...base,
    action: z.literal("site.update"),
    detail: z.object({ before: z.record(z.string(), z.json()), after: z.record(z.string(), z.json()) }),
  }),
  z.object({
    ...base,
    action: z.literal("project.patch"),
    detail: z.union([
      z.object({ fields: z.array(z.string()), rowVersion: z.number().int().positive() }),
      legacyMetadataDetail,
    ]),
  }),
  z.object({ ...base, action: z.literal("project.delete"), detail: z.object({ soft: z.literal(true) }) }),
  z.object({
    ...base,
    action: z.literal("project.restore"),
    detail: z.object({ rowVersion: z.number().int().positive() }),
  }),
  z.object({ ...base, action: z.literal("submission.withdraw"), detail: z.object({ projectId: z.string() }) }),
  z.object({
    ...base,
    action: z.literal("submission.cutover_supersede"),
    detail: z.object({ reason: z.literal("publication_baseline_unavailable") }),
  }),
  z.object({ ...base, action: z.literal("companion.publish"), detail: z.object({ version: z.string() }) }),
  z.object({ ...base, action: z.literal("collection.create"), detail: z.object({ title: z.string() }) }),
  z.object({
    ...base,
    action: z.literal("collection.update"),
    detail: z.object({ fields: z.array(z.string()) }),
  }),
  z.object({ ...base, action: z.literal("collection.delete"), detail: z.object({ soft: z.literal(true) }) }),
  z.object({
    ...base,
    action: z.literal("recommendation.update"),
    detail: z.object({ before: recommendationSnapshot.nullable(), after: recommendationSnapshot }),
  }),
  z.object({
    ...base,
    action: z.literal("recommendation.delete"),
    detail: z.object({ before: recommendationSnapshot }),
  }),
  z.object({ ...base, action: z.literal("legacy.admin_added"), detail: legacyAdminDetail }),
  z.object({ ...base, action: z.literal("legacy.admin_removed"), detail: legacyAdminDetail }),
  z.object({ ...base, action: z.literal("legacy.character_reference_created"), detail: legacyAdminDetail }),
  z.object({ ...base, action: z.literal("legacy.character_reference_version_created"), detail: legacyAdminDetail }),
  z.object({ ...base, action: z.literal("legacy.editor_pick_removed"), detail: legacyAdminDetail }),
  z.object({ ...base, action: z.literal("legacy.editor_pick_saved"), detail: legacyAdminDetail }),
]);
export const adminAuditListSchema = z.object({
  items: z.array(adminAuditEventSchema),
  nextCursor: z.string().nullable(),
});
export type AdminAuditEvent = z.infer<typeof adminAuditEventSchema>;
export type AdminAuditList = z.infer<typeof adminAuditListSchema>;

export function serializeAuditDetail<A extends AuditAction>(
  action: A,
  detail: Extract<AdminAuditEvent, { action: A }>["detail"],
): string {
  const eventSchema = adminAuditEventSchema.options.find((schema) => schema.shape.action.value === action);
  if (!eventSchema) throw new Error(`Unsupported audit action: ${action}`);
  return JSON.stringify(eventSchema.shape.detail.parse(detail));
}

// ---------------------------------------------------------------------------
// Admin queries & mutations
// ---------------------------------------------------------------------------

export const adminSubmissionStatusSchema = z.enum(["pending", "checking", "approved", "rejected", "superseded"]);
export type AdminSubmissionStatus = z.infer<typeof adminSubmissionStatusSchema>;

export const adminSubmissionListQuerySchema = z.object({
  status: z
    .union([
      z
        .string()
        .max(128)
        .transform((value) =>
          value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      z.array(adminSubmissionStatusSchema).max(5),
    ])
    .pipe(z.array(adminSubmissionStatusSchema).min(1).max(5))
    .default(["pending"]),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(512).optional(),
});
export type AdminSubmissionListQuery = z.infer<typeof adminSubmissionListQuerySchema>;

export const adminReviewRequestSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    reason: z.string().max(4000).optional(),
    versionId: z.string().max(80).optional(),
    manifestHash: z.string().max(128).optional(),
    reportHash: z.string().max(128).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "reject" && !value.reason?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "拒绝时必须填写理由",
      });
    }
  });
export type AdminReviewRequest = z.infer<typeof adminReviewRequestSchema>;

export const adminRoleRequestSchema = z.object({ role: roleSchema });

export const adminBanRequestSchema = z.object({
  banned: z.boolean(),
  reason: z.string().trim().max(240).optional(),
});
export type AdminBanRequest = z.infer<typeof adminBanRequestSchema>;

export const adminListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(512).optional(),
  search: z.string().trim().min(1).max(80).optional(),
  projectType: projectTypeSchema.optional(),
  includeDeleted: z.boolean().optional(),
});

export const adminSubmissionCountsSchema = z.object({
  pending: z.number(),
  checking: z.number(),
  approved: z.number(),
  rejected: z.number(),
  superseded: z.number(),
});

export const adminSubmissionListResponseSchema = z.object({
  counts: adminSubmissionCountsSchema,
  items: z.array(
    z.object({
      id: z.string(),
      projectId: z.string(),
      projectTitle: z.string(),
      projectVisibility: z.enum(["public", "private"]),
      author: z.object({ id: z.string(), name: z.string() }),
      status: adminSubmissionStatusSchema,
      gate: z.string().nullable(),
      checkerVersion: z.string().nullable(),
      checkStatus: z.enum(["queued", "running", "done", "needs_human", "failed"]),
      submittedAt: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export type AdminSubmissionListResponse = z.infer<typeof adminSubmissionListResponseSchema>;

export const adminAuditEventListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(512).optional(),
  action: auditActionSchema.optional(),
});

export const adminSiteUpdateSchema = z.object({
  siteContent: jsonValueSchema.optional(),
});

export const adminRecommendationUpdateSchema = z.object({
  comment: z.string().max(2000).optional(),
  projectVersionId: z.string().min(1),
  durationDays: z.number().int().min(1).max(90).optional(),
});

export type AdminRecommendationUpdate = z.infer<typeof adminRecommendationUpdateSchema>;

export const editorialUpdateSchema = adminRecommendationUpdateSchema.extend({
  expectedRecommendationId: z.string().min(1).nullable().optional(),
});

export type EditorialUpdate = z.infer<typeof editorialUpdateSchema>;

// ---------------------------------------------------------------------------
// Admin DTOs (submission diffs, details, members, projects)
// ---------------------------------------------------------------------------

const entryChangeSchema = z.object({
  entryKey: z.string(),
  name: z.string(),
  before: z.record(z.string(), jsonValueSchema).nullable(),
  after: z.record(z.string(), jsonValueSchema).nullable(),
});

export const diffKindSchema = z.object({
  added: z.array(entryChangeSchema),
  modified: z.array(entryChangeSchema.extend({ changedFields: z.array(z.string()).optional() })),
  deleted: z.array(entryChangeSchema),
  reordered: z
    .array(
      z.object({
        entryKey: z.string(),
        name: z.string(),
        beforeRank: z.number().int().positive(),
        afterRank: z.number().int().positive(),
      }),
    )
    .optional(),
  headerChanged: z.boolean().optional(),
  unchanged: z.number().int().nonnegative(),
  entries: z.array(z.object({ entryKey: z.string(), name: z.string(), value: z.record(z.string(), jsonValueSchema) })),
});

export const findingRefSchema = z.object({
  ruleId: z.string(),
  severity: z.string(),
  message: z.string(),
  file: z.string().nullable(),
  line: z.number().nullable(),
});

export const findingDiffSchema = z.object({
  accepted: z.array(findingRefSchema),
  changed: z.array(findingRefSchema),
  added: z.array(findingRefSchema),
  removed: z.array(findingRefSchema),
});

export const submissionDiffSchema = z.object({
  versionId: z.string(),
  previousVersionId: z.string().nullable(),
  versionNo: z.number().int(),
  previousVersionNo: z.number().int().nullable(),
  findingBaseline: z.object({
    versionId: z.string().nullable(),
    submissionId: z.string().nullable(),
    available: z.boolean(),
    source: z.enum(["stored", "unavailable"]).optional(),
    checkerVersionMatches: z.boolean().optional(),
    reason: z.enum(["no_baseline", "missing_report", "report_cleaned", "version_mismatch", "checker_limit"]).optional(),
    baselineFingerprints: z.array(z.string()).optional(),
  }),
  metadata: z.object({
    before: z.record(z.string(), jsonValueSchema).nullable(),
    after: z.record(z.string(), jsonValueSchema),
  }),
  worldbook: diffKindSchema,
  regex: diffKindSchema,
  start: diffKindSchema,
  cover: z.object({
    changed: z.boolean(),
    beforeSha256: z.string().nullable(),
    afterSha256: z.string().nullable(),
  }),
  findings: findingDiffSchema.nullable(),
});

export type SubmissionDiff = z.infer<typeof submissionDiffSchema>;

export const adminSubmissionDetailSchema = z.object({
  submission: z.object({
    id: z.string(),
    projectId: z.string(),
    versionId: z.string(),
    status: z.string(),
    submittedBy: z.string(),
    submittedAt: z.string(),
    resolvedAt: z.string().nullable(),
    clientGate: z.string().nullable(),
    clientCheckerVersion: z.string().nullable(),
    checkStatus: z.string(),
    checkAttempts: z.number().int(),
    checkError: z.string().nullable(),
    checkReport: jsonValueSchema,
    checkReportHash: z.string().nullable(),
    reportCleanedAt: z.string().nullable(),
    routeGate: z.string().nullable(),
    durationMs: z.number().int().nullable(),
    checkedAt: z.string().nullable(),
    checkerVersion: z.string().nullable(),
    autoPublishedAt: z.string().nullable(),
  }),
  project: z.object({
    id: z.string(),
    title: z.string(),
    summary: z.string().nullable().default(null),
    changelog: z.string().nullable().default(null),
    description: z.string().nullable(),
    visibility: z.string(),
    author: z.object({ id: z.string(), name: z.string() }),
  }),
  version: z.object({
    id: z.string(),
    versionNo: z.number().int(),
    title: z.string(),
    summary: z.string().nullable().default(null),
    changelog: z.string().nullable().default(null),
    description: z.string().nullable(),
    projectType: projectTypeSchema,
    includedTypes: includedTypesSchema,
    searchTags: storedProjectTagsSchema,
    variableUsage: storedVariableUsageSchema.nullable().default(null),
    manifestHash: z.string().nullable(),
    createdAt: z.string(),
  }),
  assets: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      sha256: z.string(),
      bytes: z.number().int().nonnegative(),
      mime: z.string(),
      r2Key: z.string(),
    }),
  ),
  review: z
    .object({
      id: z.string(),
      submissionId: z.string(),
      reviewerId: z.string(),
      decision: z.string(),
      reason: z.string().nullable(),
      manifestHash: z.string().nullable(),
      checkerVersion: z.string().nullable(),
      createdAt: z.string(),
    })
    .nullable(),
});

export type AdminSubmissionDetail = z.infer<typeof adminSubmissionDetailSchema>;

export const adminMemberSchema = z.object({
  id: z.string(),
  username: z.string(),
  globalName: z.string().nullable(),
  avatar: z.string().nullable().optional(),
  role: z.string(),
  bannedAt: z.string().nullable().default(null),
  banReason: z.string().nullable().default(null),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const adminMemberListSchema = z.object({
  items: z.array(adminMemberSchema),
  nextCursor: z.string().nullable(),
});

export type AdminMember = z.infer<typeof adminMemberSchema>;
export type AdminMemberList = z.infer<typeof adminMemberListSchema>;

export const adminProjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  projectType: projectTypeSchema,
  includedTypes: includedTypesSchema,
  visibility: z.enum(["public", "private"]),
  rowVersion: z.number().int().positive().default(1),
  author: z.object({ id: z.string(), name: z.string() }),
  publishedVersionId: z.string().nullable(),
  archivedAt: z.string().nullable().optional(),
  deletedAt: z.string().nullable(),
  updatedAt: z.string(),
});

export const adminProjectListSchema = z.object({
  items: z.array(adminProjectSchema),
  nextCursor: z.string().nullable(),
});

export type AdminProject = z.infer<typeof adminProjectSchema>;
export type AdminProjectList = z.infer<typeof adminProjectListSchema>;

// ---------------------------------------------------------------------------
// Recommendation batch results
// ---------------------------------------------------------------------------

const contributionSchema = z
  .object({
    downloads: z.number().finite(),
    likes: z.number().finite(),
    trend: z.number().finite(),
    freshness: z.number().finite(),
    endorsements: z.number().finite(),
    contentChange: z.number().finite().optional(),
    exposurePressure: z.number().finite().nullable(),
    categoryConfidence: z.number().finite(),
    categoryScarcity: z.number().finite(),
  })
  .strict();

export const recommendationBatchResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    scoringVersion: z.enum(["four-pool-v1", "five-pool-v2"]),
    items: z
      .array(
        z
          .object({
            project_id: z.string().min(1),
            project_version_id: z.string().min(1),
            rank: z.number().int().positive(),
            score: z.number().finite(),
            pool: z.enum(["recommended", "verified", "hot", "new", "underexposed"]),
            contributions: contributionSchema,
            recommendations: z.array(
              z
                .object({ id: z.string(), user_id: z.string(), comment: z.string(), contribution: z.number().finite() })
                .strict(),
            ),
          })
          .strict(),
      )
      .max(200),
  })
  .strict()
  .superRefine((result, ctx) => {
    const ids = new Set<string>();
    for (const [index, item] of result.items.entries()) {
      if (ids.has(item.project_id) || item.rank !== index + 1) {
        ctx.addIssue({
          code: "custom",
          message: "Projects must be unique and ranks continuous",
          path: ["items", index],
        });
      }
      ids.add(item.project_id);
    }
  });

export type RecommendationBatchResult = z.infer<typeof recommendationBatchResultSchema>;
