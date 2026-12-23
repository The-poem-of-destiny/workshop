import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { decideRunMigrate, listGitChangedFiles, matchesMigrateTrigger } from "./should-run-migrate.mjs";

const VALID_SHA = "a".repeat(40);

test("matchesMigrateTrigger detects migration, schema, domain, and workflow paths", () => {
  assert.deepEqual(matchesMigrateTrigger(["apps/worker/src/app.ts", "README.md"]), []);
  assert.deepEqual(matchesMigrateTrigger(["tools/migrate/full_index.py"]), ["tools/migrate/full_index.py"]);
  assert.deepEqual(matchesMigrateTrigger(["apps/worker/migrations/0002_add_col.sql"]), [
    "apps/worker/migrations/0002_add_col.sql",
  ]);
  assert.deepEqual(matchesMigrateTrigger(["packages/domain/src/taxonomy.ts"]), ["packages/domain/src/taxonomy.ts"]);
  assert.deepEqual(matchesMigrateTrigger(["tools/run-check.mjs"]), ["tools/run-check.mjs"]);
  assert.deepEqual(matchesMigrateTrigger([".github/workflows/ci.yml"]), [".github/workflows/ci.yml"]);
});

test("decideRunMigrate always runs on workflow_dispatch", () => {
  const res = decideRunMigrate({
    eventName: "workflow_dispatch",
    baseSha: "",
    listChangedFiles: () => {
      throw new Error("should not call git");
    },
  });
  assert.equal(res.run, true);
});

test("decideRunMigrate skips when unrelated files change and runs when migration paths change", () => {
  const skip = decideRunMigrate({
    eventName: "pull_request",
    baseSha: VALID_SHA,
    listChangedFiles: () => ["apps/worker/web/src/App.tsx", "apps/worker/src/http/routes/projects.ts"],
  });
  assert.equal(skip.run, false);

  const run = decideRunMigrate({
    eventName: "merge_group",
    baseSha: VALID_SHA,
    listChangedFiles: () => ["apps/worker/web/src/App.tsx", "packages/domain/src/limits.ts"],
  });
  assert.equal(run.run, true);
  assert.match(run.reason, /packages\/domain\/src\/limits\.ts/);
});

test("decideRunMigrate fails closed on git errors or missing event", () => {
  const missingEvent = decideRunMigrate({ eventName: "", baseSha: VALID_SHA, listChangedFiles: () => [] });
  assert.equal(missingEvent.run, true);

  const gitError = decideRunMigrate({
    eventName: "push",
    baseSha: "0".repeat(40),
    listChangedFiles: () => {
      throw new Error("shallow clone");
    },
  });
  assert.equal(gitError.run, true);
  assert.match(gitError.reason, /fail-closed/);
});

test("listGitChangedFiles inspects real git ranges, non-ASCII paths, merge commits, and rejects invalid SHAs", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "workshop-migrate-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();
  const writeAndCommit = (relPath, content, message) => {
    const full = path.join(dir, relPath);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
    git(["add", relPath]);
    git(["commit", "-m", message]);
    return git(["rev-parse", "HEAD"]);
  };

  git(["init", "-b", "main"]);
  const baseSha = writeAndCommit("README.md", "base\n", "base");

  // Non-ASCII filename under tools/migrate/ must remain unquoted and trigger migration checks.
  writeAndCommit("tools/migrate/迁移说明.md", "notes\n", "add non-ascii migrate doc");
  const changed = listGitChangedFiles({ eventName: "push", baseSha, headRef: "HEAD", cwd: dir });
  assert.deepEqual(changed, ["tools/migrate/迁移说明.md"]);
  assert.deepEqual(matchesMigrateTrigger(changed), ["tools/migrate/迁移说明.md"]);

  // Synthetic PR merge commit: HEAD^1 is main, HEAD^2 is feature branch touching only web.
  git(["checkout", "-b", "feature", baseSha]);
  writeAndCommit("apps/worker/web/src/App.tsx", "export const a = 1;\n", "web change");
  git(["checkout", "main"]);
  git(["merge", "--no-ff", "feature", "-m", "merge feature"]);
  const prFiles = listGitChangedFiles({ eventName: "pull_request", baseSha, headRef: "HEAD", cwd: dir });
  assert.deepEqual(prFiles, ["apps/worker/web/src/App.tsx"]);
  assert.deepEqual(matchesMigrateTrigger(prFiles), []);

  // Zero / invalid SHA throws so decideRunMigrate fails closed.
  assert.throws(
    () => listGitChangedFiles({ eventName: "push", baseSha: "0".repeat(40), headRef: "HEAD", cwd: dir }),
    /Invalid or unavailable base SHA/,
  );
});
