import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { verifyStoredJsonDatabase } from "./verify-stored-json.mjs";

function createTestDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), "workshop-stored-json-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "workshop.sqlite");
  const db = new DatabaseSync(dbPath);
  const migrations = readdirSync("apps/worker/migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    db.exec(readFileSync(join("apps/worker/migrations", file), "utf8"));
  }
  return { dbPath, db };
}

test("accepts historical stored JSON records while flagging structurally corrupt rows with coordinates", (t) => {
  const { dbPath, db } = createTestDatabase(t);
  try {
    db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'author')").run();
    db.prepare("INSERT INTO projects (id, author_id, visibility) VALUES ('p1', 'u1', 'public')").run();
    db.prepare(`
      INSERT INTO project_versions (
        id, project_id, version_no, title, project_type, included_types, tags,
        requirements, variable_usage, token_estimate, author_token_estimate, entry_index, regex_count, regex_keys, created_by
      ) VALUES (?, 'p1', 1, 'Historical', '角色', '["玩法机制"]', '["历史标签"]', ?, ?, ?, ?, ?, 1, ?, 'u1')
    `).run(
      "v-historical",
      JSON.stringify({ schemaVersion: 1, dependencies: [], conflicts: [], notes: "", legacyExtra: true }),
      JSON.stringify({
        schemaVersion: 1,
        entries: [{ scope: "stat_data", path: "关系列表.**|旧路径", access: "write", source: "manual", legacyKey: 1 }],
      }),
      JSON.stringify({
        schemaVersion: 1,
        constantTokens: 10,
        conditionalTokens: 20,
        disabledTokens: 0,
        constantCount: 1,
        conditionalCount: 1,
        disabledCount: 0,
        hasEjs: false,
        ejsEntryCount: 0,
        legacyField: "kept",
      }),
      JSON.stringify({
        schemaVersion: 1,
        constant: { min: 1_500_000, max: 2_000_000 },
        legacyField: true,
      }),
      JSON.stringify({
        schemaVersion: 1,
        entries: [{ kind: "worldbook", entryKey: "uid:1", name: "Old", contentHash: "a".repeat(64), contentLength: 4 }],
      }),
      JSON.stringify(["a".repeat(32)]),
    );
    db.prepare(`
      INSERT INTO project_versions (
        id, project_id, version_no, title, project_type, included_types, tags,
        entry_index, created_by
      ) VALUES ('v-current', 'p1', 2, 'Current', '角色', '[]', '[]', ?, 'u1')
    `).run(
      JSON.stringify({
        schemaVersion: 1,
        entries: [{ kind: "worldbook", entryKey: "uid:1", name: "New", contentLength: 4 }],
      }),
    );
    db.prepare(`
      INSERT INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
      VALUES ('n-ok', 'u1', 'member_unbanned', 'd1', NULL, '{}', '2026-01-01T00:00:00.000Z')
    `).run();
    db.prepare(`
      INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      VALUES ('a-ok', 'project.delete', 'project', 'p1', 'u1', '{"soft":true}', '2026-01-01T00:00:00.000Z')
    `).run();
    db.prepare(`
      INSERT INTO recommendation_batches (
        id, kind, status, scheduled_at, display_start_at, display_end_at, source_start_at, source_end_at, result
      ) VALUES (
        'b-ok', 'discovery', 'complete',
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T06:00:00.000Z',
        '2025-12-25T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?
      )
    `).run(
      JSON.stringify({
        schemaVersion: 1,
        scoringVersion: "five-pool-v2",
        items: [
          {
            project_id: "p1",
            project_version_id: "v-historical",
            rank: 1,
            score: 1.5,
            pool: "hot",
            contributions: {
              downloads: 1,
              likes: 0.5,
              trend: 0,
              freshness: 0,
              endorsements: 0,
              contentChange: 0,
              exposurePressure: null,
              categoryConfidence: 0,
              categoryScarcity: 0,
            },
            recommendations: [{ id: "r1", user_id: "u1", comment: "good", contribution: 0 }],
          },
        ],
      }),
    );
    db.prepare(`
      INSERT INTO recommendation_batches (
        id, kind, status, scheduled_at, display_start_at, display_end_at, source_start_at, source_end_at, result
      ) VALUES (
        'b-current', 'discovery', 'complete',
        '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-02T06:00:00.000Z',
        '2025-12-26T00:00:00.000Z', '2026-01-02T00:00:00.000Z', ?
      )
    `).run(
      JSON.stringify({
        schemaVersion: 1,
        scoringVersion: "five-pool-v2",
        items: [
          {
            project_id: "p1",
            project_version_id: "v-current",
            rank: 1,
            score: 1.5,
            pool: "hot",
            contributions: {
              downloads: 1,
              likes: 0.5,
              trend: 0,
              freshness: 0,
              endorsements: 0,
              exposurePressure: null,
              categoryConfidence: 0,
              categoryScarcity: 0,
            },
            recommendations: [],
          },
        ],
      }),
    );
  } finally {
    db.close();
  }

  const clean = verifyStoredJsonDatabase(dbPath);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.failures, []);
  assert.equal(clean.scanned.project_versions, 2);

  // Inject structurally corrupt rows (bypassing CHECK constraints on audit/notifications & bad variable_usage entry)
  const mutate = new DatabaseSync(dbPath);
  try {
    mutate.exec("PRAGMA ignore_check_constraints = ON");
    mutate
      .prepare("UPDATE project_versions SET variable_usage = ?, author_token_estimate = ? WHERE id = 'v-historical'")
      .run('{"schemaVersion":2,"entries":[]}', "{not-json");
    mutate
      .prepare(
        "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at) VALUES ('n-bad', 'u1', 'member_unbanned', 'd2', NULL, '{broken', '2026-01-01T00:00:00.000Z')",
      )
      .run();
    mutate
      .prepare(
        "INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at) VALUES ('a-bad', 'project.delete', 'project', 'p1', 'u1', '{broken', '2026-01-01T00:00:00.000Z')",
      )
      .run();
    mutate.prepare("UPDATE recommendation_batches SET result = ? WHERE id = 'b-ok'").run(
      JSON.stringify({
        schemaVersion: 1,
        scoringVersion: "five-pool-v2",
        items: [
          {
            project_id: "p1",
            project_version_id: "v-historical",
            rank: 1,
            score: 1.5,
            pool: "hot",
            recommendations: [],
          },
        ],
      }),
    );
  } finally {
    mutate.close();
  }

  const report = verifyStoredJsonDatabase(dbPath);
  assert.equal(report.ok, false);
  const coords = report.failures.map((item) => `${item.table}.${item.column}:${item.rowId}`);
  assert.ok(coords.includes("project_versions.variable_usage:v-historical"));
  assert.ok(coords.includes("project_versions.author_token_estimate:v-historical"));
  assert.ok(coords.includes("user_notifications.payload:n-bad"));
  assert.ok(coords.includes("audit_events.detail:a-bad"));
  assert.ok(coords.includes("recommendation_batches.result:b-ok"));
});
