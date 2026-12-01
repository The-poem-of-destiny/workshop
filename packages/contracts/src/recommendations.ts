import { z } from "zod";
import { projectSummarySchema } from "./projects.js";
import { recommendationMetadataSchema } from "./recommendation-metadata.js";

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
