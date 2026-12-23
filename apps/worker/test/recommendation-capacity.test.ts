import { env } from "cloudflare:test";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { buildRecommendationBatch, readRecommendationBatch } from "../src/storage/recommendation-batches";
import { FIXED_TRAFFIC_PROFILE } from "../src/traffic-profile";
import { applySchema } from "./support/schema";

const db = env.DB;
const hour = 3_600_000;
const now = Date.parse("2026-10-21T10:00:00.000Z");

beforeAll(() => applySchema(db));
afterEach(() => vi.useRealTimers());

it("keeps serving discovery at 5001 eligible works and retains only the most recently first-published cohort", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  await db.batch([
    db.prepare("INSERT INTO users(id,username,role) VALUES('author','author','member'),('editor','editor','owner')"),
    db.prepare(`WITH RECURSIVE sequence(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM sequence WHERE n<4999)
      INSERT INTO projects(id,author_id,visibility,published_at)
      SELECT printf('bulk-%04d',n),'author','public','2026-10-20T00:00:00.000Z' FROM sequence`),
    db.prepare(`INSERT INTO projects(id,author_id,visibility,published_at,archived_at,deleted_at,published_updated_at)
      VALUES ('undated','author','public',NULL,NULL,NULL,'2026-10-21T00:00:00.000Z'),
      ('edge-a','author','private','2026-01-01T00:00:00.000Z',NULL,NULL,'2026-10-21T00:00:00.000Z'),
      ('edge-b','author','private','2026-01-01T00:00:00.000Z',NULL,NULL,'2026-01-01T00:00:00.000Z'),
      ('private','author','private','2026-10-21T00:00:00.000Z',NULL,NULL,NULL),
      ('archived','author','public','2026-10-21T00:00:00.000Z','2026-10-21T01:00:00.000Z',NULL,NULL),
      ('deleted','author','public','2026-10-21T00:00:00.000Z',NULL,'2026-10-21T01:00:00.000Z',NULL),
      ('unapproved','author','public','2026-10-21T00:00:00.000Z',NULL,NULL,NULL)`),
    db.prepare(`INSERT INTO project_versions(id,project_id,version_no,title,project_type,included_types,created_by,created_at)
      SELECT 'v-'||id,id,1,id,'角色','[]','author','2026-10-21T00:00:00.000Z' FROM projects`),
    db.prepare("UPDATE projects SET published_version_id='v-'||id WHERE id<>'unapproved'"),
    db.prepare(`INSERT INTO recommendations(id,curator_id,project_id,project_version_id,comment,created_at,updated_at,expires_at)
      SELECT 'rec-'||id,'editor',id,published_version_id,'Editorial recommendation',
        '2026-10-21T00:00:00.000Z','2026-10-21T00:00:00.000Z','2026-10-22T00:00:00.000Z'
      FROM projects WHERE id IN ('undated','edge-a','edge-b','private','archived','deleted')`),
  ]);
  const config = JSON.stringify({
    authorCap: 4,
    discoveryLimit: 4,
    budget: { recommended: 1, verified: 0, hot: 0, new: 0, underexposed: 0 },
  });
  async function expectEditorialInSlot(index: number, expectedId: string) {
    const start = now + index * hour;
    vi.setSystemTime(start);
    await buildRecommendationBatch(db, start, config, { start, end: start + hour }, FIXED_TRAFFIC_PROFILE);
    const batch = await readRecommendationBatch(db, start);
    expect(batch?.items[0]?.project.id).toBe(expectedId);
    expect(batch?.items.filter((item) => item.pool === "recommended").map((item) => item.project.id)).toEqual([
      expectedId,
    ]);
  }

  await expectEditorialInSlot(0, "undated"); // Exactly 5,000 eligible; unknown dates still qualify.
  await db.prepare("UPDATE projects SET visibility='public' WHERE id='edge-a'").run();
  await expectEditorialInSlot(1, "edge-a"); // 5,001; the undated but recently updated work is out.
  await db.prepare("UPDATE projects SET visibility='public' WHERE id='edge-b'").run();
  await expectEditorialInSlot(2, "edge-b"); // Same first date; descending ID wins, not the latest update.
}, 15_000);
