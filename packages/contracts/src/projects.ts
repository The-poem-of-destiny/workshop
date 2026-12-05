import { MAX_CUSTOM_TAGS, MAX_SELECTED_TAGS, PROJECT_TYPES, WORKSHOP_LIMITS } from "@workshop/domain";
import { z } from "zod";
import { projectCollectionBadgeSchema } from "./collections.js";
import { visibilitySchema } from "./identity.js";
import { recommendationMetadataSchema } from "./recommendation-metadata.js";
import { requirementsSchema } from "./requirements.js";
import { variableUsageSchema } from "./variable-usage.js";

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

const TAG_CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const projectTagItemSchema = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .refine((value) => Array.from(value).length <= 100, "单个标签不能超过 100 个字符")
  .refine((value) => !TAG_CONTROL_CHARACTERS.test(value), "标签包含无效字符");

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
  tags: projectTagsSchema,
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
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
  publishedVersionId: z.string().nullable().optional(),
});

export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const projectDetailSchema = projectSummarySchema.extend({
  requirements: requirementsSchema.nullable().optional(),
  variableUsage: variableUsageSchema.nullable().optional(),
  discordThreadUrl: z.string().nullable(),
  collections: z.array(projectCollectionBadgeSchema).default([]),
});

export type ProjectDetail = z.infer<typeof projectDetailSchema>;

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
  search: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((value) => !value.includes("\u0000"), "搜索词包含无效字符")
    .optional(),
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
  items: z.array(projectSummarySchema),
  missingIds: z.array(z.string()),
});

export type ProjectBatchResponse = z.infer<typeof projectBatchResponseSchema>;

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
            contentHash: z.string().regex(/^[a-f0-9]{64}$/),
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
  entries: projectEntryIndexDocumentSchema.shape.entries,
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
