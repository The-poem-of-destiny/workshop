import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const checkOnly = process.argv.includes("--check");
const writeDist = !checkOnly || process.argv.includes("--write-dist");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist");

if (writeDist) {
  await mkdir(out, { recursive: true });
}

const common = {
  absWorkingDir: root,
  bundle: true,
  platform: "browser",
  target: "es2020",
  legalComments: "none",
  sourcemap: false,
  logLevel: "warning",
  write: writeDist,
};

const targets = [
  {
    file: "browser-checker.js",
    entry: path.join(root, "../../tools/checker-browser-entry.mjs"),
    format: "iife",
    globalName: "PoemEjsChecker",
  },
];

const builtBytes = {};
for (const target of targets) {
  const outfile = path.join(out, target.file);
  const result = await build({
    ...common,
    entryPoints: [target.entry],
    outfile,
    format: target.format,
    ...(target.globalName ? { globalName: target.globalName } : {}),
  });
  builtBytes[target.file] = writeDist ? await readFile(outfile) : result.outputFiles[0].contents;
}

const noticeFiles = ["EJS-LICENSE.txt", "EJS-NOTICE.txt", "THIRD-PARTY-NOTICES.txt"];
const notices = await Promise.all(
  noticeFiles.map(async (file) =>
    (await readFile(path.join(root, "src/ejs-checker/vendor", file), "utf8")).replace(/\r\n/g, "\n"),
  ),
);
const noticesContent = notices.join("\n\n");
if (writeDist) {
  await writeFile(path.join(out, "NOTICES.txt"), noticesContent);
}
builtBytes["NOTICES.txt"] = Buffer.from(noticesContent, "utf8");

const bundles = ["browser-checker.js", "NOTICES.txt"];
const hashes = {};
for (const file of bundles) {
  hashes[file] = createHash("sha256").update(builtBytes[file]).digest("hex");
}
const revision = createHash("sha256")
  .update(bundles.map((file) => `${file}:${hashes[file]}`).join("\n"))
  .digest("hex");
const manifest = JSON.stringify({ revision, files: hashes }, null, 2) + "\n";

if (writeDist) {
  await writeFile(path.join(out, "manifest.json"), manifest);
}

if (checkOnly) {
  const manifestPath = path.join(root, "src/bundle-manifest.json");
  const committed = (await readFile(manifestPath, "utf8")).replace(/\r\n/g, "\n");
  if (committed !== manifest) {
    console.error(
      `packages/content/src/bundle-manifest.json is stale (expected ${revision}). Run: pnpm --filter @workshop/content build`,
    );
    process.exitCode = 1;
  } else {
    console.log(`content bundle manifest ok: ${revision}`);
  }
} else {
  const manifestPath = path.join(root, "src/bundle-manifest.json");
  let existingManifest = "";
  try {
    existingManifest = (await readFile(manifestPath, "utf8")).replace(/\r\n/g, "\n");
  } catch {
    // Write fresh manifest when missing.
  }
  if (existingManifest !== manifest) {
    await writeFile(manifestPath, manifest);
  }
  console.log(`content bundles built: ${revision}`);
}
