import { env, SELF } from "cloudflare:test";
import {
  homeResponseSchema,
  projectListQuerySchema,
  projectPreviewSchema,
  siteSettingsSchema,
} from "@workshop/contracts";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { download } from "../src/data/distribution-streams";
import type { DataEnv } from "../src/env";
import { getProjectEntryIndex } from "../src/storage/content-index";
import { listPublishedProjects } from "../src/storage/projects";
import { hashSessionToken } from "../src/storage/sessions";
import { seedClientChannel } from "./support/client-channel";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const now = "2026-10-21T00:00:00.000Z";

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  await bindings.DB.exec(`
    DELETE FROM recommendations;
    DELETE FROM site_settings;
    DELETE FROM download_daily_stats;
    UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL;
    DELETE FROM assets;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM users;
  `);
});

async function seed(title = "命定之诗测试项目") {
  await bindings.DB.prepare(
    "INSERT INTO users (id, username, global_name, avatar, role, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?)",
  )
    .bind("u1", "author", "作者", "avatar.png", CURRENT_POLICY_VERSION, now, now, now)
    .run();

  await bindings.DB.prepare(`
    INSERT INTO projects
      (id, author_id, visibility, published_at, updated_at,
       downloads_count, likes_count, subscriptions_count)
    VALUES (?, ?, 'public', ?, ?, 12, 3, 2)
  `)
    .bind("p1", "u1", now, now)
    .run();

  await bindings.DB.prepare(`
    INSERT INTO project_versions
      (id, project_id, version_no, title, description, project_type, included_types,
       tags, worldbook_count, regex_count, schema_version, discord_thread_url, created_by, created_at)
    VALUES (?, ?, 1, ?, ?, ?, ?, ?, 12, 4, '4.3', 'https://discord.com/channels/1/2', ?, ?)
  `)
    .bind("r1", "p1", title, "公开描述", "系统核心", '["角色","玩法机制"]', '["奇幻","测试"]', "u1", now)
    .run();

  await bindings.DB.prepare(`
    INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at)
    VALUES ('r3', 'p1', 2, '草稿', '系统核心', 'u1', ?)
  `)
    .bind(now)
    .run();
  await bindings.DB.prepare(
    "UPDATE projects SET working_version_id = 'r3', published_version_id = 'r1' WHERE id = 'p1'",
  ).run();

  await bindings.DB.prepare(`
    INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
    VALUES ('cover1', 'p1', 'r1', 'cover', 'covers/p1.webp', ?, 100, 'image/webp', ?)
  `)
    .bind("0".repeat(64), now)
    .run();
  await bindings.R2.put("covers/p1.webp", new Uint8Array([1, 2, 3]));
  await bindings.DB.prepare(`
    INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
    VALUES ('cover3', 'p1', 'r3', 'cover', 'covers/p1/r3-cover.webp', ?, 3, 'image/webp', ?)
  `)
    .bind("3".repeat(64), now)
    .run();
  await bindings.R2.put("covers/p1/r3-cover.webp", new Uint8Array([4, 5, 6]));

  await bindings.DB.prepare(`
    INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
    VALUES ('worldbook1', 'p1', 'r1', 'worldbook', 'projects/p1/versions/r1/worldbook.json', ?, 20, 'application/json', ?)
  `)
    .bind(crypto.randomUUID().replaceAll("-", "").repeat(2), now)
    .run();
  await bindings.R2.put("projects/p1/versions/r1/worldbook.json", '{"entries":[]}');

  const tokenHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("test-token")))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  await bindings.DB.prepare(`
    INSERT INTO sessions (token_hash, user_id, session_version, expires_at, created_at, last_seen_at)
    VALUES (?, 'u1', 1, '2099-01-01T00:00:00.000Z', ?, ?)
  `)
    .bind(tokenHash, now, now)
    .run();
  await bindings.DB.prepare(
    "INSERT INTO users (id, username, role, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES ('u2', 'other', 'member', ?, ?, ?, ?)",
  )
    .bind(CURRENT_POLICY_VERSION, now, now, now)
    .run();
  const otherHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("other-token")))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  await bindings.DB.prepare(`
    INSERT INTO sessions (token_hash, user_id, session_version, expires_at, created_at, last_seen_at)
    VALUES (?, 'u2', 1, '2099-01-01T00:00:00.000Z', ?, ?)
  `)
    .bind(otherHash, now, now)
    .run();

  await bindings.DB.prepare(`
    INSERT INTO projects
      (id, author_id, visibility, published_at, updated_at)
    VALUES ('p2', 'u1', 'private', ?, ?)
  `)
    .bind(now, now)
    .run();
  await bindings.DB.prepare(`
    INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at)
    VALUES ('r2', 'p2', 1, '私有项目', '角色', 'u1', ?)
  `)
    .bind(now)
    .run();
  await bindings.DB.prepare(
    "UPDATE projects SET working_version_id = 'r2', published_version_id = 'r2' WHERE id = 'p2'",
  ).run();
  await bindings.DB.prepare(`
    INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
    VALUES ('cover2', 'p2', 'r2', 'cover', 'covers/p2/r2-cover.webp', ?, 3, 'image/webp', ?)
  `)
    .bind("2".repeat(64), now)
    .run();
  await bindings.R2.put("covers/p2/r2-cover.webp", new Uint8Array([7, 8, 9]));

  await bindings.DB.prepare(`
    INSERT INTO recommendations (id, curator_id, project_id, project_version_id, comment, created_at, updated_at)
    VALUES ('rec1', 'u1', 'p1', 'r1', '推荐语', ?, ?)
  `)
    .bind(now, now)
    .run();

  await bindings.DB.prepare(`
    INSERT INTO site_settings (key, value, updated_at) VALUES ('site_content', ?, ?)
  `)
    .bind(JSON.stringify({ announcement: "欢迎来到工坊" }), now)
    .run();
}

describe("public read path", () => {
  it("lists only published public projects", async () => {
    await seed();
    const response = await SELF.fetch(new URL("/api/v1/projects", "https://workshop.test").toString(), undefined);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: "p1",
      title: "命定之诗测试项目",
      projectType: "系统核心",
      includedTypes: ["角色", "玩法机制"],
      entries: { worldbook: 12, regex: 4 },
      schemaVersion: "4.3",
      counts: { downloads: 12, likes: 3, subscriptions: 2 },
      coverUrl: "/api/v1/public-assets/covers/p1.webp",
    });
  });

  it("returns a canonical batch of public projects and missing ids", async () => {
    await seed();
    const response = await SELF.fetch("https://workshop.test/api/v1/projects/batch?ids=p2%2C%20p1%20%2Cmissing%2Cp1");
    expect(response.status).toBe(200);
    const result = await response.json<{ items: Array<{ id: string }>; missingIds: string[] }>();
    expect(result.items.map((item) => item.id)).toEqual(["p1"]);
    expect(result.missingIds).toEqual(["missing", "p2"]);
    expect(response.headers.get("cache-control")).toContain("public");
  });

  it("rejects malformed batch queries without caching them", async () => {
    const tooMany = Array.from({ length: 51 }, (_, index) => `p${index}`).join(",");
    for (const query of ["", "?ids=", "?ids=p1,,p2", "?ids=p1&ids=p2", "?ids=p1&extra=x", `?ids=${tooMany}`]) {
      const response = await SELF.fetch(`https://workshop.test/api/v1/projects/batch${query}`);
      expect(response.status, query).toBe(400);
      expect(response.headers.get("cache-control"), query).toContain("no-store");
    }
  });

  it("keeps a usable home list when discovery fails and never caches the partial response", async () => {
    await seed();
    await bindings.DB.exec("ALTER TABLE recommendation_batches RENAME TO recommendation_batches_test_hidden");
    try {
      const response = await SELF.fetch("https://workshop.test/api/v1/home");
      const home = homeResponseSchema.parse(await response.json());
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(home.discovery).toMatchObject({
        ok: false,
        error: { code: "internal", message: "Discovery unavailable" },
      });
      expect(home.projects).toMatchObject({ ok: true, data: { items: [{ id: "p1" }] } });
    } finally {
      await bindings.DB.exec("ALTER TABLE recommendation_batches_test_hidden RENAME TO recommendation_batches");
    }
  });

  it("returns a no-store error when all home sections fail", async () => {
    await seed();
    await bindings.DB.exec("ALTER TABLE site_settings RENAME TO site_settings_test_hidden");
    await bindings.DB.exec("ALTER TABLE recommendation_batches RENAME TO recommendation_batches_test_hidden");
    await bindings.DB.exec("ALTER TABLE projects RENAME TO projects_test_hidden");
    try {
      const response = await SELF.fetch("https://workshop.test/api/v1/home");
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toContain("no-store");
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "internal", message: "Home unavailable" },
      });
      const site = await SELF.fetch("https://workshop.test/api/v1/site");
      expect(site.status).toBe(500);
      expect(site.headers.get("cache-control")).toContain("no-store");
      expect(site.headers.get("access-control-allow-origin")).toBe("*");
      await expect(site.json()).resolves.toMatchObject({
        error: { code: "internal", message: "Internal server error" },
      });
    } finally {
      await bindings.DB.exec("ALTER TABLE projects_test_hidden RENAME TO projects");
      await bindings.DB.exec("ALTER TABLE recommendation_batches_test_hidden RENAME TO recommendation_batches");
      await bindings.DB.exec("ALTER TABLE site_settings_test_hidden RENAME TO site_settings");
    }
  });

  it("maps D1 daily quota exhaustion to a friendly no-store 503 without leaking D1_ERROR", async () => {
    await seed();
    const originalPrepare = bindings.DB.prepare.bind(bindings.DB);
    bindings.DB.prepare = (() => {
      throw new Error(
        "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.",
      );
    }) as typeof bindings.DB.prepare;
    try {
      const home = await SELF.fetch("https://workshop.test/api/v1/home");
      expect(home.status).toBe(503);
      expect(home.headers.get("cache-control")).toContain("no-store");
      expect(home.headers.get("x-request-id")).toBeTruthy();
      expect(home.headers.get("access-control-expose-headers")).toBe("x-request-id");
      const homeBody = (await home.json()) as {
        error: { code: string; message: string; details?: string; requestId?: string };
      };
      expect(homeBody.error.code).toBe("quota_exceeded");
      expect(homeBody.error.message).toContain("08:00");
      expect(homeBody.error.message).not.toContain("免费");
      expect(homeBody.error.message).not.toContain("D1_ERROR");
      expect(homeBody.error.details).toBeUndefined();
      expect(homeBody.error.requestId).toBe(home.headers.get("x-request-id"));

      const projects = await SELF.fetch("https://workshop.test/api/v1/projects?search=quota-miss");
      expect(projects.status).toBe(503);
      expect(projects.headers.get("cache-control")).toContain("no-store");
      const projectsBody = (await projects.json()) as {
        error: { code: string; details?: string; requestId?: string };
      };
      expect(projectsBody.error.code).toBe("quota_exceeded");
      expect(projectsBody.error.details).toBeUndefined();
      expect(projectsBody.error.requestId).toBe(projects.headers.get("x-request-id"));

      const me = await SELF.fetch("https://workshop.test/api/v1/me", {
        headers: { authorization: "Bearer probe-token" },
      });
      expect(me.status).toBe(503);
      const meBody = (await me.json()) as { error: { code: string; details?: string; requestId?: string } };
      expect(meBody.error.code).toBe("quota_exceeded");
      expect(meBody.error.details).toBeUndefined();
      expect(meBody.error.requestId).toBe(me.headers.get("x-request-id"));

      const create = await SELF.fetch("https://workshop.test/api/v1/projects", {
        method: "POST",
        headers: { authorization: "Bearer test-token", "content-type": "application/json" },
        body: JSON.stringify({ title: "Quota test", projectType: "角色" }),
      });
      expect(create.status).toBe(503);
      const createBody = (await create.json()) as { error: { code: string; details?: string; requestId?: string } };
      expect(createBody.error.code).toBe("quota_exceeded");
      expect(createBody.error.details).toBeUndefined();
      expect(createBody.error.requestId).toBe(create.headers.get("x-request-id"));
    } finally {
      bindings.DB.prepare = originalPrepare;
    }

    // Generic SQLITE_TOOBIG or SQL LIMIT syntax errors must not misclassify as quota_exceeded
    const { isStorageQuotaError } = await import("../src/quota-error");
    expect(isStorageQuotaError(new Error("D1_ERROR: string or blob too big: SQLITE_TOOBIG"))).toBe(false);
    expect(isStorageQuotaError(new Error('D1_ERROR: near "LIMIT": syntax error'))).toBe(false);
    expect(isStorageQuotaError(new Error("D1_ERROR: row size limit exceeded"))).toBe(false);
  });

  it("serves only published public preview text to authenticated readers and strips workshop_entry metadata without mutating R2", async () => {
    await seed();
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[]}' WHERE id = 'r1'`,
    ).run();
    const rawWorldbook = JSON.stringify({
      entries: [
        {
          uid: 7,
          name: "Greeting",
          content:
            "<p>hello</p>\n<%#\ndestined_meta:\n  tag: keep\nworkshop_entry:\n  version: 1\n  project_id: p1\n  entry_key: uid:7\n  version_id: r1\n%>",
        },
        {
          uid: 8,
          name: "PureMeta",
          content:
            "body\n<%#\nworkshop_entry:\n  version: 1\n  project_id: p1\n  entry_key: uid:8\n  version_id: r1\n%>",
        },
      ],
    });
    await bindings.R2.put("projects/p1/versions/r1/worldbook.json", rawWorldbook);
    const response = await SELF.fetch(
      new URL("/api/v1/projects/p1/preview/worldbook", "https://workshop.test").toString(),
      { headers: { authorization: "Bearer test-token" } },
    );
    expect(response.status).toBe(200);
    const preview = projectPreviewSchema.parse(await response.json());
    expect(preview).toMatchObject({
      versionId: "r1",
      kind: "worldbook",
      entries: [
        { key: "uid:7", name: "Greeting" },
        { key: "uid:8", name: "PureMeta", content: "body" },
      ],
    });
    expect(preview.entries[0]?.content).toContain("<p>hello</p>");
    expect(preview.entries[0]?.content).toContain("destined_meta:");
    expect(preview.entries[0]?.content).toContain("tag: keep");
    expect(preview.entries[0]?.content).not.toContain("workshop_entry");
    expect(await (await bindings.R2.get("projects/p1/versions/r1/worldbook.json"))?.text()).toBe(rawWorldbook);
    const privateResponse = await SELF.fetch(
      new URL("/api/v1/projects/p2/preview/worldbook", "https://workshop.test").toString(),
      { headers: { authorization: "Bearer test-token" } },
    );
    expect(privateResponse.status).toBe(404);
  });

  it("checks current session and publication before each fixed preview", async () => {
    await seed();
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[]}' WHERE id IN ('r1', 'r3')`,
    ).run();
    await bindings.R2.put("projects/p1/versions/r1/worldbook.json", '{"entries":[{"uid":1,"content":"first"}]}');
    const url = "https://workshop.test/api/v1/projects/p1/preview/worldbook";
    const request = (token: string) => SELF.fetch(url, { headers: { authorization: `Bearer ${token}` } });
    for (const token of ["test-token", "other-token"]) {
      const response = await request(token);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      await expect(response.json()).resolves.toMatchObject({ versionId: "r1", entries: [{ content: "first" }] });
    }
    await bindings.DB.prepare("DELETE FROM sessions WHERE user_id = 'u1'").run();
    expect((await request("test-token")).status).toBe(401);
    await bindings.DB.prepare("UPDATE projects SET visibility = 'private' WHERE id = 'p1'").run();
    expect((await request("other-token")).status).toBe(404);
    await bindings.DB.prepare(
      "UPDATE projects SET visibility = 'public', published_version_id = 'r3' WHERE id = 'p1'",
    ).run();
    await bindings.DB.prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
      VALUES ('worldbook3', 'p1', 'r3', 'worldbook', 'projects/p1/versions/r3/worldbook.json', ?, 20, 'application/json', ?)`)
      .bind("2".repeat(64), now)
      .run();
    await bindings.R2.put("projects/p1/versions/r3/worldbook.json", '{"entries":[{"uid":2,"content":"second"}]}');
    const changed = await request("other-token");
    expect(changed.status).toBe(200);
    await expect(changed.json()).resolves.toMatchObject({ versionId: "r3", entries: [{ content: "second" }] });
    await bindings.DB.prepare("UPDATE assets SET sha256 = ? WHERE id = 'worldbook3'").bind("4".repeat(64)).run();
    await bindings.R2.put("projects/p1/versions/r3/worldbook.json", "invalid JSON");
    expect((await request("other-token")).status).toBe(404);
    await bindings.DB.prepare("UPDATE assets SET sha256 = ? WHERE id = 'worldbook3'").bind("5".repeat(64)).run();
    await bindings.R2.delete("projects/p1/versions/r3/worldbook.json");
    expect((await request("other-token")).status).toBe(404);
  });

  it("returns only allowlisted behavior fields without inventing source defaults", async () => {
    await seed();
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[]}' WHERE id = 'r1'`,
    ).run();
    await bindings.R2.put(
      "projects/p1/versions/r1/worldbook.json",
      JSON.stringify({
        entries: [
          {
            uid: 1,
            key: ["legacy", 7],
            keysecondary: ["secondary"],
            constant: false,
            selective: true,
            selectiveLogic: 2,
            position: 4,
            order: 12,
            depth: 3,
            disable: true,
            content: "plain",
            arbitraryCode: "never expose",
          },
          {
            uid: 2,
            strategy: { type: "selective", keys: ["helper"], keys_secondary: { keys: ["other"], logic: "and_all" } },
            position: { type: "at_depth", role: "user", order: 9, depth: 2 },
            enabled: true,
          },
          { uid: 3 },
        ],
      }),
    );
    const response = await SELF.fetch(
      new URL("/api/v1/projects/p1/preview/worldbook", "https://workshop.test").toString(),
      { headers: { authorization: "Bearer test-token" } },
    );
    expect(response.status).toBe(200);
    const body = projectPreviewSchema.parse(await response.json());
    expect(body.entries[0]?.behavior).toEqual({
      kind: "worldbook",
      keys: ["legacy"],
      secondaryKeys: ["secondary"],
      strategy: null,
      constant: false,
      selective: true,
      selectiveLogic: 2,
      position: 4,
      role: null,
      outletName: null,
      order: 12,
      depth: 3,
      enabled: false,
    });
    expect(body.entries[1]?.behavior).toMatchObject({
      keys: ["helper"],
      secondaryKeys: ["other"],
      strategy: "selective",
      selectiveLogic: "and_all",
      position: "at_depth",
      role: "user",
      order: 9,
      depth: 2,
      enabled: true,
    });
    expect(body.entries[2]?.behavior).toMatchObject({
      position: null,
      order: null,
      depth: null,
      enabled: null,
      strategy: null,
    });
    expect(JSON.stringify(body)).not.toContain("arbitraryCode");
    expect(
      projectPreviewSchema.safeParse({
        versionId: "old",
        kind: "worldbook",
        entries: [{ key: "old", name: "Old", content: "text" }],
      }).success,
    ).toBe(true);
  });

  it("keeps regex patterns and replacement code as display text", async () => {
    await seed();
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[]}', regex_count = 1 WHERE id = 'r1'`,
    ).run();
    await bindings.DB.prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
      VALUES ('regex1', 'p1', 'r1', 'regex', 'projects/p1/versions/r1/regex.json', ?, 20, 'application/json', ?)`)
      .bind("4".repeat(64), now)
      .run();
    const source = "<script>throw new Error('must not run')</script>😀";
    await bindings.R2.put(
      "projects/p1/versions/r1/regex.json",
      JSON.stringify([
        {
          id: "regex1",
          scriptName: "Display",
          findRegex: "[invalid(",
          disabled: true,
          replaceString: source,
          arbitraryCode: "never expose",
        },
      ]),
    );
    const response = await SELF.fetch(
      new URL("/api/v1/projects/p1/preview/regex", "https://workshop.test").toString(),
      { headers: { authorization: "Bearer test-token" } },
    );
    expect(response.status).toBe(200);
    const body = projectPreviewSchema.parse(await response.json());
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0]).toMatchObject({
      content: source,
      behavior: {
        kind: "regex",
        scriptName: "Display",
        findRegex: "[invalid(",
        disabled: true,
        replacementLength: Array.from(source).length,
      },
    });
    expect(JSON.stringify(body)).not.toContain("arbitraryCode");
  });

  it("returns empty previews for absent zero-count content but not missing expected assets", async () => {
    await seed();
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[]}', regex_count = 0 WHERE id = 'r1'`,
    ).run();
    const empty = await SELF.fetch(new URL("/api/v1/projects/p1/preview/regex", "https://workshop.test").toString(), {
      headers: { authorization: "Bearer test-token" },
    });
    expect(empty.status).toBe(200);
    await expect(empty.json()).resolves.toEqual({ versionId: "r1", kind: "regex", entries: [] });
    await bindings.DB.prepare("UPDATE project_versions SET regex_count = 1 WHERE id = 'r1'").run();
    const missing = await SELF.fetch(new URL("/api/v1/projects/p1/preview/regex", "https://workshop.test").toString(), {
      headers: { authorization: "Bearer test-token" },
    });
    expect(missing.status).toBe(404);
    const hidden = await SELF.fetch(new URL("/api/v1/projects/p2/preview/regex", "https://workshop.test").toString(), {
      headers: { authorization: "Bearer test-token" },
    });
    expect(hidden.status).toBe(404);
  });

  it("filters by author id and returns an empty page for others", async () => {
    await seed();
    const mine = await SELF.fetch(
      new URL("/api/v1/projects?authorId=u1", "https://workshop.test").toString(),
      undefined,
    );
    expect(mine.status).toBe(200);
    await expect(mine.json()).resolves.toMatchObject({ items: [{ id: "p1", author: { id: "u1" } }] });
    const other = await SELF.fetch(
      new URL("/api/v1/projects?authorId=u2", "https://workshop.test").toString(),
      undefined,
    );
    expect(other.status).toBe(200);
    await expect(other.json()).resolves.toMatchObject({ items: [], nextCursor: null });
  });

  it("keeps simple public lists within a bounded rows-read budget as the catalog grows", async () => {
    await seed();
    const readPage = async (query: Parameters<typeof listPublishedProjects>[1]) => {
      let rowsRead = Infinity;
      const page = await listPublishedProjects(bindings.DB, query, undefined, (meta) => {
        rowsRead = meta.rows_read;
        expect(meta.rows_written).toBe(0);
      });
      expect(rowsRead).toBeLessThan(350);
      return page;
    };

    const simpleQuery = projectListQuerySchema.parse({ limit: 25, sort: "updated" });
    expect((await readPage(simpleQuery)).items.map((item) => item.id)).toEqual(["p1"]);

    // Dates overlap in pairs; the downloads/likes counts are tied across all bulk projects.
    await bindings.DB.batch([
      bindings.DB.prepare(`
        WITH RECURSIVE seq(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM seq WHERE n < 600)
        INSERT INTO projects (id, author_id, visibility, published_at, published_updated_at)
        SELECT printf('bulk-%04d', n), 'u1', 'public',
          strftime('%Y-%m-%dT%H:%M:%fZ', '2026-11-01', printf('+%d minutes', n / 2)),
          CASE WHEN n % 2 = 0 THEN
            strftime('%Y-%m-%dT%H:%M:%fZ', '2026-11-01', printf('+%d minutes', n / 2))
          END
        FROM seq
      `),
      bindings.DB.prepare(`
        INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by)
        SELECT 'r-' || id, id, 1, id,
          CASE WHEN CAST(substr(id, 6) AS INTEGER) % 2 = 0 THEN '角色' ELSE '世界与事件' END, 'u1'
        FROM projects WHERE id LIKE 'bulk-%'
      `),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-' || id WHERE id LIKE 'bulk-%'"),
    ]);

    const bulkIds = Array.from({ length: 600 }, (_, i) => `bulk-${String(600 - i).padStart(4, "0")}`);
    for (const [query, expected] of [
      [simpleQuery, [...bulkIds, "p1"]],
      [projectListQuerySchema.parse({ ...simpleQuery, projectType: ["角色"] }), bulkIds.filter((_, i) => i % 2 === 0)],
      [projectListQuerySchema.parse({ ...simpleQuery, sort: "likes", period: "all" }), ["p1", ...bulkIds]],
    ] as const) {
      let cursor: string | undefined;
      for (let offset = 0; offset < expected.length; offset += query.limit) {
        const page = await readPage({ ...query, cursor });
        expect(page.total).toBe(expected.length);
        expect(page.items.map((item) => item.id)).toEqual(expected.slice(offset, offset + query.limit));
        cursor = page.nextCursor ?? undefined;
        expect(Boolean(cursor)).toBe(offset + query.limit < expected.length);
      }
    }
  });

  it("paginates with a stable keyset cursor", async () => {
    await seed();
    for (const [projectId, versionId, updatedAt] of [
      ["p3", "r4", "2026-10-20T00:00:00.000Z"],
      ["p4", "r5", "2026-10-19T00:00:00.000Z"],
    ] as const) {
      await bindings.DB.prepare(`
        INSERT INTO projects
          (id, author_id, visibility, published_at, updated_at)
        VALUES (?, 'u1', 'public', ?, ?)
      `)
        .bind(projectId, updatedAt, updatedAt)
        .run();
      await bindings.DB.prepare(`
        INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at)
        VALUES (?, ?, 1, ?, '角色', 'u1', ?)
      `)
        .bind(versionId, projectId, projectId, updatedAt)
        .run();
      await bindings.DB.prepare("UPDATE projects SET published_version_id = ? WHERE id = ?")
        .bind(versionId, projectId)
        .run();
    }
    const first = await listPublishedProjects(bindings.DB, projectListQuerySchema.parse({ limit: 2, sort: "updated" }));
    expect(first.items.map((item) => item.id)).toEqual(["p1", "p3"]);
    expect(first.nextCursor).toBeTruthy();
    const second = await listPublishedProjects(
      bindings.DB,
      projectListQuerySchema.parse({ limit: 2, sort: "updated", cursor: first.nextCursor! }),
    );
    expect(second.items.map((item) => item.id)).toEqual(["p4"]);
    expect(second.nextCursor).toBeNull();
  });

  it("filters by exact tag", async () => {
    await seed();
    const tagged = await SELF.fetch(
      new URL(`/api/v1/projects?tag=${encodeURIComponent("奇幻")}`, "https://workshop.test").toString(),
      undefined,
    );
    expect(tagged.status).toBe(200);
    await expect(tagged.json()).resolves.toMatchObject({ items: [{ id: "p1" }] });
    const missing = await SELF.fetch(
      new URL(`/api/v1/projects?tag=${encodeURIComponent("不存在")}`, "https://workshop.test").toString(),
      undefined,
    );
    await expect(missing.json()).resolves.toMatchObject({ items: [] });
  });

  it("supports one- and two-character search across title, tags and author", async () => {
    await seed();
    for (const query of ["命", "命定", "奇幻", "作者", "命定之"]) {
      const response = await SELF.fetch(
        new URL(`/api/v1/projects?search=${encodeURIComponent(query)}`, "https://workshop.test").toString(),
        undefined,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as { items: Array<{ id: string }> };
      expect(body.items.map((item) => item.id)).toEqual(["p1"]);
    }
    for (const query of ['"', "'", "-"]) {
      const response = await SELF.fetch(
        new URL(`/api/v1/projects?search=${encodeURIComponent(query)}`, "https://workshop.test").toString(),
        undefined,
      );
      expect(response.status).toBe(200);
    }

    // 2-char search uses adjacent phrase ("命定" must not match non-adjacent "命中注定") and "C#" must not wildcard "C"
    await bindings.DB.batch([
      bindings.DB.prepare(
        "INSERT INTO projects (id, author_id, visibility, published_at, updated_at) VALUES ('p-nonadj', 'u1', 'public', ?, ?), ('p-clang', 'u1', 'public', ?, ?), ('p-csharp', 'u1', 'public', ?, ?)",
      ).bind(now, now, now, now, now, now),
      bindings.DB.prepare(
        "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at) VALUES ('r-nonadj', 'p-nonadj', 1, '命中注定', '角色', 'u1', ?), ('r-clang', 'p-clang', 1, 'C语言指南', '角色', 'u1', ?), ('r-csharp', 'p-csharp', 1, 'C#扩展包', '角色', 'u1', ?)",
      ).bind(now, now, now),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-nonadj' WHERE id = 'p-nonadj'"),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-clang' WHERE id = 'p-clang'"),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-csharp' WHERE id = 'p-csharp'"),
    ]);
    const adjRes = await SELF.fetch(
      new URL(`/api/v1/projects?search=${encodeURIComponent("命定")}`, "https://workshop.test").toString(),
    );
    expect(((await adjRes.json()) as { items: Array<{ id: string }> }).items.map((i) => i.id)).toEqual(["p1"]);

    const csharpRes = await SELF.fetch(
      new URL(`/api/v1/projects?search=${encodeURIComponent("C#")}`, "https://workshop.test").toString(),
    );
    expect(((await csharpRes.json()) as { items: Array<{ id: string }> }).items.map((i) => i.id)).toEqual(["p-csharp"]);
    const plan = await bindings.DB.prepare(`
      EXPLAIN QUERY PLAN
      SELECT p.id FROM projects p
      WHERE p.rowid IN (SELECT rowid FROM project_search_short WHERE project_search_short MATCH ?)
    `)
      .bind('"命"')
      .all<{ detail: string }>();
    expect(plan.results.some((row) => row.detail.includes("project_search_short"))).toBe(true);
  });

  it.each([
    { prefix: '远行 + "沿途见闻"'.padEnd(199, "山"), last: "甲", other: "乙" },
    { prefix: "M".repeat(198), last: "🌕", other: "🌑" },
  ])("matches all 200 UTF-16 units of a title ending in $last", async ({ prefix, last, other }) => {
    const title = prefix + last;
    await seed(title);
    const search = (term: string) =>
      SELF.fetch(`https://workshop.test/api/v1/projects?search=${encodeURIComponent(term)}`);

    const full = await search(` ${title} `);
    expect(full.status).toBe(200);
    await expect(full.json()).resolves.toMatchObject({ total: 1, items: [{ id: "p1", title }] });
    const different = await search(prefix + other);
    await expect(different.json()).resolves.toMatchObject({ total: 0, items: [] });
    expect((await search(`${title}a`)).status).toBe(400);
  });

  it("supports exact project UUID search and hides private UUIDs", async () => {
    await seed();
    const pubId = "11111111-2222-3333-4444-555555555555";
    const privId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    await bindings.DB.batch([
      bindings.DB.prepare(
        "INSERT INTO projects (id, author_id, visibility, published_at, updated_at) VALUES (?, 'u1', 'public', ?, ?), (?, 'u1', 'private', ?, ?)",
      ).bind(pubId, now, now, privId, now, now),
      bindings.DB.prepare(
        "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at) VALUES ('r-uuid-pub', ?, 1, 'UUID公开项目', '角色', 'u1', ?), ('r-uuid-priv', ?, 1, 'UUID私有项目', '角色', 'u1', ?)",
      ).bind(pubId, now, privId, now),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-uuid-pub' WHERE id = ?").bind(pubId),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-uuid-priv' WHERE id = ?").bind(privId),
    ]);

    const found = await SELF.fetch(
      new URL(`/api/v1/projects?search=${encodeURIComponent(pubId.toUpperCase())}`, "https://workshop.test").toString(),
    );
    expect(found.status).toBe(200);
    await expect(found.json()).resolves.toMatchObject({ total: 1, items: [{ id: pubId }] });

    const hidden = await SELF.fetch(
      new URL(`/api/v1/projects?search=${encodeURIComponent(privId)}`, "https://workshop.test").toString(),
    );
    expect(hidden.status).toBe(200);
    await expect(hidden.json()).resolves.toMatchObject({ total: 0, items: [] });
  });

  it("merges multi-select projectType filters in order with exact total and cursor pagination", async () => {
    await seed();
    await bindings.DB.batch([
      bindings.DB.prepare(
        "INSERT INTO projects (id, author_id, visibility, published_at, updated_at) VALUES ('p-role-1', 'u1', 'public', '2026-10-22T01:00:00.000Z', ?), ('p-play-1', 'u1', 'public', '2026-10-22T02:00:00.000Z', ?), ('p-role-2', 'u1', 'public', '2026-10-22T03:00:00.000Z', ?), ('p-other', 'u1', 'public', '2026-10-22T04:00:00.000Z', ?)",
      ).bind(now, now, now, now),
      bindings.DB.prepare(
        "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at) VALUES ('r-role-1', 'p-role-1', 1, '角色1', '角色', 'u1', ?), ('r-play-1', 'p-play-1', 1, '玩法1', '玩法机制', 'u1', ?), ('r-role-2', 'p-role-2', 1, '角色2', '角色', 'u1', ?), ('r-other', 'p-other', 1, '体验1', '美化与优化', 'u1', ?)",
      ).bind(now, now, now, now),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-role-1' WHERE id = 'p-role-1'"),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-play-1' WHERE id = 'p-play-1'"),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-role-2' WHERE id = 'p-role-2'"),
      bindings.DB.prepare("UPDATE projects SET published_version_id = 'r-other' WHERE id = 'p-other'"),
    ]);

    const params = `projectType=${encodeURIComponent("角色")}&projectType=${encodeURIComponent("玩法机制")}&limit=2`;
    const first = await SELF.fetch(`https://workshop.test/api/v1/projects?${params}`);
    expect(first.status).toBe(200);
    const page1 = (await first.json()) as { total: number; items: Array<{ id: string }>; nextCursor: string | null };
    expect(page1.total).toBe(3);
    expect(page1.items.map((item) => item.id)).toEqual(["p-role-2", "p-play-1"]);
    expect(page1.nextCursor).toBeTruthy();

    const second = await SELF.fetch(
      `https://workshop.test/api/v1/projects?${params}&cursor=${encodeURIComponent(page1.nextCursor!)}`,
    );
    expect(second.status).toBe(200);
    const page2 = (await second.json()) as { total: number; items: Array<{ id: string }>; nextCursor: string | null };
    expect(page2.total).toBe(3);
    expect(page2.items.map((item) => item.id)).toEqual(["p-role-1"]);
    expect(page2.nextCursor).toBeNull();
  });

  it("returns project detail with variableSummary and hides private projects", async () => {
    await seed();
    const detail = await SELF.fetch(new URL("/api/v1/projects/p1", "https://workshop.test").toString(), undefined);
    expect(detail.status).toBe(200);
    await expect(detail.json()).resolves.toMatchObject({
      id: "p1",
      discordThreadUrl: "https://discord.com/channels/1/2",
      variableSummary: null,
    });

    await bindings.DB.prepare(`
      INSERT INTO projects (id, author_id, visibility, published_at, updated_at)
      VALUES ('p-vars', 'u1', 'public', ?, ?)
    `)
      .bind(now, now)
      .run();
    await bindings.DB.prepare(`
      INSERT INTO project_versions
        (id, project_id, version_no, title, project_type, variable_usage, created_by, created_at)
      VALUES ('r-vars', 'p-vars', 1, '带变量项目', '玩法机制', ?, 'u1', ?)
    `)
      .bind(
        JSON.stringify({
          schemaVersion: 1,
          entries: [
            { scope: "stat_data", path: "主角.背包", access: "write", source: "auto", clearContainer: true },
            { scope: "stat_data", path: "事件.星陨.阶段", access: "write", source: "auto" },
            { scope: "stat_data", path: "世界.时间", access: "read", source: "auto" },
          ],
        }),
        now,
      )
      .run();
    await bindings.DB.prepare(
      "UPDATE projects SET working_version_id = 'r-vars', published_version_id = 'r-vars' WHERE id = 'p-vars'",
    ).run();

    const detailWithVars = await SELF.fetch(
      new URL("/api/v1/projects/p-vars", "https://workshop.test").toString(),
      undefined,
    );
    expect(detailWithVars.status).toBe(200);
    await expect(detailWithVars.json()).resolves.toMatchObject({
      id: "p-vars",
      variableSummary: {
        total: 3,
        writeCount: 2,
        readCount: 1,
        highestRisk: "high_yellow",
      },
    });

    const hidden = await SELF.fetch(new URL("/api/v1/projects/p2", "https://workshop.test").toString(), undefined);
    expect(hidden.status).toBe(404);
  });

  it("includes declared project conflicts in acquisition payload and omits them when requirements are absent", async () => {
    await seed();
    const clientHeaders = await seedClientChannel(bindings.DB, now);
    const url = "https://workshop.test/api/v1/projects/p1/acquisitions";
    const baseResponse = await SELF.fetch(url, {
      method: "POST",
      headers: { ...clientHeaders, authorization: "Bearer test-token", "Idempotency-Key": crypto.randomUUID() },
    });
    expect(baseResponse.status).toBe(201);
    const basePayload = (await baseResponse.json()) as { project: { conflicts?: unknown } };
    expect(basePayload.project.conflicts).toBeUndefined();

    const requirements = JSON.stringify({
      schemaVersion: 1,
      dependencies: [],
      conflicts: [{ mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "核心数值表" } }],
      notes: "",
    });
    await bindings.DB.prepare("UPDATE project_versions SET requirements = ? WHERE id = 'r1'").bind(requirements).run();

    const withConflicts = await SELF.fetch(url, {
      method: "POST",
      headers: { ...clientHeaders, authorization: "Bearer test-token", "Idempotency-Key": crypto.randomUUID() },
    });
    expect(withConflicts.status).toBe(201);
    const conflictPayload = (await withConflicts.json()) as {
      project: { conflicts?: Array<{ mode: string; target: { kind: string; key?: string } }> };
    };
    expect(conflictPayload.project.conflicts).toEqual([
      { mode: "override", target: { kind: "original-entry", entryKind: "worldbook", key: "核心数值表" } },
    ]);

    // Malformed requirements element that passes SQLite CHECK but fails schema validation must degrade without 500.
    const malformedRequirements = JSON.stringify({
      schemaVersion: 1,
      dependencies: [],
      conflicts: [{ mode: "broken", target: { kind: "unknown" } }],
      notes: "",
    });
    await bindings.DB.prepare("UPDATE project_versions SET requirements = ? WHERE id = 'r1'")
      .bind(malformedRequirements)
      .run();
    const degraded = await SELF.fetch(url, {
      method: "POST",
      headers: { ...clientHeaders, authorization: "Bearer test-token", "Idempotency-Key": crypto.randomUUID() },
    });
    expect(degraded.status).toBe(201);
    const degradedPayload = (await degraded.json()) as { project: { conflicts?: unknown } };
    expect(degradedPayload.project.conflicts).toBeUndefined();
  });

  it("counts logical acquisitions once across retries and file reads", async () => {
    await seed();
    const clientHeaders = await seedClientChannel(bindings.DB, now);
    const url = "https://workshop.test/api/v1/projects/p1/acquisitions";
    expect((await SELF.fetch(url, { method: "POST" })).status).toBe(401);
    const authorDownload = await SELF.fetch(url, {
      method: "POST",
      headers: { ...clientHeaders, authorization: "Bearer test-token", "Idempotency-Key": crypto.randomUUID() },
    });
    expect(authorDownload.status).toBe(201);
    expect(
      (
        await bindings.DB.prepare("SELECT downloads_count FROM projects WHERE id = 'p1'").first<{
          downloads_count: number;
        }>()
      )?.downloads_count,
    ).toBe(12);
    const headers = { ...clientHeaders, authorization: "Bearer other-token", "Idempotency-Key": crypto.randomUUID() };
    const responses = await Promise.all([
      SELF.fetch(url, { method: "POST", headers }),
      SELF.fetch(url, { method: "POST", headers }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const payload = (await responses[0]!.json()) as { downloads: Array<{ url: string }> };
    const fileUrl = new URL(payload.downloads[0]!.url, url).toString();
    expect((await SELF.fetch(fileUrl)).status).toBe(401);
    for (let index = 0; index < 2; index++) {
      const file = await SELF.fetch(fileUrl, { headers });
      expect(file.status).toBe(200);
      expect(await file.text()).toBe('{"entries":[]}');
    }
    const row = await bindings.DB.prepare(
      "SELECT count FROM download_daily_stats WHERE user_id = 'u2' AND project_version_id = 'r1'",
    ).first<{ count: number }>();
    expect(row?.count).toBe(1);
    expect(
      (
        await bindings.DB.prepare("SELECT downloads_count FROM projects WHERE id = 'p1'").first<{
          downloads_count: number;
        }>()
      )?.downloads_count,
    ).toBe(13);
    // A retry after midnight must reuse the original logical acquisition.
    await bindings.DB.prepare("UPDATE download_daily_stats SET day_key = '2001-01-01' WHERE user_id = 'u2'").run();
    expect((await SELF.fetch(url, { method: "POST", headers })).status).toBe(201);
    expect(
      await bindings.DB.prepare(
        "SELECT SUM(count) AS count, COUNT(*) AS days FROM download_daily_stats WHERE user_id = 'u2'",
      ).first(),
    ).toEqual({ count: 1, days: 1 });
    const fresh = await SELF.fetch(url, {
      method: "POST",
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    });
    expect(fresh.status).toBe(201);
    expect(
      (
        await bindings.DB.prepare(
          "SELECT SUM(count) AS count FROM download_daily_stats WHERE user_id = 'u2' AND project_version_id = 'r1'",
        ).first<{ count: number }>()
      )?.count,
    ).toBe(2);
    await bindings.DB.prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
      SELECT 'r3-worldbook', project_id, 'r3', kind, r2_key, sha256, bytes, mime, created_at
      FROM assets WHERE version_id = 'r1' AND kind = 'worldbook'`).run();
    await bindings.DB.prepare("UPDATE projects SET published_version_id = 'r3' WHERE id = 'p1'").run();
    const staleSelection = await SELF.fetch(`${url}?versionId=r1`, {
      method: "POST",
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    });
    expect(staleSelection.status).toBe(409);
    await expect(staleSelection.json()).resolves.toMatchObject({
      error: {
        details: { currentProject: { id: "p1", publishedVersionId: "r3", visibility: "public", collections: [] } },
      },
    });
    const replaced = await SELF.fetch(url, { method: "POST", headers });
    expect(replaced.status).toBe(409);
    await expect(replaced.json()).resolves.toMatchObject({ error: { code: "conflict" } });
    expect((await SELF.fetch(fileUrl, { headers })).status).toBe(404);
    const next = await SELF.fetch(url, {
      method: "POST",
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    });
    expect(next.status).toBe(201);
    await expect(next.json()).resolves.toMatchObject({ release: { versionId: "r3" } });
    expect(
      (
        await bindings.DB.prepare(
          "SELECT project_version_id, SUM(count) AS count FROM download_daily_stats WHERE user_id = 'u2' GROUP BY project_version_id ORDER BY project_version_id",
        ).all()
      ).results,
    ).toEqual([
      { project_version_id: "r1", count: 2 },
      { project_version_id: "r3", count: 1 },
    ]);
    await bindings.DB.prepare("UPDATE projects SET visibility = 'private' WHERE id = 'p1'").run();
    expect((await SELF.fetch(fileUrl, { headers })).status).toBe(404);
    expect((await SELF.fetch(url, { method: "POST", headers })).status).toBe(409);
    const hidden = await SELF.fetch(url, {
      method: "POST",
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    });
    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toMatchObject({ error: { details: { publicCacheSeconds: expect.any(Number) } } });
  });

  it("rechecks session expiry after opening the content object", async () => {
    await seed();
    const currentSessionHash = await hashSessionToken("test-token");
    const getObject = bindings.R2.get.bind(bindings.R2);
    const spy = vi.spyOn(bindings.R2, "get").mockImplementationOnce(async (key) => {
      const object = await getObject(key);
      await bindings.DB.prepare("UPDATE sessions SET expires_at = '2001-01-01T00:00:00.000Z' WHERE token_hash = ?")
        .bind(currentSessionHash)
        .run();
      return object;
    });
    try {
      const response = await download(
        new Request("https://workshop.test/api/v1/downloads/p1/r1/worldbook", {
          headers: { authorization: "Bearer test-token" },
        }),
        bindings,
        {} as ExecutionContext,
      );
      expect(response.status).toBe(404);
      expect(
        (await bindings.DB.prepare("SELECT COUNT(*) AS n FROM download_daily_stats").first<{ n: number }>())?.n,
      ).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("separates published public images from private draft delivery", async () => {
    await seed();
    const publicCover = await SELF.fetch(
      new URL("/api/v1/public-assets/covers/p1.webp", "https://workshop.test").toString(),
      undefined,
    );
    expect(publicCover.status).toBe(200);
    expect(new Uint8Array(await publicCover.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    const cacheControl = publicCover.headers.get("cache-control") ?? "";
    expect(cacheControl).toMatch(/^public, max-age=\d+, stale-if-error=0$/);
    expect(Number(/max-age=(\d+)/.exec(cacheControl)?.[1])).toBeLessThanOrEqual(60);
    expect(publicCover.headers.get("access-control-allow-origin")).toBe("*");
    expect(publicCover.headers.get("access-control-allow-credentials")).toBeNull();
    expect(publicCover.headers.get("vary")).toBeNull();

    const headers = { authorization: "Bearer test-token" };
    for (const key of ["covers/p1/r3-cover.webp", "covers/p2/r2-cover.webp"]) {
      for (const options of [undefined, { headers }]) {
        const denied = await SELF.fetch(
          new URL(`/api/v1/public-assets/${key}`, "https://workshop.test").toString(),
          options,
        );
        expect(denied.status).toBe(404);
        expect(denied.headers.get("cache-control")).toBe("private, no-store");
      }
      expect(
        (await SELF.fetch(new URL(`/api/v1/assets/${key}`, "https://workshop.test").toString(), undefined)).status,
      ).toBe(404);
      const ownImage = await SELF.fetch(new URL(`/api/v1/assets/${key}`, "https://workshop.test").toString(), {
        headers,
      });
      expect(ownImage.status).toBe(200);
      expect(ownImage.headers.get("cache-control")).toBe("private, no-store");
      await ownImage.arrayBuffer();
    }
    const legacyPublic = await SELF.fetch(
      new URL("/api/v1/assets/covers/p1.webp", "https://workshop.test").toString(),
      undefined,
    );
    expect(legacyPublic.status).toBe(200);
    expect(legacyPublic.headers.get("cache-control")).toBe("private, no-store");
    await legacyPublic.arrayBuffer();

    await bindings.DB.prepare("UPDATE projects SET visibility = 'public', deleted_at = ? WHERE id = 'p1'")
      .bind(now)
      .run();
    expect(
      (await SELF.fetch(new URL("/api/v1/assets/covers/p1.webp", "https://workshop.test").toString(), { headers }))
        .status,
    ).toBe(404);
  });

  it("serves only completed persisted indexes without reading original assets", async () => {
    await seed();
    await bindings.DB.prepare("UPDATE project_versions SET manifest_hash = 'unindexed-manifest' WHERE id = 'r1'").run();
    expect(
      (await SELF.fetch(new URL("/api/v1/projects/p1/entries", "https://workshop.test").toString(), undefined)).status,
    ).toBe(404);

    // Legacy D1 entry_index row with contentHash still reads cleanly without exposing contentHash
    const content = "stored 😀";
    const legacyContentHash = [
      ...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content))),
    ]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    await bindings.DB.prepare("UPDATE project_versions SET entry_index = ? WHERE id = 'r1'")
      .bind(
        JSON.stringify({
          schemaVersion: 1,
          entries: [
            {
              kind: "worldbook",
              entryKey: "uid:1",
              name: "Stored entry",
              contentHash: legacyContentHash,
              contentLength: Array.from(content).length,
            },
          ],
        }),
      )
      .run();
    await bindings.R2.delete("projects/p1/versions/r1/worldbook.json");
    const response = await SELF.fetch(
      new URL("/api/v1/projects/p1/entries", "https://workshop.test").toString(),
      undefined,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { versionId: string; entries: Array<Record<string, unknown>> };
    expect(body).toEqual({
      versionId: "r1",
      entries: [{ kind: "worldbook", entryKey: "uid:1", name: "Stored entry", contentLength: 8 }],
    });
    expect("contentHash" in body.entries[0]!).toBe(false);

    // New-format entry_index row without contentHash also reads cleanly
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[{"kind":"worldbook","entryKey":"uid:2","name":"New entry","contentLength":3}]}' WHERE id = 'r1'`,
    ).run();
    const fresh = await SELF.fetch(
      new URL("/api/v1/projects/p1/entries", "https://workshop.test").toString(),
      undefined,
    );
    expect(await getProjectEntryIndex(bindings.DB, "p1")).toEqual({
      versionId: "r1",
      entries: [{ kind: "worldbook", entryKey: "uid:2", name: "New entry", contentLength: 3 }],
    });
    expect([
      { versionId: "r1", entries: [{ kind: "worldbook", entryKey: "uid:2", name: "New entry", contentLength: 3 }] },
      { versionId: "r1", entries: [{ kind: "worldbook", entryKey: "uid:1", name: "Stored entry", contentLength: 8 }] },
    ]).toContainEqual(await fresh.json());
  });

  it("returns authorized downloads only after client version and channel checks", async () => {
    await seed();
    const url = "https://workshop.test/api/v1/projects/p1/acquisitions";
    const client = await seedClientChannel(bindings.DB, now, now);
    const acquire = (headers: Record<string, string>, key = crypto.randomUUID()) =>
      SELF.fetch(url, {
        method: "POST",
        headers: { authorization: "Bearer test-token", "Idempotency-Key": key, ...headers },
      });
    const rejectedKey = crypto.randomUUID();
    const missingChannel = await acquire(
      {
        "x-client-version": client["x-client-version"],
        "x-client-build-token": client["x-client-build-token"],
      },
      rejectedKey,
    );
    expect(missingChannel.status).toBe(426);
    const unavailableChannel = await acquire({ ...client, "x-client-channel": "staging" }, rejectedKey);
    expect(unavailableChannel.status).toBe(426);
    const wrongVersion = await acquire({ ...client, "x-client-version": "0.9.0" }, rejectedKey);
    expect(wrongVersion.status).toBe(426);
    for (const badToken of [undefined, "forged_build_token_999999"]) {
      const unverifiedBuild = await acquire({
        "x-client-version": client["x-client-version"],
        "x-client-channel": client["x-client-channel"],
        ...(badToken ? { "x-client-build-token": badToken } : {}),
      });
      expect(unverifiedBuild.status).toBe(426);
      await expect(unverifiedBuild.json()).resolves.toMatchObject({
        error: {
          code: "upgrade_required",
          details: { required: "1.0.0", received: "1.0.0", publishedAt: now },
        },
      });
    }
    expect(
      await bindings.DB.prepare("SELECT count FROM download_daily_stats WHERE project_id = 'p1'").first(),
    ).toBeNull();
    const acquisitionId = crypto.randomUUID();
    const response = await acquire(client, acquisitionId);
    expect(response.status).toBe(201);
    const acquisition = (await response.json()) as {
      project: { id: string; version: string };
      release: { files: Array<{ kind: string }> };
      downloads: Array<{ kind: string; url: string }>;
    };
    expect(acquisition.project).toMatchObject({ id: "p1", version: "r1" });
    expect(acquisition.release.files).toMatchObject([{ kind: "worldbook" }]);
    expect(acquisition.downloads.map((file) => file.kind)).toEqual(["worldbook"]);
    const file = await SELF.fetch(new URL(acquisition.downloads[0]!.url, "https://workshop.test").toString(), {
      headers: { authorization: "Bearer test-token" },
    });
    expect(file.status).toBe(200);
    await expect(file.text()).resolves.toBe('{"entries":[]}');
    const replay = () => acquire(client, acquisitionId);
    const retry = await replay();
    expect(retry.status).toBe(201);
    await expect(retry.json()).resolves.toEqual(acquisition);
    await bindings.DB.prepare("UPDATE projects SET published_version_id = NULL WHERE id = 'p1'").run();
    expect((await replay()).status).toBe(409);
    expect(
      await bindings.DB.prepare("SELECT SUM(count) AS count FROM download_daily_stats WHERE project_id = 'p1'").first(),
    ).toEqual({ count: 1 });
  });

  it("serves home, recommendations and site settings", async () => {
    await seed();
    const [home, recommendations, site, projects] = await Promise.all([
      SELF.fetch(new URL("/api/v1/home", "https://workshop.test").toString(), undefined),
      SELF.fetch(new URL("/api/v1/recommendations", "https://workshop.test").toString(), undefined),
      SELF.fetch(new URL("/api/v1/site", "https://workshop.test").toString(), undefined),
      SELF.fetch(new URL("/api/v1/projects", "https://workshop.test").toString(), undefined),
    ]);
    expect(home.status).toBe(200);
    const homeData = homeResponseSchema.parse(await home.json());
    expect(homeData).toMatchObject({
      site: { ok: true, data: { siteContent: { announcement: "欢迎来到工坊" } } },
      discovery: { ok: true },
      projects: { ok: true, data: { items: [{ id: "p1" }] } },
    });
    expect(homeData.projects.ok && homeData.projects.data).toEqual(await projects.json());
    await expect(recommendations.json()).resolves.toMatchObject({
      items: [{ id: "rec1", project: { id: "p1" } }],
    });
    expect(site.status).toBe(200);
    expect(siteSettingsSchema.parse(await site.json())).toEqual({ siteContent: { announcement: "欢迎来到工坊" } });
  });

  it("keeps bare public projections, tracking queries, and Hono-only aliases distinct", async () => {
    await seed();
    for (const [path, alias] of [
      ["home", "%68ome"],
      ["site", "%73ite"],
      ["recommendations", "%72ecommendations"],
    ]) {
      const url = `https://workshop.test/api/v1/${path}`;
      const get = await SELF.fetch(url);
      expect(get.status, path).toBe(200);
      expect(get.headers.get("access-control-allow-origin")).toBe("*");
      const body = await get.json();

      const tracked = await SELF.fetch(`${url}/?utm_source=test`);
      expect(tracked.status, path).toBe(200);
      await expect(tracked.json()).resolves.toEqual(body);
      const head = await SELF.fetch(url, { method: "HEAD" });
      expect(head.status, path).toBe(200);
      expect(head.headers.get("access-control-allow-origin")).toBe("*");
      expect(await head.text()).toBe("");

      const invalid = await SELF.fetch(`${url}?_=${Date.now()}`);
      expect(invalid.status, path).toBe(400);
      expect(invalid.headers.get("cache-control")).toBe("private, no-store");
      expect(invalid.headers.get("referrer-policy")).toBeNull();
      expect(invalid.headers.get("access-control-allow-origin")).toBe("*");
      expect(invalid.headers.get("access-control-expose-headers")).toBe("x-request-id");
      const invalidReqId = invalid.headers.get("x-request-id");
      expect(invalidReqId).toBeTruthy();
      await expect(invalid.json()).resolves.toEqual({
        error: { code: "bad_request", message: "Invalid public query", requestId: invalidReqId },
      });

      const fallback = await SELF.fetch(`https://workshop.test/api/v1/${alias}`);
      expect(fallback.status, alias).toBe(400);
      expect(fallback.headers.get("cache-control")).toBe("private, no-store");
      expect(fallback.headers.get("referrer-policy")).toBe("same-origin");
      const fallbackReqId = fallback.headers.get("x-request-id");
      expect(fallbackReqId).toBeTruthy();
      await expect(fallback.json()).resolves.toEqual({
        error: { code: "bad_request", message: "Invalid public query", requestId: fallbackReqId },
      });
    }
  });

  it("serves start-pack preview with [工坊] pack label and streams start download", async () => {
    await seed();
    const startPack = JSON.stringify({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "cw:p1",
      name: "[工坊] 测试设定包",
      officialContentVersion: "1.0.0",
      contents: [],
      openings: [
        {
          id: "op-1",
          name: "晨雾旅人",
          text: { value: "清晨离开小镇。", mode: "required" },
          character: { race: { value: "人类", mode: "recommended" } },
          selections: [],
        },
      ],
    });
    await bindings.DB.prepare(
      `UPDATE project_versions SET entry_index = '{"schemaVersion":1,"entries":[]}', start_count = 1 WHERE id = 'r1'`,
    ).run();
    await bindings.DB.prepare(`
      INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
      VALUES ('start1', 'p1', 'r1', 'start', 'projects/p1/versions/r1/start.json', ?, ?, 'application/json', ?)
    `)
      .bind("9".repeat(64), new TextEncoder().encode(startPack).byteLength, now)
      .run();
    await bindings.R2.put("projects/p1/versions/r1/start.json", startPack);

    const previewRes = await SELF.fetch("https://workshop.test/api/v1/projects/p1/preview/start", {
      headers: { authorization: "Bearer test-token" },
    });
    expect(previewRes.status).toBe(200);
    const previewData = projectPreviewSchema.parse(await previewRes.json());
    expect(previewData.kind).toBe("start");
    expect(previewData.entries).toHaveLength(1);
    expect(previewData.entries[0]?.name).toBe("[工坊] 测试设定包 · 开局：晨雾旅人");
    expect(previewData.entries[0]?.behavior).toMatchObject({
      kind: "start",
      packName: "[工坊] 测试设定包",
      itemKind: "opening",
    });

    const clientHeaders = await seedClientChannel(bindings.DB, now);
    const dlIssue = await SELF.fetch("https://workshop.test/api/v1/projects/p1/acquisitions", {
      method: "POST",
      headers: { ...clientHeaders, authorization: "Bearer other-token", "Idempotency-Key": crypto.randomUUID() },
    });
    expect(dlIssue.status).toBe(201);
    const dlBody = (await dlIssue.json()) as { downloads: Array<{ kind: string; url: string }> };
    const startFileEntry = dlBody.downloads.find((item) => item.kind === "start");
    expect(startFileEntry).toBeTruthy();
    const startStream = await SELF.fetch(new URL(startFileEntry!.url, "https://workshop.test").toString(), {
      headers: { authorization: "Bearer other-token" },
    });
    expect(startStream.status).toBe(200);
    await expect(startStream.text()).resolves.toBe(startPack);
  });

  it("reads historical stored payloads via stored*Schema while strict write schemas reject them, and reports row coordinates on corruption", async () => {
    await seed();
    const {
      authorTokenEstimateSchema,
      projectTagsSchema,
      requirementsSchema,
      storedAuthorTokenEstimateSchema,
      storedRequirementsSchema,
      storedVariableUsageSchema,
      storedWorldbookTokenEstimateSchema,
      variableUsageSchema,
      worldbookTokenEstimateSchema,
    } = await import("@workshop/contracts");
    const { parseStoredJson, StorageDataError } = await import("../src/storage/stored-json");

    const historicalRequirements = {
      schemaVersion: 1,
      dependencies: [],
      conflicts: [],
      notes: "legacy",
      legacyExtra: true,
    };
    const historicalVariableUsage = {
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "关系列表.**|旧路径", access: "write", source: "manual", legacyField: "old" },
      ],
      legacyMeta: 1,
    };
    const historicalAuthorEstimate = {
      schemaVersion: 1,
      constant: { min: 1_500_000, max: 2_000_000 },
      legacyField: true,
    };
    const historicalTokenEstimate = {
      schemaVersion: 1,
      constantTokens: 100,
      conditionalTokens: 50,
      disabledTokens: 0,
      constantCount: 1,
      conditionalCount: 1,
      disabledCount: 0,
      hasEjs: false,
      ejsEntryCount: 0,
      legacyField: "kept",
    };

    // Strict write schemas reject historical drift and disallowed characters
    expect(requirementsSchema.safeParse(historicalRequirements).success).toBe(false);
    expect(variableUsageSchema.safeParse(historicalVariableUsage).success).toBe(false);
    expect(authorTokenEstimateSchema.safeParse(historicalAuthorEstimate).success).toBe(false);
    expect(worldbookTokenEstimateSchema.safeParse(historicalTokenEstimate).success).toBe(false);
    expect(projectTagsSchema.safeParse(["bad\ntag"]).success).toBe(false);

    // Stored read schemas accept historical payloads cleanly
    expect(storedRequirementsSchema.safeParse(historicalRequirements).success).toBe(true);
    expect(storedVariableUsageSchema.safeParse(historicalVariableUsage).success).toBe(true);
    expect(storedAuthorTokenEstimateSchema.safeParse(historicalAuthorEstimate).success).toBe(true);
    expect(storedWorldbookTokenEstimateSchema.safeParse(historicalTokenEstimate).success).toBe(true);

    // Persisted historical records remain readable via public detail, list, and variable preview
    // Use unique project/version IDs so prior tests' Cache API entries for p1 do not interfere.
    const histProjectId = crypto.randomUUID();
    const histVersionId = crypto.randomUUID();
    await bindings.DB.batch([
      bindings.DB.prepare(
        `INSERT INTO projects (id, author_id, visibility, published_at, updated_at)
         VALUES (?, 'u1', 'public', ?, ?)`,
      ).bind(histProjectId, now, now),
      bindings.DB.prepare(
        `INSERT INTO project_versions
          (id, project_id, version_no, title, project_type, included_types, tags,
           requirements, variable_usage, author_token_estimate, token_estimate, created_by, created_at)
         VALUES (?, ?, 1, 'Historical Stored Project', '角色', '["玩法机制"]', '["历史标签"]', ?, ?, ?, ?, 'u1', ?)`,
      ).bind(
        histVersionId,
        histProjectId,
        JSON.stringify(historicalRequirements),
        JSON.stringify(historicalVariableUsage),
        JSON.stringify(historicalAuthorEstimate),
        JSON.stringify(historicalTokenEstimate),
        now,
      ),
      bindings.DB.prepare("UPDATE projects SET working_version_id = ?, published_version_id = ? WHERE id = ?").bind(
        histVersionId,
        histVersionId,
        histProjectId,
      ),
    ]);

    const detail = await SELF.fetch(`https://workshop.test/api/v1/projects/${histProjectId}`);
    expect(detail.status).toBe(200);
    await expect(detail.json()).resolves.toMatchObject({
      id: histProjectId,
      authorTokenEstimate: { schemaVersion: 1, constant: { min: 1_500_000, max: 2_000_000 } },
      requirements: { schemaVersion: 1, notes: "legacy" },
      variableSummary: { total: 1, writeCount: 1, readCount: 0 },
    });

    const varPreview = await SELF.fetch(`https://workshop.test/api/v1/projects/${histProjectId}/preview/variables`, {
      headers: { authorization: "Bearer test-token" },
    });
    expect(varPreview.status).toBe(200);
    await expect(varPreview.json()).resolves.toMatchObject({
      versionId: histVersionId,
      variableUsage: {
        schemaVersion: 1,
        entries: [{ scope: "stat_data", path: "关系列表.**|旧路径", access: "write", source: "manual" }],
      },
    });

    // parseStoredJson throws StorageDataError with explicit row coordinates on truly corrupt JSON
    expect(() =>
      parseStoredJson('{"schemaVersion":2,"entries":[]}', storedVariableUsageSchema, {
        table: "project_versions",
        column: "variable_usage",
        rowId: "r-corrupt",
        versionId: "r-corrupt",
      }),
    ).toThrow(StorageDataError);
    try {
      parseStoredJson("{bad", storedVariableUsageSchema, {
        table: "project_versions",
        column: "variable_usage",
        rowId: "r-corrupt",
        versionId: "r-corrupt",
      });
    } catch (error) {
      expect(error).toBeInstanceOf(StorageDataError);
      expect((error as Error).message).toContain("[project_versions.variable_usage row=r-corrupt version=r-corrupt]");
    }

    // Corrupt author_token_estimate fails fast on single-item detail while being isolated in batch list toSummary.
    const corruptProjectId = crypto.randomUUID();
    const corruptVersionId = crypto.randomUUID();
    await bindings.DB.exec("PRAGMA ignore_check_constraints = ON;");
    try {
      await bindings.DB.batch([
        bindings.DB.prepare(
          `INSERT INTO projects (id, author_id, visibility, published_at, updated_at)
           VALUES (?, 'u1', 'public', ?, ?)`,
        ).bind(corruptProjectId, now, now),
        bindings.DB.prepare(
          `INSERT INTO project_versions
            (id, project_id, version_no, title, project_type, included_types, tags, author_token_estimate, created_by, created_at)
           VALUES (?, ?, 1, 'Corrupt Estimate Project', '角色', '[]', '[]', ?, 'u1', ?)`,
        ).bind(corruptVersionId, corruptProjectId, '{"schemaVersion":2}', now),
        bindings.DB.prepare("UPDATE projects SET working_version_id = ?, published_version_id = ? WHERE id = ?").bind(
          corruptVersionId,
          corruptVersionId,
          corruptProjectId,
        ),
      ]);

      const listRes = await SELF.fetch(
        `https://workshop.test/api/v1/projects?search=${encodeURIComponent(corruptProjectId)}`,
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { items: Array<{ id: string; authorTokenEstimate: unknown }> };
      expect(listBody.items.find((item) => item.id === corruptProjectId)?.authorTokenEstimate).toBeNull();

      const brokenDetail = await SELF.fetch(`https://workshop.test/api/v1/projects/${corruptProjectId}`);
      expect(brokenDetail.status).toBe(500);
      const brokenBody = (await brokenDetail.json()) as { error: { code: string; requestId?: string } };
      expect(brokenBody.error.code).toBe("internal");
      expect(brokenBody.error.requestId).toBe(brokenDetail.headers.get("x-request-id"));

      // Append-only notification stream isolates corrupted rows rather than breaking the inbox
      await bindings.DB.prepare(
        `INSERT INTO user_notifications (id, user_id, kind, dedupe_key, project_id, payload, created_at)
         VALUES ('n-ok', 'u1', 'member_unbanned', 'd-ok', NULL, '{}', '2026-01-01T00:00:00.000Z'),
                ('n-corrupt', 'u1', 'member_unbanned', 'd-bad', NULL, '{broken', '2026-01-01T00:00:01.000Z')`,
      ).run();
      const notifRes = await SELF.fetch("https://workshop.test/api/v1/me/notifications", {
        headers: { authorization: "Bearer test-token" },
      });
      expect(notifRes.status).toBe(200);
      const notifBody = (await notifRes.json()) as { items: Array<{ id: string }> };
      expect(notifBody.items.map((item) => item.id)).toEqual(["n-ok"]);
    } finally {
      await bindings.DB.exec("PRAGMA ignore_check_constraints = OFF;");
    }
  });
});
