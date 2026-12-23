#!/usr/bin/env node
/**
 * Determine whether CI should run `pnpm check:migrate` (the 7 Python legacy-migration suites)
 * based on the event type and changed file paths.
 *
 * Fail-closed: any missing base SHA, unknown event, or git error defaults to running `check:migrate`.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATE_TRIGGER_PREFIXES = ["tools/migrate/", "apps/worker/migrations/", "packages/domain/"];
export const MIGRATE_TRIGGER_FILES = new Set([
  "tools/run-check.mjs",
  ".github/workflows/ci.yml",
  ".github/scripts/should-run-migrate.mjs",
]);

const SHA_RE = /^[0-9a-f]{40}$/i;
const ZERO_SHA_RE = /^0+$/;

export function matchesMigrateTrigger(changedFiles) {
  const matched = [];
  for (const raw of changedFiles) {
    const file = String(raw).trim().replace(/\\/g, "/");
    if (!file) continue;
    if (MIGRATE_TRIGGER_FILES.has(file) || MIGRATE_TRIGGER_PREFIXES.some((prefix) => file.startsWith(prefix))) {
      matched.push(file);
    }
  }
  return matched;
}

export function listGitChangedFiles({ eventName, baseSha, headRef = "HEAD", cwd = process.cwd() }) {
  const git = (args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
    }).trim();

  let effectiveBase = baseSha;
  if (eventName === "pull_request") {
    try {
      git(["rev-parse", "--verify", "--quiet", `${headRef}^2`]);
      effectiveBase = git(["rev-parse", "--verify", "--quiet", `${headRef}^1`]);
    } catch {
      // Not a locally available merge commit; fall back to baseSha.
    }
  }

  if (!effectiveBase || ZERO_SHA_RE.test(effectiveBase) || !SHA_RE.test(effectiveBase)) {
    throw new Error(`Invalid or unavailable base SHA: ${effectiveBase || "(empty)"}`);
  }

  try {
    git(["cat-file", "-e", `${effectiveBase}^{commit}`]);
  } catch {
    git(["fetch", "--no-tags", "--depth=1", "origin", effectiveBase]);
  }

  const output = git(["-c", "core.quotePath=false", "diff", "--name-only", effectiveBase, headRef]);
  return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

export function decideRunMigrate({ eventName, baseSha, headRef = "HEAD", listChangedFiles = listGitChangedFiles }) {
  if (eventName === "workflow_dispatch") {
    return { run: true, reason: "workflow_dispatch runs full migration checks" };
  }
  if (!eventName) {
    return { run: true, reason: "missing EVENT_NAME (fail-closed)" };
  }
  let changedFiles;
  try {
    changedFiles = listChangedFiles({ eventName, baseSha, headRef });
  } catch (error) {
    return { run: true, reason: `diff unavailable (fail-closed): ${error.message}` };
  }
  if (!Array.isArray(changedFiles)) {
    return { run: true, reason: "invalid changed-file list (fail-closed)" };
  }
  const matched = matchesMigrateTrigger(changedFiles);
  if (matched.length > 0) {
    const preview = matched.slice(0, 5).join(", ");
    const suffix = matched.length > 5 ? ` (+${matched.length - 5} more)` : "";
    return { run: true, reason: `matched migration-sensitive paths: ${preview}${suffix}` };
  }
  return { run: false, reason: `no migration-sensitive paths in ${changedFiles.length} changed file(s)` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const decision = decideRunMigrate({
    eventName: process.env.EVENT_NAME ?? "",
    baseSha: process.env.BASE_SHA ?? "",
    headRef: process.env.HEAD_REF ?? "HEAD",
  });
  console.log(`run_migrate=${decision.run} (${decision.reason})`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `run_migrate=${decision.run}\n`, "utf8");
  }
}
