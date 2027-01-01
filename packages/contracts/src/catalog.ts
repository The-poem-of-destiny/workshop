import {
  DISALLOWED_TAG_CHARACTERS,
  DISALLOWED_VARIABLE_PATH_CHARACTERS,
  hasInvalidVariableWildcard,
  MAX_AUTHOR_TOKEN_ENTRIES,
  MAX_AUTHOR_TOKEN_ENTRY_KEY_LENGTH,
  MAX_AUTHOR_TOKEN_ESTIMATE,
  MAX_CUSTOM_TAGS,
  MAX_SELECTED_TAGS,
  MAX_VARIABLE_NOTE_LENGTH,
  MAX_VARIABLE_PATH_LENGTH,
  MAX_VARIABLE_USAGE_ENTRIES,
  normalizeVariablePath,
  PROJECT_TYPES,
  VARIABLE_ACCESS_MODES,
  VARIABLE_SCOPES,
  VARIABLE_SOURCES,
  variableEntryKey,
  WORKSHOP_LIMITS,
} from "@workshop/domain";
import { z } from "zod";
import { errorResponseSchema, siteSettingsSchema, visibilitySchema } from "./common.js";

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// ---------------------------------------------------------------------------
// Requirements & variable usage
// ---------------------------------------------------------------------------
// Stored (read) schemas validate persisted JSON shape, schemaVersion, primitives
// and enums without `.strict()` or evolving policy caps/refinements so historical
// records stay readable. Write schemas derive directly from the same field
// definitions and add strict policy bounds and refinements.

const storedRequirementTargetProjectSchema = z.object({
  kind: z.literal("project"),
  projectId: z.string(),
  versionConstraint: z.string().optional(),
});

const storedRequirementTargetOriginalEntrySchema = z.object({
  kind: z.literal("original-entry"),
  entryKind: z.enum(["worldbook", "regex"]),
  key: z.string(),
  name: z.string().optional(),
});

const storedRequirementTargetExternalSchema = z.object({
  kind: z.literal("external"),
  text: z.string(),
});

const storedRequirementTargetSchema = z.discriminatedUnion("kind", [
  storedRequirementTargetProjectSchema,
  storedRequirementTargetOriginalEntrySchema,
  storedRequirementTargetExternalSchema,
]);

const storedRecommendedTargetSchema = z.object({
  target: storedRequirementTargetSchema,
  note: z.string().optional(),
});

export const storedRequirementConflictSchema = z.object({
  target: storedRequirementTargetSchema,
  mode: z.enum(["conflict", "override"]),
});

export const storedRequirementsSchema = z.object({
  schemaVersion: z.literal(1),
  dependencies: z.array(storedRequirementTargetSchema),
  conflicts: z.array(storedRequirementConflictSchema),
  // Optional for existing records; recommendations never block installation.
  recommended: z.array(storedRecommendedTargetSchema).optional(),
  notes: z.string(),
});

export const requirementTargetSchema = z.discriminatedUnion("kind", [
  storedRequirementTargetProjectSchema
    .extend({
      projectId: z.string().min(1).max(80),
      versionConstraint: z.string().trim().max(200).optional(),
    })
    .strict(),
  storedRequirementTargetOriginalEntrySchema
    .extend({
      key: z.string().min(1).max(1000),
      name: z.string().max(500).optional(),
    })
    .strict(),
  storedRequirementTargetExternalSchema
    .extend({
      text: z.string().trim().min(1).max(2000),
    })
    .strict(),
]);

export const recommendedTargetSchema = storedRecommendedTargetSchema
  .extend({
    target: requirementTargetSchema,
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export const requirementsSchema = storedRequirementsSchema
  .extend({
    dependencies: z.array(requirementTargetSchema).max(100),
    conflicts: z
      .array(z.object({ target: requirementTargetSchema, mode: z.enum(["conflict", "override"]) }).strict())
      .max(100),
    recommended: z.array(recommendedTargetSchema).max(50).optional(),
    notes: z.string().max(2000),
  })
  .strict();
export type Requirements = z.infer<typeof requirementsSchema>;

export const variableScopeSchema = z.enum(VARIABLE_SCOPES);
export const variableAccessSchema = z.enum(VARIABLE_ACCESS_MODES);
export const variableSourceSchema = z.enum(VARIABLE_SOURCES);

const storedVariableUsageEntrySchema = z.object({
  scope: variableScopeSchema.default("stat_data"),
  path: z.string(),
  access: variableAccessSchema,
  source: variableSourceSchema.default("manual"),
  note: z.string().optional(),
  clearContainer: z.boolean().optional(),
});

export const storedVariableUsageSchema = z.object({
  schemaVersion: z.literal(1),
  entries: z.array(storedVariableUsageEntrySchema),
});

export const variableUsageEntrySchema = storedVariableUsageEntrySchema
  .extend({
    path: z
      .string()
      .trim()
      .min(1, "变量路径不能为空")
      .max(MAX_VARIABLE_PATH_LENGTH, `变量路径不能超过 ${MAX_VARIABLE_PATH_LENGTH} 个字符`)
      .refine((value) => !DISALLOWED_VARIABLE_PATH_CHARACTERS.test(value), "变量路径包含无效字符"),
    note: z
      .string()
      .trim()
      .max(MAX_VARIABLE_NOTE_LENGTH, `变量说明不能超过 ${MAX_VARIABLE_NOTE_LENGTH} 个字符`)
      .refine((value) => !CONTROL_CHARACTERS.test(value), "变量说明包含无效字符")
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const normalized = normalizeVariablePath(value.path, value.scope);
    if (!normalized) {
      ctx.addIssue({ code: "custom", path: ["path"], message: "变量路径无效" });
      return;
    }
    if (hasInvalidVariableWildcard(value.path, value.scope)) {
      ctx.addIssue({
        code: "custom",
        path: ["path"],
        message: "通配符仅支持单独占一整段的 *（例如 关系列表.*.好感度），不支持 ** 或局部通配",
      });
    }
  })
  .transform(({ note, clearContainer, ...rest }) => ({
    ...rest,
    path: normalizeVariablePath(rest.path, rest.scope),
    ...(note && note.length > 0 ? { note } : {}),
    ...(clearContainer === true ? { clearContainer: true } : {}),
  }));

export const variableUsageSchema = storedVariableUsageSchema
  .extend({
    entries: z.array(variableUsageEntrySchema).max(MAX_VARIABLE_USAGE_ENTRIES),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (let index = 0; index < value.entries.length; index += 1) {
      const entry = value.entries[index]!;
      const key = variableEntryKey(entry);
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "path"],
          message: `存在重复的变量声明：${entry.path}`,
        });
      }
      seen.add(key);
    }
  });

export type VariableUsageContract = z.infer<typeof variableUsageSchema>;

const variableUsageSummarySchema = z
  .object({
    total: z.number().int().nonnegative(),
    writeCount: z.number().int().nonnegative(),
    readCount: z.number().int().nonnegative(),
    highestRisk: z.enum(["red", "high_yellow", "yellow", "none"]),
  })
  .strict();

const storedTokenRangeSchema = z.object({
  min: z.number().int().min(0),
  max: z.number().int().min(0),
});

export const tokenRangeSchema = storedTokenRangeSchema
  .extend({
    min: z.number().int().min(0).max(MAX_AUTHOR_TOKEN_ESTIMATE),
    max: z.number().int().min(0).max(MAX_AUTHOR_TOKEN_ESTIMATE),
  })
  .strict()
  .refine((value) => value.min <= value.max, "下限不能大于上限");
export type TokenRangeContract = z.infer<typeof tokenRangeSchema>;

const storedEntryAuthorTokenEstimateSchema = z.object({
  constant: storedTokenRangeSchema.optional(),
  peak: storedTokenRangeSchema.optional(),
});

export const entryAuthorTokenEstimateSchema = storedEntryAuthorTokenEstimateSchema
  .extend({
    constant: tokenRangeSchema.optional(),
    peak: tokenRangeSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.constant && !value.peak) {
      ctx.addIssue({ code: "custom", path: ["constant"], message: "常态与最高估算至少填写一项" });
    }
    if (value.constant && value.peak && value.peak.max < value.constant.min) {
      ctx.addIssue({ code: "custom", path: ["peak"], message: "最高占用不能小于常态占用下限" });
    }
  });
export type EntryAuthorTokenEstimateContract = z.infer<typeof entryAuthorTokenEstimateSchema>;

export const storedAuthorTokenEstimateSchema = z.object({
  schemaVersion: z.literal(1),
  constant: storedTokenRangeSchema.optional(),
  peak: storedTokenRangeSchema.optional(),
  entries: z.record(z.string(), storedEntryAuthorTokenEstimateSchema).optional(),
});

export const authorTokenEstimateSchema = storedAuthorTokenEstimateSchema
  .extend({
    constant: tokenRangeSchema.optional(),
    peak: tokenRangeSchema.optional(),
    entries: z
      .record(z.string().min(1).max(MAX_AUTHOR_TOKEN_ENTRY_KEY_LENGTH), entryAuthorTokenEstimateSchema)
      .refine(
        (map) => Object.keys(map).length <= MAX_AUTHOR_TOKEN_ENTRIES,
        `条目级估算数量不能超过 ${MAX_AUTHOR_TOKEN_ENTRIES} 条`,
      )
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasEntries = Boolean(value.entries && Object.keys(value.entries).length > 0);
    if (!value.constant && !value.peak && !hasEntries) {
      ctx.addIssue({ code: "custom", path: ["constant"], message: "常态与最高估算至少填写一项" });
    }
    if (value.constant && value.peak && value.peak.max < value.constant.min) {
      ctx.addIssue({ code: "custom", path: ["peak"], message: "最高占用不能小于常态占用下限" });
    }
  });
export type AuthorTokenEstimateContract = z.infer<typeof authorTokenEstimateSchema>;

export const storedWorldbookTokenEstimateSchema = z.object({
  schemaVersion: z.literal(1),
  constantTokens: z.number().int().nonnegative(),
  conditionalTokens: z.number().int().nonnegative(),
  disabledTokens: z.number().int().nonnegative(),
  constantCount: z.number().int().nonnegative(),
  conditionalCount: z.number().int().nonnegative(),
  disabledCount: z.number().int().nonnegative(),
  hasEjs: z.boolean(),
  ejsEntryCount: z.number().int().nonnegative(),
  hasDisabledDynamic: z.boolean().optional(),
});

export const worldbookTokenEstimateSchema = storedWorldbookTokenEstimateSchema.strict();
export type WorldbookTokenEstimateContract = z.infer<typeof worldbookTokenEstimateSchema>;

// ---------------------------------------------------------------------------
// Recommendation metadata
// ---------------------------------------------------------------------------

const recommendationTierSchema = z.enum(["editorial", "creator", "player"]);

export const recommendationMetadataSchema = z.object({
  id: z.string(),
  curator: z.object({
    id: z.string(),
    name: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  comment: z.string(),
  projectVersionId: z.string(),
  tier: recommendationTierSchema.default("player"),
  expiresAt: z.string().nullable().optional(),
});

export type RecommendationMetadata = z.infer<typeof recommendationMetadataSchema>;

// ---------------------------------------------------------------------------
// Public collections & author profiles
// ---------------------------------------------------------------------------

export const projectCollectionBadgeSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  projectCount: z.number().int().nonnegative(),
});
export type ProjectCollectionBadge = z.infer<typeof projectCollectionBadgeSchema>;

const collectionAuthorSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
});

export const collectionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  author: collectionAuthorSchema,
  projectCount: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type CollectionSummary = z.infer<typeof collectionSummarySchema>;

export const collectionListQuerySchema = z.object({
  search: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(24),
  cursor: z.string().max(2048).optional(),
});
export type CollectionListQuery = z.infer<typeof collectionListQuerySchema>;

export const collectionListResponseSchema = z.object({
  items: z.array(collectionSummarySchema),
  nextCursor: z.string().nullable(),
});
export type CollectionListResponse = z.infer<typeof collectionListResponseSchema>;

export const authorProfileResponseSchema = z.object({
  author: collectionAuthorSchema,
  projectCount: z.number().int().nonnegative(),
  collections: z.array(collectionSummarySchema),
});
export type AuthorProfileResponse = z.infer<typeof authorProfileResponseSchema>;

// ---------------------------------------------------------------------------
// Projects & discovery
// ---------------------------------------------------------------------------

export const projectTypeSchema = z.enum(PROJECT_TYPES);
export type ProjectType = z.infer<typeof projectTypeSchema>;

export const includedTypesSchema = z
  .array(projectTypeSchema.exclude(["系统核心"]))
  .refine((values) => new Set(values).size === values.length, "包含分类不能重复")
  .transform((values) => PROJECT_TYPES.filter((type) => values.some((value) => value === type)));

export const projectTaxonomySchema = z
  .object({ projectType: projectTypeSchema, includedTypes: includedTypesSchema })
  .superRefine((value, ctx) => {
    if (value.includedTypes.includes(value.projectType)) {
      ctx.addIssue({ code: "custom", path: ["includedTypes"], message: "包含分类不能与主分类相同" });
    }
  });

// Zod's string .max() counts code points, but metadata checks and the search input count UTF-16 units.
export const projectTitleInputSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => value.length <= WORKSHOP_LIMITS.projectTitleMaxLength,
    `不能超过 ${WORKSHOP_LIMITS.projectTitleMaxLength} 个字符`,
  );

const projectTagItemSchema = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .refine((value) => Array.from(value).length <= 100, "单个标签不能超过 100 个字符")
  .refine((value) => !DISALLOWED_TAG_CHARACTERS.test(value), "标签包含无效字符");

export const storedProjectTagsSchema = z.array(z.string());

export const projectTagsSchema = z
  .array(projectTagItemSchema)
  .max(MAX_CUSTOM_TAGS)
  .refine((values) => new Set(values).size === values.length, "标签不能重复");

export const projectSortSchema = z.enum(["updated", "published", "downloads", "likes"]);

export const projectPeriodSchema = z.enum(["all", "7d", "15d", "30d", "90d"]);
export type ProjectPeriod = z.infer<typeof projectPeriodSchema>;
export const DEFAULT_PROJECT_PERIOD: ProjectPeriod = "7d";

export const projectSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string().nullable().default(null),
  changelog: z.string().nullable().default(null),
  description: z.string().nullable(),
  author: z.object({
    id: z.string(),
    name: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  projectType: projectTypeSchema,
  includedTypes: includedTypesSchema,
  tags: storedProjectTagsSchema,
  entries: z.object({
    worldbook: z.number().int().nonnegative(),
    regex: z.number().int().nonnegative(),
    start: z.number().int().nonnegative(),
  }),
  schemaVersion: z.string().nullable(),
  discordThreadUrl: z.string().nullable().optional(),
  versionLabel: z.string().nullable().optional(),
  coverPositionX: z.number().nullable().optional(),
  coverPositionY: z.number().nullable().optional(),
  coverZoom: z.number().nullable().optional(),
  counts: z.object({
    downloads: z.number().int().nonnegative(),
    likes: z.number().int().nonnegative(),
    subscriptions: z.number().int().nonnegative(),
    recommendations: z.number().int().nonnegative().default(0),
  }),
  editorialRecommended: z.boolean().default(false),
  coverUrl: z.string().nullable(),
  gallery: z
    .array(z.object({ slot: z.number().int().min(0).max(1), url: z.string() }))
    .max(2)
    .default([]),
  visibility: visibilitySchema,
  archivedAt: z.string().nullable().optional(),
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
  publishedVersionId: z.string().nullable().optional(),
  authorTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
  aiTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
});

export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const projectDetailSchema = projectSummarySchema.extend({
  requirements: storedRequirementsSchema.nullable().optional(),
  tokenEstimate: storedWorldbookTokenEstimateSchema.nullable().optional(),
  variableSummary: variableUsageSummarySchema.nullable().optional(),
  discordThreadUrl: z.string().nullable(),
  collections: z.array(projectCollectionBadgeSchema).default([]),
});

export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const projectVariablePreviewSchema = z.object({
  versionId: z.string(),
  variableUsage: storedVariableUsageSchema.nullable(),
});
export type ProjectVariablePreview = z.infer<typeof projectVariablePreviewSchema>;

export const projectPreviewKindSchema = z.enum(["worldbook", "regex", "start"]);
export type ProjectPreviewKind = z.infer<typeof projectPreviewKindSchema>;

// Display-only source metadata. Null means the source did not specify a valid value.
export const projectPreviewBehaviorSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("worldbook"),
    keys: z.array(z.string()),
    secondaryKeys: z.array(z.string()),
    strategy: z.string().nullable(),
    constant: z.boolean().nullable(),
    selective: z.boolean().nullable(),
    selectiveLogic: z.union([z.string(), z.number().finite()]).nullable(),
    role: z.union([z.string(), z.number().finite()]).nullable(),
    outletName: z.string().nullable(),
    position: z.union([z.string(), z.number().finite()]).nullable(),
    order: z.number().finite().nullable(),
    depth: z.number().finite().nullable(),
    enabled: z.boolean().nullable(),
  }),
  z.object({
    kind: z.literal("regex"),
    scriptName: z.string().nullable(),
    findRegex: z.string().nullable(),
    disabled: z.boolean().nullable(),
    replacementLength: z.number().int().nonnegative().nullable(),
  }),
  z.object({
    kind: z.literal("start"),
    packName: z.string(),
    itemKind: z.enum(["opening", "equipment", "item", "asset", "skill", "partner"]),
    category: z.string().nullable(),
    rarity: z.string().nullable(),
    bindingSummary: z.string().nullable(),
  }),
]);

export const projectPreviewSchema = z.object({
  versionId: z.string(),
  kind: projectPreviewKindSchema,
  entries: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      content: z.string(),
      behavior: projectPreviewBehaviorSchema.optional(),
    }),
  ),
});

export type ProjectPreview = z.infer<typeof projectPreviewSchema>;

export const projectGalleryResponseSchema = z.object({
  rowVersion: z.number().int().nonnegative(),
  images: z.array(z.object({ slot: z.number().int().min(0).max(1), url: z.string() })),
});

export type ProjectGalleryResponse = z.infer<typeof projectGalleryResponseSchema>;

export const projectListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().max(2048).optional(),
  sort: projectSortSchema.default("published"),
  // UTC rolling window for likes/downloads; omitted means 7 days.
  // Like windows sum transitions (including unlikes of older likes), not active likes.
  period: projectPeriodSchema.optional(),
  projectType: z
    .union([projectTypeSchema, z.array(projectTypeSchema).max(50)])
    .optional()
    .transform((value) => {
      const values = value === undefined ? [] : Array.isArray(value) ? value : [value];
      return PROJECT_TYPES.filter((type) => values.includes(type));
    }),
  includeContained: z
    .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
    .default(false),
  onlyRecommended: z
    .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
    .default(false),
  authorId: z.string().trim().min(1).max(64).optional(),
  collectionId: z.string().trim().min(1).max(80).optional(),
  tag: z
    .union([projectTagItemSchema, z.array(projectTagItemSchema).max(50)])
    .optional()
    .transform((value) => [...new Set(value === undefined ? [] : Array.isArray(value) ? value : [value])].sort())
    .pipe(z.array(z.string()).max(MAX_SELECTED_TAGS)),
  search: projectTitleInputSchema.refine((value) => !value.includes("\u0000"), "搜索词包含无效字符").optional(),
});

export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;

export const projectListResponseSchema = z.object({
  items: z.array(projectSummarySchema),
  nextCursor: z.string().nullable(),
  // Exact on the first page; subsequent pages carry the first page's count.
  total: z.number().int().nonnegative(),
});

export type ProjectListResponse = z.infer<typeof projectListResponseSchema>;

export const projectBatchQuerySchema = z
  .object({
    ids: z
      .string()
      .max(4200)
      .transform((value) => value.split(",").map((id) => id.trim()))
      .pipe(
        z
          .array(z.string().min(1).max(WORKSHOP_LIMITS.projectBatchMaxIdLength))
          .min(1)
          .max(WORKSHOP_LIMITS.projectBatchMaxIds),
      )
      .transform((ids) => [...new Set(ids)].sort()),
  })
  .strict();

export const projectBatchResponseSchema = z.object({
  items: z.array(projectSummarySchema.extend({ tokenEntriesOmitted: z.literal(true).optional() })),
  missingIds: z.array(z.string()),
});

export type ProjectBatchResponse = z.infer<typeof projectBatchResponseSchema>;

export const regexKeysSchema = z
  .array(z.string().regex(/^[0-9a-f]{32}$/))
  .min(1)
  .max(2000)
  .refine((keys) => new Set(keys).size === keys.length, "Duplicate regex key");

export const projectEntryIndexDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z
      .array(
        z
          .object({
            kind: z.enum(["worldbook", "regex", "start"]),
            entryKey: z.string().min(1).max(2000),
            name: z.string().max(2000),
            contentHash: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
            contentLength: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(20_000),
  })
  .strict()
  .superRefine((document, ctx) => {
    const seen = new Set<string>();
    for (const entry of document.entries) {
      const key = `${entry.kind}:${entry.entryKey}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", message: "Duplicate entry key" });
      seen.add(key);
    }
    if (new TextEncoder().encode(JSON.stringify(document)).byteLength > 512_000) {
      ctx.addIssue({ code: "custom", message: "Entry index exceeds 512000 bytes" });
    }
  });

export const projectEntryIndexSchema = z.object({
  versionId: z.string(),
  entries: z.array(projectEntryIndexDocumentSchema.shape.entries.element.omit({ contentHash: true })).max(20_000),
});

export type ProjectEntryIndex = z.infer<typeof projectEntryIndexSchema>;

export const discoveryResponseSchema = z.object({
  batchId: z.string().nullable(),
  scheduledAt: z.string().nullable(),
  items: z.array(
    projectSummarySchema.extend({
      pool: z.enum(["recommended", "verified", "hot", "new", "underexposed"]),
      recommendations: z.array(recommendationMetadataSchema),
    }),
  ),
});

export type DiscoveryResponse = z.infer<typeof discoveryResponseSchema>;

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------

export const recommendationSchema = recommendationMetadataSchema.extend({ project: projectSummarySchema });

export type Recommendation = z.infer<typeof recommendationSchema>;

const myEditorialRecommendationItemSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectVersionId: z.string(),
  projectTitle: z.string(),
  comment: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
});

export const myRecommendationsResponseSchema = z.object({
  limit: z.number().int().positive().nullable(),
  items: z.array(myEditorialRecommendationItemSchema),
});

export type MyRecommendationsResponse = z.infer<typeof myRecommendationsResponseSchema>;

// ---------------------------------------------------------------------------
// Release & acquisition
// ---------------------------------------------------------------------------

export const releaseFileSchema = z.object({
  kind: z.enum(["worldbook", "regex", "start"]),
  sha256: z.string(),
  bytes: z.number().int().nonnegative(),
  mime: z.string(),
});

export const releaseManifestSchema = z.object({
  versionId: z.string(),
  manifestHash: z.string().nullable(),
  files: z.array(releaseFileSchema),
  regexKeys: regexKeysSchema.optional(),
});

export const downloadFileSchema = z.object({
  kind: z.enum(["worldbook", "regex", "start"]),
  url: z.string(),
});

export const acquisitionProjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  projectType: projectTypeSchema,
  includedTypes: includedTypesSchema,
  version: z.string(),
  manifestHash: z.string().nullable(),
  updatedAt: z.string(),
  tags: storedProjectTagsSchema,
  authorTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
  aiTokenEstimate: storedAuthorTokenEstimateSchema.nullable().optional(),
  conflicts: z.array(storedRequirementConflictSchema).optional(),
});

export const acquisitionResponseSchema = z.object({
  project: acquisitionProjectSchema,
  release: releaseManifestSchema,
  downloads: z.array(downloadFileSchema),
});

export type AcquisitionResponse = z.infer<typeof acquisitionResponseSchema>;

// ---------------------------------------------------------------------------
// Home composite response
// ---------------------------------------------------------------------------

const homeSection = <T extends z.ZodType>(data: T) =>
  z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), data }),
    z.object({ ok: z.literal(false), error: errorResponseSchema.shape.error }),
  ]);

export const homeResponseSchema = z.object({
  site: homeSection(siteSettingsSchema),
  discovery: homeSection(discoveryResponseSchema),
  projects: homeSection(projectListResponseSchema),
});

export type HomeResponse = z.infer<typeof homeResponseSchema>;
