const imageUploadMiB = 1;

export const WORKSHOP_LIMITS = {
  projectTitleMaxLength: 200,
  projectUploadBytes: 10 * 1024 * 1024,
  projectUploadLabel: "10MB",
  projectImageUploadBytes: imageUploadMiB * 1024 * 1024,
  projectImageUploadLabel: `${imageUploadMiB}MiB`,
  coverRequestOverheadBytes: 1024 * 1024,
  coverMaxDimension: 4096,
  projectBatchMaxIds: 50,
  projectBatchMaxIdLength: 80,
} as const;

export const SUBMISSION_TOKEN_PREFIX = "cw_sub_";
export const SUBMISSION_TOKEN_DEFAULT_DAYS = 30;
export const SUBMISSION_TOKEN_MIN_DAYS = 1;
export const SUBMISSION_TOKEN_MAX_DAYS = 90;

export function normalizeProjectBatchIds(ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  if (ids.length > WORKSHOP_LIMITS.projectBatchMaxIds || ids.some((id) => id.includes(","))) {
    throw new Error("Invalid project batch IDs");
  }
  const normalized = ids.map((id) => id.trim());
  if (normalized.some((id) => id.length === 0 || id.length > WORKSHOP_LIMITS.projectBatchMaxIdLength)) {
    throw new Error("Invalid project batch IDs");
  }
  return [...new Set(normalized)].sort();
}
