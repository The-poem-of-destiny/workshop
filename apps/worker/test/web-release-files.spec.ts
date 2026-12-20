import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { downloadRelease } from "../web/src/features/installed/releaseFiles";

const selected = { id: "p", publishedVersionId: "r1", entries: { worldbook: 1, regex: 1, start: 0 } };
const text = { worldbook: '{"entries":[{"content":"字"}]}', regex: '[{"scriptName":"R","replaceString":"b"}]' };
const kinds = ["worldbook", "regex"] as const;
function payload() {
  return {
    project: { id: "p", version: "r1", manifestHash: null },
    release: {
      versionId: "r1",
      manifestHash: null,
      files: kinds.map((kind) => ({
        kind,
        bytes: new TextEncoder().encode(text[kind]).length,
        mime: "application/json",
        sha256: createHash("sha256").update(text[kind]).digest("hex"),
      })),
    },
    downloads: kinds.map((kind) => ({ kind, url: "/" + kind })),
  };
}
it("hands over all verified bytes together and never returns a book with a corrupt regex", async () => {
  const bytes = (value: string) => new TextEncoder().encode(value).buffer;
  const read = async (url: string) => bytes(url === "/regex" ? text.regex : text.worldbook);
  await expect(downloadRelease(selected, payload(), read)).resolves.toEqual(text);
  await expect(
    downloadRelease(selected, payload(), async (url) =>
      url === "/regex" ? bytes(text.regex.replace('"b"', '"c"')) : read(url),
    ),
  ).rejects.toThrow();
});
