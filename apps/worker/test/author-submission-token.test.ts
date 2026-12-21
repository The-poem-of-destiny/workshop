import { env, SELF } from "cloudflare:test";
import { analyzeProjectCodeV2, routeGate } from "@workshop/content";
import { variableUsageSchema } from "@workshop/contracts";
import { CURRENT_POLICY_VERSION, parseStartContentPack } from "@workshop/domain";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  authorCreateCollection,
  authorDeleteProject,
  authorDeleteUnsubmittedDraft,
  authorGetDraft,
  authorListCollections,
  authorSetProjectCollections,
  authorUpdateArchive,
  authorUpdateVisibility,
} from "../src/data/authoring-operations.js";
import { identitySession } from "../src/data/identity-operations.js";
import type { DataEnv } from "../src/data/storage-guard.js";
import { sha256Text } from "../src/http/routes/agent-submission.js";
import { isSubmissionTokenRouteAllowed } from "../src/http/submission-token.js";
import { hashSessionToken } from "../src/storage/sessions.js";
import { applySchema } from "./support/schema";

const bindings = env as unknown as {
  DB: D1Database;
  SESSION_HASH_SECRET?: string;
  DISCORD_AUTHOR_GUILD_ID?: string;
  PUBLIC_ORIGIN?: string;
  MAINTENANCE_TOKEN?: string;
};
const ORIGIN = "https://workshop.test";
const FUTURE = "2099-01-01T00:00:00.000Z";

const originalEnv = {
  DISCORD_AUTHOR_GUILD_ID: bindings.DISCORD_AUTHOR_GUILD_ID,
  PUBLIC_ORIGIN: bindings.PUBLIC_ORIGIN,
  MAINTENANCE_TOKEN: bindings.MAINTENANCE_TOKEN,
};

async function seedAuthorWithSession(
  userId: string,
  sessionToken: string,
  options?: { role?: "member" | "reviewer" | "owner"; inHomeGuild?: boolean },
) {
  const now = new Date().toISOString();
  const role = options?.role ?? "member";
  const inHomeGuild = options?.inHomeGuild === false ? 0 : 1;
  await bindings.DB.prepare(
    `INSERT OR REPLACE INTO users
       (id, username, global_name, role, is_featured_creator, in_home_guild, policy_accepted_version, policy_accepted_at, banned_at, ban_reason, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL, ?, ?)`,
  )
    .bind(userId, `author-${userId}`, `Author ${userId}`, role, inHomeGuild, CURRENT_POLICY_VERSION, now, now, now)
    .run();
  await bindings.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, session_version, created_at, last_seen_at, expires_at)
     VALUES (?, ?, 1, ?, ?, ?)`,
  )
    .bind(await hashSessionToken(sessionToken, bindings.SESSION_HASH_SECRET), userId, now, now, FUTURE)
    .run();
}

describe("author submission token scope allowlist", () => {
  it("allows submission lifecycle including direct submit", () => {
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/me")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/me/projects")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/me/projects/p1/submissions")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("POST", "/api/v1/projects")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/projects/p1/draft")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("PATCH", "/api/v1/projects/p1")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("POST", "/api/v1/projects/p1/versions")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("PUT", "/api/v1/projects/p1/versions/v1/files/worldbook")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("PUT", "/api/v1/projects/p1/versions/v1/files/cover")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/projects/p1/versions/v1/files/regex")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("DELETE", "/api/v1/projects/p1/versions/v1/entries/worldbook/e1")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/projects/p1/gallery")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("PUT", "/api/v1/projects/p1/gallery/0")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("DELETE", "/api/v1/projects/p1/gallery/1")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("POST", "/api/v1/projects/p1/versions/v1/submit")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("POST", "/api/v1/projects/p1/submissions/s1/withdraw")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/projects/p1/versions/v1/change-evidence")).toBe(true);
  });

  it("blocks deletion, visibility, token management, social, download, and admin routes", () => {
    expect(isSubmissionTokenRouteAllowed("DELETE", "/api/v1/projects/p1")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("DELETE", "/api/v1/projects/p1/drafts/v1")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("PATCH", "/api/v1/projects/p1/visibility")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("PATCH", "/api/v1/projects/p1/archive")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/me/submission-token")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("PUT", "/api/v1/me/submission-token")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("DELETE", "/api/v1/me/submission-token")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("PUT", "/api/v1/me/likes/p1")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("POST", "/api/v1/collections")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/downloads/p1/v1/worldbook")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/admin/submissions")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("POST", "/api/v1/admin/submissions/s1/review")).toBe(false);
    // Edge cases
    expect(isSubmissionTokenRouteAllowed("HEAD", "/api/v1/me/projects")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("OPTIONS", "/api/v1/projects/p1")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/me/projects/")).toBe(true);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/projects//draft")).toBe(false);
    expect(isSubmissionTokenRouteAllowed("GET", "/api/v1/projects/p1%2Fdraft")).toBe(false);
  });
});

describe("author submission token API and manifest", () => {
  beforeAll(async () => {
    await applySchema(bindings.DB);
  });

  beforeEach(async () => {
    await bindings.DB.exec(`
      DELETE FROM author_submission_tokens;
      DELETE FROM user_notifications;
      DELETE FROM audit_events;
      DELETE FROM manual_reviews;
      DELETE FROM automated_reviews;
      DELETE FROM submissions;
      UPDATE projects SET working_version_id=NULL, published_version_id=NULL, published_cover_asset_id=NULL;
      DELETE FROM assets;
      DELETE FROM project_versions;
      DELETE FROM projects;
      DELETE FROM sessions;
      DELETE FROM users;
    `);
  });

  afterEach(async () => {
    bindings.DISCORD_AUTHOR_GUILD_ID = originalEnv.DISCORD_AUTHOR_GUILD_ID;
    bindings.PUBLIC_ORIGIN = originalEnv.PUBLIC_ORIGIN;
    bindings.MAINTENANCE_TOKEN = originalEnv.MAINTENANCE_TOKEN;
  });

  it("manages one active token per account with rotation, expiry bounds, and revocation", async () => {
    const sessionToken = "session-token-author-sub-1";
    await seedAuthorWithSession("u-sub-1", sessionToken);

    const emptyRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ token: null });

    const badRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 91 }),
    });
    expect(badRes.status).toBe(400);

    const createRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { token: string; status: { tokenPrefix: string; expired: boolean } };
    expect(created.token.startsWith("cw_sub_")).toBe(true);
    expect(created.status.expired).toBe(false);

    // Works on allowed submission route
    const projectsRes = await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    expect(projectsRes.status).toBe(200);

    // Non-Bearer auth headers are rejected
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects/any-id/versions/v1/change-evidence`, {
          headers: { Authorization: created.token },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
          headers: { Authorization: `bearer ${created.token}` },
        })
      ).status,
    ).toBe(401);

    // Blocked on disallowed routes (self-management, delete)
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          headers: { Authorization: `Bearer ${created.token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects/any-id`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${created.token}` },
        })
      ).status,
    ).toBe(403);

    // Rotating invalidates old token immediately
    const rotateRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 90 }),
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as { token: string };
    expect(rotated.token).not.toBe(created.token);

    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
          headers: { Authorization: `Bearer ${created.token}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
          headers: { Authorization: `Bearer ${rotated.token}` },
        })
      ).status,
    ).toBe(200);

    // Revoking invalidates current token
    const revokeRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(revokeRes.status).toBe(204);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
          headers: { Authorization: `Bearer ${rotated.token}` },
        })
      ).status,
    ).toBe(401);
  });

  it("clamps owner submission tokens to member role so they cannot access other authors' projects", async () => {
    await seedAuthorWithSession("u-author", "sess-author", { role: "member", inHomeGuild: true });
    await seedAuthorWithSession("u-owner", "sess-owner", { role: "owner", inHomeGuild: false });
    bindings.DISCORD_AUTHOR_GUILD_ID = "guild-home-123";

    // Author creates a private draft
    const createDraftRes = await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
      method: "POST",
      headers: { Authorization: "Bearer sess-author", "Content-Type": "application/json" },
      body: JSON.stringify({ title: "作者私有草稿", projectType: "角色" }),
    });
    expect(createDraftRes.status).toBe(201);
    const authorDraft = (await createDraftRes.json()) as {
      project: { id: string };
      rowVersion: number;
      workingVersionId: string;
    };

    // Owner generates a submission token (allowed even with in_home_guild = 0)
    const ownerTokRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: "Bearer sess-owner", "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 30 }),
    });
    expect(ownerTokRes.status).toBe(200);
    const { token: ownerSubToken } = (await ownerTokRes.json()) as { token: string };

    // Owner's submission token CANNOT read, patch, upload, or access the other author's draft
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects/${authorDraft.project.id}/draft`, {
          headers: { Authorization: `Bearer ${ownerSubToken}` },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects/${authorDraft.project.id}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${ownerSubToken}`,
            "Content-Type": "application/json",
            "If-Match": String(authorDraft.rowVersion),
          },
          body: JSON.stringify({ title: "被篡改标题" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects/${authorDraft.project.id}/gallery`, {
          headers: { Authorization: `Bearer ${ownerSubToken}` },
        })
      ).status,
    ).toBe(404);

    // Owner's submission token CAN still create and manage the owner's own project
    const ownerOwnProject = await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerSubToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "站长自己的作品", projectType: "角色" }),
    });
    expect(ownerOwnProject.status).toBe(201);
  });

  it("supports end-to-end submission workflow via cw_sub_* token and records lastUsedAt", async () => {
    await seedAuthorWithSession("u-e2e", "sess-e2e");
    const tokRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: "Bearer sess-e2e", "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 30 }),
    });
    const { token: subToken } = (await tokRes.json()) as { token: string };

    // 1. Create draft
    const createdRes = await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
      method: "POST",
      headers: { Authorization: `Bearer ${subToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "AI 投稿测试", projectType: "角色", summary: "简介" }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as {
      project: { id: string };
      rowVersion: number;
      workingVersionId: string;
    };

    // 2. Patch draft metadata
    const patchRes = await SELF.fetch(`${ORIGIN}/api/v1/projects/${created.project.id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${subToken}`,
        "Content-Type": "application/json",
        "If-Match": String(created.rowVersion),
      },
      body: JSON.stringify({ versionLabel: "v1.0.0", tags: ["人类"] }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { rowVersion: number };

    // 3. Upload worldbook
    const wbPayload = JSON.stringify({ entries: { "0": { comment: "设定", content: "世界书内容" } } });
    const uploadRes = await SELF.fetch(
      `${ORIGIN}/api/v1/projects/${created.project.id}/versions/${created.workingVersionId}/files/worldbook`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${subToken}`,
          "Content-Type": "application/json",
          "Content-Length": String(new TextEncoder().encode(wbPayload).byteLength),
          "If-Match": String(patched.rowVersion),
        },
        body: wbPayload,
      },
    );
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as { rowVersion: number };

    // 4. Submit directly for review
    const submitRes = await SELF.fetch(
      `${ORIGIN}/api/v1/projects/${created.project.id}/versions/${created.workingVersionId}/submit`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${subToken}`,
          "Content-Type": "application/json",
          "If-Match": String(uploaded.rowVersion),
        },
        body: JSON.stringify({}),
      },
    );
    expect(submitRes.status).toBe(201);
    const submitted = (await submitRes.json()) as { submissionId: string; rowVersion: number };
    expect(submitted.submissionId).toBeTruthy();

    // 5. Withdraw submission
    const withdrawRes = await SELF.fetch(
      `${ORIGIN}/api/v1/projects/${created.project.id}/submissions/${submitted.submissionId}/withdraw`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${subToken}`,
          "If-Match": String(submitted.rowVersion),
        },
      },
    );
    expect(withdrawRes.status).toBe(200);

    // 6. Verify lastUsedAt was updated
    const statusRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      headers: { Authorization: "Bearer sess-e2e" },
    });
    const statusJson = (await statusRes.json()) as { token: { lastUsedAt: string | null } };
    expect(statusJson.token.lastUsedAt).not.toBeNull();
  });

  it("enforces banned, policy acceptance, expired token, and home guild checks (including post-issue)", async () => {
    const now = new Date().toISOString();
    const past = "2020-01-01T00:00:00.000Z";
    bindings.DISCORD_AUTHOR_GUILD_ID = "guild-home-123";

    // Non-home-guild member rejected with author_guild_required on PUT
    await seedAuthorWithSession("u-noguild", "sess-noguild", { inHomeGuild: false });
    const noGuildRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: "Bearer sess-noguild", "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 30 }),
    });
    expect(noGuildRes.status).toBe(403);
    const noGuildBody = (await noGuildRes.json()) as { error: { details?: { reason?: string } } };
    expect(noGuildBody.error.details?.reason).toBe("author_guild_required");

    // Issue a valid token first, then drop in_home_guild -> write fails with author_guild_required
    await seedAuthorWithSession("u-post-change", "sess-post-change", { inHomeGuild: true });
    const { token: liveSubToken } = (await (
      await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
        method: "PUT",
        headers: { Authorization: "Bearer sess-post-change", "Content-Type": "application/json" },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    ).json()) as { token: string };

    await bindings.DB.prepare("UPDATE users SET in_home_guild = 0 WHERE id = 'u-post-change'").run();
    const postGuildFail = await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
      method: "POST",
      headers: { Authorization: `Bearer ${liveSubToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "离群后投稿", projectType: "角色" }),
    });
    expect(postGuildFail.status).toBe(403);

    // Restore guild, clear policy -> token fails with 403
    await bindings.DB.prepare(
      "UPDATE users SET in_home_guild = 1, policy_accepted_version = NULL, policy_accepted_at = NULL WHERE id = 'u-post-change'",
    ).run();
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
          method: "POST",
          headers: { Authorization: `Bearer ${liveSubToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ title: "未签政策投稿", projectType: "角色" }),
        })
      ).status,
    ).toBe(403);

    // Ban user -> existing token fails with 403
    await bindings.DB.prepare(
      "UPDATE users SET policy_accepted_version = ?, policy_accepted_at = ?, banned_at = ?, ban_reason = 'test' WHERE id = 'u-post-change'",
    )
      .bind(CURRENT_POLICY_VERSION, now, now)
      .run();
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
          method: "POST",
          headers: { Authorization: `Bearer ${liveSubToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ title: "封禁后投稿", projectType: "角色" }),
        })
      ).status,
    ).toBe(403);

    // Banned user cannot view or rotate token
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          headers: { Authorization: "Bearer sess-post-change" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          method: "PUT",
          headers: { Authorization: "Bearer sess-post-change", "Content-Type": "application/json" },
          body: JSON.stringify({ expiresInDays: 30 }),
        })
      ).status,
    ).toBe(403);

    // Unaccepted policy user cannot view or rotate token, but can still revoke
    await seedAuthorWithSession("u-nopolicy", "sess-nopolicy");
    await bindings.DB.prepare(
      "UPDATE users SET policy_accepted_version = NULL, policy_accepted_at = NULL WHERE id = 'u-nopolicy'",
    ).run();
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          headers: { Authorization: "Bearer sess-nopolicy" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          method: "DELETE",
          headers: { Authorization: "Bearer sess-nopolicy" },
        })
      ).status,
    ).toBe(204);

    // Expired token reports expired: true and returns 401 when used
    await seedAuthorWithSession("u-expired", "sess-expired");
    const created = (await (
      await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
        method: "PUT",
        headers: { Authorization: "Bearer sess-expired", "Content-Type": "application/json" },
        body: JSON.stringify({ expiresInDays: 7 }),
      })
    ).json()) as { token: string };
    await bindings.DB.prepare("UPDATE author_submission_tokens SET expires_at = ? WHERE user_id = 'u-expired'")
      .bind(past)
      .run();
    const expiredStatus = (await (
      await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
        headers: { Authorization: "Bearer sess-expired" },
      })
    ).json()) as { token: { expired: boolean } };
    expect(expiredStatus.token.expired).toBe(true);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
          headers: { Authorization: `Bearer ${created.token}` },
        })
      ).status,
    ).toBe(401);
  });

  it("keeps read-only submission token and agent manifest endpoints available when WriteBarrier is closed", async () => {
    bindings.MAINTENANCE_TOKEN = "maint-secret-token";
    await seedAuthorWithSession("u-maint", "sess-maint");
    const { token: subToken } = (await (
      await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
        method: "PUT",
        headers: { Authorization: "Bearer sess-maint", "Content-Type": "application/json" },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    ).json()) as { token: string };

    // Close barrier
    const closeRes = await SELF.fetch(`${ORIGIN}/api/v1/maintenance`, {
      method: "POST",
      headers: { Authorization: "Bearer maint-secret-token", "Content-Type": "application/json" },
      body: JSON.stringify({ action: "close" }),
    });
    expect(closeRes.status).toBe(200);

    try {
      expect(
        (
          await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
            headers: { Authorization: "Bearer sess-maint" },
          })
        ).status,
      ).toBe(200);
      expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/manifest`)).status).toBe(200);
      expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/pack.mjs`)).status).toBe(200);
      expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/start-pack.md`)).status).toBe(200);
      expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/schemas/start-pack.schema.json`)).status).toBe(200);
      expect(
        (
          await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
            headers: { Authorization: `Bearer ${subToken}` },
          })
        ).status,
      ).toBe(200);
      // Writes are blocked with 503
      expect(
        (
          await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
            method: "PUT",
            headers: { Authorization: "Bearer sess-maint", "Content-Type": "application/json" },
            body: JSON.stringify({ expiresInDays: 30 }),
          })
        ).status,
      ).toBe(503);
    } finally {
      await SELF.fetch(`${ORIGIN}/api/v1/maintenance`, {
        method: "POST",
        headers: { Authorization: "Bearer maint-secret-token", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open" }),
      });
    }
  });

  it("serves public agent submission manifest using PUBLIC_ORIGIN with no-store and matching sha256 hashes", async () => {
    bindings.PUBLIC_ORIGIN = "https://workshop.canonical.example/";
    const manifestRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/manifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("cache-control")).toBe("no-store");
    const manifest = (await manifestRes.json()) as {
      skillVersion: string;
      apiBaseUrl: string;
      cardCompatibility: {
        cardName: string;
        version: string;
        hostBaseline: { sillyTavern: string; tavernHelper: string; ejs: string };
      };
      files: {
        skill: { url: string; sha256: string };
        script: { url: string; sha256: string };
        pack: { url: string; sha256: string };
        meta: { url: string; sha256: string };
        checker: { url: string; sha256: string; revision: string };
      };
      references: Array<{
        id: string;
        url: string;
        sha256: string;
        targetCardVersion: string;
        bytes: number;
      }>;
      schemas: Array<{
        id: string;
        url: string;
        sha256: string;
        targetCardVersion: string;
        bytes: number;
      }>;
    };
    expect(manifest.apiBaseUrl).toBe("https://workshop.canonical.example");
    expect(manifest.cardCompatibility.version).toBe("4.3.4");
    expect(manifest.references.length).toBe(8);
    expect(manifest.schemas.length).toBe(3);
    expect(manifest.files.skill.url).toBe("https://workshop.canonical.example/api/v1/agent/submission/skill.md");
    expect(manifest.files.pack.url).toBe("https://workshop.canonical.example/api/v1/agent/submission/pack.mjs");
    expect(manifest.files.checker.url).toBe(
      `https://workshop.canonical.example/client/checker/v/${manifest.files.checker.revision}/browser-checker.js`,
    );

    const skillRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/skill.md`);
    const scriptRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/submit.mjs`);
    const packRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/pack.mjs`);
    const metaRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/meta.json`);
    expect(skillRes.headers.get("cache-control")).toBe("no-store");
    expect(scriptRes.headers.get("cache-control")).toBe("no-store");
    expect(packRes.headers.get("cache-control")).toBe("no-store");
    expect(metaRes.headers.get("cache-control")).toBe("no-store");

    const skillText = await skillRes.text();
    const scriptText = await scriptRes.text();
    const packText = await packRes.text();
    const metaText = await metaRes.text();

    expect(skillText).toContain("https://workshop.canonical.example/api/v1/agent/submission/manifest");
    expect(skillText).not.toContain("<API_BASE_URL>");
    expect((await sha256Text(skillText)).sha256).toBe(manifest.files.skill.sha256);
    expect((await sha256Text(scriptText)).sha256).toBe(manifest.files.script.sha256);
    expect((await sha256Text(packText)).sha256).toBe(manifest.files.pack.sha256);
    expect((await sha256Text(metaText)).sha256).toBe(manifest.files.meta.sha256);

    // Every advertised reference doc is reachable with matching sha256 and no-store
    for (const ref of manifest.references) {
      expect(ref.url).toBe(`https://workshop.canonical.example/api/v1/agent/submission/refs/${ref.id}.md`);
      const refRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/${ref.id}.md`);
      expect(refRes.status).toBe(200);
      expect(refRes.headers.get("cache-control")).toBe("no-store");
      const refText = await refRes.text();
      expect((await sha256Text(refText)).sha256).toBe(ref.sha256);
      expect(refText).toContain("v4.3.4");
    }

    // Every advertised JSON Schema is valid JSON with matching sha256 and no-store
    for (const schema of manifest.schemas) {
      expect(schema.url).toBe(
        `https://workshop.canonical.example/api/v1/agent/submission/schemas/${schema.id}.schema.json`,
      );
      const schemaRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/schemas/${schema.id}.schema.json`);
      expect(schemaRes.status).toBe(200);
      expect(schemaRes.headers.get("cache-control")).toBe("no-store");
      const schemaText = await schemaRes.text();
      expect((await sha256Text(schemaText)).sha256).toBe(schema.sha256);
      const parsedSchema = JSON.parse(schemaText) as { $schema?: string };
      expect(parsedSchema.$schema).toContain("json-schema.org");
    }

    // Unknown or traversal IDs return 404
    expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/nonexistent.md`)).status).toBe(404);
    expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/..%2FSKILL.md`)).status).toBe(404);
    expect((await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/schemas/nonexistent.schema.json`)).status).toBe(404);

    // Reference doc EJS templates & variableUsage snippets stay aligned with official validators
    const extractBlocks = (md: string, lang: string): string[] =>
      [...md.matchAll(new RegExp(`\`\`\`${lang}\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\``, "g"))]
        .map((m) => m[1])
        .filter((block): block is string => typeof block === "string");

    const charMd = await (await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/character-and-artwork.md`)).text();
    for (const ejs of extractBlocks(charMd, "ejs")) {
      const report = analyzeProjectCodeV2(
        [{ fileName: "char.json", type: "worldbook", text: JSON.stringify({ entries: { "0": { content: ejs } } }) }],
        { enforceVariableUsage: true, variableUsage: null },
      );
      expect(routeGate(report)).toBe("pass");
      expect(report.findings).toEqual([]);
    }

    const systemCoreMd = await (await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/system-core.md`)).text();
    const systemCoreEjsBlocks = extractBlocks(systemCoreMd, "ejs");
    expect(systemCoreEjsBlocks).toHaveLength(1);
    for (const ejs of systemCoreEjsBlocks) {
      const report = analyzeProjectCodeV2(
        [
          {
            fileName: "system-core.json",
            type: "worldbook",
            text: JSON.stringify({ entries: { "0": { content: ejs } } }),
          },
        ],
        { enforceVariableUsage: true, variableUsage: null, projectType: "系统核心" },
      );
      expect(routeGate(report)).toBe("pass");
      expect(report.findings).toEqual([]);
    }

    const customEventsMd = await (
      await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/refs/custom-state-and-events.md`)
    ).text();
    const ejsBlocks = extractBlocks(customEventsMd, "ejs");
    const jsonBlocks = extractBlocks(customEventsMd, "json");
    expect(ejsBlocks).toHaveLength(1);
    expect(jsonBlocks).toHaveLength(1);
    const parsedUsage = variableUsageSchema.parse(
      (JSON.parse(jsonBlocks[0]!) as { variableUsage: unknown }).variableUsage,
    );
    const customEventsReport = analyzeProjectCodeV2(
      [
        {
          fileName: "custom-state-and-events.json",
          type: "worldbook",
          text: JSON.stringify({ entries: { "0": { content: ejsBlocks[0]! } } }),
        },
      ],
      { enforceVariableUsage: true, variableUsage: parsedUsage },
    );
    expect(routeGate(customEventsReport)).toBe("pass");
    expect(customEventsReport.findings).toEqual([]);

    // Start-pack schema aligns partner skills with parseStartContentPack
    const startSchema = (await (
      await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/schemas/start-pack.schema.json`)
    ).json()) as {
      $defs: { StartPartnerSkillData: { required: string[] } };
    };
    expect(startSchema.$defs.StartPartnerSkillData.required).toEqual(
      expect.arrayContaining(["name", "type", "rarity", "effect", "description"]),
    );
    const makePartnerPack = (skills: unknown[]) => ({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "pack-partner-test",
      name: "测试开局",
      officialContentVersion: "4.3.4",
      contents: [
        {
          id: "c-partner",
          category: "伙伴",
          content: {
            source: "inline",
            kind: "partner",
            data: {
              name: "示例伙伴",
              lifeLevel: "第一层级·普通",
              level: 1,
              race: "人类",
              identity: ["冒险者"],
              career: ["剑士"],
              personality: "冷静",
              like: "茶",
              app: "短发",
              cloth: "风衣",
              equip: [{ name: "铁剑" }],
              attributes: { strength: 5, dexterity: 5, constitution: 5, intelligence: 5, mind: 5 },
              stairway: { isOpen: false },
              isContract: false,
              affinity: 0,
              skills,
            },
          },
        },
      ],
      openings: [],
    });
    expect(parseStartContentPack(makePartnerPack([{ name: "X" }])).ok).toBe(false);
    expect(
      parseStartContentPack(
        makePartnerPack([
          { name: "X", type: "主动", rarity: "common", effect: { 伤害: "10" }, description: "基础技能" },
        ]),
      ).ok,
    ).toBe(true);
  });

  it("denies submission tokens by default in direct data-layer operations (collections, delete, visibility, archive)", async () => {
    await seedAuthorWithSession("u-data-guard", "sess-data-guard");
    const tokRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: "Bearer sess-data-guard", "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 30 }),
    });
    const { token: subToken } = (await tokRes.json()) as { token: string };
    const created = (await (
      await SELF.fetch(`${ORIGIN}/api/v1/projects`, {
        method: "POST",
        headers: { Authorization: "Bearer sess-data-guard", "Content-Type": "application/json" },
        body: JSON.stringify({ title: "数据层守卫测试", projectType: "角色" }),
      })
    ).json()) as { project: { id: string }; rowVersion: number; workingVersionId: string };

    const dataEnv = env as unknown as DataEnv;
    const subBearer = `Bearer ${subToken}`;

    // Non-submission operations MUST reject submission tokens directly at the data layer
    expect(await identitySession(dataEnv, subToken)).toBeNull();
    expect((await authorListCollections(dataEnv, subBearer)).kind).toBe("unauthorized");
    expect(
      (await authorCreateCollection(dataEnv, subBearer, { title: "测试合集", description: "", projectIds: [] })).kind,
    ).toBe("unauthorized");
    expect((await authorSetProjectCollections(dataEnv, subBearer, created.project.id, [])).kind).toBe("unauthorized");
    expect((await authorDeleteProject(dataEnv, subBearer, created.project.id, created.rowVersion)).kind).toBe(
      "unauthorized",
    );
    expect(
      (
        await authorDeleteUnsubmittedDraft(
          dataEnv,
          subBearer,
          created.project.id,
          created.workingVersionId,
          created.rowVersion,
        )
      ).kind,
    ).toBe("unauthorized");
    expect(
      (
        await authorUpdateVisibility(dataEnv, subBearer, created.project.id, created.rowVersion, {
          visibility: "private",
        })
      ).kind,
    ).toBe("unauthorized");
    expect(
      (await authorUpdateArchive(dataEnv, subBearer, created.project.id, created.rowVersion, { archived: true })).kind,
    ).toBe("unauthorized");

    // Allowlisted submission operation explicitly opts in and succeeds
    expect((await authorGetDraft(dataEnv, subBearer, created.project.id)).kind).toBe("ok");
    // Normal login session still works on non-submission operations
    expect((await authorListCollections(dataEnv, "Bearer sess-data-guard")).kind).toBe("ok");
  });
});
