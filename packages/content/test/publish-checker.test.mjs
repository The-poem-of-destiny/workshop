import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  CHECKER_BUNDLE_FILES,
  CHECKER_PUBLISH_FILES,
  checkerObjectKey,
  publishCheckerArtifacts,
  sha256Hex,
  verifyBuiltCheckerArtifacts,
} from "../scripts/checker-release.mjs";

function makeFixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), "workshop-checker-publish-"));
  const distDir = join(dir, "dist");
  const committedPath = join(dir, "bundle-manifest.json");
  const files = {
    "upload-checker.mjs": "export const upload = 1;\n",
    "review-checker.mjs": "export const review = 2;\n",
    "browser-checker.js": "globalThis.PoemEjsChecker = {};\n",
    "NOTICES.txt": "MIT\n",
  };
  const hashes = {};
  for (const name of CHECKER_BUNDLE_FILES) {
    hashes[name] = sha256Hex(Buffer.from(files[name], "utf8"));
  }
  const revision = sha256Hex(CHECKER_BUNDLE_FILES.map((name) => `${name}:${hashes[name]}`).join("\n"));
  const manifest = `${JSON.stringify({ revision, files: hashes }, null, 2)}\n`;
  writeFileSync(committedPath, manifest, "utf8");
  return { dir, distDir, committedPath, files, revision, manifest };
}

describe("checker release helpers", () => {
  it("verifies built checker bundles and manifest against committed bundle-manifest.json", () => {
    const fixture = makeFixtureDir();
    try {
      const distDir = fixture.dir;
      for (const [name, content] of Object.entries(fixture.files)) {
        writeFileSync(join(distDir, name), content, "utf8");
      }
      writeFileSync(join(distDir, "manifest.json"), fixture.manifest, "utf8");

      const verified = verifyBuiltCheckerArtifacts({ distDir, committedManifestPath: fixture.committedPath });
      assert.equal(verified.revision, fixture.revision);
      assert.deepEqual(
        verified.items.map((item) => item.file),
        CHECKER_PUBLISH_FILES,
      );
      assert.equal(verified.items[0].key, checkerObjectKey(fixture.revision, "browser-checker.js"));
    } finally {
      rmSync(fixture.dir, { recursive: true, force: true });
    }
  });

  it("rejects stale or modified bundle bytes", () => {
    const fixture = makeFixtureDir();
    try {
      const distDir = fixture.dir;
      for (const [name, content] of Object.entries(fixture.files)) {
        writeFileSync(join(distDir, name), content, "utf8");
      }
      writeFileSync(join(distDir, "manifest.json"), fixture.manifest, "utf8");
      writeFileSync(join(distDir, "browser-checker.js"), "tampered();\n", "utf8");

      assert.throws(
        () => verifyBuiltCheckerArtifacts({ distDir, committedManifestPath: fixture.committedPath }),
        /browser-checker\.js does not match the committed manifest/,
      );
    } finally {
      rmSync(fixture.dir, { recursive: true, force: true });
    }
  });

  it("uploads missing immutable checker objects, skips matching ones, and verifies read-back", async () => {
    const store = new Map();
    const writes = [];
    const existingBytes = Buffer.from("already-there");
    const newBytes = Buffer.from("brand-new");
    store.set("checker/v/rev/NOTICES.txt", { bytes: existingBytes, contentType: "text/plain; charset=utf-8" });

    const items = [
      {
        file: "browser-checker.js",
        key: "checker/v/rev/browser-checker.js",
        contentType: "text/javascript; charset=utf-8",
        bytes: newBytes,
        sha256: sha256Hex(newBytes),
      },
      {
        file: "NOTICES.txt",
        key: "checker/v/rev/NOTICES.txt",
        contentType: "text/plain; charset=utf-8",
        bytes: existingBytes,
        sha256: sha256Hex(existingBytes),
      },
    ];

    const result = await publishCheckerArtifacts({
      items,
      readObject: async (key) => {
        const entry = store.get(key);
        return entry ? { status: 200, bytes: entry.bytes } : { status: 404, bytes: Buffer.alloc(0) };
      },
      writeObject: async (key, bytes, contentType) => {
        writes.push({ key, contentType });
        store.set(key, { bytes, contentType });
      },
    });

    assert.deepEqual(result, { uploaded: ["browser-checker.js"], existing: ["NOTICES.txt"] });
    assert.deepEqual(writes, [
      { key: "checker/v/rev/browser-checker.js", contentType: "text/javascript; charset=utf-8" },
    ]);
  });

  it("fails closed on verify-only when an artifact is missing or mismatched", async () => {
    const bytes = Buffer.from("expected");
    const items = [
      {
        file: "browser-checker.js",
        key: "checker/v/rev/browser-checker.js",
        contentType: "text/javascript; charset=utf-8",
        bytes,
        sha256: sha256Hex(bytes),
      },
    ];

    await assert.rejects(
      () =>
        publishCheckerArtifacts({
          items,
          verifyOnly: true,
          readObject: async () => ({ status: 404, bytes: Buffer.alloc(0) }),
          writeObject: async () => {
            throw new Error("should not write");
          },
        }),
      /Missing R2 checker artifact/,
    );

    await assert.rejects(
      () =>
        publishCheckerArtifacts({
          items,
          readObject: async () => ({ status: 200, bytes: Buffer.from("corrupted") }),
          writeObject: async () => {
            throw new Error("should not overwrite immutable key");
          },
        }),
      /hash mismatch/,
    );
  });
});
