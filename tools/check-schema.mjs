#!/usr/bin/env node
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrations = readdirSync("apps/worker/migrations")
  .filter((file) => file.endsWith(".sql"))
  .sort();
const schema = migrations.map((file) => readFileSync(`apps/worker/migrations/${file}`, "utf8")).join("\n");
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON");
db.exec(schema);

const expectedTables = [
  "users",
  "sessions",
  "oauth_flows",
  "projects",
  "project_versions",
  "collections",
  "collection_projects",
  "assets",
  "submissions",
  "manual_reviews",
  "project_likes",
  "project_subscriptions",
  "project_experience_notes",
  "download_daily_stats",
  "project_metrics_daily",
  "recommendation_batches",
  "recommendation_batch_activations",
  "recommendation_batch_eligibility",
  "recommendations",
  "site_settings",
  "audit_events",
  "project_search",
  "project_search_short",
  "project_search_tags",
  "automated_reviews",
  "project_change_signals",
  "user_notifications",
  "author_submission_tokens",
];

const tables = new Set(
  db
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")
    .all()
    .map((row) => row.name),
);
for (const table of expectedTables) {
  if (!tables.has(table)) throw new Error(`missing table ${table}`);
}

const now = "2026-10-21T00:00:00.000Z";
db.prepare(
  "INSERT INTO users (id, username, global_name, role, created_at, updated_at) VALUES (?, ?, ?, 'member', ?, ?)",
).run("u1", "author", "作者", now, now);

db.prepare(`INSERT INTO projects
  (id, author_id, visibility, created_at, updated_at)
  VALUES (?, ?, 'public', ?, ?)`).run("p1", "u1", now, now);

db.prepare(`INSERT INTO project_versions
  (id, project_id, version_no, title, description, project_type, included_types, tags, created_by, created_at)
  VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`).run(
  "r1",
  "p1",
  "命定之诗测试项目",
  "描述",
  "系统核心",
  '["角色","玩法机制"]',
  '["合集","cbz"]',
  "u1",
  now,
);
db.prepare("UPDATE projects SET published_version_id='r1', working_version_id='r1' WHERE id='p1'").run();

db.prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
  VALUES (?, ?, ?, 'worldbook', ?, ?, 10, 'application/json', ?)`).run(
  "a1",
  "p1",
  "r1",
  "projects/p1/versions/r1/worldbook.json",
  "0".repeat(64),
  now,
);

db.prepare(`INSERT INTO submissions (id, project_id, version_id, submitted_by, submitted_at)
  VALUES (?, ?, ?, ?, ?)`).run("s1", "p1", "r1", "u1", now);
db.prepare(
  "INSERT INTO automated_reviews(submission_id,status,client_gate) VALUES ('s1','needs_human','missing')",
).run();

db.prepare("INSERT INTO project_likes (project_id, user_id) VALUES (?, ?)").run("p1", "u1");
db.prepare("INSERT INTO project_subscriptions (project_id, user_id) VALUES (?, ?)").run("p1", "u1");
const counters = db.prepare("SELECT likes_count, subscriptions_count FROM projects WHERE id = ?").get("p1");
if (counters.likes_count !== 1 || counters.subscriptions_count !== 1) {
  throw new Error(`counter triggers failed: ${JSON.stringify(counters)}`);
}

const fts = db.prepare("SELECT rowid FROM project_search WHERE project_search MATCH ?").all("命定之");
if (fts.length !== 1) throw new Error(`trigram search returned ${fts.length} rows`);

const short = db.prepare("SELECT rowid FROM project_search_short WHERE project_search_short MATCH ?").all("命 定");
if (short.length !== 1) throw new Error(`short search returned ${short.length} rows`);

let duplicatePendingRejected = false;
try {
  db.prepare(`INSERT INTO submissions (id, project_id, version_id, submitted_by, submitted_at)
    VALUES (?, ?, ?, ?, ?)`).run("s2", "p1", "r1", "u1", now);
} catch {
  duplicatePendingRejected = true;
}
if (!duplicatePendingRejected) throw new Error("second pending submission was accepted");

function rejects(sql, message) {
  let rejected = false;
  try {
    db.exec(sql);
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(message);
}
db.prepare("INSERT INTO projects(id,author_id) VALUES('p2','u1')").run();
db.prepare(
  "INSERT INTO project_versions(id,project_id,version_no,title,project_type,created_by) VALUES('r2','p2',1,'Other','角色','u1')",
).run();
for (const projectType of ["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"]) {
  db.prepare("UPDATE project_versions SET project_type = ? WHERE id = 'r2'").run(projectType);
}
for (const value of ["NULL", "''", "'扩展'", "'规则扩展'", "'未知'"]) {
  rejects(`UPDATE project_versions SET project_type=${value} WHERE id='r2'`, `invalid primary ${value} accepted`);
}
for (const value of [
  "NULL",
  "'not-json'",
  "'{}'",
  "'[null]'",
  "'[1]'",
  "'[\"未知\"]'",
  "'[\"规则扩展\"]'",
  "'[\"系统核心\"]'",
  "'[\"开局设定\"]'",
  '\'["角色","角色"]\'',
]) {
  rejects(
    `UPDATE project_versions SET included_types=${value} WHERE id='r2'`,
    `invalid included types ${value} accepted`,
  );
}
db.prepare("UPDATE project_versions SET project_type = '系统核心', included_types = ? WHERE id = 'r2'").run(
  '["角色","世界与事件","玩法机制","美化与优化","开局设定"]',
);
rejects(
  "UPDATE project_versions SET project_type='角色' WHERE id='r2'",
  "primary change accepted an existing self inclusion",
);
const whitespace = [
  "\u0009",
  "\u000A",
  "\u000B",
  "\u000C",
  "\u000D",
  "\u0020",
  "\u00A0",
  "\u1680",
  "\u2000",
  "\u2001",
  "\u2002",
  "\u2003",
  "\u2004",
  "\u2005",
  "\u2006",
  "\u2007",
  "\u2008",
  "\u2009",
  "\u200A",
  "\u2028",
  "\u2029",
  "\u202F",
  "\u205F",
  "\u3000",
  "\uFEFF",
];
const validTagPayloads = [
  JSON.stringify(Array.from({ length: 20 }, (_, index) => `tag${index}`)),
  JSON.stringify(["🧪".repeat(51), "🧪".repeat(100), "\u0000x", "\u0000".repeat(100), "\u0085tag\u0085"], null, 2),
  String.raw`["\u0000x","\u0001x","\\u0000","\\u0001","\\\u0000","\\\u0001"]`,
];
const insertVersion = db.prepare(
  "INSERT INTO project_versions(id,project_id,version_no,title,project_type,tags,created_by) VALUES('r3','p2',2,'Direct','角色',?,'u1')",
);
const updateVersionTags = db.prepare("UPDATE project_versions SET tags = ? WHERE id = 'r2'");
for (const tags of validTagPayloads) {
  insertVersion.run(tags);
  if (db.prepare("SELECT tags FROM project_versions WHERE id = 'r3'").get().tags !== tags) {
    throw new Error("insert trigger mutated stored tags payload");
  }
  db.prepare("DELETE FROM project_versions WHERE id = 'r3'").run();
  updateVersionTags.run(tags);
  if (db.prepare("SELECT tags FROM project_versions WHERE id = 'r2'").get().tags !== tags) {
    throw new Error("update trigger mutated stored tags payload");
  }
}
const invalidTagPayloads = [
  "not-json",
  "{}",
  "[null]",
  "[1]",
  ...[
    [""],
    ["a", "a"],
    ["🧪".repeat(101)],
    ["\u0000".repeat(101)],
    [`a\u0000${"🧪".repeat(100)}`],
    ["\\u0000".repeat(17)],
    ["\u0000x", "\u0000x"],
    ["\\u0000", "\\u0000"],
    ["\u0000tag\t"],
    ["\uFEFF\u0000tag"],
    Array.from({ length: 21 }, (_, index) => `tag${index}`),
    ...whitespace.flatMap((boundary) => [[boundary], [`${boundary}tag`], [`tag${boundary}`]]),
  ].map((tags) => JSON.stringify(tags)),
];
for (const tags of invalidTagPayloads) {
  let insertRejected = false;
  try {
    insertVersion.run(tags);
  } catch {
    insertRejected = true;
  }
  if (!insertRejected) throw new Error(`invalid insert tags ${tags} accepted`);
  let updateRejected = false;
  try {
    updateVersionTags.run(tags);
  } catch {
    updateRejected = true;
  }
  if (!updateRejected) throw new Error(`invalid update tags ${tags} accepted`);
}
const indexedTags = db.prepare("SELECT tag FROM project_search_tags WHERE project_id='p1' ORDER BY tag").all();
if (JSON.stringify(indexedTags.map((row) => row.tag)) !== JSON.stringify(["cbz", "合集"])) {
  throw new Error(`structured taxonomy leaked into ordinary tags: ${JSON.stringify(indexedTags)}`);
}
const includedSearch = db
  .prepare("SELECT rowid FROM project_search_short WHERE project_search_short MATCH ?")
  .all("玩 法");
if (includedSearch.length !== 1) throw new Error("included categories were not indexed as searchable metadata");
for (const pointer of ["working_version_id", "published_version_id"]) {
  rejects(`UPDATE projects SET ${pointer}='r2' WHERE id='p1'`, `cross-project ${pointer} accepted`);
}
rejects("UPDATE projects SET published_cover_asset_id='a1' WHERE id='p2'", "cross-project cover accepted");
rejects("UPDATE submissions SET version_id='r2' WHERE id='s1'", "cross-project submission accepted");
rejects("UPDATE submissions SET base_published_version_id='r2' WHERE id='s1'", "cross-project baseline accepted");
rejects("DELETE FROM project_versions WHERE id='r1'", "referenced version was deleted");
rejects("DELETE FROM users WHERE id='u1'", "historical author was deleted");
rejects(
  "UPDATE users SET policy_accepted_version='2026-11-v1', policy_accepted_at=NULL WHERE id='u1'",
  "policy version without timestamp accepted",
);
rejects(
  "UPDATE users SET policy_accepted_version=NULL, policy_accepted_at='2026-11-18T00:00:00.000Z' WHERE id='u1'",
  "policy timestamp without version accepted",
);
db.prepare("UPDATE users SET policy_accepted_version='2026-11-v1', policy_accepted_at=? WHERE id='u1'").run(now);
db.prepare(
  "INSERT INTO collections (id, author_id, title, description, created_at, updated_at) VALUES ('c1', 'u1', '测试合集', '说明', ?, ?)",
).run(now, now);
rejects(
  "INSERT INTO collections (id, author_id, title) VALUES ('c-empty', 'u1', '   ')",
  "blank collection title accepted",
);
db.prepare(
  "INSERT INTO collection_projects (collection_id, project_id, position, added_at) VALUES ('c1', 'p1', 0, ?)",
).run(now);
db.prepare("DELETE FROM collections WHERE id = 'c1'").run();
if (db.prepare("SELECT COUNT(*) AS n FROM collection_projects").get().n !== 0) {
  throw new Error("collection_projects retained rows after collection delete");
}
rejects(
  "UPDATE automated_reviews SET report_hash='hash' WHERE submission_id='s1'",
  "ambiguous hash-only report accepted",
);
rejects(
  "UPDATE automated_reviews SET report_cleaned_at='2026-11-03' WHERE submission_id='s1'",
  "cleanup without fingerprint accepted",
);
db.prepare(
  "UPDATE automated_reviews SET report_hash='hash', checked_at=?, report_cleaned_at=? WHERE submission_id='s1'",
).run(now, now);
rejects(
  "UPDATE automated_reviews SET report_r2_key='report.json' WHERE submission_id='s1'",
  "cleaned report kept live object pointer",
);

// Verify project_versions.external_links_summary CHECK constraint (0006).
db.prepare("UPDATE project_versions SET external_links_summary = ? WHERE id = 'r2'").run(
  JSON.stringify({
    schemaVersion: 1,
    totalLinks: 1,
    hostCount: 1,
    untrustedCount: 1,
    hasScriptLinks: false,
    highestRisk: "medium",
    truncated: true,
    hostGroups: [
      {
        hostname: "example.com",
        trustedOnly: false,
        hasScriptLinks: false,
        links: [{ url: "https://example.com/a", sources: ["description"], trusted: false }],
      },
    ],
  }),
);
db.prepare("UPDATE project_versions SET external_links_summary = NULL WHERE id = 'r2'").run();
for (const invalid of [
  "'not-json'",
  "'{}'",
  '\'{"schemaVersion":2,"totalLinks":0,"hostCount":0,"untrustedCount":0,"hasScriptLinks":false,"highestRisk":"none","hostGroups":[]}\'',
  '\'{"schemaVersion":1,"totalLinks":-1,"hostCount":0,"untrustedCount":0,"hasScriptLinks":false,"highestRisk":"none","hostGroups":[]}\'',
  '\'{"schemaVersion":1,"totalLinks":0,"hostCount":0,"untrustedCount":0,"hasScriptLinks":false,"highestRisk":"critical","hostGroups":[]}\'',
  '\'{"schemaVersion":1,"totalLinks":0,"hostCount":0,"untrustedCount":0,"hasScriptLinks":"no","highestRisk":"none","hostGroups":[]}\'',
  '\'{"schemaVersion":1,"totalLinks":0,"hostCount":0,"untrustedCount":0,"hasScriptLinks":false,"highestRisk":"none","truncated":"yes","hostGroups":[]}\'',
  '\'{"schemaVersion":1,"totalLinks":0,"hostCount":0,"untrustedCount":0,"hasScriptLinks":false,"highestRisk":"none","hostGroups":{}}\'',
]) {
  rejects(
    `UPDATE project_versions SET external_links_summary=${invalid} WHERE id='r2'`,
    `invalid external_links_summary ${invalid} accepted`,
  );
}

db.prepare("DELETE FROM project_versions WHERE id='r2'").run();
db.prepare("DELETE FROM projects WHERE id='p2'").run();

// Verify user_notifications constraints and unshown discovery cancellation trigger.
rejects(
  "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, payload) VALUES ('n-bad-kind', 'u1', 'unknown', 'k1', '{}')",
  "invalid notification kind accepted",
);
rejects(
  "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, payload) VALUES ('n-bad-json', 'u1', 'member_unbanned', 'k2', '[]')",
  "non-object notification payload accepted",
);
db.prepare(
  "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at) VALUES ('n1', 'u1', 'discovery_featured', 'discovery:b-cancel:p1', 'p1', '{\"pool\":\"hot\"}', '2026-10-22T00:00:00.000Z')",
).run();
rejects(
  "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, payload) VALUES ('n-dup', 'u1', 'member_unbanned', 'discovery:b-cancel:p1', '{}')",
  "duplicate notification dedupe_key accepted",
);
db.prepare(
  `INSERT INTO recommendation_batches
    (id, kind, status, scheduled_at, display_start_at, display_end_at, source_start_at, source_end_at, result)
   VALUES ('b-cancel', 'discovery', 'complete', '2026-10-22T00:00:00.000Z', '2026-10-22T00:00:00.000Z', '2026-10-22T04:00:00.000Z', '2026-10-15T00:00:00.000Z', '2026-10-22T00:00:00.000Z', '{"schemaVersion":1,"scoringVersion":"five-pool-v2","items":[]}')`,
).run();
db.prepare(
  `INSERT INTO recommendation_batch_activations (batch_id, hourly_mean, activated_at)
   VALUES ('b-cancel', '[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]', '2026-10-22T00:00:00.000Z')`,
).run();
db.prepare(
  "INSERT INTO recommendation_batch_eligibility (batch_id, project_id, project_version_id) VALUES ('b-cancel', 'p1', 'r1')",
).run();
db.prepare(
  "UPDATE recommendation_batch_eligibility SET ended_at = '2026-10-21T12:00:00.000Z' WHERE batch_id = 'b-cancel' AND project_id = 'p1'",
).run();
if (db.prepare("SELECT COUNT(*) AS n FROM user_notifications WHERE id = 'n1'").get().n !== 0) {
  throw new Error("unshown discovery notification was not cancelled on eligibility end");
}
db.prepare(
  "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at) VALUES ('n2', 'u1', 'discovery_featured', 'discovery:b-cancel:p1', 'p1', '{\"pool\":\"hot\"}', '2026-10-22T00:00:00.000Z')",
).run();
db.prepare(
  "UPDATE recommendation_batch_activations SET ended_at = '2026-10-22T00:00:00.000Z' WHERE batch_id = 'b-cancel'",
).run();
if (db.prepare("SELECT COUNT(*) AS n FROM user_notifications WHERE id = 'n2'").get().n !== 0) {
  throw new Error("unshown discovery notification was not cancelled on batch activation end");
}
db.prepare("DELETE FROM recommendation_batch_eligibility WHERE batch_id = 'b-cancel'").run();
db.prepare("DELETE FROM recommendation_batch_activations WHERE batch_id = 'b-cancel'").run();
db.prepare("DELETE FROM recommendation_batches WHERE id = 'b-cancel'").run();

let referencedProjectRejected = false;
try {
  db.prepare("DELETE FROM projects WHERE id = ?").run("p1");
} catch {
  referencedProjectRejected = true;
}
if (!referencedProjectRejected) throw new Error("referenced assets did not protect their project");
db.prepare(
  "UPDATE projects SET working_version_id=NULL,published_version_id=NULL,published_cover_asset_id=NULL WHERE id='p1'",
).run();
db.prepare("DELETE FROM assets WHERE project_id = ?").run("p1");
db.prepare("DELETE FROM automated_reviews WHERE submission_id = 's1'").run();
db.prepare("DELETE FROM submissions WHERE project_id='p1'").run();
db.prepare("DELETE FROM project_versions WHERE project_id='p1'").run();
db.prepare("DELETE FROM projects WHERE id = ?").run("p1");
for (const table of ["project_versions", "submissions", "project_search_tags"]) {
  const count = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  if (count !== 0) throw new Error(`${table} retained orphan rows (${count})`);
}

console.log(
  `schema ok: ${expectedTables.length} tables, six-category taxonomy + ordinary tag integrity, FTS + short search, protected asset references`,
);
