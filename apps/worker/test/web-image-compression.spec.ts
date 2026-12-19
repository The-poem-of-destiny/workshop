import { WORKSHOP_LIMITS } from "@workshop/domain";
import { expect, it } from "vitest";
import { needsImageCompression, projectImageInputError } from "../web/src/features/projects/authoring/imageCompression";

it("accepts the exact upload limits and compresses when either dimension or the byte limit is exceeded", () => {
  const { projectImageUploadBytes: bytes, coverMaxDimension: edge } = WORKSHOP_LIMITS;
  expect(needsImageCompression(bytes, edge, edge)).toBe(false);
  expect(needsImageCompression(bytes + 1, 10, 10)).toBe(true);
  expect(needsImageCompression(100, edge + 1, 10)).toBe(true);
  expect(needsImageCompression(100, 10, edge + 1)).toBe(true);
});

it("checks original size and format before decoding, independently of the upload limit", () => {
  const size = 20 * 1024 * 1024;
  for (const type of ["image/png", "image/jpeg", "image/webp"]) {
    expect(projectImageInputError({ type, size })).toBeNull();
    expect(projectImageInputError({ type, size: size + 1 })).toContain("20 MiB");
  }
  expect(projectImageInputError({ type: "image/gif", size: 100 })).toContain("JPEG");
});
