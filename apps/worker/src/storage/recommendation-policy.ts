import { z } from "zod";

const budgetSchema = z
  .object({
    recommended: z.number().nonnegative().default(0),
    verified: z.number().nonnegative(),
    hot: z.number().nonnegative(),
    new: z.number().nonnegative(),
    underexposed: z.number().nonnegative(),
  })
  .strict()
  .refine((value) => {
    const sum = Object.values(value).reduce((a, b) => a + b, 0);
    return Number.isFinite(sum) && sum > 0;
  });
const policySchema = z
  .object({
    temperature: z.number().min(0.1).max(4).default(0.7),
    authorCap: z.number().int().min(1).max(24).default(2),
    discoveryLimit: z.number().int().min(1).max(24).default(15),
    budget: budgetSchema.default({ recommended: 4, verified: 3, hot: 3, new: 2, underexposed: 3 }),
  })
  .strict();
/** Invalid operator configuration fails the batch instead of silently changing scoring. */
export function recommendationPolicy(raw?: string) {
  return policySchema.parse(raw ? JSON.parse(raw) : {});
}
