import { z } from "zod";
import {
  NOTIFICATION_KINDS,
  notificationKindSchema,
  roleSchema,
  unreadNotificationsByKindSchema,
  visibilitySchema,
} from "./common.js";

export const UNREAD_NOTIFICATION_CAP = 100;

const discoveryPoolSchema = z.enum(["recommended", "verified", "hot", "new", "underexposed"]);
const recommendationTierSchema = z.enum(["editorial", "creator", "player"]);

const notificationBaseSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable(),
  createdAt: z.string(),
  readAt: z.string().nullable(),
});

const submissionApprovedPayloadSchema = z.object({
  projectId: z.string().min(1),
  projectTitle: z.string(),
  versionId: z.string().min(1),
  versionNo: z.number().int().positive(),
  versionLabel: z.string().nullable(),
  submissionId: z.string().min(1),
  mode: z.enum(["auto", "manual"]),
});

const submissionRejectedPayloadSchema = z.object({
  projectId: z.string().min(1),
  projectTitle: z.string(),
  versionId: z.string().min(1),
  versionNo: z.number().int().positive(),
  versionLabel: z.string().nullable(),
  submissionId: z.string().min(1),
  reason: z.string().nullable(),
});

const discoveryFeaturedPayloadSchema = z.object({
  projectId: z.string().min(1),
  projectTitle: z.string(),
  projectVersionId: z.string().min(1),
  pool: discoveryPoolSchema,
  batchId: z.string().min(1),
  displayStartAt: z.string(),
  displayEndAt: z.string(),
});

const projectRecommendedPayloadSchema = z.object({
  projectId: z.string().min(1),
  projectTitle: z.string(),
  projectVersionId: z.string().min(1),
  tier: recommendationTierSchema,
  curatorName: z.string(),
  commentPreview: z.string(),
  expiresAt: z.string().nullable(),
});

const projectAdminActionPayloadSchema = z.object({
  projectId: z.string().min(1),
  projectTitle: z.string(),
  action: z.enum(["deleted", "restored", "visibility_changed", "archived", "unarchived"]),
  visibility: visibilitySchema.optional(),
});

const memberRoleChangedPayloadSchema = z.object({
  fromRole: roleSchema,
  toRole: roleSchema,
});

const memberUnbannedPayloadSchema = z.object({});

export const notificationItemSchema = z.discriminatedUnion("kind", [
  notificationBaseSchema.extend({
    kind: z.literal("submission_approved"),
    payload: submissionApprovedPayloadSchema,
  }),
  notificationBaseSchema.extend({
    kind: z.literal("submission_rejected"),
    payload: submissionRejectedPayloadSchema,
  }),
  notificationBaseSchema.extend({
    kind: z.literal("discovery_featured"),
    payload: discoveryFeaturedPayloadSchema,
  }),
  notificationBaseSchema.extend({
    kind: z.literal("project_recommended"),
    payload: projectRecommendedPayloadSchema,
  }),
  notificationBaseSchema.extend({
    kind: z.literal("project_admin_action"),
    payload: projectAdminActionPayloadSchema,
  }),
  notificationBaseSchema.extend({
    kind: z.literal("member_role_changed"),
    payload: memberRoleChangedPayloadSchema,
  }),
  notificationBaseSchema.extend({
    kind: z.literal("member_unbanned"),
    payload: memberUnbannedPayloadSchema,
  }),
]);

export type NotificationItem = z.infer<typeof notificationItemSchema>;

export const notificationsListResponseSchema = z.object({
  items: z.array(notificationItemSchema),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
  unreadByKind: unreadNotificationsByKindSchema,
});

export type NotificationsListResponse = z.infer<typeof notificationsListResponseSchema>;

export const notificationsUnreadResponseSchema = z.object({
  unreadCount: z.number().int().nonnegative(),
  unreadByKind: unreadNotificationsByKindSchema,
});

export type NotificationsUnreadResponse = z.infer<typeof notificationsUnreadResponseSchema>;

export const notificationsReadRequestSchema = z.union([
  z
    .object({
      all: z.literal(true),
      before: z.string().datetime({ offset: true }).optional(),
      kinds: z.array(notificationKindSchema).min(1).max(NOTIFICATION_KINDS.length).optional(),
    })
    .strict(),
  z
    .object({
      ids: z.array(z.string().min(1).max(128)).min(1).max(50),
    })
    .strict(),
]);

export type NotificationsReadRequest = z.infer<typeof notificationsReadRequestSchema>;

export const notificationsReadResponseSchema = z.object({
  updated: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
  unreadByKind: unreadNotificationsByKindSchema,
});

export type NotificationsReadResponse = z.infer<typeof notificationsReadResponseSchema>;
