import { env, SELF } from "cloudflare:test";
import { exports as workerExports } from "cloudflare:workers";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { DataEnv } from "../src/data/storage-guard";

import { applySchema } from "./support/schema";
import { splitSql } from "./support/sql";

const bindings = env as unknown as DataEnv;
const now = "2026-10-21T00:00:00.000Z";

async function tokenHash(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function seedSession(token: string, userId: string) {
  await bindings.DB.prepare(`
    INSERT INTO sessions (token_hash, user_id, session_version, expires_at, created_at, last_seen_at)
    VALUES (?, ?, 1, '2099-01-01T00:00:00.000Z', ?, ?)
  `)
    .bind(await tokenHash(token), userId, now, now)
    .run();
}

async function seed() {
  const statements = splitSql(`
    INSERT INTO users (id, username, global_name, role, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES
      ('owner', 'owner', 'Owner', 'owner', '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('reviewer', 'reviewer', 'Reviewer', 'reviewer', '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('member', 'member', 'Member', 'member', '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}');
    INSERT INTO projects
      (id, author_id, visibility, updated_at)
    VALUES ('p1', 'member', 'private', '${now}');
    INSERT INTO project_versions
      (id, project_id, version_no, title, description, project_type, included_types,
       tags, manifest_hash, created_by, created_at)
    VALUES ('r1', 'p1', 1, 'Submitted title', 'Submitted description', '世界与事件', '["玩法机制"]',
      '["submitted"]', 'manifest-1', 'member', '${now}');
    UPDATE projects SET working_version_id = 'r1' WHERE id = 'p1';
    INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
    VALUES ('a1', 'p1', 'r1', 'worldbook', 'projects/p1/r1/worldbook.json', 'hash', 12,
      'application/json', '${now}');
    INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
    VALUES ('a2', 'p1', 'r1', 'cover', 'covers/p1/r1-cover.webp', 'hash2', 3,
      'image/webp', '${now}');
    INSERT INTO submissions
      (id, project_id, version_id, status, submitted_by, submitted_at)
    VALUES ('s1', 'p1', 'r1', 'pending', 'member', '${now}');
    INSERT INTO automated_reviews(submission_id,status,client_gate,client_checker_version,checker_version)
    VALUES ('s1','needs_human','warn','client-1','checker-1');
  `);
  for (const statement of statements) await bindings.DB.prepare(statement).run();
  await bindings.R2.put("covers/p1/r1-cover.webp", new Uint8Array([1, 2, 3]));
  await bindings.R2.put(
    "projects/p1/r1/worldbook.json",
    JSON.stringify({ entries: { 0: { uid: 1, comment: "Entry", content: "hello" } } }),
  );
  await seedSession("owner-token", "owner");
  await seedSession("reviewer-token", "reviewer");
  await seedSession("member-token", "member");
}

function request(path: string, token = "reviewer-token", init?: RequestInit) {
  return SELF.fetch("https://workshop.test/api/v1/admin" + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  await bindings.DB.exec(
    "DELETE FROM audit_events; DELETE FROM manual_reviews; DELETE FROM automated_reviews; DELETE FROM submissions; UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL; DELETE FROM assets; DELETE FROM project_versions; DELETE FROM projects; DELETE FROM sessions; DELETE FROM users;",
  );
  await seed();
});

describe("admin review and publishing", () => {
  it("requires reviewer access and lists the queue", async () => {
    await expect((await request("/submissions", "member-token")).status).toBe(403);
    const response = await request("/submissions?status=pending");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      items: [
        {
          id: "s1",
          projectTitle: "Submitted title",
          projectVisibility: "private",
          gate: "warn",
          checkerVersion: "client-1",
        },
      ],
    });
  });

  it("refuses to approve an update when a published project is hidden", async () => {
    await bindings.DB.batch([
      bindings.DB.prepare(
        `INSERT INTO project_versions
          (id, project_id, version_no, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
         VALUES ('r0', 'p1', 0, 'Published title', 'Published description', '世界与事件', '["玩法机制"]', '["published"]', 'manifest-0', 'member', ?)`,
      ).bind(now),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r0', visibility = 'private' WHERE id = 'p1'"),
      bindings.DB.prepare("UPDATE submissions SET base_published_version_id = 'r0' WHERE id = 's1'"),
    ]);

    const response = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    });
    expect(response.status).toBe(409);

    const project = await bindings.DB.prepare(
      "SELECT published_version_id, visibility FROM projects WHERE id = 'p1'",
    ).first<{
      published_version_id: string | null;
      visibility: string;
    }>();
    expect(project).toEqual({ published_version_id: "r0", visibility: "private" });
  });

  it("restricts rechecks to reviewers and queues an unresolved submission", async () => {
    expect((await request("/submissions/s1/recheck", "member-token", { method: "POST" })).status).toBe(403);
    expect((await request("/submissions/missing/recheck", "reviewer-token", { method: "POST" })).status).toBe(404);
    const response = await request("/submissions/s1/recheck", "reviewer-token", { method: "POST" });
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ ok: true, status: "queued" });
  });

  it("allows only one concurrent reviewer recheck", async () => {
    const results = await Promise.all([
      workerExports.DataService.authorAdminRecheck("Bearer reviewer-token", "s1"),
      workerExports.DataService.authorAdminRecheck("Bearer owner-token", "s1"),
    ]);
    expect(results.map((result) => result.kind).sort()).toEqual(["ok", "running"]);

    const submission = await bindings.DB.prepare(
      "SELECT s.status, ar.status AS check_status, ar.checker_version FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.id = 's1'",
    ).first<Record<string, unknown>>();
    expect(submission).toEqual({ status: "pending", check_status: "queued", checker_version: null });
  });

  it("lists multiple statuses in one request and paginates with a keyset cursor", async () => {
    const statements = splitSql(`
      INSERT INTO projects (id, author_id, visibility, updated_at)
      VALUES ('p2', 'member', 'private', '2026-10-21T00:00:01.000Z');
      INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by)
      VALUES ('r2', 'p2', 1, 'Second project', '世界与事件', 'member');
      UPDATE projects SET working_version_id = 'r2' WHERE id = 'p2';
      INSERT INTO submissions
        (id, project_id, version_id, status, submitted_by, submitted_at)
      VALUES ('s2', 'p2', 'r2', 'checking', 'member', '2026-10-21T00:00:01.000Z');
      INSERT INTO automated_reviews(submission_id,status,client_gate,client_checker_version)
      VALUES ('s2','queued','warn','checker-1');
    `);
    for (const statement of statements) await bindings.DB.prepare(statement).run();

    const defaultPage = await request("/submissions");
    expect(defaultPage.status).toBe(200);
    await expect(defaultPage.json()).resolves.toMatchObject({ items: [{ id: "s1" }] });

    const first = await request("/submissions?status=pending,checking&limit=1");
    expect(first.status).toBe(200);
    const firstPage = (await first.json()) as {
      counts: Record<string, number>;
      items: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.items.map((item) => item.id)).toEqual(["s1"]);
    expect(firstPage.counts).toMatchObject({ pending: 1, checking: 1 });
    expect(firstPage.nextCursor).toEqual(expect.any(String));

    const second = await request(
      `/submissions?status=pending,checking&limit=1&cursor=${encodeURIComponent(firstPage.nextCursor ?? "")}`,
    );
    expect(second.status).toBe(200);
    await expect(second.json()).resolves.toMatchObject({ items: [{ id: "s2" }], nextCursor: null });
  });

  it("returns detail metadata without file contents", async () => {
    const response = await request("/submissions/s1");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      version: Record<string, unknown>;
      assets: Array<Record<string, unknown>>;
    };
    expect(body.version).toMatchObject({
      id: "r1",
      manifestHash: "manifest-1",
      projectType: "世界与事件",
      includedTypes: ["玩法机制"],
      searchTags: ["submitted"],
    });
    expect(body.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "worldbook", r2Key: "projects/p1/r1/worldbook.json" }),
        expect.objectContaining({ kind: "cover", r2Key: "covers/p1/r1-cover.webp" }),
      ]),
    );
    expect(body.assets[0]).not.toHaveProperty("content");
  });

  it("serves the submission cover to reviewers but not members", async () => {
    expect((await request("/submissions/s1/files/cover", "member-token")).status).toBe(403);
    const response = await request("/submissions/s1/files/cover");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it.each(["2026-03-30T03:45:07.000Z", null])(
    "approves atomically and switches the published pointer (previous date: %s)",
    async (initialPublishedAt) => {
      const response = await request("/submissions/s1/review", "reviewer-token", {
        method: "POST",
        body: JSON.stringify({ decision: "approve" }),
        headers: { "content-type": "application/json" },
      });
      expect(response.status).toBe(201);
      const project = await bindings.DB.prepare(
        "SELECT published_version_id, published_at, published_updated_at, visibility, row_version FROM projects WHERE id = 'p1'",
      ).first<Record<string, unknown>>();
      expect(project).toMatchObject({
        published_version_id: "r1",
        visibility: "public",
        row_version: 2,
      });
      const submission = await bindings.DB.prepare("SELECT resolved_at FROM submissions WHERE id = 's1'").first<{
        resolved_at: string;
      }>();
      expect(submission?.resolved_at).toEqual(expect.any(String));
      expect(project?.published_at).toBe(submission?.resolved_at);
      expect(project?.published_updated_at).toBe(submission?.resolved_at);
      const review = await bindings.DB.prepare(
        "SELECT manifest_hash, checker_version FROM manual_reviews WHERE submission_id = 's1'",
      ).first<Record<string, unknown>>();
      expect(review).toMatchObject({ manifest_hash: "manifest-1", checker_version: "checker-1" });

      // Approving a second version must preserve initial published_at while advancing published_updated_at.
      const previousUpdatedAt = "2026-03-30T03:45:07.000Z";
      await bindings.DB.prepare("UPDATE projects SET published_at = ?, published_updated_at = ? WHERE id = 'p1'")
        .bind(initialPublishedAt, previousUpdatedAt)
        .run();
      await bindings.DB.prepare(
        "INSERT INTO project_versions (id, project_id, version_no, title, project_type, manifest_hash, created_by) VALUES ('r2', 'p1', 2, 'Title v2', '角色', 'manifest-2', 'member')",
      ).run();
      await bindings.DB.prepare(
        "INSERT INTO submissions (id, project_id, version_id, base_published_version_id, status, submitted_by) VALUES ('s2', 'p1', 'r2', 'r1', 'pending', 'member')",
      ).run();
      await bindings.DB.prepare(
        "INSERT INTO automated_reviews (submission_id, status, client_gate, checker_version, report_hash, report_r2_key, checked_at) VALUES ('s2', 'needs_human', 'pass', 'checker-1', 'hash-2', 'reports/s2/hash-2.json', '2026-10-21T00:00:00.000Z')",
      ).run();
      const second = await request("/submissions/s2/review", "reviewer-token", {
        method: "POST",
        body: JSON.stringify({ decision: "approve" }),
        headers: { "content-type": "application/json" },
      });
      expect(second.status).toBe(201);
      const updated = await bindings.DB.prepare(
        "SELECT published_version_id, published_at, published_updated_at, visibility FROM projects WHERE id = 'p1'",
      ).first<{
        published_version_id: string;
        published_at: string | null;
        published_updated_at: string;
        visibility: string;
      }>();
      expect(updated?.published_version_id).toBe("r2");
      expect(updated?.visibility).toBe("public");
      expect(updated?.published_at).toBe(initialPublishedAt);
      expect(updated?.published_updated_at).not.toBe(previousUpdatedAt);
    },
  );

  it("rejects a review bound to the wrong revision or hash without writing", async () => {
    const wrong = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve", versionId: "other", manifestHash: "manifest-1" }),
      headers: { "content-type": "application/json" },
    });
    expect(wrong.status).toBe(409);
    const wrongHash = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve", manifestHash: "other" }),
      headers: { "content-type": "application/json" },
    });
    expect(wrongHash.status).toBe(409);
    const reviews = await bindings.DB.prepare("SELECT COUNT(*) AS n FROM manual_reviews").first<{ n: number }>();
    expect(reviews?.n).toBe(0);
    const project = await bindings.DB.prepare("SELECT published_version_id FROM projects WHERE id = 'p1'").first<{
      published_version_id: string | null;
    }>();
    expect(project?.published_version_id).toBeNull();
  });

  it("requires a reason when the server checker blocked even if the client gate passed", async () => {
    await bindings.DB.prepare(
      `UPDATE automated_reviews SET route_gate = 'block', status = 'needs_human' WHERE submission_id = 's1'`,
    ).run();
    const missing = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve" }),
      headers: { "content-type": "application/json" },
    });
    expect(missing.status).toBe(400);
    const approved = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve", reason: "人工复核通过" }),
      headers: { "content-type": "application/json" },
    });
    expect(approved.status).toBe(201);
    const decision = await bindings.DB.prepare(
      "SELECT decision, reason FROM manual_reviews WHERE submission_id = 's1'",
    ).first<{ decision: string; reason: string }>();
    expect(decision).toEqual({ decision: "approve", reason: "人工复核通过" });
  });

  it("stores the server review checker revision instead of the client value", async () => {
    await bindings.DB.prepare(
      "UPDATE automated_reviews SET checker_version = 'server-review-1' WHERE submission_id = 's1'",
    ).run();
    const response = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve" }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(201);
    const review = await bindings.DB.prepare(
      "SELECT checker_version FROM manual_reviews WHERE submission_id = 's1'",
    ).first<{
      checker_version: string;
    }>();
    expect(review?.checker_version).toBe("server-review-1");
  });

  it("ignores client-supplied checker version and report fields", async () => {
    const response = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve", checkerVersion: "forged", report: { forged: true } }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(201);
    const review = await bindings.DB.prepare(
      "SELECT checker_version FROM manual_reviews WHERE submission_id = 's1'",
    ).first<{
      checker_version: string | null;
    }>();
    expect(review).toEqual({ checker_version: "checker-1" });
  });

  it("returns content diff and queues an explicit recheck", async () => {
    const diff = await request("/submissions/s1/diff");
    expect(diff.status).toBe(200);
    await expect(diff.json()).resolves.toMatchObject({
      versionId: "r1",
      previousVersionId: null,
      worldbook: { added: [{ entryKey: expect.any(String) }], unchanged: 0 },
    });

    // The HTTP route starts the checker in the background; queue directly so
    // its state can be inspected before any checker claims the submission.
    const recheck = await workerExports.DataService.authorAdminRecheck("Bearer reviewer-token", "s1");
    expect(recheck).toMatchObject({ kind: "ok" });
    const row = await bindings.DB.prepare(
      "SELECT s.status, ar.status AS check_status FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.id = 's1'",
    ).first<Record<string, unknown>>();
    expect(row).toMatchObject({ status: "pending", check_status: "queued" });
  });

  it("maps checker findings to message and file and keeps distinct entries apart", async () => {
    const report = (findings: unknown[]) => JSON.stringify({ findings });
    await bindings.DB.prepare(`INSERT INTO project_versions
      (id, project_id, version_no, title, project_type, created_by) VALUES ('r0', 'p1', 0, 'Previous public version', '世界与事件', 'member')`).run();
    await bindings.DB.prepare("UPDATE submissions SET base_published_version_id = 'r0' WHERE id = 's1'").run();
    await bindings.DB.prepare(`
      INSERT INTO submissions (id, project_id, version_id, status, submitted_by, submitted_at)
      VALUES ('s0', 'p1', 'r0', 'approved', 'member', '2026-10-20T00:00:00.000Z')
    `).run();
    await bindings.DB.prepare(`INSERT INTO automated_reviews(submission_id,status,client_gate)
      VALUES ('s0','done','warn')`).run();
    const oldReport = report([
      {
        ruleId: "L1",
        severity: "high",
        title: "未闭合的 EJS 标签",
        detail: "旧 detail",
        book: "worldbook.json",
        entry: "序章",
        entryId: "0:worldbook.json:1",
        line: 1,
      },
      {
        ruleId: "L2",
        severity: "warn",
        title: "旧标题",
        detail: "旧说明",
        book: "worldbook.json",
        entry: "序章",
        entryId: "0:worldbook.json:1",
        line: 2,
      },
      {
        ruleId: "L3",
        severity: "warn",
        title: "将被移除",
        book: "worldbook.json",
        entry: "附录",
        entryId: "0:worldbook.json:2",
        line: 3,
      },
    ]);
    const oldHash = await tokenHash(oldReport);
    await bindings.R2.put(`reports/s0/${oldHash}.json`, oldReport);
    await bindings.DB.prepare(
      `UPDATE automated_reviews SET report_r2_key=?,report_hash=?,checker_version='rev-1' WHERE submission_id='s0'`,
    )
      .bind(`reports/s0/${oldHash}.json`, oldHash)
      .run();
    const newReport = report([
      {
        ruleId: "L1",
        severity: "high",
        title: "未闭合的 EJS 标签",
        detail: "旧 detail",
        book: "worldbook.json",
        entry: "序章",
        entryId: "0:worldbook.json:1",
        line: 1,
      },
      {
        ruleId: "L2",
        severity: "high",
        title: "新标题",
        detail: "新说明",
        book: "worldbook.json",
        entry: "序章",
        entryId: "0:worldbook.json:1",
        line: 2,
      },
      {
        ruleId: "U1",
        severity: "warn",
        title: "外部资源需要确认",
        detail: "https://cdn.example/x.png",
        book: "worldbook.json",
        entry: "终章",
        entryId: "0:worldbook.json:3",
        line: 4,
      },
      {
        ruleId: "L1",
        severity: "high",
        title: "另一个条目的未闭合标签",
        book: "worldbook.json",
        entry: "外传",
        entryId: "0:worldbook.json:4",
        line: 1,
      },
    ]);
    const newHash = await tokenHash(newReport);
    await bindings.R2.put(`reports/s1/${newHash}.json`, newReport);
    await bindings.DB.prepare(
      `UPDATE automated_reviews SET report_r2_key=?,report_hash=?,checker_version='rev-1' WHERE submission_id='s1'`,
    )
      .bind(`reports/s1/${newHash}.json`, newHash)
      .run();
    const diff = await request("/submissions/s1/diff");
    expect(diff.status).toBe(200);
    const body = (await diff.json()) as {
      findings: Record<
        "accepted" | "changed" | "added" | "removed",
        { ruleId: string; severity: string; message: string; file: string | null; line: number | null }[]
      >;
    };
    expect(body.findings.accepted).toEqual([
      {
        ruleId: "L1",
        severity: "high",
        message: "未闭合的 EJS 标签",
        file: "worldbook.json · 序章",
        line: 1,
      },
    ]);
    expect(body.findings.changed).toHaveLength(1);
    expect(body.findings.changed[0]).toMatchObject({
      ruleId: "L2",
      severity: "high",
      message: "新标题",
      file: "worldbook.json · 序章",
      line: 2,
    });
    expect(body.findings.added.map((finding) => `${finding.ruleId}@${finding.file}:${finding.line}`)).toEqual([
      "U1@worldbook.json · 终章:4",
      "L1@worldbook.json · 外传:1",
    ]);
    expect(body.findings.added[0]?.message).toBe("外部资源需要确认");
    expect(body.findings.removed).toHaveLength(1);
    expect(body.findings.removed[0]).toMatchObject({
      ruleId: "L3",
      message: "将被移除",
      file: "worldbook.json · 附录",
    });
  });

  it("distinguishes cleaned, never generated, and unexpectedly missing reports", async () => {
    const initial = await request("/submissions/s1");
    expect(initial.status).toBe(200);
    await expect(initial.json()).resolves.toMatchObject({
      submission: { checkReport: null, checkReportHash: null, reportCleanedAt: null },
    });
    const hash = await tokenHash('{"routeGate":"block"}');
    const key = `reports/s1/${hash}.json`;
    await bindings.DB.prepare(`UPDATE automated_reviews SET status='done', route_gate='block', checker_version='checker',
      checked_at='2026-10-20T00:00:00.000Z', duration_ms=42, report_hash=?, report_cleaned_at='2026-10-21T00:00:00.000Z'
      WHERE submission_id='s1'`)
      .bind(hash)
      .run();
    const cleaned = await request("/submissions/s1");
    expect(cleaned.status).toBe(200);
    await expect(cleaned.json()).resolves.toMatchObject({
      submission: {
        checkReport: null,
        checkReportHash: hash,
        reportCleanedAt: "2026-10-21T00:00:00.000Z",
        routeGate: "block",
        checkerVersion: "checker",
        checkedAt: "2026-10-20T00:00:00.000Z",
        durationMs: 42,
      },
    });
    const diff = await request("/submissions/s1/diff");
    expect(diff.status).toBe(200);
    await expect(diff.json()).resolves.toMatchObject({ findings: null });
    await bindings.DB.prepare(
      "UPDATE automated_reviews SET report_r2_key=?, report_cleaned_at=NULL WHERE submission_id='s1'",
    )
      .bind(key)
      .run();
    expect((await request("/submissions/s1")).status).toBe(500);
  });

  it("requires a reject reason and exposes it to the author", async () => {
    const missing = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "reject" }),
      headers: { "content-type": "application/json" },
    });
    expect(missing.status).toBe(400);
    const rejected = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "reject", reason: "unsafe" }),
      headers: { "content-type": "application/json" },
    });
    expect(rejected.status).toBe(201);

    const headers = { authorization: "Bearer member-token" };
    const mine = await SELF.fetch(new URL("/api/v1/me/projects", "https://workshop.test").toString(), { headers });
    expect(mine.status).toBe(200);
    await expect(mine.json()).resolves.toMatchObject({
      items: [
        {
          project: { id: "p1" },
          latestSubmission: { status: "rejected", decision: "reject", reason: "unsafe" },
        },
      ],
    });
    const history = await SELF.fetch(
      new URL("/api/v1/me/projects/p1/submissions", "https://workshop.test").toString(),
      { headers },
    );
    expect(history.status).toBe(200);
    await expect(history.json()).resolves.toMatchObject({
      items: [{ status: "rejected", reason: "unsafe" }],
    });
  });

  it("rejects without changing the published pointer and prevents double review", async () => {
    const first = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "reject", reason: "unsafe" }),
      headers: { "content-type": "application/json" },
    });
    expect(first.status).toBe(201);
    const second = await request("/submissions/s1/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve" }),
      headers: { "content-type": "application/json" },
    });
    expect(second.status).toBe(409);
    const project = await bindings.DB.prepare("SELECT published_version_id FROM projects WHERE id = 'p1'").first<{
      published_version_id: string | null;
    }>();
    expect(project?.published_version_id).toBeNull();
  });

  it("invalidates changed member sessions and guards the last owner", async () => {
    const changed = await request("/members/reviewer/role", "owner-token", {
      method: "PUT",
      body: JSON.stringify({ role: "member" }),
      headers: { "content-type": "application/json" },
    });
    expect(changed.status).toBe(200);
    expect((await request("/submissions", "reviewer-token")).status).toBe(401);
    const lastOwner = await request("/members/owner/role", "owner-token", {
      method: "PUT",
      body: JSON.stringify({ role: "member" }),
      headers: { "content-type": "application/json" },
    });
    expect(lastOwner.status).toBe(409);
  });

  it("exposes start-pack submission evidence files and structured start diff", async () => {
    const startPack = JSON.stringify({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "cw:p1",
      name: "[工坊] 审核设定包",
      officialContentVersion: "1.0.0",
      contents: [],
      openings: [
        {
          id: "op-1",
          name: "星落之子",
          text: { value: "陨星坠落荒原。", mode: "required" },
          character: {},
          selections: [],
        },
      ],
    });
    await bindings.DB.prepare(`
      INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
      VALUES ('a-start', 'p1', 'r1', 'start', 'projects/p1/r1/start.json', 'hash-start', ?, 'application/json', ?)
    `)
      .bind(new TextEncoder().encode(startPack).byteLength, now)
      .run();
    await bindings.R2.put("projects/p1/r1/start.json", startPack);

    const fileRes = await request("/submissions/s1/files/start");
    expect(fileRes.status).toBe(200);
    await expect(fileRes.text()).resolves.toBe(startPack);

    const diffRes = await request("/submissions/s1/diff");
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as {
      start: { added: Array<{ entryKey: string; name: string }> };
    };
    expect(diffBody.start.added).toMatchObject([
      { entryKey: "opening:op-1", name: "[工坊] 审核设定包 · 开局：星落之子" },
    ]);
  });

  it("exposes parsed version.variableUsage on admin submission detail", async () => {
    const emptyRes = await request("/submissions/s1");
    expect(emptyRes.status).toBe(200);
    await expect(emptyRes.json()).resolves.toMatchObject({
      version: { id: "r1", variableUsage: null },
    });

    const usage = {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.冒险手记", access: "write", source: "manual" }],
    };
    await bindings.DB.prepare("UPDATE project_versions SET variable_usage = ? WHERE id = 'r1'")
      .bind(JSON.stringify(usage))
      .run();

    const populatedRes = await request("/submissions/s1");
    expect(populatedRes.status).toBe(200);
    await expect(populatedRes.json()).resolves.toMatchObject({
      version: { id: "r1", variableUsage: usage },
    });
  });

  it("keeps modified-entry findings and high-risk M1-M4/red-VAR1 out of diff.findings.accepted, and guards CHECKER-LIMIT and unindexable baselines", async () => {
    const baseWb = JSON.stringify({
      entries: [
        { uid: 1, comment: "ModEntry", content: "<% function a(){} %>\nv1" },
        { uid: 2, comment: "HighRisk", content: "<% eval('1'); setMessageVar('stat_data.关系列表', {}); %>" },
        { uid: 3, comment: "StableLow", content: "<% function b(){} %>" },
      ],
    });
    const nextWb = JSON.stringify({
      entries: [
        { uid: 1, comment: "ModEntry", content: "<% function a(){} %>\nv2 modified" },
        { uid: 2, comment: "HighRisk", content: "<% eval('1'); setMessageVar('stat_data.关系列表', {}); %>" },
        { uid: 3, comment: "StableLow", content: "<% function b(){} %>" },
      ],
    });

    await bindings.DB.prepare(
      `INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by)
       VALUES ('r0', 'p1', 0, 'Base', '世界与事件', 'member')`,
    ).run();
    await bindings.DB.prepare(
      `INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
       VALUES ('a0', 'p1', 'r0', 'worldbook', 'projects/p1/r0/worldbook.json', 'h0', ?, 'application/json', ?)`,
    )
      .bind(baseWb.length, now)
      .run();
    await bindings.R2.put("projects/p1/r0/worldbook.json", baseWb);
    await bindings.R2.put("projects/p1/r1/worldbook.json", nextWb);
    await bindings.DB.prepare("UPDATE submissions SET base_published_version_id = 'r0' WHERE id = 's1'").run();
    await bindings.DB.prepare(
      `INSERT INTO submissions (id, project_id, version_id, status, submitted_by, submitted_at)
       VALUES ('s0', 'p1', 'r0', 'approved', 'member', '2026-10-20T00:00:00.000Z')`,
    ).run();

    const sharedFindings = [
      {
        ruleId: "L3",
        severity: "high",
        title: "ModEntry L3",
        book: "worldbook.json",
        entry: "ModEntry",
        carrierKind: "worldbook",
        rawKey: { kind: "worldbook", container: "array", index: 0 },
        line: 1,
        index: 3,
      },
      {
        ruleId: "M1",
        severity: "high",
        title: "HighRisk M1",
        book: "worldbook.json",
        entry: "HighRisk",
        carrierKind: "worldbook",
        rawKey: { kind: "worldbook", container: "array", index: 1 },
        line: 1,
        index: 3,
      },
      {
        ruleId: "VAR1",
        severity: "high",
        title: "HighRisk red VAR1",
        book: "worldbook.json",
        entry: "HighRisk",
        carrierKind: "worldbook",
        rawKey: { kind: "worldbook", container: "array", index: 1 },
        line: 1,
        index: 14,
        riskEvidence: { variableScope: "stat_data", variablePath: "关系列表", wideScopeTier: "red" },
      },
      {
        ruleId: "L3",
        severity: "high",
        title: "StableLow L3",
        book: "worldbook.json",
        entry: "StableLow",
        carrierKind: "worldbook",
        rawKey: { kind: "worldbook", container: "array", index: 2 },
        line: 1,
        index: 3,
      },
    ];
    const reportJson = JSON.stringify({ findings: sharedFindings });
    const reportHash = await tokenHash(reportJson);
    await bindings.R2.put(`reports/s0/${reportHash}.json`, reportJson);
    await bindings.R2.put(`reports/s1/${reportHash}.json`, reportJson);
    await bindings.DB.prepare(
      `INSERT INTO automated_reviews (submission_id, status, client_gate, checker_version, report_r2_key, report_hash)
       VALUES ('s0', 'done', 'block', 'rev-same', ?, ?)`,
    )
      .bind(`reports/s0/${reportHash}.json`, reportHash)
      .run();
    await bindings.DB.prepare(
      `UPDATE automated_reviews SET checker_version = 'rev-same', report_r2_key = ?, report_hash = ? WHERE submission_id = 's1'`,
    )
      .bind(`reports/s1/${reportHash}.json`, reportHash)
      .run();

    const diffRes = await request("/submissions/s1/diff");
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as {
      findingBaseline: { available: boolean; reason?: string; baselineFingerprints?: string[] };
      findings: {
        accepted: Array<{ ruleId: string; message: string }>;
        changed: Array<{ ruleId: string; message: string }>;
      };
    };
    expect(diffBody.findingBaseline.available).toBe(true);
    // Only unmodified low-risk L3 lands in accepted; modified-entry L3, unmodified M1 and red VAR1 stay in changed.
    expect(diffBody.findings.accepted.map((f) => f.message)).toEqual(["StableLow L3"]);
    expect(diffBody.findings.changed.map((f) => f.message)).toEqual(
      expect.arrayContaining(["ModEntry L3", "HighRisk M1", "HighRisk red VAR1"]),
    );

    // Guard 1: current report containing CHECKER-LIMIT must mark findingBaseline unavailable (checker_limit).
    const limitCurrentJson = JSON.stringify({
      findings: [{ ruleId: "CHECKER-LIMIT", severity: "high", title: "limit" }],
    });
    const limitCurrentHash = await tokenHash(limitCurrentJson);
    await bindings.R2.put(`reports/s1/${limitCurrentHash}.json`, limitCurrentJson);
    await bindings.DB.prepare(
      `UPDATE automated_reviews SET report_r2_key = ?, report_hash = ? WHERE submission_id = 's1'`,
    )
      .bind(`reports/s1/${limitCurrentHash}.json`, limitCurrentHash)
      .run();
    const limitDiffRes = await request("/submissions/s1/diff");
    expect(limitDiffRes.status).toBe(200);
    const limitDiffBody = (await limitDiffRes.json()) as {
      findingBaseline: { available: boolean; source: string; reason?: string; baselineFingerprints?: string[] };
    };
    expect(limitDiffBody.findingBaseline).toMatchObject({
      available: false,
      source: "unavailable",
      reason: "checker_limit",
    });
    expect(limitDiffBody.findingBaseline.baselineFingerprints).toBeUndefined();

    // Guard 2: unindexable baseline asset (corrupt JSON) must mark findingBaseline unavailable instead of emitting legacy findingKeys.
    await bindings.DB.prepare(
      `UPDATE automated_reviews SET report_r2_key = ?, report_hash = ? WHERE submission_id = 's1'`,
    )
      .bind(`reports/s1/${reportHash}.json`, reportHash)
      .run();
    await bindings.R2.put("projects/p1/r0/worldbook.json", "{not valid json");
    const corruptDiffRes = await request("/submissions/s1/diff");
    expect(corruptDiffRes.status).toBe(200);
    const corruptDiffBody = (await corruptDiffRes.json()) as {
      findingBaseline: { available: boolean; source: string; reason?: string; baselineFingerprints?: string[] };
    };
    expect(corruptDiffBody.findingBaseline).toMatchObject({
      available: false,
      source: "unavailable",
      reason: "missing_report",
    });
    expect(corruptDiffBody.findingBaseline.baselineFingerprints).toBeUndefined();
  });
});
