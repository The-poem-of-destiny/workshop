import { env } from "cloudflare:test";
import { exports as workerExports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataEnv } from "../src/data/storage-guard";
import type { Env } from "../src/env";
import { runScheduled } from "../src/scheduler";
import {
  buildRecommendationBatch,
  observeCleanupCandidates,
  readRecommendationBatch,
} from "../src/storage/recommendation-batches";
import { FIXED_TRAFFIC_PROFILE } from "../src/traffic-profile";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const now = "2026-10-21T00:00:00.000Z";

async function seedProject(id: string, downloads: number) {
  await bindings.DB.prepare(
    "INSERT INTO users (id, username, role, created_at, updated_at) VALUES (?, ?, 'member', ?, ?)",
  )
    .bind(`u-${id}`, `u-${id}`, now, now)
    .run();
  await bindings.DB.prepare(`
    INSERT INTO projects (id, author_id, visibility, published_at, created_at, updated_at)
    VALUES (?, ?, 'public', ?, ?, ?)
  `)
    .bind(id, `u-${id}`, now, now, now)
    .run();
  await bindings.DB.prepare(`
    INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at)
    VALUES (?, ?, 1, ?, '角色', ?, ?)
  `)
    .bind(`r-${id}`, id, id, `u-${id}`, now)
    .run();
  await bindings.DB.prepare("UPDATE projects SET working_version_id=?, published_version_id=? WHERE id=?")
    .bind(`r-${id}`, `r-${id}`, id)
    .run();
  await bindings.DB.prepare(`
    INSERT INTO project_metrics_daily (day_key, project_id, downloads) VALUES (?, ?, ?)
  `)
    .bind(now.slice(0, 10), id, downloads)
    .run();
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  await bindings.DB.exec(`
    DELETE FROM recommendation_batch_eligibility;
    DELETE FROM recommendation_batch_activations;
    DELETE FROM recommendation_batches;
    DELETE FROM project_change_signals;
    DELETE FROM project_metrics_daily;
    DELETE FROM download_daily_stats;
    UPDATE projects SET working_version_id=NULL, published_version_id=NULL, published_cover_asset_id=NULL;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM sessions;
    DELETE FROM users;
    DELETE FROM oauth_flows;
  `);
});
afterEach(() => vi.useRealTimers());

describe("scheduled jobs", () => {
  it("keeps active items across mid-slot version updates while dropping hidden or unpublished works", async () => {
    await seedProject("p1", 10);
    await seedProject("p2", 3);
    await buildRecommendationBatch(
      bindings.DB,
      new Date(now),
      undefined,
      {
        start: Date.parse(now),
        end: Date.parse(now) + 3_600_000,
      },
      FIXED_TRAFFIC_PROFILE,
    );
    const run = await readRecommendationBatch(bindings.DB, Date.parse(now));
    expect(run?.items.map((item) => item.project_id).sort()).toEqual(["p1", "p2"]);
    expect(run?.items.map((item) => item.project_version_id).sort()).toEqual(["r-p1", "r-p2"]);
    await bindings.DB.prepare("UPDATE projects SET visibility='private' WHERE id='p1'").run();
    expect((await readRecommendationBatch(bindings.DB, Date.parse(now)))?.items.map((item) => item.project_id)).toEqual(
      ["p2"],
    );
    expect(await readRecommendationBatch(bindings.DB, Date.parse(now) + 3_600_000)).toBeNull();
    await bindings.DB.prepare(`INSERT INTO recommendation_batches(id,kind,status,scheduled_at,display_start_at,display_end_at,source_start_at,source_end_at,error)
      VALUES('failed','discovery','failed',?,?,?,?,?,'failure')`)
      .bind(now, now, "2026-10-21T01:00:00.000Z", now, "2026-10-22T00:00:00.000Z")
      .run();
    expect((await readRecommendationBatch(bindings.DB, Date.parse(now)))?.items.map((item) => item.project_id)).toEqual(
      ["p2"],
    );
    await bindings.DB.prepare(`INSERT INTO project_versions (id,project_id,version_no,title,project_type,created_by,created_at)
      VALUES ('r-p2-new','p2',2,'updated','角色','u-p2',?)`)
      .bind(now)
      .run();
    await bindings.DB.prepare("UPDATE projects SET published_version_id='r-p2-new' WHERE id='p2'").run();
    const afterUpdate = await readRecommendationBatch(bindings.DB, Date.parse(now));
    expect(afterUpdate?.items).toHaveLength(1);
    expect(afterUpdate?.items[0]?.project_id).toBe("p2");
    expect(afterUpdate?.items[0]?.project_version_id).toBe("r-p2");
    expect(afterUpdate?.items[0]?.project.publishedVersionId).toBe("r-p2-new");
    await bindings.DB.prepare("UPDATE projects SET published_version_id=NULL WHERE id='p2'").run();
    expect((await readRecommendationBatch(bindings.DB, Date.parse(now)))?.items).toEqual([]);
  });

  it("uses complete UTC 7-day download windows, keeps same-day change signals, and uses rolling 168h exposure", async () => {
    const refIso = "2026-10-21T12:00:00.000Z";
    const refMs = Date.parse(refIso);
    vi.setSystemTime(new Date(refIso));
    await seedProject("p-hot", 0);
    await bindings.DB.batch([
      // Make project older than new window so pool depends on 7d download window.
      bindings.DB.prepare("UPDATE projects SET published_at='2026-08-01T00:00:00.000Z' WHERE id='p-hot'"),
      // Only today's partial UTC day has huge downloads -> must be excluded from complete 7d window.
      bindings.DB.prepare(
        "UPDATE project_metrics_daily SET downloads=500 WHERE project_id='p-hot' AND day_key='2026-10-21'",
      ),
      // Complete 7-day window [2026-10-14, 2026-10-21) gets 20 downloads; prior window [2026-10-07, 2026-10-14) gets 5.
      bindings.DB.prepare(
        "INSERT INTO project_metrics_daily (day_key, project_id, downloads) VALUES ('2026-10-14','p-hot',20),('2026-10-13','p-hot',5)",
      ),
      // Prior version + same-day change signal must NOT be truncated by source_end_at = today 00:00Z.
      bindings.DB.prepare(
        "INSERT INTO project_versions (id,project_id,version_no,title,project_type,created_by,created_at) VALUES ('r-p-hot-prev','p-hot',0,'prev','角色','u-p-hot','2026-08-01T00:00:00.000Z')",
      ),
      bindings.DB.prepare(
        `INSERT INTO project_change_signals
          (project_id,project_version_id,previous_version_id,previous_manifest_hash,current_manifest_hash,changed_entries,total_entries,reported_at)
         VALUES ('p-hot','r-p-hot','r-p-hot-prev','h0','h1',10,10,?)`,
      ).bind(refIso),
      // Activation at ref - 167h (inside rolling 168h window, even though its UTC day is today - 7d).
      bindings.DB.prepare(
        `INSERT INTO recommendation_batches(id,kind,status,scheduled_at,display_start_at,display_end_at,source_start_at,source_end_at,result)
         VALUES('b-167h','discovery','complete','2026-10-14T13:00:00.000Z','2026-10-14T13:00:00.000Z','2026-10-14T17:00:00.000Z','2026-10-07T00:00:00.000Z','2026-10-14T00:00:00.000Z',?)`,
      ).bind(
        JSON.stringify({
          schemaVersion: 1,
          scoringVersion: "five-pool-v2",
          items: [
            {
              project_id: "p-hot",
              project_version_id: "r-p-hot",
              rank: 1,
              score: 0.5,
              pool: "hot",
              contributions: {
                downloads: 0,
                likes: 0,
                trend: 0,
                freshness: 0,
                endorsements: 0,
                contentChange: 0,
                exposurePressure: 0,
                categoryConfidence: 0,
                categoryScarcity: 0,
              },
              recommendations: [],
            },
          ],
        }),
      ),
      bindings.DB.prepare(
        "INSERT INTO recommendation_batch_activations(batch_id,hourly_mean,activated_at) VALUES('b-167h',?,'2026-10-14T13:00:00.000Z')",
      ).bind(JSON.stringify(Array(24).fill(100))),
      bindings.DB.prepare(
        "INSERT INTO recommendation_batch_eligibility(batch_id,project_id,project_version_id) VALUES('b-167h','p-hot','r-p-hot')",
      ),
    ]);

    await buildRecommendationBatch(
      bindings.DB,
      refMs,
      JSON.stringify({ newWindowDays: 7, poolTemperature: { hot: 0.45 } }),
      { start: refMs, end: refMs + 3_600_000 },
      { start: "2026-10-01T00:00:00.000Z", end: "2026-10-02T00:00:00.000Z", hourlyMean: Array(24).fill(100) },
    );

    const meta = await bindings.DB.prepare(
      "SELECT source_start_at, source_end_at FROM recommendation_batches WHERE id <> 'b-167h'",
    ).first<{ source_start_at: string; source_end_at: string }>();
    expect(meta).toEqual({
      source_start_at: "2026-10-14T00:00:00.000Z",
      source_end_at: "2026-10-21T00:00:00.000Z",
    });

    const batch = await readRecommendationBatch(bindings.DB, refMs);
    expect(batch?.items).toHaveLength(1);
    const item = batch!.items[0]!;
    expect(item.pool).toBe("hot");
    // Trend reflects 20 vs 5 (NOT 520 vs 5): log1p(20 / (5 + 10)) / 3
    expect(item.contributions.trend).toBeCloseTo(Math.log1p(20 / 15) / 3);
    // Same-day change signal is preserved.
    expect(item.contributions.contentChange).toBeCloseTo(0.03);
    // Rolling 168h exposure captures b-167h (4h * 100 = 400 = 1.0 * slotAvgOpportunity -> exposurePressure = 0.5).
    expect(item.contributions.exposurePressure).toBeCloseTo(0.5);

    // Legacy scalar temperature policy remains backward-compatible.
    const nextSlotStart = refMs + 3_600_000;
    await buildRecommendationBatch(
      bindings.DB,
      refMs,
      JSON.stringify({ temperature: 0.9 }),
      { start: nextSlotStart, end: nextSlotStart + 3_600_000 },
      { start: "2026-10-01T00:00:00.000Z", end: "2026-10-02T00:00:00.000Z", hourlyMean: Array(24).fill(100) },
    );
    expect((await readRecommendationBatch(bindings.DB, nextSlotStart))?.items).toHaveLength(1);
  });

  it("reports old and recent deletion candidates without imposing retention or deleting rows", async () => {
    await seedProject("old", 0);
    await seedProject("recent", 0);
    await bindings.DB.prepare("UPDATE projects SET deleted_at = ? WHERE id = ?")
      .bind("2020-01-01T00:00:00.000Z", "old")
      .run();
    await bindings.DB.prepare("UPDATE projects SET deleted_at = ? WHERE id = ?")
      .bind("2026-10-20T00:00:00.000Z", "recent")
      .run();
    await bindings.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('expired', 'u-old', '2000-01-01T00:00:00.000Z')",
    ).run();
    await bindings.DB.prepare(`INSERT INTO oauth_flows (id, state_hash, origin, mode, expires_at)
      VALUES ('expired', 'expired', 'https://workshop.test', 'browser', '2000-01-01T00:00:00.000Z')`).run();
    const result = await observeCleanupCandidates(bindings.DB, Date.parse(now));
    expect(result).toMatchObject({
      retentionPolicy: "undecided",
      softDeletedProjects: 2,
      expiredSessions: 1,
      completedFlows: 1,
      orphanAssetRows: 0,
    });
    const projects = await bindings.DB.prepare("SELECT id FROM projects ORDER BY id").all<{ id: string }>();
    expect(projects.results).toEqual([{ id: "old" }, { id: "recent" }]);
    const session = await bindings.DB.prepare("SELECT token_hash FROM sessions").all();
    const flow = await bindings.DB.prepare("SELECT id FROM oauth_flows").all();
    expect(session.results).toEqual([{ token_hash: "expired" }]);
    expect(flow.results).toEqual([{ id: "expired" }]);
  });

  it("refreshes materialized period metrics only on even-hour :05 scheduled ticks", async () => {
    await seedProject("p1", 7);
    await runScheduled(env as unknown as Env, workerExports, Date.parse("2026-10-21T01:05:00.000Z"));
    const afterOdd = await bindings.DB.prepare("SELECT downloads_7d FROM projects WHERE id = 'p1'").first<{
      downloads_7d: number;
    }>();
    expect(afterOdd?.downloads_7d).toBe(0);

    await runScheduled(env as unknown as Env, workerExports, Date.parse("2026-10-21T02:05:00.000Z"));
    const afterEven = await bindings.DB.prepare("SELECT downloads_7d FROM projects WHERE id = 'p1'").first<{
      downloads_7d: number;
    }>();
    expect(afterEven?.downloads_7d).toBe(7);
  });
});
