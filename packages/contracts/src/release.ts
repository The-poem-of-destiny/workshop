import { z } from "zod";
import { includedTypesSchema, projectTagsSchema, projectTypeSchema } from "./projects.js";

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
});

export const downloadFileSchema = z.object({
  kind: z.enum(["worldbook", "regex", "start"]),
  url: z.string(),
});

export const downloadResponseSchema = z.object({
  versionId: z.string(),
  files: z.array(downloadFileSchema),
});

export const acquisitionProjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  projectType: projectTypeSchema,
  includedTypes: includedTypesSchema,
  version: z.string(),
  manifestHash: z.string().nullable(),
  updatedAt: z.string(),
  tags: projectTagsSchema,
});

export const acquisitionResponseSchema = z.object({
  project: acquisitionProjectSchema,
  release: releaseManifestSchema,
  downloads: z.array(downloadFileSchema),
});

export type AcquisitionResponse = z.infer<typeof acquisitionResponseSchema>;
