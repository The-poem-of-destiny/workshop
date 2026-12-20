#!/usr/bin/env node
/**
 * Verify that both steps of the release Worker deployment match:
 * 1. `wrangler deploy --dry-run --outdir <tmp>/build` bundles the Worker and sidecar modules.
 * 2. `wrangler deploy <tmp>/build/index.js --no-bundle --dry-run --outdir <tmp>/out`
 *    attaches every relative module imported by `index.js` (e.g., hashed Text modules).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workerDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const wranglerBin = resolve(workerDir, "node_modules/.bin/wrangler");
const scratch = mkdtempSync(join(tmpdir(), "workshop-wrangler-check-"));

try {
  const buildDir = join(scratch, "build");
  const uploadDir = join(scratch, "upload");

  execFileSync(
    wranglerBin,
    ["deploy", "--dry-run", "--outdir", buildDir, "--config", "wrangler.jsonc", "--env", "staging"],
    {
      cwd: workerDir,
      stdio: "inherit",
    },
  );

  const entryPath = join(buildDir, "index.js");
  execFileSync(
    wranglerBin,
    [
      "deploy",
      entryPath,
      "--no-bundle",
      "--dry-run",
      "--outdir",
      uploadDir,
      "--config",
      "wrangler.jsonc",
      "--env",
      "staging",
    ],
    {
      cwd: workerDir,
      stdio: "inherit",
    },
  );

  const entrySource = readFileSync(entryPath, "utf8");
  const importedModules = new Set(
    Array.from(entrySource.matchAll(/\bfrom\s+["']\.\/([^"']+)["']/g), (match) => match[1]),
  );
  const missing = [...importedModules].filter((mod) => !existsSync(join(uploadDir, mod)));
  if (missing.length > 0) {
    throw new Error(
      `Wrangler --no-bundle dry-run omitted module(s) imported by index.js: ${missing.join(", ")}. ` +
        "Update `rules` in apps/worker/wrangler.jsonc so hashed sidecar modules are attached.",
    );
  }
  console.log(`Wrangler two-step --no-bundle check passed (${importedModules.size} sidecar modules verified).`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
