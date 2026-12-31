import { z } from "zod";

// ---------------------------------------------------------------------------
// JSON value primitive
// ---------------------------------------------------------------------------

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const MAX_JSON_DEPTH = 16;

function createJsonValueSchema(depth: number): z.ZodType<JsonValue> {
  const primitive = z.union([z.null(), z.boolean(), z.number().finite(), z.string()]);
  if (depth <= 0) return primitive;
  const child = createJsonValueSchema(depth - 1);
  return z.union([primitive, z.array(child), z.record(z.string(), child)]);
}

export const jsonValueSchema: z.ZodType<JsonValue> = createJsonValueSchema(MAX_JSON_DEPTH);

// ---------------------------------------------------------------------------
// Errors & health
// ---------------------------------------------------------------------------

export const errorCodeSchema = z.enum([
  "bad_request",
  "unauthorized",
  "forbidden",
  "account_banned",
  "not_found",
  "conflict",
  "precondition_failed",
  "payload_too_large",
  "unsupported_media_type",
  "rate_limited",
  "quota_exceeded",
  "maintenance",
  "upgrade_required",
  "turnstile_required",
  "turnstile_unavailable",
  "internal",
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorResponseSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().min(1).optional(),
  }),
});

export const ERROR_STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  account_banned: 403,
  not_found: 404,
  conflict: 409,
  precondition_failed: 412,
  payload_too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  quota_exceeded: 503,
  maintenance: 503,
  upgrade_required: 426,
  turnstile_required: 403,
  turnstile_unavailable: 503,
  internal: 500,
};

export const healthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.literal("workshop"),
  version: z.string(),
  bindings: z.object({
    db: z.boolean(),
    r2: z.boolean(),
    assets: z.boolean(),
  }),
});

// ---------------------------------------------------------------------------
// Identity, session, policy & auth flows
// ---------------------------------------------------------------------------

export const roleSchema = z.enum(["member", "reviewer", "owner"]);
export type Role = z.infer<typeof roleSchema>;

export const visibilitySchema = z.enum(["public", "private"]);
export type Visibility = z.infer<typeof visibilitySchema>;

export const sessionSchema = z.object({
  userId: z.string().min(1),
  role: roleSchema,
  sessionVersion: z.number().int().nonnegative(),
  expiresAt: z.string().datetime(),
  policyAccepted: z.boolean().optional(),
  banned: z.boolean().optional(),
  banReason: z.string().nullable().optional(),
});

export type Session = z.infer<typeof sessionSchema>;

export const userPolicyStateSchema = z.object({
  currentVersion: z.string().min(1),
  acceptedVersion: z.string().nullable(),
  acceptedAt: z.string().nullable(),
  accepted: z.boolean(),
});

export type UserPolicyState = z.infer<typeof userPolicyStateSchema>;

export const policyAcceptanceInputSchema = z
  .object({
    version: z.string().trim().min(1).max(64),
    agreed: z.literal(true),
    answers: z
      .record(z.string().min(1).max(64), z.string().min(1).max(64))
      .refine((answers) => Object.keys(answers).length <= 20, "答题数量超出上限"),
  })
  .strict();

export type PolicyAcceptanceInput = z.infer<typeof policyAcceptanceInputSchema>;

export const policyAcceptanceResponseSchema = z.object({
  policy: userPolicyStateSchema,
});

export type PolicyAcceptanceResponse = z.infer<typeof policyAcceptanceResponseSchema>;

export const NOTIFICATION_KINDS = [
  "submission_approved",
  "submission_rejected",
  "discovery_featured",
  "project_recommended",
  "project_admin_action",
  "member_role_changed",
  "member_unbanned",
] as const;

export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

export const unreadNotificationsByKindSchema = z.partialRecord(notificationKindSchema, z.number().int().nonnegative());
export type UnreadNotificationsByKind = z.infer<typeof unreadNotificationsByKindSchema>;

export const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    username: z.string(),
    globalName: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    role: roleSchema,
    isFeaturedCreator: z.boolean().optional(),
    banned: z.boolean().default(false),
    banReason: z.string().nullable().default(null),
  }),
  policy: userPolicyStateSchema,
  canAuthor: z.boolean(),
  unreadNotificationsCount: z.number().int().nonnegative().default(0),
  unreadNotificationsByKind: unreadNotificationsByKindSchema.optional(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;

export const authFlowModeSchema = z.enum(["browser", "embed", "device"]);
export type AuthFlowMode = z.infer<typeof authFlowModeSchema>;

export const authFlowCreateSchema = z.object({
  mode: authFlowModeSchema,
  codeChallenge: z.string().min(43).max(128).optional(),
});

export const authFlowResponseSchema = z.object({
  id: z.string().min(1),
  state: z.string().min(1),
  url: z
    .string()
    .max(2048)
    .url()
    .refine((value) => {
      try {
        const { protocol } = new URL(value);
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    }, "认证地址必须使用 HTTP 或 HTTPS 协议"),
  expiresAt: z.string().datetime(),
  mode: authFlowModeSchema,
  deviceCode: z.string().min(1).optional(),
});

export type AuthFlowResponse = z.infer<typeof authFlowResponseSchema>;

export const authFlowStatusSchema = z.object({
  status: z.enum(["pending", "authorized", "redeemed", "expired"]),
  expiresAt: z.string().datetime(),
  error: z.string().nullable().optional(),
});

export const authFlowRedeemSchema = z.object({
  verifier: z.string().min(43).max(200).optional(),
  deviceCode: z.string().min(16).max(200).optional(),
  code: z.string().min(16).max(200).optional(),
});

export const authSessionResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.string().datetime(),
  user: meResponseSchema.shape.user,
});

// ---------------------------------------------------------------------------
// Member interactions & experience notes
// ---------------------------------------------------------------------------

export const interactionStateItemSchema = z.object({
  projectId: z.string().min(1),
  liked: z.boolean(),
  subscribed: z.boolean(),
  counts: z
    .object({
      likes: z.number().int().nonnegative(),
      subscriptions: z.number().int().nonnegative(),
    })
    .optional(),
  archivedAt: z.string().optional(),
  recommendationEligible: z.boolean(),
  recommendation: z
    .object({
      projectVersionId: z.string().min(1),
      comment: z.string(),
      expiresAt: z.string().nullable().optional(),
    })
    .nullable(),
});

export const meStateResponseSchema = z.object({
  items: z.array(interactionStateItemSchema),
});

export type InteractionStateItem = z.infer<typeof interactionStateItemSchema>;
export type MeStateResponse = z.infer<typeof meStateResponseSchema>;

export const experienceNoteSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// Omitted keeps the legacy write behavior. Null requires that no note exists.
const expectedExperienceNoteSchema = experienceNoteSchema
  .extend({
    comment: z.string().max(2000).nullable(),
    createdAt: z.string().min(1).max(64),
    updatedAt: z.string().min(1).max(64),
  })
  .strict()
  .nullable()
  .optional();

export const experienceNoteInputSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional(),
  expectedNote: expectedExperienceNoteSchema,
});

export const deleteExperienceNoteInputSchema = z.object({
  expectedNote: expectedExperienceNoteSchema,
});

export const experienceNoteVersionSchema = z.object({
  projectVersionId: z.string().min(1),
  versionNo: z.number().int().positive(),
  versionLabel: z.string().nullable(),
  isCurrent: z.boolean(),
  note: experienceNoteSchema.nullable(),
});

export const experienceNotesResponseSchema = z.object({
  projectId: z.string().min(1),
  versions: z.array(experienceNoteVersionSchema),
});

export type ExperienceNoteInput = z.infer<typeof experienceNoteInputSchema>;
export type ExperienceNote = z.infer<typeof experienceNoteSchema>;
export type ExperienceNoteVersion = z.infer<typeof experienceNoteVersionSchema>;
export type ExperienceNotesResponse = z.infer<typeof experienceNotesResponseSchema>;

// ---------------------------------------------------------------------------
// Site settings
// ---------------------------------------------------------------------------

export const siteSettingsSchema = z.object({
  siteContent: jsonValueSchema,
});

export type SiteSettings = z.infer<typeof siteSettingsSchema>;

// ---------------------------------------------------------------------------
// Companion script releases
// ---------------------------------------------------------------------------

// Companion releases are metadata registrations, not Workshop client bundles.
export const companionScriptIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export const companionVersionSchema = z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/);
export const companionVersionInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120),
    downloadUrl: z
      .string()
      .url()
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === "https:" && !url.username && !url.password;
        } catch {
          return false;
        }
      }, "A credential-free HTTPS download URL is required"),
  })
  .strict();

export const companionVersionRecordSchema = companionVersionInputSchema.extend({
  scriptId: companionScriptIdSchema,
  version: companionVersionSchema,
  releaseId: z.string().uuid(),
  publishedAt: z.string().datetime(),
});

export type CompanionVersionInput = z.infer<typeof companionVersionInputSchema>;
export type CompanionVersionRecord = z.infer<typeof companionVersionRecordSchema>;

// ---------------------------------------------------------------------------
// Client startup-blocked telemetry
// ---------------------------------------------------------------------------

export const STARTUP_BLOCK_MAX_BODY_BYTES = 256;
export const STARTUP_BLOCK_SOURCES = ["script", "web"] as const;
export const startupBlockSourceSchema = z.enum(STARTUP_BLOCK_SOURCES);
export type StartupBlockSource = z.infer<typeof startupBlockSourceSchema>;

export const startupBlockedRequestSchema = z
  .object({
    source: startupBlockSourceSchema,
    check: z.literal("layout"),
  })
  .strict();
