import { env, SELF } from "cloudflare:test";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Text } from "../src/agent-submission-assets.js";
import { isSubmissionTokenRouteAllowed } from "../src/http/submission-token.js";
import { hashSessionToken } from "../src/storage/sessions.js";
import { applySchema } from "./support/schema";

const bindings = env as unknown as { DB: D1Database; SESSION_HASH_SECRET?: string };
const ORIGIN = "https://workshop.test";
const FUTURE = "2099-01-01T00:00:00.000Z";

async function seedAuthorWithSession(userId: string, sessionToken: string) {
  const now = new Date().toISOString();
  await bindings.DB.prepare(
    `INSERT OR REPLACE INTO users
       (id, username, global_name, role, is_featured_creator, in_home_guild, policy_accepted_version, policy_accepted_at, banned_at, ban_reason, created_at, updated_at)
     VALUES (?, ?, ?, 'member', 0, 1, ?, ?, NULL, NULL, ?, ?)`,
  )
    .bind(userId, `author-${userId}`, `Author ${userId}`, CURRENT_POLICY_VERSION, now, now, now)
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
    await bindings.DB.prepare("DELETE FROM author_submission_tokens").run();
    await bindings.DB.prepare("DELETE FROM sessions").run();
    await bindings.DB.prepare("DELETE FROM users").run();
  });

  it("manages one active token per account with rotation, expiry bounds, and revocation", async () => {
    const sessionToken = "session-token-author-sub-1";
    await seedAuthorWithSession("u-sub-1", sessionToken);

    // Initially empty
    const emptyRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ token: null });

    // Rejects > 90 days
    const badRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 91 }),
    });
    expect(badRes.status).toBe(400);

    // Creates default 30-day token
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

    // Blocked on disallowed routes (self-management, delete)
    const selfRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    expect(selfRes.status).toBe(403);
    const deleteRes = await SELF.fetch(`${ORIGIN}/api/v1/projects/any-id`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${created.token}` },
    });
    expect(deleteRes.status).toBe(403);

    // Rotating invalidates old token immediately
    const rotateRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresInDays: 90 }),
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as { token: string };
    expect(rotated.token).not.toBe(created.token);

    const oldUse = await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    expect(oldUse.status).toBe(401);

    const newUse = await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
      headers: { Authorization: `Bearer ${rotated.token}` },
    });
    expect(newUse.status).toBe(200);

    // Revoking invalidates current token
    const revokeRes = await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(revokeRes.status).toBe(204);

    const afterRevoke = await SELF.fetch(`${ORIGIN}/api/v1/me/projects`, {
      headers: { Authorization: `Bearer ${rotated.token}` },
    });
    expect(afterRevoke.status).toBe(401);
  });

  it("enforces banned, policy acceptance, expired token, and home guild checks", async () => {
    const now = new Date().toISOString();
    const past = "2020-01-01T00:00:00.000Z";

    // Banned user cannot view or rotate token
    await seedAuthorWithSession("u-banned", "sess-banned");
    await bindings.DB.prepare("UPDATE users SET banned_at = ?, ban_reason = 'test' WHERE id = 'u-banned'")
      .bind(now)
      .run();
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          headers: { Authorization: "Bearer sess-banned" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch(`${ORIGIN}/api/v1/me/submission-token`, {
          method: "PUT",
          headers: { Authorization: "Bearer sess-banned", "Content-Type": "application/json" },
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
          method: "PUT",
          headers: { Authorization: "Bearer sess-nopolicy", "Content-Type": "application/json" },
          body: JSON.stringify({ expiresInDays: 30 }),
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

  it("serves public agent submission manifest with matching sha256 hashes", async () => {
    const manifestRes = await SELF.fetch(`${ORIGIN}/api/v1/agent/submission/manifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("cache-control")).toBe("no-store");
    const manifest = (await manifestRes.json()) as {
      skillVersion: string;
      files: {
        skill: { url: string; sha256: string };
        script: { url: string; sha256: string };
        meta: { url: string; sha256: string };
        checker: { url: string; sha256: string; revision: string };
      };
    };

    const skillText = await (await SELF.fetch(manifest.files.skill.url)).text();
    const scriptText = await (await SELF.fetch(manifest.files.script.url)).text();
    const metaText = await (await SELF.fetch(manifest.files.meta.url)).text();

    expect((await sha256Text(skillText)).sha256).toBe(manifest.files.skill.sha256);
    expect((await sha256Text(scriptText)).sha256).toBe(manifest.files.script.sha256);
    expect((await sha256Text(metaText)).sha256).toBe(manifest.files.meta.sha256);
    expect(manifest.files.checker.url).toContain(
      `/client/checker/v/${manifest.files.checker.revision}/upload-checker.mjs`,
    );
  });
});
