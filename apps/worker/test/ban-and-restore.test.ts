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
    DELETE FROM audit_events;
    DELETE FROM collection_projects;
    DELETE FROM collections;
    DELETE FROM project_likes;
    DELETE FROM project_subscriptions;
    DELETE FROM recommendations;
    DELETE FROM site_settings;
    UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL;
    DELETE FROM assets;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM sessions;
    DELETE FROM users;
  `);
  const seedSql = `
    INSERT INTO users (id, username, global_name, role, in_home_guild, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES
      ('owner', 'owner', 'Owner', 'owner', 1, '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('owner2', 'owner2', 'Owner2', 'owner', 1, '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('reviewer', 'reviewer', 'Reviewer', 'reviewer', 1, '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('reviewer2', 'reviewer2', 'Reviewer2', 'reviewer', 1, '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('member', 'member', 'Member', 'member', 1, '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}'),
      ('member2', 'member2', 'Member2', 'member', 1, '${CURRENT_POLICY_VERSION}', '${now}', '${now}', '${now}');
    INSERT INTO projects (id, author_id, visibility, updated_at) VALUES
      ('p1', 'member', 'public', '${now}'),
      ('p1_keep', 'member', 'public', '${now}'),
      ('p2', 'member2', 'public', '${now}');
    INSERT INTO project_versions (id, project_id, version_no, title, description, project_type, included_types, created_by) VALUES
      ('r1', 'p1', 1, 'Member Project 1', '', '角色', '["世界与事件"]', 'member'),
      ('r1_keep', 'p1_keep', 1, 'Member Project Keep', '', '角色', '[]', 'member'),
      ('r2', 'p2', 1, 'Other Project', '', '角色', '[]', 'member2');
    UPDATE projects SET working_version_id = 'r1', published_version_id = 'r1' WHERE id = 'p1';
    UPDATE projects SET working_version_id = 'r1_keep', published_version_id = 'r1_keep' WHERE id = 'p1_keep';
    UPDATE projects SET working_version_id = 'r2', published_version_id = 'r2' WHERE id = 'p2';
    INSERT INTO collections (id, author_id, title, description, created_at, updated_at) VALUES
      ('c1', 'member', 'Member Collection', '', '${now}', '${now}'),
      ('c2', 'member2', 'Other Collection', '', '${now}', '${now}');
  `;
  for (const statement of splitSql(seedSql)) await bindings.DB.prepare(statement).run();
  await seedSession("owner-token", "owner");
  await seedSession("owner2-token", "owner2");
  await seedSession("reviewer-token", "reviewer");
  await seedSession("reviewer2-token", "reviewer2");
  await seedSession("member-token", "member");
  await seedSession("member2-token", "member2");
});

describe("soft-deleted project restore", () => {
  it("lists deleted projects with includeDeleted=true, restores as private with If-Match, and allows republishing", async () => {
    expect(
      (await request("/api/v1/projects/p1", "reviewer-token", { method: "DELETE", headers: { "If-Match": "1" } }))
        .status,
    ).toBe(204);

    const activeList = (await (await request("/api/v1/admin/projects", "reviewer-token")).json()) as {
      items: Array<{ id: string; deletedAt: string | null; rowVersion: number }>;
    };
    expect(activeList.items.some((item) => item.id === "p1")).toBe(false);

    const allList = (await (await request("/api/v1/admin/projects?includeDeleted=true", "reviewer-token")).json()) as {
      items: Array<{ id: string; deletedAt: string | null; rowVersion: number }>;
    };
    const deleted = allList.items.find((item) => item.id === "p1");
    expect(deleted).toBeTruthy();
    expect(deleted?.deletedAt).not.toBeNull();
    expect(deleted?.rowVersion).toBe(2);

    // Member cannot restore; missing or stale If-Match returns 412.
    expect(
      (
        await request("/api/v1/admin/projects/p1/restore", "member-token", {
          method: "POST",
          headers: { "If-Match": "2" },
        })
      ).status,
    ).toBe(403);
    expect((await request("/api/v1/admin/projects/p1/restore", "reviewer-token", { method: "POST" })).status).toBe(412);
    expect(
      (
        await request("/api/v1/admin/projects/p1/restore", "reviewer-token", {
          method: "POST",
          headers: { "If-Match": "1" },
        })
      ).status,
    ).toBe(412);

    // Restore succeeds and forces visibility to private.
    const restored = await request("/api/v1/admin/projects/p1/restore", "reviewer-token", {
      method: "POST",
      headers: { "If-Match": "2" },
    });
    expect(restored.status).toBe(200);
    await expect(restored.json()).resolves.toEqual({ ok: true, rowVersion: 3, visibility: "private" });

    // Restoring again returns 409 conflict.
    expect(
      (
        await request("/api/v1/admin/projects/p1/restore", "reviewer-token", {
          method: "POST",
          headers: { "If-Match": "3" },
        })
      ).status,
    ).toBe(409);

    // Audit event recorded.
    const audit = (await (
      await request("/api/v1/admin/audit-events?action=project.restore", "reviewer-token")
    ).json()) as {
      items: Array<{ action: string; targetId: string | null; detail: { rowVersion: number } }>;
    };
    expect(audit.items).toHaveLength(1);
    expect(audit.items[0]).toMatchObject({ action: "project.restore", targetId: "p1", detail: { rowVersion: 3 } });

    // Can now make it public again with the new rowVersion.
    const madePublic = await request("/api/v1/projects/p1/visibility", "reviewer-token", {
      method: "PATCH",
      headers: { "If-Match": "3" },
      body: JSON.stringify({ visibility: "public" }),
    });
    expect(madePublic.status).toBe(200);
    await expect(madePublic.json()).resolves.toEqual({ rowVersion: 4 });
  });
});

describe("member ban permissions and runtime interception", () => {
  it("enforces role boundaries for banning and unbanning", async () => {
    // Cannot ban self or owner.
    expect(
      (
        await request("/api/v1/admin/members/reviewer/ban", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("/api/v1/admin/members/owner/ban", "owner-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("/api/v1/admin/members/owner/ban", "owner2-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("/api/v1/admin/members/owner/ban", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true }),
        })
      ).status,
    ).toBe(403);

    // Reviewer cannot ban another reviewer, but owner can.
    expect(
      (
        await request("/api/v1/admin/members/reviewer2/ban", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true, reason: "越权测试" }),
        })
      ).status,
    ).toBe(403);

    const ownerBanReviewer = await request("/api/v1/admin/members/reviewer2/ban", "owner-token", {
      method: "PUT",
      body: JSON.stringify({ banned: true, reason: "违规操作" }),
    });
    expect(ownerBanReviewer.status).toBe(200);
    const banPayload = (await ownerBanReviewer.json()) as {
      ok: boolean;
      bannedAt: string | null;
      banReason: string | null;
    };
    expect(banPayload.ok).toBe(true);
    expect(banPayload.bannedAt).toBeTruthy();
    expect(banPayload.banReason).toBe("违规操作");

    // Banned reviewer is blocked from admin endpoints with 403 account_banned.
    const bannedAdminRes = await request("/api/v1/admin/projects", "reviewer2-token");
    expect(bannedAdminRes.status).toBe(403);
    await expect(bannedAdminRes.json()).resolves.toMatchObject({ error: { code: "account_banned" } });

    // Reviewer cannot unban reviewer2; owner can.
    expect(
      (
        await request("/api/v1/admin/members/reviewer2/ban", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ banned: false }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("/api/v1/admin/members/reviewer2/ban", "owner-token", {
          method: "PUT",
          body: JSON.stringify({ banned: false }),
        })
      ).status,
    ).toBe(200);
    expect((await request("/api/v1/admin/projects", "reviewer2-token")).status).toBe(200);
  });

  it("blocks banned users from normal operations while allowing me, own project list, own delete, and logout, then restores access on unban", async () => {
    // Reviewer bans member with reason.
    const banRes = await request("/api/v1/admin/members/member/ban", "reviewer-token", {
      method: "PUT",
      body: JSON.stringify({ banned: true, reason: "违反社区规范" }),
    });
    expect(banRes.status).toBe(200);

    // Members list reflects ban state.
    const membersList = (await (await request("/api/v1/admin/members", "reviewer-token")).json()) as {
      items: Array<{ id: string; bannedAt: string | null; banReason: string | null }>;
    };
    const bannedMember = membersList.items.find((item) => item.id === "member");
    expect(bannedMember?.bannedAt).not.toBeNull();
    expect(bannedMember?.banReason).toBe("违反社区规范");

    // Allowed: GET /api/v1/me
    const meRes = await request("/api/v1/me", "member-token");
    expect(meRes.status).toBe(200);
    await expect(meRes.json()).resolves.toMatchObject({
      user: { id: "member", banned: true, banReason: "违反社区规范" },
    });

    // Allowed: GET /api/v1/me/projects
    const myProjectsRes = await request("/api/v1/me/projects", "member-token");
    expect(myProjectsRes.status).toBe(200);
    const myProjects = (await myProjectsRes.json()) as { items: Array<{ project: { id: string } }> };
    expect(myProjects.items.map((item) => item.project.id).sort()).toEqual(["p1", "p1_keep"]);

    // Blocked (403 account_banned): preview, download, like, subscribe, create, edit, visibility, draft, gallery
    const blockedRequests = [
      request("/api/v1/projects/p2/preview/worldbook", "member-token"),
      request("/api/v1/projects/p2/acquisitions", "member-token", {
        method: "POST",
        headers: { "Idempotency-Key": "11111111-1111-4111-8111-111111111111" },
      }),
      request("/api/v1/me/likes/p2", "member-token", { method: "PUT" }),
      request("/api/v1/me/subscriptions/p2", "member-token", { method: "PUT" }),
      request("/api/v1/projects", "member-token", {
        method: "POST",
        body: JSON.stringify({ title: "New Project", projectType: "角色", includedTypes: [], tags: [] }),
      }),
      request("/api/v1/projects/p1_keep", "member-token", {
        method: "PATCH",
        headers: { "If-Match": "1" },
        body: JSON.stringify({ title: "Renamed" }),
      }),
      request("/api/v1/projects/p1_keep/visibility", "member-token", {
        method: "PATCH",
        headers: { "If-Match": "1" },
        body: JSON.stringify({ visibility: "private" }),
      }),
      request("/api/v1/projects/p1_keep/draft", "member-token"),
      request("/api/v1/projects/p1_keep/gallery", "member-token"),
      request("/api/v1/collections", "member-token", {
        method: "POST",
        body: JSON.stringify({ title: "Blocked Collection" }),
      }),
      // Cannot delete another user's project or collection while banned.
      request("/api/v1/projects/p2", "member-token", { method: "DELETE", headers: { "If-Match": "1" } }),
      request("/api/v1/collections/c2", "member-token", { method: "DELETE" }),
    ];
    for (const pending of blockedRequests) {
      const response = await pending;
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({ error: { code: "account_banned" } });
    }

    // Allowed: delete own project and own collection.
    expect(
      (await request("/api/v1/projects/p1", "member-token", { method: "DELETE", headers: { "If-Match": "1" } })).status,
    ).toBe(204);
    expect((await request("/api/v1/collections/c1", "member-token", { method: "DELETE" })).status).toBe(204);

    // Unban restores all permissions immediately.
    expect(
      (
        await request("/api/v1/admin/members/member/ban", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ banned: false }),
        })
      ).status,
    ).toBe(200);

    await expect((await request("/api/v1/me", "member-token")).json()).resolves.toMatchObject({
      user: { id: "member", banned: false, banReason: null },
    });
    expect((await request("/api/v1/me/likes/p2", "member-token", { method: "PUT" })).status).toBe(204);
    expect((await request("/api/v1/me/subscriptions/p2", "member-token", { method: "PUT" })).status).toBe(204);
    expect(
      (
        await request("/api/v1/projects", "member-token", {
          method: "POST",
          body: JSON.stringify({ title: "Restored Author Project", projectType: "角色", includedTypes: [], tags: [] }),
        })
      ).status,
    ).toBe(201);

    // Re-ban and verify logout still succeeds.
    expect(
      (
        await request("/api/v1/admin/members/member/ban", "reviewer-token", {
          method: "PUT",
          body: JSON.stringify({ banned: true }),
        })
      ).status,
    ).toBe(200);
    expect((await request("/api/v1/sessions/current", "member-token", { method: "DELETE" })).status).toBe(204);

    // Verify member.ban and member.unban audit events exist.
    const banAudit = (await (
      await request("/api/v1/admin/audit-events?action=member.ban", "reviewer-token")
    ).json()) as { items: Array<{ action: string; targetId: string | null }> };
    const unbanAudit = (await (
      await request("/api/v1/admin/audit-events?action=member.unban", "reviewer-token")
    ).json()) as { items: Array<{ action: string; targetId: string | null }> };
    expect(banAudit.items.some((item) => item.targetId === "member")).toBe(true);
    expect(unbanAudit.items.some((item) => item.targetId === "member")).toBe(true);
  });
});
