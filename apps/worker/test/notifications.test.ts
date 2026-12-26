import { env, SELF } from "cloudflare:test";
import { CURRENT_POLICY_VERSION, deriveOpportunityWindows } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isReadOnlyRequest } from "../src/http/helpers.js";
import { autoPublishContentReview } from "../src/storage/content-reviews.js";
import { pruneExpiredNotifications } from "../src/storage/notifications.js";
import { buildRecommendationBatch } from "../src/storage/recommendation-batches.js";
import { hashSessionToken } from "../src/storage/sessions.js";
import { FIXED_TRAFFIC_PROFILE } from "../src/traffic-profile.js";
import { applySchema } from "./support/schema";

const bindings = env as unknown as { DB: D1Database };
const expiresAt = "2099-01-01T00:00:00.000Z";
let seedNow = "";

async function seedSession(token: string, userId: string) {
  await bindings.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, session_version, created_at, last_seen_at, expires_at) VALUES (?, ?, 1, ?, ?, ?)",
  )
    .bind(await hashSessionToken(token), userId, seedNow, seedNow, expiresAt)
    .run();
}

async function apiFetch(path: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return SELF.fetch(new URL(path, "https://workshop.test").toString(), { ...init, headers });
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  seedNow = new Date(Date.now() - 60_000).toISOString();
  await bindings.DB.exec(`
    DELETE FROM user_notifications;
    DELETE FROM audit_events;
    DELETE FROM manual_reviews;
    DELETE FROM automated_reviews;
    DELETE FROM submissions;
    DELETE FROM recommendations;
    DELETE FROM recommendation_batch_eligibility;
    DELETE FROM recommendation_batch_activations;
    DELETE FROM recommendation_batches;
    DELETE FROM project_subscriptions;
    DELETE FROM project_likes;
    DELETE FROM project_metrics_daily;
    DELETE FROM download_daily_stats;
    UPDATE projects SET working_version_id=NULL, published_version_id=NULL, published_cover_asset_id=NULL;
    DELETE FROM assets;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM sessions;
    DELETE FROM users;
  `);

  const users = [
    ["author", "author", "创作者甲", "member", 0, 1, CURRENT_POLICY_VERSION, seedNow, null, null],
    ["player", "player", "玩家乙", "member", 0, 1, CURRENT_POLICY_VERSION, seedNow, null, null],
    ["featured", "featured", "精选丙", "member", 1, 1, CURRENT_POLICY_VERSION, seedNow, null, null],
    ["reviewer", "reviewer", "审核员丁", "reviewer", 0, 1, CURRENT_POLICY_VERSION, seedNow, null, null],
    ["owner", "owner", "站长戊", "owner", 0, 1, CURRENT_POLICY_VERSION, seedNow, null, null],
    ["unconfirmed", "unconfirmed", "未签用户", "member", 0, 1, null, null, null, null],
  ] as const;

  for (const row of users) {
    await bindings.DB.prepare(
      `INSERT INTO users (id, username, global_name, role, is_featured_creator, in_home_guild, policy_accepted_version, policy_accepted_at, banned_at, ban_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(...row, seedNow, seedNow)
      .run();
  }

  await seedSession("author-token", "author");
  await seedSession("player-token", "player");
  await seedSession("featured-token", "featured");
  await seedSession("reviewer-token", "reviewer");
  await seedSession("owner-token", "owner");
  await seedSession("unconfirmed-token", "unconfirmed");

  await bindings.DB.prepare(
    `INSERT INTO projects (id, author_id, visibility, created_at, updated_at)
     VALUES ('p1', 'author', 'public', ?, ?)`,
  )
    .bind(seedNow, seedNow)
    .run();
  await bindings.DB.prepare(
    `INSERT INTO project_versions (id, project_id, version_no, version_label, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
     VALUES ('v1', 'p1', 1, '1.0', '测试作品', '简介', '角色', '[]', '[]', 'hash-v1', 'author', ?)`,
  )
    .bind(seedNow)
    .run();
  await bindings.DB.prepare(
    "UPDATE projects SET working_version_id='v1', published_version_id='v1', published_at=?, published_updated_at=? WHERE id='p1'",
  )
    .bind(seedNow, seedNow)
    .run();
});

describe("user inbox notifications", () => {
  it("marks notification and pure read-only GET endpoints read-only and write-capable endpoints barrier-guarded", () => {
    expect(isReadOnlyRequest("GET", "/api/v1/me/notifications")).toBe(true);
    expect(isReadOnlyRequest("GET", "/api/v1/me/notifications/unread")).toBe(true);
    expect(isReadOnlyRequest("POST", "/api/v1/me/notifications/read")).toBe(false);
    expect(isReadOnlyRequest("GET", "/api/v1/turnstile/config")).toBe(true);
    expect(isReadOnlyRequest("GET", "/api/v1/public-assets/covers/abc.webp")).toBe(true);
    expect(isReadOnlyRequest("GET", "/api/v1/downloads/p1/v1/worldbook")).toBe(false);
    expect(isReadOnlyRequest("GET", "/api/v1/projects/p1/preview/variables")).toBe(false);
    expect(isReadOnlyRequest("GET", "/api/v1/projects/p1/versions/v1/files/cover")).toBe(false);
    expect(isReadOnlyRequest("GET", "/api/v1/assets/covers/abc.webp")).toBe(false);
    expect(isReadOnlyRequest("POST", "/api/v1/projects/p1/acquisitions")).toBe(false);
    expect(isReadOnlyRequest("PUT", "/api/v1/projects/p1/gallery/1")).toBe(false);
  });

  it("notifies author on auto-publish, manual approve, and manual reject without leaking reviewer identity", async () => {
    await bindings.DB.prepare(
      `INSERT INTO project_versions (id, project_id, version_no, version_label, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
       VALUES ('v2', 'p1', 2, '1.1', '测试作品', '简介', '角色', '[]', '[]', 'hash-v2', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO submissions (id, project_id, version_id, base_published_version_id, status, submitted_by, submitted_at)
       VALUES ('sub-auto', 'p1', 'v2', 'v1', 'checking', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO automated_reviews (submission_id, status, lease_token, client_gate, route_gate, checker_version)
       VALUES ('sub-auto', 'running', 'lease-1', 'pass', 'pass', '1.0.0')`,
    ).run();

    const published = await autoPublishContentReview(
      bindings.DB,
      {
        id: "sub-auto",
        project_id: "p1",
        version_id: "v2",
        base_published_version_id: "v1",
        status: "checking",
        check_status: "running",
        check_attempts: 1,
        lease_token: "lease-1",
        lease_until: null,
        client_gate: "pass",
        checker_version: "1.0.0",
      },
      "lease-1",
    );
    expect(published).toBe(true);

    await bindings.DB.prepare(
      `INSERT INTO project_versions (id, project_id, version_no, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
       VALUES ('v3', 'p1', 3, '测试作品', '简介', '角色', '[]', '[]', 'hash-v3', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO submissions (id, project_id, version_id, base_published_version_id, status, submitted_by, submitted_at)
       VALUES ('sub-reject', 'p1', 'v3', 'v2', 'pending', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO automated_reviews (submission_id, status, client_gate, route_gate, checker_version, report_hash, report_r2_key)
       VALUES ('sub-reject', 'needs_human', 'warn', 'warn', '1.0.0', 'rhash', 'reports/sub-reject/rhash.json')`,
    ).run();

    const rejectRes = await apiFetch("/api/v1/admin/submissions/sub-reject/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "reject", reason: "请补充触发词说明" }),
    });
    expect(rejectRes.status).toBe(201);

    await bindings.DB.prepare(
      `INSERT INTO project_versions (id, project_id, version_no, version_label, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
       VALUES ('v4', 'p1', 4, '2.0', '测试作品', '简介', '角色', '[]', '[]', 'hash-v4', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO submissions (id, project_id, version_id, base_published_version_id, status, submitted_by, submitted_at)
       VALUES ('sub-approve', 'p1', 'v4', 'v2', 'pending', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO automated_reviews (submission_id, status, client_gate, route_gate, checker_version, report_hash, report_r2_key)
       VALUES ('sub-approve', 'needs_human', 'warn', 'warn', '1.0.0', 'rhash2', 'reports/sub-approve/rhash2.json')`,
    ).run();

    const approveRes = await apiFetch("/api/v1/admin/submissions/sub-approve/review", "reviewer-token", {
      method: "POST",
      body: JSON.stringify({ decision: "approve" }),
    });
    expect(approveRes.status).toBe(201);

    const me = (await (await apiFetch("/api/v1/me", "author-token")).json()) as { unreadNotificationsCount: number };
    expect(me.unreadNotificationsCount).toBe(3);

    const list = (await (await apiFetch("/api/v1/me/notifications", "author-token")).json()) as {
      unreadCount: number;
      items: Array<{ kind: string; payload: Record<string, unknown> }>;
    };
    expect(list.unreadCount).toBe(3);
    const bySubmission = new Map(list.items.map((item) => [String(item.payload.submissionId), item]));
    expect(bySubmission.get("sub-auto")).toMatchObject({ kind: "submission_approved", payload: { mode: "auto" } });
    expect(bySubmission.get("sub-approve")).toMatchObject({
      kind: "submission_approved",
      payload: { mode: "manual" },
    });
    const rejected = bySubmission.get("sub-reject");
    expect(rejected).toMatchObject({ kind: "submission_rejected", payload: { reason: "请补充触发词说明" } });
    expect(JSON.stringify(rejected!.payload)).not.toContain("reviewer");
    expect(JSON.stringify(rejected!.payload)).not.toContain("审核员丁");
  });

  it("enforces non-empty recommendation comments, deduplicates edits, notifies on tier upgrade, and skips 409 quota overflow", async () => {
    expect((await apiFetch("/api/v1/me/subscriptions/p1", "player-token", { method: "PUT" })).status).toBe(204);
    expect((await apiFetch("/api/v1/me/subscriptions/p1", "featured-token", { method: "PUT" })).status).toBe(204);

    // Whitespace / newline comment rejected for normal player
    const emptyPlayer = await apiFetch("/api/v1/recommendations/p1", "player-token", {
      method: "PUT",
      body: JSON.stringify({ projectVersionId: "v1", comment: " \n\t " }),
    });
    expect(emptyPlayer.status).toBe(400);
    expect(await emptyPlayer.json()).toMatchObject({ error: { details: { reason: "comment_required" } } });

    // Valid player recommendation notifies author once (trimming newlines in preview)
    expect(
      (
        await apiFetch("/api/v1/recommendations/p1", "player-token", {
          method: "PUT",
          body: JSON.stringify({ projectVersionId: "v1", comment: "\n剧情节奏很舒服\n" }),
        })
      ).status,
    ).toBe(200);

    // Editing comment or retracting & re-adding does NOT spam author
    expect(
      (
        await apiFetch("/api/v1/recommendations/p1", "player-token", {
          method: "PUT",
          body: JSON.stringify({ projectVersionId: "v1", comment: "修改后的推荐语" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await apiFetch("/api/v1/recommendations/p1", "player-token", {
          method: "DELETE",
          body: JSON.stringify({ projectVersionId: "v1" }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await apiFetch("/api/v1/recommendations/p1", "player-token", {
          method: "PUT",
          body: JSON.stringify({ projectVersionId: "v1", comment: "再次推荐" }),
        })
      ).status,
    ).toBe(200);

    // Featured creator recommendation
    expect(
      (
        await apiFetch("/api/v1/recommendations/p1", "featured-token", {
          method: "PUT",
          body: JSON.stringify({ projectVersionId: "v1", comment: "结构工整" }),
        })
      ).status,
    ).toBe(200);

    // Fill reviewer's 5 editorial recommendation slots on other projects so p1 hits 409 quota_exceeded
    const futureExpiry = new Date(Date.now() + 14 * 86_400_000).toISOString();
    for (let index = 1; index <= 5; index++) {
      const pid = `quota-p-${index}`;
      const vid = `quota-v-${index}`;
      await bindings.DB.prepare(
        "INSERT INTO projects (id, author_id, visibility, created_at, updated_at) VALUES (?, 'owner', 'public', ?, ?)",
      )
        .bind(pid, seedNow, seedNow)
        .run();
      await bindings.DB.prepare(
        `INSERT INTO project_versions (id, project_id, version_no, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
         VALUES (?, ?, 1, '配额占坑', '简介', '角色', '[]', '[]', 'h', 'owner', ?)`,
      )
        .bind(vid, pid, seedNow)
        .run();
      await bindings.DB.prepare(
        "UPDATE projects SET working_version_id=?, published_version_id=?, published_at=?, published_updated_at=? WHERE id=?",
      )
        .bind(vid, vid, seedNow, seedNow, pid)
        .run();
      await bindings.DB.prepare(
        `INSERT INTO recommendations (id, curator_id, project_id, project_version_id, comment, expires_at, created_at, updated_at)
         VALUES (?, 'reviewer', ?, ?, '占坑推荐', ?, ?, ?)`,
      )
        .bind(`rec-q-${index}`, pid, vid, futureExpiry, seedNow, seedNow)
        .run();
    }
    // Reviewer already had a legacy player recommendation row on p1; attempting editorial upgrade hits 409 and MUST NOT notify author
    await bindings.DB.prepare(
      `INSERT INTO recommendations (id, curator_id, project_id, project_version_id, comment, expires_at, created_at, updated_at)
       VALUES ('rec-rev-legacy', 'reviewer', 'p1', 'v1', '旧推荐', NULL, ?, ?)`,
    )
      .bind(seedNow, seedNow)
      .run();
    const quotaHit = await apiFetch("/api/v1/recommendations/p1", "reviewer-token", {
      method: "PUT",
      body: JSON.stringify({ projectVersionId: "v1", comment: "超额编辑推荐", durationDays: 14 }),
    });
    expect(quotaHit.status).toBe(409);

    // Free 1 slot -> reviewer's editorial upgrade on p1 succeeds and notifies author with tier='editorial'
    await bindings.DB.prepare("DELETE FROM recommendations WHERE id='rec-q-5'").run();
    expect(
      (
        await apiFetch("/api/v1/recommendations/p1", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ projectVersionId: "v1", comment: "编辑强烈推荐", durationDays: 14 }),
        })
      ).status,
    ).toBe(200);

    const list = (await (await apiFetch("/api/v1/me/notifications", "author-token")).json()) as {
      items: Array<{ kind: string; payload: { tier: string; curatorName: string; commentPreview: string } }>;
    };
    expect(list.items).toHaveLength(3);
    expect(list.items.map((item) => item.payload.tier).sort()).toEqual(["creator", "editorial", "player"]);
    const playerNotif = list.items.find((item) => item.payload.tier === "player");
    expect(playerNotif?.payload.commentPreview).toBe("剧情节奏很舒服");
  });

  it("handles discovery prebuild delayed visibility, single-item & whole-batch cancellation, and 24h same-pool dedupe", async () => {
    const nowMs = Date.now();
    const windows = deriveOpportunityWindows(FIXED_TRAFFIC_PROFILE);
    const dayStart = Math.floor(nowMs / 86_400_000) * 86_400_000;
    const hour = (nowMs - dayStart) / 3_600_000;
    const currentWin = windows.find((w) => w.startHour <= hour && hour < w.endHour)!;

    // 1. Active current window -> immediately visible
    const activeSlot = {
      start: dayStart + currentWin.startHour * 3_600_000,
      end: dayStart + currentWin.endHour * 3_600_000,
    };
    await buildRecommendationBatch(bindings.DB, nowMs, undefined, activeSlot, FIXED_TRAFFIC_PROFILE);

    const afterActive = (await (await apiFetch("/api/v1/me/notifications", "author-token")).json()) as {
      unreadCount: number;
      items: Array<{ id: string; kind: string; payload: { pool: string; batchId: string } }>;
    };
    expect(afterActive.unreadCount).toBe(1);
    expect(afterActive.items[0]!.kind).toBe("discovery_featured");

    // 2. Next future window for same project + same pool within 24h -> deduplicated
    const futureSlot = { start: activeSlot.end, end: activeSlot.end + 4 * 3_600_000 };
    await buildRecommendationBatch(bindings.DB, nowMs, undefined, futureSlot, FIXED_TRAFFIC_PROFILE);
    const totalRows = await bindings.DB.prepare(
      "SELECT COUNT(*) AS n FROM user_notifications WHERE user_id='author'",
    ).first<{ n: number }>();
    expect(totalRows?.n).toBe(1);

    // 3. Separate projects prebuilt in a future window -> hidden until activated_at, immune to mark-all-read, cancelled early
    for (const [pid, vid, uid] of [
      ["p2", "v-p2", "player"],
      ["p3", "v-p3", "featured"],
    ] as const) {
      await bindings.DB.prepare(
        "INSERT INTO projects (id, author_id, visibility, created_at, updated_at) VALUES (?, ?, 'public', ?, ?)",
      )
        .bind(pid, uid, seedNow, seedNow)
        .run();
      await bindings.DB.prepare(
        `INSERT INTO project_versions (id, project_id, version_no, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
         VALUES (?, ?, 1, '未来推荐作品', '简介', '角色', '[]', '[]', 'h', ?, ?)`,
      )
        .bind(vid, pid, uid, seedNow)
        .run();
      await bindings.DB.prepare(
        "UPDATE projects SET working_version_id=?, published_version_id=?, published_at=?, published_updated_at=? WHERE id=?",
      )
        .bind(vid, vid, seedNow, seedNow, pid)
        .run();
    }

    const farFutureSlot = { start: futureSlot.end + 26 * 3_600_000, end: futureSlot.end + 30 * 3_600_000 };
    await buildRecommendationBatch(bindings.DB, nowMs, undefined, farFutureSlot, FIXED_TRAFFIC_PROFILE);

    const p2Future = await bindings.DB.prepare(
      "SELECT id, dedupe_key, read_at FROM user_notifications WHERE user_id='player' AND kind='discovery_featured'",
    ).first<{ id: string; dedupe_key: string; read_at: string | null }>();
    const p3Future = await bindings.DB.prepare(
      "SELECT id FROM user_notifications WHERE user_id='featured' AND kind='discovery_featured'",
    ).first<{ id: string }>();
    expect(p2Future).not.toBeNull();
    expect(p3Future).not.toBeNull();

    const playerUnread = (await (await apiFetch("/api/v1/me/notifications/unread", "player-token")).json()) as {
      unreadCount: number;
    };
    expect(playerUnread.unreadCount).toBe(0);

    // Mark-all-read with future offset timestamp must NOT mark future prebuilt notification read
    const readRes = await apiFetch("/api/v1/me/notifications/read", "player-token", {
      method: "POST",
      body: JSON.stringify({ all: true, before: "2099-01-01T00:00:00+08:00" }),
    });
    expect(readRes.status).toBe(200);
    const stillUnread = await bindings.DB.prepare("SELECT read_at FROM user_notifications WHERE id = ?")
      .bind(p2Future!.id)
      .first<{ read_at: string | null }>();
    expect(stillUnread?.read_at).toBeNull();

    // Hiding p2 before activation cancels p2's notification via eligibility trigger
    await bindings.DB.prepare("UPDATE projects SET visibility='private' WHERE id='p2'").run();
    expect(
      await bindings.DB.prepare("SELECT id FROM user_notifications WHERE id = ?").bind(p2Future!.id).first(),
    ).toBeNull();

    // Ending the whole batch at its activation boundary (0 duration) cancels p3's notification via batch trigger
    const batchId = p2Future!.dedupe_key.split(":")[1]!;
    await bindings.DB.prepare("UPDATE recommendation_batch_activations SET ended_at = activated_at WHERE batch_id = ?")
      .bind(batchId)
      .run();
    expect(
      await bindings.DB.prepare("SELECT id FROM user_notifications WHERE id = ?").bind(p3Future!.id).first(),
    ).toBeNull();
  });

  it("notifies author on admin project actions (skipping self, no-ops, and handling missing working_version_id), role change, and idempotent unban", async () => {
    // Author toggling own visibility -> no notification
    expect(
      (
        await apiFetch("/api/v1/projects/p1/visibility", "author-token", {
          method: "PATCH",
          headers: { "if-match": "1" },
          body: JSON.stringify({ visibility: "private" }),
        })
      ).status,
    ).toBe(200);

    // Admin setting same visibility (no-op) -> no notification
    expect(
      (
        await apiFetch("/api/v1/projects/p1/visibility", "reviewer-token", {
          method: "PATCH",
          headers: { "if-match": "2" },
          body: JSON.stringify({ visibility: "private" }),
        })
      ).status,
    ).toBe(200);

    // Admin changing visibility to public -> 1 notification
    expect(
      (
        await apiFetch("/api/v1/projects/p1/visibility", "reviewer-token", {
          method: "PATCH",
          headers: { "if-match": "3" },
          body: JSON.stringify({ visibility: "public" }),
        })
      ).status,
    ).toBe(200);

    // Admin archiving -> 1 notification
    expect(
      (
        await apiFetch("/api/v1/projects/p1/archive", "reviewer-token", {
          method: "PATCH",
          headers: { "if-match": "4" },
          body: JSON.stringify({ archived: true }),
        })
      ).status,
    ).toBe(200);

    // Admin deleting -> 1 notification; admin restoring -> 1 notification
    expect(
      (
        await apiFetch("/api/v1/projects/p1", "reviewer-token", {
          method: "DELETE",
          headers: { "if-match": "5" },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await apiFetch("/api/v1/admin/projects/p1/restore", "reviewer-token", {
          method: "POST",
          headers: { "if-match": "6" },
        })
      ).status,
    ).toBe(200);

    // Deleted project with NULL working_version_id resolves title from published_version_id
    await bindings.DB.prepare(
      "INSERT INTO projects (id, author_id, visibility, deleted_at, created_at, updated_at) VALUES ('p-pub-only', 'author', 'public', ?, ?, ?)",
    )
      .bind(seedNow, seedNow, seedNow)
      .run();
    await bindings.DB.prepare(
      `INSERT INTO project_versions (id, project_id, version_no, title, description, project_type, included_types, tags, manifest_hash, created_by, created_at)
       VALUES ('v-pub-only', 'p-pub-only', 1, '无工作版作品', '简介', '角色', '[]', '[]', 'h', 'author', ?)`,
    )
      .bind(seedNow)
      .run();
    await bindings.DB.prepare("UPDATE projects SET published_version_id='v-pub-only' WHERE id='p-pub-only'").run();
    expect(
      (
        await apiFetch("/api/v1/admin/projects/p-pub-only/restore", "reviewer-token", {
          method: "POST",
          headers: { "if-match": "1" },
        })
      ).status,
    ).toBe(200);

    // Deleted project with neither working_version_id nor published_version_id falls back to '未命名作品'
    await bindings.DB.prepare(
      "INSERT INTO projects (id, author_id, visibility, deleted_at, created_at, updated_at) VALUES ('p-untitled', 'author', 'private', ?, ?, ?)",
    )
      .bind(seedNow, seedNow, seedNow)
      .run();
    expect(
      (
        await apiFetch("/api/v1/admin/projects/p-untitled/restore", "reviewer-token", {
          method: "POST",
          headers: { "if-match": "1" },
        })
      ).status,
    ).toBe(200);

    const authorList = (await (await apiFetch("/api/v1/me/notifications", "author-token")).json()) as {
      items: Array<{ kind: string; projectId: string | null; payload: { action: string; projectTitle: string } }>;
    };
    const p1Actions = authorList.items
      .filter((i) => i.projectId === "p1")
      .map((i) => i.payload.action)
      .sort();
    expect(p1Actions).toEqual(["archived", "deleted", "restored", "visibility_changed"]);
    expect(authorList.items.find((i) => i.projectId === "p-pub-only")?.payload).toMatchObject({
      action: "restored",
      projectTitle: "无工作版作品",
    });
    expect(authorList.items.find((i) => i.projectId === "p-untitled")?.payload).toMatchObject({
      action: "restored",
      projectTitle: "未命名作品",
    });

    // Ban + double unban -> exactly 1 member_unbanned notification
    expect(
      (
        await apiFetch("/api/v1/admin/members/player/ban", "owner-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true, reason: "测试封禁" }),
        })
      ).status,
    ).toBe(200);
    const bannedMe = (await (await apiFetch("/api/v1/me", "player-token")).json()) as {
      unreadNotificationsCount: number;
    };
    expect(bannedMe.unreadNotificationsCount).toBe(0);
    expect((await apiFetch("/api/v1/me/notifications", "player-token")).status).toBe(403);

    expect(
      (
        await apiFetch("/api/v1/admin/members/player/ban", "owner-token", {
          method: "PUT",
          body: JSON.stringify({ banned: false }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await apiFetch("/api/v1/admin/members/player/ban", "owner-token", {
          method: "PUT",
          body: JSON.stringify({ banned: false }),
        })
      ).status,
    ).toBe(200);

    // Role change notifies player (re-seed session since role change revokes sessions)
    expect(
      (
        await apiFetch("/api/v1/admin/members/player/role", "owner-token", {
          method: "PUT",
          body: JSON.stringify({ role: "reviewer" }),
        })
      ).status,
    ).toBe(200);
    await seedSession("player-token-2", "player");

    const playerList = (await (await apiFetch("/api/v1/me/notifications", "player-token-2")).json()) as {
      items: Array<{ kind: string; payload: Record<string, unknown> }>;
    };
    expect(playerList.items.map((i) => i.kind).sort()).toEqual(["member_role_changed", "member_unbanned"]);
    const roleNotif = playerList.items.find((i) => i.kind === "member_role_changed");
    expect(roleNotif?.payload).toEqual({ fromRole: "member", toRole: "reviewer" });
  });

  it("supports pagination, unreadOnly, cursor validation, cross-user isolation, policy gate, and 90-day pruning", async () => {
    const nowMs = Date.now();
    const unconfirmedMe = (await (await apiFetch("/api/v1/me", "unconfirmed-token")).json()) as {
      unreadNotificationsCount: number;
    };
    expect(unconfirmedMe.unreadNotificationsCount).toBe(0);
    expect((await apiFetch("/api/v1/me/notifications", "unconfirmed-token")).status).toBe(403);

    // Use clock-relative timestamps so tests pass on any real CI date
    const rows = [
      ["n1", "author", "k1", new Date(nowMs - 2 * 3_600_000).toISOString()],
      ["n2", "author", "k2", new Date(nowMs - 1 * 3_600_000).toISOString()],
      ["n3", "author", "k3", new Date(nowMs - 120 * 86_400_000).toISOString()],
      ["n-other", "player", "k4", new Date(nowMs - 30 * 60_000).toISOString()],
    ] as const;
    for (const [id, userId, dedupeKey, createdAt] of rows) {
      await bindings.DB.prepare(
        "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, payload, created_at) VALUES (?, ?, 'member_unbanned', ?, '{}', ?)",
      )
        .bind(id, userId, dedupeKey, createdAt)
        .run();
    }

    // Invalid cursor returns 400
    expect((await apiFetch("/api/v1/me/notifications?cursor=!!!not-base64!!!", "author-token")).status).toBe(400);

    // Page 1 (limit=2) -> n2, n1
    const page1 = (await (await apiFetch("/api/v1/me/notifications?limit=2", "author-token")).json()) as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
      unreadCount: number;
    };
    expect(page1.items.map((i) => i.id)).toEqual(["n2", "n1"]);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.unreadCount).toBe(3);

    // Page 2 -> n3
    const page2 = (await (
      await apiFetch(`/api/v1/me/notifications?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`, "author-token")
    ).json()) as { items: Array<{ id: string }>; nextCursor: string | null };
    expect(page2.items.map((i) => i.id)).toEqual(["n3"]);
    expect(page2.nextCursor).toBeNull();

    // Cross-user isolation: author cannot mark player's notification read
    const crossRead = (await (
      await apiFetch("/api/v1/me/notifications/read", "author-token", {
        method: "POST",
        body: JSON.stringify({ ids: ["n-other", "n2"] }),
      })
    ).json()) as { updated: number; unreadCount: number; unreadByKind: Record<string, number> };
    expect(crossRead).toEqual({
      updated: 1,
      unreadCount: 2,
      unreadByKind: { member_unbanned: 2 },
    });

    // unreadOnly filter excludes n2
    const unreadOnly = (await (await apiFetch("/api/v1/me/notifications?unreadOnly=1", "author-token")).json()) as {
      items: Array<{ id: string }>;
    };
    expect(unreadOnly.items.map((i) => i.id)).toEqual(["n1", "n3"]);

    // 90-day retention cleanup prunes n3 (120 days old) while preserving recent rows
    const pruned = await pruneExpiredNotifications(bindings.DB, nowMs);
    expect(pruned.deleted).toBe(1);
    const remaining = await bindings.DB.prepare("SELECT id FROM user_notifications ORDER BY id").all<{ id: string }>();
    expect(remaining.results.map((r) => r.id)).toEqual(["n-other", "n1", "n2"]);
  });

  it("returns unreadByKind across endpoints, filters list by kinds, and marks read scoped by kinds", async () => {
    const nowMs = Date.now();
    const seeded = [
      [
        "k-disc-1",
        "discovery_featured",
        new Date(nowMs - 5 * 60_000).toISOString(),
        JSON.stringify({
          projectId: "p1",
          projectTitle: "测试作品",
          projectVersionId: "v1",
          pool: "hot",
          batchId: "b1",
          displayStartAt: new Date(nowMs - 5 * 60_000).toISOString(),
          displayEndAt: new Date(nowMs + 3 * 3_600_000).toISOString(),
        }),
      ],
      [
        "k-disc-2",
        "discovery_featured",
        new Date(nowMs - 4 * 60_000).toISOString(),
        JSON.stringify({
          projectId: "p1",
          projectTitle: "测试作品",
          projectVersionId: "v1",
          pool: "verified",
          batchId: "b2",
          displayStartAt: new Date(nowMs - 4 * 60_000).toISOString(),
          displayEndAt: new Date(nowMs + 3 * 3_600_000).toISOString(),
        }),
      ],
      [
        "k-app-1",
        "submission_approved",
        new Date(nowMs - 3 * 60_000).toISOString(),
        JSON.stringify({
          projectId: "p1",
          projectTitle: "测试作品",
          versionId: "v1",
          versionNo: 1,
          versionLabel: "1.0",
          submissionId: "s-app-1",
          mode: "auto",
        }),
      ],
      [
        "k-rec-1",
        "project_recommended",
        new Date(nowMs - 2 * 60_000).toISOString(),
        JSON.stringify({
          projectId: "p1",
          projectTitle: "测试作品",
          projectVersionId: "v1",
          tier: "player",
          curatorName: "玩家乙",
          commentPreview: "非常好玩",
          expiresAt: null,
        }),
      ],
    ] as const;

    for (const [id, kind, createdAt, payload] of seeded) {
      await bindings.DB.prepare(
        "INSERT INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at) VALUES (?, 'author', ?, ?, 'p1', ?, ?)",
      )
        .bind(id, kind, `dedupe:${id}`, payload, createdAt)
        .run();
    }

    const meRes = (await (await apiFetch("/api/v1/me", "author-token")).json()) as {
      unreadNotificationsCount: number;
      unreadNotificationsByKind: Record<string, number>;
    };
    expect(meRes.unreadNotificationsCount).toBe(4);
    expect(meRes.unreadNotificationsByKind).toEqual({
      discovery_featured: 2,
      submission_approved: 1,
      project_recommended: 1,
    });

    const unreadRes = (await (await apiFetch("/api/v1/me/notifications/unread", "author-token")).json()) as {
      unreadCount: number;
      unreadByKind: Record<string, number>;
    };
    expect(unreadRes).toEqual({
      unreadCount: 4,
      unreadByKind: {
        discovery_featured: 2,
        submission_approved: 1,
        project_recommended: 1,
      },
    });

    // Reject invalid kinds parameter
    expect((await apiFetch("/api/v1/me/notifications?kinds=not_a_kind", "author-token")).status).toBe(400);
    expect((await apiFetch("/api/v1/me/notifications?kinds=,,,", "author-token")).status).toBe(400);

    // Filtered list returns only requested kinds with accurate pagination, while unreadByKind stays global
    const discPage1 = (await (
      await apiFetch("/api/v1/me/notifications?kinds=discovery_featured&limit=1", "author-token")
    ).json()) as {
      items: Array<{ id: string; kind: string }>;
      nextCursor: string | null;
      unreadCount: number;
      unreadByKind: Record<string, number>;
    };
    expect(discPage1.items.map((item) => item.id)).toEqual(["k-disc-2"]);
    expect(discPage1.nextCursor).not.toBeNull();
    expect(discPage1.unreadCount).toBe(4);
    expect(discPage1.unreadByKind.submission_approved).toBe(1);

    const discPage2 = (await (
      await apiFetch(
        `/api/v1/me/notifications?kinds=discovery_featured&limit=1&cursor=${encodeURIComponent(discPage1.nextCursor!)}`,
        "author-token",
      )
    ).json()) as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(discPage2.items.map((item) => item.id)).toEqual(["k-disc-1"]);
    expect(discPage2.nextCursor).toBeNull();

    // Scoped mark-all-read only marks discovery_featured read
    const readDiscovery = (await (
      await apiFetch("/api/v1/me/notifications/read", "author-token", {
        method: "POST",
        body: JSON.stringify({ all: true, kinds: ["discovery_featured"] }),
      })
    ).json()) as {
      updated: number;
      unreadCount: number;
      unreadByKind: Record<string, number>;
    };
    expect(readDiscovery).toEqual({
      updated: 2,
      unreadCount: 2,
      unreadByKind: {
        submission_approved: 1,
        project_recommended: 1,
      },
    });

    // Multi-kind query returns both remaining unread kinds
    const multiKind = (await (
      await apiFetch(
        "/api/v1/me/notifications?kinds=submission_approved,project_recommended&unreadOnly=1",
        "author-token",
      )
    ).json()) as {
      items: Array<{ id: string }>;
    };
    expect(multiKind.items.map((item) => item.id)).toEqual(["k-rec-1", "k-app-1"]);
  });
});
