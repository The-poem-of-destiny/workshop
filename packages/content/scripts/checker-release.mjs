import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const CHECKER_BUNDLE_FILES = ["upload-checker.mjs", "review-checker.mjs", "browser-checker.js", "NOTICES.txt"];

export const CHECKER_CONTENT_TYPES = {
  "browser-checker.js": "text/javascript; charset=utf-8",
  "upload-checker.mjs": "text/javascript; charset=utf-8",
  "review-checker.mjs": "text/javascript; charset=utf-8",
  "manifest.json": "application/json; charset=utf-8",
  "NOTICES.txt": "text/plain; charset=utf-8",
};

export const CHECKER_PUBLISH_FILES = [
  "browser-checker.js",
  "upload-checker.mjs",
  "review-checker.mjs",
  "NOTICES.txt",
  "manifest.json",
];

export function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function checkerObjectKey(revision, file) {
  return `checker/v/${revision}/${file}`;
}

export function verifyBuiltCheckerArtifacts({ distDir, committedManifestPath }) {
  const committedBytes = readFileSync(committedManifestPath);
  const committedManifest = JSON.parse(committedBytes.toString("utf8"));
  const distManifestPath = resolve(distDir, "manifest.json");
  const distManifestBytes = readFileSync(distManifestPath);
  const distManifest = JSON.parse(distManifestBytes.toString("utf8"));

  if (!/^[a-f0-9]{64}$/.test(committedManifest?.revision ?? "")) {
    throw new Error("Committed src/bundle-manifest.json has an invalid revision");
  }
  if (distManifest?.revision !== committedManifest.revision) {
    throw new Error("dist/manifest.json does not match committed src/bundle-manifest.json; rebuild first");
  }

  const hashes = {};
  const items = [];
  for (const file of CHECKER_BUNDLE_FILES) {
    const bytes = readFileSync(resolve(distDir, file));
    const digest = sha256Hex(bytes);
    if (distManifest.files?.[file] !== digest || committedManifest.files?.[file] !== digest) {
      throw new Error(`${file} does not match the committed manifest; rebuild first`);
    }
    hashes[file] = digest;
    items.push({
      file,
      key: checkerObjectKey(committedManifest.revision, file),
      contentType: CHECKER_CONTENT_TYPES[file],
      bytes,
      sha256: digest,
    });
  }

  const expectedRevision = sha256Hex(CHECKER_BUNDLE_FILES.map((file) => `${file}:${hashes[file]}`).join("\n"));
  if (expectedRevision !== committedManifest.revision) {
    throw new Error("Checker revision does not match bundle hashes; rebuild first");
  }

  if (sha256Hex(distManifestBytes) !== sha256Hex(committedBytes)) {
    throw new Error("dist/manifest.json bytes differ from committed src/bundle-manifest.json; rebuild first");
  }

  items.push({
    file: "manifest.json",
    key: checkerObjectKey(committedManifest.revision, "manifest.json"),
    contentType: CHECKER_CONTENT_TYPES["manifest.json"],
    bytes: distManifestBytes,
    sha256: sha256Hex(distManifestBytes),
  });

  items.sort((a, b) => CHECKER_PUBLISH_FILES.indexOf(a.file) - CHECKER_PUBLISH_FILES.indexOf(b.file));
  return { revision: committedManifest.revision, items };
}

export async function publishCheckerArtifacts({ items, readObject, writeObject, verifyOnly = false }) {
  const uploaded = [];
  const existing = [];

  for (const item of items) {
    let response = await readObject(item.key);
    if (response.status === 200) {
      if (sha256Hex(response.bytes) !== item.sha256) {
        throw new Error(`R2 checker artifact hash mismatch for ${item.key}`);
      }
      existing.push(item.file);
      continue;
    }
    if (response.status !== 404) {
      throw new Error(`Unexpected R2 response ${response.status} while reading ${item.key}`);
    }
    if (verifyOnly) {
      throw new Error(`Missing R2 checker artifact: ${item.key}`);
    }
    await writeObject(item.key, item.bytes, item.contentType);
    response = await readObject(item.key);
    if (response.status !== 200 || sha256Hex(response.bytes) !== item.sha256) {
      throw new Error(`R2 checker artifact verification failed for ${item.key}`);
    }
    uploaded.push(item.file);
  }

  return { uploaded, existing };
}
