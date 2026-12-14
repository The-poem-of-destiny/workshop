import { env, SELF } from "cloudflare:test";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { DataEnv } from "../src/data/storage-guard";
import { applySchema } from "./support/schema";
import { splitSql } from "./support/sql";

const bindings = env as unknown as DataEnv;
const now = "2026-10-21T00:00:00.000Z";

async function hash(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function seedSession(token: string, userId: string) {
  await bindings.DB.prepare(`
    INSERT INTO sessions (token_hash, user_id, session_version, expires_at, created_at, last_seen_at)
    VALUES (?, ?, 1, '2099-01-01T00:00:00.000Z', ?, ?)
  `)
    .bind(await hash(token), userId, now, now)
    .run();
}

function request(path: string, token: string, init?: RequestInit) {
  return SELF.fetch(new URL(path, "https://workshop.test").toString(), {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}

beforeAll(() => applySchema(bindings.DB));
beforeEach(async () => {
  await bindings.DB.exec(`
    DELETE FROM audit_events; DELETE FROM recommendations; DELETE FROM site_settings;
    UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL;
    DELETE FROM assets; DELETE FROM project_versions; DELETE FROM projects; DELETE FROM sessions; DELETE FROM users;
  `);
  const seedSql = `
    INSERT INTO users (id, username, global_name, role, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES
      ('owner', 'owner', 'Owner', 'owner', '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('reviewer', 'reviewer', 'Reviewer', 'reviewer', '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('member', 'member', 'Member', 'member', '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}');
    INSERT INTO projects (id, author_id, visibility, updated_at)
      VALUES ('p1', 'member', 'public', '${now}');
    INSERT INTO project_versions(id,project_id,version_no,title,description,project_type,included_types,created_by)
      VALUES('r1','p1',1,'Project','','角色','["世界与事件"]','member');
    UPDATE projects SET working_version_id = 'r1', published_version_id = 'r1' WHERE id = 'p1';
  `;
  for (const statement of splitSql(seedSql)) await bindings.DB.prepare(statement).run();
  await seedSession("owner-token", "owner");
  await seedSession("reviewer-token", "reviewer");
  await seedSession("member-token", "member");
});

describe("admin writes", () => {
  it("allows reviewer and owner site updates while blocking members and recording audit events", async () => {
    const body = {
      banner: {
        imageUrl: "https://cdn/banner.webp",
        positionX: 40,
        positionY: 50,
        zoom: 1.2,
        mobilePositionX: 40,
        mobilePositionY: 50,
        mobileZoom: 1,
      },
    };
    expect((await request("/api/v1/site", "member-token", { method: "PUT", body: JSON.stringify(body) })).status).toBe(
      403,
    );
    expect(
      (
        await request("/api/v1/site", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ siteContent: { announcement: "维护通知" } }),
        })
      ).status,
    ).toBe(200);
    expect((await request("/api/v1/site", "owner-token", { method: "PUT", body: JSON.stringify(body) })).status).toBe(
      200,
    );
    expect((await request("/api/v1/admin/audit-events", "reviewer-token")).status).toBe(200);
    const events = (await (await request("/api/v1/admin/audit-events", "reviewer-token")).json()) as {
      items: Array<{ action: string }>;
    };
    expect(events.items.some((item) => item.action === "site.update")).toBe(true);
  });

  it("persists banner and serves it publicly", async () => {
    const banner = {
      imageUrl: null,
      positionX: 20,
      positionY: 30,
      zoom: 1,
      mobilePositionX: 25,
      mobilePositionY: 35,
      mobileZoom: 1.5,
    };
    expect(
      (await request("/api/v1/site", "owner-token", { method: "PUT", body: JSON.stringify({ banner }) })).status,
    ).toBe(200);
    await expect(
      (await SELF.fetch(new URL("/api/v1/site", "https://workshop.test").toString(), undefined)).json(),
    ).resolves.toMatchObject({ banner });
  });

  it("uploads a banner and registers its public URL", async () => {
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8ywACLGCSAQANEQED1LYyQAAAAABJRU5ErkJggg==",
      ),
      (value) => value.charCodeAt(0),
    );
    const uploaded = await request("/api/v1/site/banner", "reviewer-token", {
      method: "POST",
      body: png,
      headers: { "content-type": "image/png" },
    });
    expect(uploaded.status).toBe(403);
    const owner = await request("/api/v1/site/banner", "owner-token", {
      method: "POST",
      body: png,
      headers: { "content-type": "image/png" },
    });
    expect(owner.status).toBe(201);
    const body = (await owner.json()) as { banner: { imageUrl: string } };
    expect(body.banner.imageUrl).toMatch(/^\/api\/v1\/public-assets\/banners\/[a-f0-9]{64}\.png$/);
    const asset = await SELF.fetch(new URL(body.banner.imageUrl, "https://workshop.test").toString(), undefined);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("image/png");
    const mismatched = await request("/api/v1/site/banner", "owner-token", {
      method: "POST",
      body: png,
      headers: { "content-type": "image/jpeg" },
    });
    expect(mismatched.status).toBe(400);
    const oversized = await request("/api/v1/site/banner", "owner-token", {
      method: "POST",
      body: new Uint8Array(2 * 1024 * 1024 + 1),
      headers: { "content-type": "image/png" },
    });
    expect(oversized.status).toBe(413);
  });

  it("returns structured taxonomy in reviewer project lists without exposing author permissions", async () => {
    const response = await request("/api/v1/admin/projects?projectType=角色", "reviewer-token");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      items: [{ id: "p1", projectType: "角色", includedTypes: ["世界与事件"] }],
    });
    expect((await request("/api/v1/admin/projects", "member-token")).status).toBe(403);
  });

  it("treats project and author search text as literal substrings, not LIKE patterns", async () => {
    await bindings.DB.exec("UPDATE users SET global_name = 'Team 100%', username = 'one_two' WHERE id = 'member'");
    await bindings.DB.prepare("UPDATE project_versions SET description = ? WHERE id = 'r1'").bind("Art\\Drafts").run();
    async function search(term: string) {
      const response = await request("/api/v1/admin/projects?search=" + encodeURIComponent(term), "reviewer-token");
      expect(response.status).toBe(200);
      return response.json();
    }

    await expect(search("Pro_ect")).resolves.toMatchObject({ items: [] });
    await expect(search("10%")).resolves.toMatchObject({ items: [] });
    for (const term of ["roj", "art\\", "100%", "one_two"]) {
      await expect(search(term)).resolves.toMatchObject({ items: [{ id: "p1" }] });
    }
  });

  it("upserts and moderates recommendations with accurate actor audit provenance", async () => {
    const put = await request("/api/v1/admin/recommendations/p1", "owner-token", {
      method: "PUT",
      body: JSON.stringify({ comment: "Great", projectVersionId: "r1" }),
    });
    expect(put.status).toBe(200);
    const putBody = (await put.json()) as {
      id: string;
      comment: string;
      projectVersionId: string;
      expiresAt: string;
    };
    expect(putBody).toEqual({
      id: expect.any(String),
      comment: "Great",
      projectVersionId: "r1",
      expiresAt: expect.any(String),
    });
    expect(
      (
        await bindings.DB.prepare("SELECT comment FROM recommendations WHERE project_id = 'p1'").first<{
          comment: string;
        }>()
      )?.comment,
    ).toBe("Great");
    expect((await request("/api/v1/admin/recommendations/p1", "owner-token", { method: "DELETE" })).status).toBe(204);

    // Seed a player recommendation and moderate it by ?id= as owner
    await bindings.DB.prepare(
      "INSERT INTO recommendations (id, curator_id, project_id, project_version_id, comment, created_at, updated_at) VALUES ('rec-member', 'member', 'p1', 'r1', 'Player rec', ?, ?)",
    )
      .bind(now, now)
      .run();
    const moderated = await request("/api/v1/admin/recommendations/p1?id=rec-member", "owner-token", {
      method: "DELETE",
    });
    expect(moderated.status).toBe(204);
    expect(await bindings.DB.prepare("SELECT id FROM recommendations WHERE id = 'rec-member'").first()).toBeNull();
    const audit = await bindings.DB.prepare(
      "SELECT actor_id, detail FROM audit_events WHERE action = 'recommendation.delete' ORDER BY rowid DESC LIMIT 1",
    ).first<{ actor_id: string; detail: string }>();
    expect(audit?.actor_id).toBe("owner");
    expect(JSON.parse(audit!.detail)).toEqual({
      before: { projectVersionId: "r1", comment: "Player rec", curatorId: "member" },
    });

    // Reviewer can also upsert editorial recommendations and moderate others by ?id=, while members cannot
    expect(
      (
        await request("/api/v1/admin/recommendations/p1", "member-token", {
          method: "PUT",
          body: JSON.stringify({ comment: "Member denied", projectVersionId: "r1" }),
        })
      ).status,
    ).toBe(403);
    const reviewerPut = await request("/api/v1/admin/recommendations/p1", "reviewer-token", {
      method: "PUT",
      body: JSON.stringify({ comment: "Reviewer pick", projectVersionId: "r1" }),
    });
    expect(reviewerPut.status).toBe(200);
    expect((await request("/api/v1/admin/recommendations/p1", "reviewer-token", { method: "DELETE" })).status).toBe(
      204,
    );
    await bindings.DB.prepare(
      "INSERT INTO recommendations (id, curator_id, project_id, project_version_id, comment, created_at, updated_at) VALUES ('rec-member-2', 'member', 'p1', 'r1', 'Bad rec', ?, ?)",
    )
      .bind(now, now)
      .run();
    const reviewerModerated = await request("/api/v1/admin/recommendations/p1?id=rec-member-2", "reviewer-token", {
      method: "DELETE",
    });
    expect(reviewerModerated.status).toBe(204);
    const reviewerAudit = await bindings.DB.prepare(
      "SELECT actor_id FROM audit_events WHERE action = 'recommendation.delete' ORDER BY rowid DESC LIMIT 1",
    ).first<{ actor_id: string }>();
    expect(reviewerAudit?.actor_id).toBe("reviewer");
  });

  it("allows reviewer to hide/restore and soft-delete others' projects while blocking cross-author draft edits and role changes", async () => {
    // Reviewer cannot read or edit another author's draft or change member roles
    expect((await request("/api/v1/projects/p1/draft", "reviewer-token")).status).toBe(404);
    expect(
      (
        await request("/api/v1/projects/p1", "reviewer-token", {
          method: "PATCH",
          headers: { "if-match": "1" },
          body: JSON.stringify({ title: "Hijacked" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await request("/api/v1/admin/members/member/role", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ role: "reviewer" }),
        })
      ).status,
    ).toBe(403);

    // Reviewer can toggle visibility (hide -> restore) on another author's project
    const hidden = await request("/api/v1/projects/p1/visibility", "reviewer-token", {
      method: "PATCH",
      headers: { "if-match": "1" },
      body: JSON.stringify({ visibility: "private" }),
    });
    expect(hidden.status).toBe(200);
    await expect(hidden.json()).resolves.toEqual({ rowVersion: 2 });
    expect(
      (await bindings.DB.prepare("SELECT visibility FROM projects WHERE id = 'p1'").first<{ visibility: string }>())
        ?.visibility,
    ).toBe("private");

    const restored = await request("/api/v1/projects/p1/visibility", "reviewer-token", {
      method: "PATCH",
      headers: { "if-match": "2" },
      body: JSON.stringify({ visibility: "public" }),
    });
    expect(restored.status).toBe(200);
    await expect(restored.json()).resolves.toEqual({ rowVersion: 3 });

    // Reviewer can soft-delete another author's project
    const deleted = await request("/api/v1/projects/p1", "reviewer-token", {
      method: "DELETE",
      headers: { "if-match": "3" },
    });
    expect(deleted.status).toBe(204);
    const deletedRow = await bindings.DB.prepare("SELECT deleted_at FROM projects WHERE id = 'p1'").first<{
      deleted_at: string | null;
    }>();
    expect(deletedRow?.deleted_at).toBeTruthy();
    const deleteAudit = await bindings.DB.prepare(
      "SELECT actor_id FROM audit_events WHERE action = 'project.delete' ORDER BY rowid DESC LIMIT 1",
    ).first<{ actor_id: string }>();
    expect(deleteAudit?.actor_id).toBe("reviewer");
  });
});
