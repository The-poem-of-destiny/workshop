import { createExecutionContext, env, SELF } from "cloudflare:test";
import { homeResponseSchema } from "@workshop/contracts";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { canonicalPublicRequest } from "../src/cache/public-cache";
import { fetchPublic } from "../src/data/cached-reads";
import type { DataEnv } from "../src/env";
import { buildRecommendationBatch, readRecommendationBatch } from "../src/storage/recommendation-batches";
import { FIXED_TRAFFIC_PROFILE } from "../src/traffic-profile";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const now = "2026-10-21T00:00:00.000Z";
const nowMs = Date.parse(now);
const hourMs = 3_600_000;
beforeAll(() => applySchema(bindings.DB));
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  await bindings.DB.exec(
    "DELETE FROM audit_events; DELETE FROM download_daily_stats; DELETE FROM recommendations; DELETE FROM recommendation_batches; DELETE FROM submissions; UPDATE projects SET working_version_id=NULL, published_version_id=NULL, published_cover_asset_id=NULL; DELETE FROM project_versions; DELETE FROM projects; DELETE FROM sessions; DELETE FROM users;",
  );
  for (const id of ["author", "player", "player-two"]) {
    await bindings.DB.prepare(
      "INSERT INTO users(id,username,role,policy_accepted_version,policy_accepted_at) VALUES(?,?,'member',?,?)",
    )
      .bind(id, id, CURRENT_POLICY_VERSION, now)
      .run();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id))), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    await bindings.DB.prepare(
      "INSERT INTO sessions(token_hash,user_id,expires_at,last_seen_at) VALUES(?,?,'2099-01-01T00:00:00.000Z',?)",
    )
      .bind(hash, id, now)
      .run();
  }
  await bindings.DB.prepare(
    "INSERT INTO projects(id,author_id,visibility,published_at) VALUES('p','author','public',?)",
  )
    .bind(now)
    .run();
  await bindings.DB.prepare(
    "INSERT INTO project_versions(id,project_id,version_no,title,project_type,included_types,created_by,created_at) VALUES('v1','p',1,'Project','角色','[]','author',?)",
  )
    .bind(now)
    .run();
  await bindings.DB.prepare("UPDATE projects SET published_version_id='v1' WHERE id='p'").run();
});
afterEach(() => vi.useRealTimers());
function request(token: string, version: string, comment: string, method = "PUT") {
  return SELF.fetch("https://workshop.test/api/v1/recommendations/p", {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: version, comment }),
  });
}
function subscription(token: string, active: boolean) {
  return SELF.fetch("https://workshop.test/api/v1/me/subscriptions/p", {
    method: active ? "PUT" : "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
}
async function state(token: string) {
  return SELF.fetch("https://workshop.test/api/v1/me/state?ids=p", {
    headers: { authorization: `Bearer ${token}` },
  }).then((response) => response.json());
}
async function seedRecommendation(
  id: string,
  curatorId: string,
  comment: string,
  { version = "v1", createdAt = new Date().toISOString() } = {},
) {
  await bindings.DB.prepare(
    "INSERT INTO recommendations(id,curator_id,project_id,project_version_id,comment,created_at,updated_at) VALUES(?,?,'p',?,?,?,?)",
  )
    .bind(id, curatorId, version, comment, createdAt, new Date().toISOString())
    .run();
}
async function buildBatch() {
  const start = Date.now();
  await buildRecommendationBatch(bindings.DB, start, undefined, { start, end: start + hourMs }, FIXED_TRAFFIC_PROFILE);
}
async function discovery() {
  // Exercise the public projection without retaining cache entries between live mutations.
  const classified = canonicalPublicRequest("GET", new URL("https://workshop.test/api/v1/home"));
  if (classified.kind !== "public") throw new Error("Expected public home");
  const response = await fetchPublic(
    { ...bindings, CACHE_TTL_PUBLIC_SECONDS: "0" },
    createExecutionContext(),
    "GET",
    classified.read,
  );
  expect(response.status).toBe(200);
  const { discovery } = homeResponseSchema.parse(await response.json());
  if (!discovery.ok) throw new Error("Expected a successful home discovery section");
  return discovery.data;
}
it("requires current subscription for creates and edits without mutating frozen contributions", async () => {
  expect(await state("player")).toMatchObject({
    items: [{ subscribed: false, recommendationEligible: false, recommendation: null }],
  });
  await bindings.DB.prepare(
    "INSERT INTO download_daily_stats(user_id,project_id,project_version_id,day_key,count,first_downloaded_at,last_downloaded_at,acquisition_ids) VALUES('player','p','v1','2026-10-21',1,?,?,json_array('acq-1'))",
  )
    .bind(now, now)
    .run();
  await buildBatch();
  const frozen = (await bindings.DB.prepare("SELECT id,result FROM recommendation_batches").all()).results;
  const denied = await request("player", "v1", "not qualified");
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({ error: { code: "forbidden" } });
  expect((await bindings.DB.prepare("SELECT id FROM recommendations").all()).results).toEqual([]);
  expect(
    (await bindings.DB.prepare("SELECT id FROM audit_events WHERE action='recommendation.update'").all()).results,
  ).toEqual([]);
  await seedRecommendation("imported-rec", "player", "preserved imported recommendation");
  expect((await request("player", "v1", "denied edit")).status).toBe(403);
  expect(
    await bindings.DB.prepare("SELECT comment FROM recommendations WHERE id='imported-rec'").first("comment"),
  ).toBe("preserved imported recommendation");
  expect(
    (await bindings.DB.prepare("SELECT id FROM audit_events WHERE action='recommendation.update'").all()).results,
  ).toEqual([]);
  expect((await bindings.DB.prepare("SELECT id,result FROM recommendation_batches").all()).results).toEqual(frozen);
  await bindings.DB.prepare("UPDATE projects SET visibility='private' WHERE id='p'").run();
  expect((await request("player", "v1", "hidden")).status).toBe(404);
  expect((await request("player", "v1", "", "DELETE")).status).toBe(200);
  expect((await bindings.DB.prepare("SELECT id FROM recommendations").all()).results).toEqual([]);
});

it("revokes create/edit on unsubscribe, preserves existing recommendations and restores writes on resubscribe", async () => {
  expect((await subscription("player", true)).status).toBe(204);
  expect((await request("player", "v1", "first recommendation")).status).toBe(200);
  const initial = await bindings.DB.prepare("SELECT * FROM recommendations WHERE curator_id='player'").first();
  await buildBatch();
  const frozen = (await bindings.DB.prepare("SELECT id,result FROM recommendation_batches").all()).results;
  expect((await subscription("player", false)).status).toBe(204);
  const projection = await discovery();
  expect(projection.items).toMatchObject([
    {
      id: "p",
      counts: { subscriptions: 0 },
      recommendations: [{ id: initial!.id, projectVersionId: "v1", comment: "first recommendation" }],
    },
  ]);
  expect(await state("player")).toMatchObject({
    items: [
      {
        subscribed: false,
        recommendationEligible: false,
        recommendation: { projectVersionId: "v1", comment: "first recommendation" },
      },
    ],
  });
  const audit = (await bindings.DB.prepare("SELECT id,detail FROM audit_events").all()).results;
  expect((await request("player", "v1", "denied edit while unsubscribed")).status).toBe(403);
  expect(await bindings.DB.prepare("SELECT * FROM recommendations WHERE curator_id='player'").first()).toEqual(initial);
  expect((await bindings.DB.prepare("SELECT id,detail FROM audit_events").all()).results).toEqual(audit);
  expect((await bindings.DB.prepare("SELECT id,result FROM recommendation_batches").all()).results).toEqual(frozen);
  expect(await discovery()).toEqual(projection);
  expect((await subscription("player", true)).status).toBe(204);
  expect(await state("player")).toMatchObject({ items: [{ subscribed: true, recommendationEligible: true }] });
  expect((await request("player", "v1", "edited after resubscribe")).status).toBe(200);
  expect(
    await bindings.DB.prepare("SELECT id,created_at FROM recommendations WHERE curator_id='player'").first(),
  ).toEqual({
    id: initial!.id,
    created_at: initial!.created_at,
  });
  expect((await subscription("player", false)).status).toBe(204);
  expect((await request("player", "v1", "", "DELETE")).status).toBe(200);
  expect(await state("player")).toMatchObject({
    items: [{ subscribed: false, recommendationEligible: false, recommendation: null }],
  });
  const afterRetraction = (await bindings.DB.prepare("SELECT id,detail FROM audit_events").all()).results;
  expect((await request("player", "v1", "denied create while unsubscribed")).status).toBe(403);
  expect((await bindings.DB.prepare("SELECT * FROM recommendations").all()).results).toEqual([]);
  expect((await bindings.DB.prepare("SELECT id,detail FROM audit_events").all()).results).toEqual(afterRetraction);
  expect((await bindings.DB.prepare("SELECT id,result FROM recommendation_batches").all()).results).toEqual(frozen);
});

it("keeps archived projects interactive and recommendations retractable without allowing creates or edits", async () => {
  await seedRecommendation("existing", "player", "before archive");
  await bindings.DB.prepare("UPDATE users SET role='reviewer' WHERE id='player-two'").run();
  await bindings.DB.prepare("UPDATE projects SET archived_at=? WHERE id='p'").bind(now).run();

  expect((await subscription("player", true)).status).toBe(204);
  const like = await SELF.fetch("https://workshop.test/api/v1/me/likes/p", {
    method: "PUT",
    headers: { authorization: "Bearer player" },
  });
  expect(like.status).toBe(204);
  expect(await state("player")).toMatchObject({
    items: [
      {
        liked: true,
        subscribed: true,
        archivedAt: now,
        recommendationEligible: false,
        recommendation: { projectVersionId: "v1", comment: "before archive" },
      },
    ],
  });
  expect(await state("player-two")).toMatchObject({
    items: [{ liked: false, subscribed: false, counts: { likes: 1, subscriptions: 1 }, recommendationEligible: false }],
  });
  expect((await request("player", "v1", "edit")).status).toBe(404);
  expect((await request("player-two", "v1", "new")).status).toBe(404);
  expect((await request("player", "v1", "", "DELETE")).status).toBe(200);
  expect(await state("player")).toMatchObject({ items: [{ recommendation: null, recommendationEligible: false }] });

  await bindings.DB.prepare("UPDATE projects SET archived_at=NULL WHERE id='p'").run();
  expect(await state("player")).toMatchObject({ items: [{ subscribed: true, recommendationEligible: true }] });
});

it("keeps the explicit owner editorial route privileged while forbidding self-recommendation", async () => {
  await bindings.DB.prepare("UPDATE users SET role='owner' WHERE id='player-two'").run();
  await bindings.DB.prepare("UPDATE users SET role='owner' WHERE id='author'").run();
  const ownerInput = {
    method: "PUT",
    headers: { authorization: "Bearer player-two", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v1", comment: "explicit editorial recommendation" }),
  };
  expect((await SELF.fetch("https://workshop.test/api/v1/admin/recommendations/p", ownerInput)).status).toBe(200);
  expect((await bindings.DB.prepare("SELECT * FROM project_subscriptions").all()).results).toEqual([]);
  // Even an owner cannot recommend their own project
  expect(
    (
      await SELF.fetch("https://workshop.test/api/v1/admin/recommendations/p", {
        ...ownerInput,
        headers: { ...ownerInput.headers, authorization: "Bearer author" },
      })
    ).status,
  ).toBe(403);
  expect(
    await bindings.DB.prepare("SELECT comment FROM recommendations WHERE curator_id='player-two'").first("comment"),
  ).toBe("explicit editorial recommendation");
  expect(
    (
      await SELF.fetch("https://workshop.test/api/v1/admin/recommendations/p", {
        ...ownerInput,
        headers: { ...ownerInput.headers, authorization: "Bearer player" },
      })
    ).status,
  ).toBe(403);
});

it("never recreates a removed selection or replaces an existing or expired recommendation on add", async () => {
  await bindings.DB.prepare("UPDATE users SET role='owner' WHERE id='player-two'").run();
  const save = (expectedRecommendationId: string | null, comment: string) =>
    SELF.fetch("https://workshop.test/api/v1/admin/recommendations/p", {
      method: "PUT",
      headers: { authorization: "Bearer player-two", "content-type": "application/json" },
      body: JSON.stringify({ projectVersionId: "v1", expectedRecommendationId, comment }),
    });
  await seedRecommendation("other", "player", "player comment");
  expect((await save("removed", "stale edit")).status).toBe(409);
  const created = await save(null, "first");
  expect(created.status).toBe(200);
  const { id, expiresAt } = (await created.json()) as { id: string; expiresAt: string };
  expect((await save("removed", "stale edit")).status).toBe(409);
  expect((await save(null, "duplicate")).status).toBe(409);
  expect(await (await save(id, "edited")).json()).toMatchObject({ id, expiresAt, comment: "edited" });
  vi.setSystemTime(new Date(expiresAt));
  expect((await save(null, "replace expired")).status).toBe(409);
  expect((await save(id, "edit expired")).status).toBe(409);
  expect(await state("player-two")).toMatchObject({ items: [{ recommendation: { comment: "edited", expiresAt } }] });
  expect(await state("player")).toMatchObject({ items: [{ recommendation: { comment: "player comment" } }] });
});

it("keeps one endorsement per player/version and rejects stale publications", async () => {
  expect((await request("unknown", "v1", "text")).status).toBe(401);
  expect((await request("player", "other", "text")).status).toBe(404);
  expect((await subscription("player", true)).status).toBe(204);
  expect((await request("player", "v1", "one")).status).toBe(200);
  expect((await request("player", "v1", "two")).status).toBe(200);
  expect(
    (await bindings.DB.prepare("SELECT curator_id,project_version_id,comment FROM recommendations").all()).results,
  ).toEqual([{ curator_id: "player", project_version_id: "v1", comment: "two" }]);
  await bindings.DB.prepare("UPDATE projects SET visibility='private' WHERE id='p'").run();
  expect((await request("player", "v1", "three")).status).toBe(404);
  expect((await request("player", "v1", "", "DELETE")).status).toBe(200);
});
it("excludes self, expired and blank comments while retaining the 90-day boundary", async () => {
  await seedRecommendation("self-rec", "author", "self");
  await bindings.DB.prepare("INSERT INTO users(id,username) VALUES('expired','expired')").run();
  await seedRecommendation("expired-rec", "expired", "expired comment", {
    createdAt: new Date(nowMs - 90 * 86_400_000 - 1).toISOString(),
  });
  await buildBatch();
  const excluded = await readRecommendationBatch(bindings.DB);
  expect(
    excluded?.items.map((item) => ({
      id: item.project_id,
      version: item.project_version_id,
      endorsements: item.contributions.endorsements,
      recommendations: item.recommendations,
    })),
  ).toEqual([{ id: "p", version: "v1", endorsements: 0, recommendations: [] }]);

  vi.setSystemTime(nowMs + hourMs);
  await seedRecommendation("player-rec", "player", "boundary comment", {
    createdAt: new Date(Date.now() - 90 * 86_400_000).toISOString(),
  });
  await seedRecommendation("blank-rec", "player-two", " \n\t ");
  await buildBatch();
  expect((await readRecommendationBatch(bindings.DB))?.items[0]?.contributions.endorsements).toBeGreaterThan(0);
  expect((await discovery()).items).toMatchObject([
    {
      id: "p",
      publishedVersionId: "v1",
      recommendations: [
        {
          id: "player-rec",
          curator: { id: "player", name: "player", avatarUrl: null },
          comment: "boundary comment",
          projectVersionId: "v1",
        },
      ],
    },
  ]);
});

it("projects all live curators and edits without changing frozen ranking through withdrawals", async () => {
  await seedRecommendation("player-rec", "player", "original comment");
  await bindings.DB.prepare("UPDATE users SET global_name='Old name',avatar='old-avatar' WHERE id='player'").run();
  await buildBatch();
  const frozen = await readRecommendationBatch(bindings.DB);
  expect(frozen?.items.map((item) => [item.project_id, item.project_version_id])).toEqual([["p", "v1"]]);
  expect(frozen?.items[0]?.contributions.endorsements).toBeGreaterThan(0);
  const frozenAccounting = {
    batchId: frozen?.batchId,
    items: frozen?.items.map(({ project_id, project_version_id, rank, pool, score, contributions }) => ({
      project_id,
      project_version_id,
      rank,
      pool,
      score,
      contributions,
    })),
  };

  await seedRecommendation("player-two-rec", "player-two", "another perspective");
  expect((await subscription("player", true)).status).toBe(204);
  expect((await request("player", "v1", "updated comment")).status).toBe(200);
  await bindings.DB.prepare(
    "UPDATE users SET global_name='Current name',avatar='https://cdn.discordapp.com/avatars/100000000000000002/current-avatar.png' WHERE id='player'",
  ).run();
  const player = {
    id: "player-rec",
    curator: {
      id: "player",
      name: "Current name",
      avatarUrl: "https://cdn.discordapp.com/avatars/100000000000000002/current-avatar.png",
    },
    comment: "updated comment",
    projectVersionId: "v1",
    tier: "player" as const,
    expiresAt: null,
  };
  const other = {
    id: "player-two-rec",
    curator: { id: "player-two", name: "player-two", avatarUrl: null },
    comment: "another perspective",
    projectVersionId: "v1",
    tier: "player" as const,
    expiresAt: null,
  };
  const current = await discovery();
  expect(current.batchId).toBe(frozen?.batchId);
  expect(
    current.items.map(({ id, publishedVersionId, recommendations }) => ({
      id,
      publishedVersionId,
      // Compare membership, not an incidental curator ordering.
      recommendations: recommendations
        .slice()
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    })),
  ).toEqual([{ id: "p", publishedVersionId: "v1", recommendations: [player, other] }]);
  expect(await readRecommendationBatch(bindings.DB)).toMatchObject(frozenAccounting);

  expect((await request("player", "v1", "", "DELETE")).status).toBe(200);
  expect(await discovery()).toMatchObject({
    batchId: frozen?.batchId,
    items: [{ id: "p", publishedVersionId: "v1", recommendations: [other] }],
  });
  expect(await readRecommendationBatch(bindings.DB)).toMatchObject(frozenAccounting);

  expect((await request("player-two", "v1", "", "DELETE")).status).toBe(200);
  expect(await discovery()).toMatchObject({
    batchId: frozen?.batchId,
    items: [{ id: "p", publishedVersionId: "v1", recommendations: [] }],
  });
  expect(await readRecommendationBatch(bindings.DB)).toMatchObject(frozenAccounting);
});

it("keeps mid-slot discovery display on version update, smooths prior-version strength next batch, and hides deleted projects", async () => {
  expect((await subscription("player", true)).status).toBe(204);
  expect((await subscription("player", false)).status).toBe(204);
  await seedRecommendation("old-rec", "player", "previous version comment");
  await buildBatch();
  expect((await discovery()).items).toMatchObject([
    {
      id: "p",
      publishedVersionId: "v1",
      recommendations: [{ id: "old-rec", comment: "previous version comment", projectVersionId: "v1" }],
    },
  ]);
  await bindings.DB.prepare(
    "INSERT INTO project_versions(id,project_id,version_no,title,project_type,included_types,created_by,created_at) VALUES('v2','p',2,'Updated project','角色','[]','author',?)",
  )
    .bind(now)
    .run();
  await bindings.DB.prepare("UPDATE projects SET published_version_id='v2' WHERE id='p'").run();
  // Mid-slot version update stays displayed with live project metadata and batch snapshot version recommendations.
  expect((await discovery()).items).toMatchObject([
    {
      id: "p",
      publishedVersionId: "v2",
      recommendations: [{ id: "old-rec", comment: "previous version comment", projectVersionId: "v1" }],
    },
  ]);
  expect(await state("player")).toMatchObject({
    items: [{ subscribed: false, recommendationEligible: false, recommendation: null }],
  });
  expect((await request("player", "v1", "stale comment")).status).toBe(404);

  // Without an approved submission linking v2 -> v1, next batch starts with 0 endorsement strength.
  vi.setSystemTime(nowMs + hourMs);
  await buildBatch();
  expect((await discovery()).items).toMatchObject([{ id: "p", publishedVersionId: "v2", recommendations: [] }]);
  expect((await readRecommendationBatch(bindings.DB))?.items[0]?.contributions.endorsements).toBe(0);

  // With an approved submission linking v2 -> base_published_version_id='v1', next batch smooths v1 strength while keeping current-version attribution empty.
  await bindings.DB.prepare(
    "INSERT INTO submissions(id,project_id,version_id,base_published_version_id,status,submitted_by,submitted_at,resolved_at) VALUES('sub-v2','p','v2','v1','approved','author',?,?)",
  )
    .bind(now, now)
    .run();
  vi.setSystemTime(nowMs + 2 * hourMs);
  await buildBatch();
  const smoothedBatch = await readRecommendationBatch(bindings.DB);
  expect(smoothedBatch?.items[0]?.contributions.endorsements).toBeGreaterThan(0);
  expect(smoothedBatch?.items[0]?.recommendations).toEqual([]);
  expect((await discovery()).items).toMatchObject([{ id: "p", publishedVersionId: "v2", recommendations: [] }]);

  expect((await request("player", "v2", "not currently subscribed")).status).toBe(403);
  expect((await subscription("player", true)).status).toBe(204);
  expect((await request("player", "v2", "current version comment")).status).toBe(200);
  const currentId = await bindings.DB.prepare(
    "SELECT id FROM recommendations WHERE curator_id='player' AND project_version_id='v2'",
  ).first<string>("id");
  expect((await discovery()).items).toMatchObject([
    {
      id: "p",
      publishedVersionId: "v2",
      recommendations: [
        {
          id: currentId,
          curator: { id: "player", name: "player", avatarUrl: null },
          comment: "current version comment",
          projectVersionId: "v2",
        },
      ],
    },
  ]);
  await bindings.DB.prepare("UPDATE projects SET deleted_at=? WHERE id='p'").bind(new Date().toISOString()).run();
  expect((await discovery()).items).toEqual([]);
});

it("enforces editorial recommendation rules, reviewer 5-project quota, self-rec guard, onlyRecommended filter, and five-pool-v2 tiers", async () => {
  // Align JS clock with real wall clock so SQLite strftime('now') in SELECT_PROJECT matches expires_at.
  vi.useRealTimers();
  const baseMs = Date.now();
  vi.useFakeTimers();
  vi.setSystemTime(baseMs);
  const currentIso = new Date(baseMs).toISOString();
  const createUser = async (id: string, role: "member" | "reviewer" | "owner", featured = 0) => {
    await bindings.DB.prepare(
      "INSERT INTO users(id,username,role,is_featured_creator,policy_accepted_version,policy_accepted_at) VALUES(?,?,?,?,?,?)",
    )
      .bind(id, id, role, featured, CURRENT_POLICY_VERSION, currentIso)
      .run();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id))), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    await bindings.DB.prepare(
      "INSERT INTO sessions(token_hash,user_id,expires_at,last_seen_at) VALUES(?,?,'2099-01-01T00:00:00.000Z',?)",
    )
      .bind(hash, id, currentIso)
      .run();
  };
  const createProject = async (id: string, versionId: string, authorId = "author") => {
    await bindings.DB.prepare("INSERT INTO projects(id,author_id,visibility,published_at) VALUES(?,?,'public',?)")
      .bind(id, authorId, currentIso)
      .run();
    await bindings.DB.prepare(
      "INSERT INTO project_versions(id,project_id,version_no,title,project_type,included_types,created_by,created_at) VALUES(?,?,1,?,'角色','[]',?,?)",
    )
      .bind(versionId, id, `Project ${id}`, authorId, currentIso)
      .run();
    await bindings.DB.prepare("UPDATE projects SET published_version_id=? WHERE id=?").bind(versionId, id).run();
  };
  await createUser("reviewer", "reviewer");
  await createUser("owner", "owner");
  await createUser("creator", "member", 1);

  // Author self-recommendation is rejected with 403 self_recommendation
  expect((await subscription("author", true)).status).toBe(204);
  const selfRec = await request("author", "v1", "self");
  expect(selfRec.status).toBe(403);
  expect(await selfRec.json()).toMatchObject({
    error: { code: "forbidden", details: { reason: "self_recommendation" } },
  });

  // Reviewer is exempt from subscription, requires non-empty comment, and cannot extend expiry by editing
  expect(await state("reviewer")).toMatchObject({
    items: [{ subscribed: false, recommendationEligible: true, recommendation: null }],
  });
  const emptyEditorial = await request("reviewer", "v1", "   ");
  expect(emptyEditorial.status).toBe(400);
  const editorialCreate = await SELF.fetch("https://workshop.test/api/v1/recommendations/p", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v1", comment: "editorial pick", durationDays: 17 }),
  });
  expect(editorialCreate.status).toBe(200);
  const createdBody = (await editorialCreate.json()) as { expiresAt: string };
  expect(Date.parse(createdBody.expiresAt)).toBe(baseMs + 17 * 86_400_000);

  vi.setSystemTime(baseMs + 5 * 86_400_000);
  const editorialEdit = await SELF.fetch("https://workshop.test/api/v1/recommendations/p", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v1", comment: "updated editorial pick", durationDays: 30 }),
  });
  expect(editorialEdit.status).toBe(200);
  const editedBody = (await editorialEdit.json()) as { expiresAt: string };
  expect(editedBody.expiresAt).toBe(createdBody.expiresAt);

  // Reviewer quota: 5 active editorial projects max; 6th returns 409; editing existing while at 5/5 succeeds
  for (let i = 2; i <= 6; i++) {
    await createUser(`author-${i}`, "member");
    await createProject(`p${i}`, `v${i}`, `author-${i}`);
  }
  for (let i = 2; i <= 5; i++) {
    const res = await SELF.fetch(`https://workshop.test/api/v1/recommendations/p${i}`, {
      method: "PUT",
      headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
      body: JSON.stringify({ projectVersionId: `v${i}`, comment: `pick ${i}`, durationDays: 30 }),
    });
    expect(res.status).toBe(200);
  }
  const sixth = await SELF.fetch("https://workshop.test/api/v1/recommendations/p6", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v6", comment: "over quota", durationDays: 30 }),
  });
  expect(sixth.status).toBe(409);
  expect(await sixth.json()).toMatchObject({
    error: { code: "conflict", details: { reason: "recommendation_quota_exceeded" } },
  });

  // Editing an existing active editorial rec while at 5/5 still succeeds
  const editAtQuota = await SELF.fetch("https://workshop.test/api/v1/recommendations/p2", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v2", comment: "pick 2 edited" }),
  });
  expect(editAtQuota.status).toBe(200);

  // GET /api/v1/me/recommendations returns limit=5 for reviewer and limit=null for owner
  const myRecsRes = await SELF.fetch("https://workshop.test/api/v1/me/recommendations", {
    headers: { authorization: "Bearer reviewer" },
  });
  expect(myRecsRes.status).toBe(200);
  const myRecs = (await myRecsRes.json()) as { limit: number | null; items: Array<{ projectId: string }> };
  expect(myRecs.limit).toBe(5);
  expect(myRecs.items).toHaveLength(5);
  expect(myRecs.items[0]!.projectId).toBe("p");

  const ownerRecsRes = await SELF.fetch("https://workshop.test/api/v1/me/recommendations", {
    headers: { authorization: "Bearer owner" },
  });
  expect(ownerRecsRes.status).toBe(200);
  expect(await ownerRecsRes.json()).toEqual({ limit: null, items: [] });

  // Catalogue onlyRecommended=true returns only the 5 active editorial projects and excludes p6
  const onlyRecRes = await SELF.fetch("https://workshop.test/api/v1/projects?onlyRecommended=true");
  expect(onlyRecRes.status).toBe(200);
  const onlyRecData = (await onlyRecRes.json()) as {
    total: number;
    items: Array<{ id: string; editorialRecommended: boolean; counts: { recommendations: number } }>;
  };
  expect(onlyRecData.total).toBe(5);
  expect(onlyRecData.items.every((item) => item.editorialRecommended && item.counts.recommendations >= 1)).toBe(true);
  expect(onlyRecData.items.some((item) => item.id === "p6")).toBe(false);

  // Discovery batch uses five-pool-v2, exposes pool='recommended', and orders tiers editorial > creator > player
  expect((await subscription("creator", true)).status).toBe(204);
  expect((await subscription("player", true)).status).toBe(204);
  expect((await request("player", "v1", "player note")).status).toBe(200);
  expect((await request("creator", "v1", "creator note")).status).toBe(200);
  await buildBatch();
  const batchRow = await bindings.DB.prepare(
    "SELECT json_extract(result,'$.scoringVersion') AS scoringVersion FROM recommendation_batches ORDER BY started_at DESC LIMIT 1",
  ).first<{ scoringVersion: string }>();
  expect(batchRow?.scoringVersion).toBe("five-pool-v2");
  const disc = await discovery();
  const itemP = disc.items.find((item) => item.id === "p");
  expect(itemP?.pool).toBe("recommended");
  expect(itemP?.recommendations.map((rec) => rec.tier)).toEqual(["editorial", "creator", "player"]);

  // Expired editorial rec: editing at 5/5 active slots succeeds without renewing expires_at
  await createUser("author-7", "member");
  await createProject("p7", "v7", "author-7");
  const expiredIso = new Date(baseMs - 86_400_000).toISOString();
  await bindings.DB.prepare(
    "INSERT INTO recommendations(id,curator_id,project_id,project_version_id,comment,expires_at,created_at,updated_at) VALUES('exp-ed','reviewer','p7','v7','old editorial',?,?,?)",
  )
    .bind(expiredIso, expiredIso, expiredIso)
    .run();
  const editExpired = await SELF.fetch("https://workshop.test/api/v1/recommendations/p7", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v7", comment: "revised expired editorial", durationDays: 30 }),
  });
  expect(editExpired.status).toBe(200);
  const editExpiredBody = (await editExpired.json()) as { expiresAt: string };
  expect(editExpiredBody.expiresAt).toBe(expiredIso);

  // Pre-promotion member rec (expires_at IS NULL): blocked at 5/5 active slots, upgrades once slot is freed
  await bindings.DB.prepare(
    "INSERT INTO recommendations(id,curator_id,project_id,project_version_id,comment,expires_at,created_at,updated_at) VALUES('pre-promo','reviewer','p6','v6','member rec before promotion',NULL,?,?)",
  )
    .bind(expiredIso, expiredIso)
    .run();
  const upgradeBlocked = await SELF.fetch("https://workshop.test/api/v1/recommendations/p6", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v6", comment: "upgrade to editorial", durationDays: 14 }),
  });
  expect(upgradeBlocked.status).toBe(409);

  // Free one active slot by withdrawing p5, then upgrade p6 succeeds and sets expires_at + refreshes created_at
  const withdrawP5 = await SELF.fetch("https://workshop.test/api/v1/recommendations/p5", {
    method: "DELETE",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v5" }),
  });
  expect(withdrawP5.status).toBe(200);
  const upgraded = await SELF.fetch("https://workshop.test/api/v1/recommendations/p6", {
    method: "PUT",
    headers: { authorization: "Bearer reviewer", "content-type": "application/json" },
    body: JSON.stringify({ projectVersionId: "v6", comment: "upgrade to editorial", durationDays: 14 }),
  });
  expect(upgraded.status).toBe(200);
  const upgradedRow = await bindings.DB.prepare(
    "SELECT created_at, expires_at FROM recommendations WHERE id = 'pre-promo'",
  ).first<{ created_at: string; expires_at: string }>();
  expect(Date.parse(upgradedRow!.created_at)).toBe(baseMs + 5 * 86_400_000);
  expect(Date.parse(upgradedRow!.expires_at)).toBe(baseMs + (5 + 14) * 86_400_000);
});
