import { z } from "zod";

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
