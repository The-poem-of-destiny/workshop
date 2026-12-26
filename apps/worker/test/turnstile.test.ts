import { env, SELF } from "cloudflare:test";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPublicRequest, PUBLIC_READ_PATH } from "../src/cache/public-cache";
import { CachedReads } from "../src/data/cached-reads";
import type { DataEnv } from "../src/data/storage-guard";
import { turnstilePublicConfig, verifyTurnstileRequest } from "../src/http/turnstile";
import {
  consumeTurnstilePass,
  grantTurnstilePass,
  hashSessionToken,
  rotateSubmissionToken,
  TURNSTILE_PASS_MAX_USES,
  TURNSTILE_PASS_TTL_MS,
} from "../src/storage/sessions";
import { seedClientChannel } from "./support/client-channel";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const ORIGIN = "https://workshop.test";
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TEST_SITE_KEY = "0x4AAAAAAGQSGFBNCJcDcPsQ";
const TEST_SECRET_KEY = "test-turnstile-secret";

const originalSettings = {
  ALLOWED_ORIGINS: bindings.ALLOWED_ORIGINS,
  TURNSTILE_SITE_KEY: bindings.TURNSTILE_SITE_KEY,
  TURNSTILE_SECRET_KEY: bindings.TURNSTILE_SECRET_KEY,
};

async function seedUserWithSession(options: {
  userId: string;
  token: string;
  policyAccepted?: boolean;
  banned?: boolean;
  expiresAt?: string;
  revokedAt?: string | null;
  lastSeenAt?: string;
  passExpiresAt?: string | null;
  passRemaining?: number;
}) {
  const nowIso = new Date().toISOString();
  const futureIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await bindings.DB.prepare(
    `INSERT INTO users (id, username, global_name, role, in_home_guild, policy_accepted_version, policy_accepted_at, banned_at, ban_reason, created_at, updated_at)
     VALUES (?, ?, ?, 'member', 1, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      options.userId,
      options.userId,
      options.userId,
      options.policyAccepted === false ? null : CURRENT_POLICY_VERSION,
      options.policyAccepted === false ? null : nowIso,
      options.banned ? nowIso : null,
      options.banned ? "test-ban" : null,
      nowIso,
      nowIso,
    )
    .run();

  const tokenHash = await hashSessionToken(options.token, bindings.SESSION_HASH_SECRET);
  await bindings.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, session_version, created_at, last_seen_at, expires_at, revoked_at, turnstile_pass_expires_at, turnstile_pass_remaining)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      tokenHash,
      options.userId,
      nowIso,
      options.lastSeenAt ?? nowIso,
      options.expiresAt ?? futureIso,
      options.revokedAt ?? null,
      options.passExpiresAt ?? null,
      options.passRemaining ?? 0,
    )
    .run();

  return tokenHash;
}

async function seedPublishedProject(authorId: string) {
  const nowIso = new Date().toISOString();
  const content = JSON.stringify({ entries: [{ uid: 1, name: "Entry", content: "Hello" }] });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const r2Key = "projects/p1/versions/r1/worldbook.json";

  await bindings.DB.prepare(
    `INSERT INTO projects (id, author_id, visibility, published_at, updated_at)
     VALUES ('p1', ?, 'public', ?, ?)`,
  )
    .bind(authorId, nowIso, nowIso)
    .run();
  await bindings.DB.prepare(
    `INSERT INTO project_versions
       (id, project_id, version_no, title, description, project_type, included_types, tags,
        worldbook_count, regex_count, schema_version, entry_index, created_by, created_at)
     VALUES ('r1', 'p1', 1, '测试模组', '描述', '系统核心', '["角色"]', '["奇幻"]', 1, 0, '4.3',
             '{"schemaVersion":1,"entries":[]}', ?, ?)`,
  )
    .bind(authorId, nowIso)
    .run();
  await bindings.DB.prepare("UPDATE projects SET published_version_id = 'r1' WHERE id = 'p1'").run();
  await bindings.DB.prepare(
    `INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
     VALUES ('wb1', 'p1', 'r1', 'worldbook', ?, ?, ?, 'application/json', ?)`,
  )
    .bind(r2Key, sha256, content.length, nowIso)
    .run();
  await bindings.R2.put(r2Key, content);
  return seedClientChannel(bindings.DB, nowIso);
}

async function readSessionPass(tokenHash: string) {
  return bindings.DB.prepare(
    "SELECT turnstile_pass_expires_at, turnstile_pass_remaining, last_seen_at FROM sessions WHERE token_hash = ?",
  )
    .bind(tokenHash)
    .first<{ turnstile_pass_expires_at: string | null; turnstile_pass_remaining: number; last_seen_at: string }>();
}

function stubSiteverify(handler?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response) {
  const spy = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== SITEVERIFY_URL) throw new Error(`unexpected outbound fetch: ${url}`);
    if (handler) return handler(input, init);
    return Response.json({ success: true });
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

function protectedRequests(
  clientHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {},
): Array<{ label: string; request: () => Promise<Response> }> {
  return [
    {
      label: "GET /preview/:kind",
      request: () => SELF.fetch(`${ORIGIN}/api/v1/projects/p1/preview/worldbook`, { headers: extraHeaders }),
    },
    {
      label: "POST /acquisitions",
      request: () =>
        SELF.fetch(`${ORIGIN}/api/v1/projects/p1/acquisitions`, {
          method: "POST",
          headers: { ...clientHeaders, "Idempotency-Key": crypto.randomUUID(), ...extraHeaders },
        }),
    },
    {
      label: "GET /downloads/:projectId/:versionId/:kind",
      request: () => SELF.fetch(`${ORIGIN}/api/v1/downloads/p1/r1/worldbook`, { headers: extraHeaders }),
    },
  ];
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  await bindings.DB.exec(`
    DELETE FROM download_daily_stats;
    DELETE FROM site_settings;
    DELETE FROM author_submission_tokens;
    UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL;
    DELETE FROM assets;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM sessions;
    DELETE FROM users;
  `);
  bindings.ALLOWED_ORIGINS = "https://workshop-staging.poem-of-destiny.3378469.xyz";
  bindings.TURNSTILE_SITE_KEY = TEST_SITE_KEY;
  bindings.TURNSTILE_SECRET_KEY = TEST_SECRET_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
  bindings.ALLOWED_ORIGINS = originalSettings.ALLOWED_ORIGINS;
  bindings.TURNSTILE_SITE_KEY = originalSettings.TURNSTILE_SITE_KEY;
  bindings.TURNSTILE_SECRET_KEY = originalSettings.TURNSTILE_SECRET_KEY;
});

afterAll(() => {
  Object.assign(bindings, originalSettings);
});

async function fetchHomeUncached(): Promise<Response> {
  const classified = canonicalPublicRequest("GET", new URL(`${ORIGIN}/api/v1/home`));
  if (classified.kind !== "public") throw new Error("Expected public home");
  const worker = new CachedReads({ props: { kind: "public", read: classified.read } } as unknown as ExecutionContext, {
    ...bindings,
    CACHE_TTL_PUBLIC_SECONDS: "0",
  });
  return worker.fetch(new Request(`https://cached.workshop.invalid${PUBLIC_READ_PATH}`));
}

describe("Turnstile configuration & CORS", () => {
  it("reports disabled config unless both site key and secret key are set", async () => {
    expect(turnstilePublicConfig({})).toEqual({ enabled: false, siteKey: null });
    expect(turnstilePublicConfig({ TURNSTILE_SITE_KEY: "site-only" })).toEqual({ enabled: false, siteKey: null });
    expect(turnstilePublicConfig({ TURNSTILE_SECRET_KEY: "secret-only" })).toEqual({ enabled: false, siteKey: null });
    expect(turnstilePublicConfig({ TURNSTILE_SITE_KEY: TEST_SITE_KEY, TURNSTILE_SECRET_KEY: TEST_SECRET_KEY })).toEqual(
      { enabled: true, siteKey: TEST_SITE_KEY },
    );

    const enabledRes = await SELF.fetch(`${ORIGIN}/api/v1/turnstile/config`);
    expect(enabledRes.status).toBe(200);
    expect(await enabledRes.json()).toEqual({ enabled: true, siteKey: TEST_SITE_KEY });

    const enabledHomeRes = await fetchHomeUncached();
    expect(enabledHomeRes.status).toBe(200);
    const enabledHome = (await enabledHomeRes.json()) as { turnstile?: unknown };
    expect(enabledHome.turnstile).toEqual({ enabled: true, siteKey: TEST_SITE_KEY });

    bindings.TURNSTILE_SECRET_KEY = "";
    const disabledRes = await SELF.fetch(`${ORIGIN}/api/v1/turnstile/config`);
    expect(disabledRes.status).toBe(200);
    expect(await disabledRes.json()).toEqual({ enabled: false, siteKey: null });

    const disabledHomeRes = await fetchHomeUncached();
    expect(disabledHomeRes.status).toBe(200);
    const disabledHome = (await disabledHomeRes.json()) as { turnstile?: unknown };
    expect(disabledHome.turnstile).toEqual({ enabled: false, siteKey: null });
  });

  it("advertises x-turnstile-token in CORS preflight", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/v1/projects/p1/acquisitions`, {
      method: "OPTIONS",
      headers: { origin: "https://workshop-staging.poem-of-destiny.3378469.xyz" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain("x-turnstile-token");
  });
});

describe("Turnstile auth ordering across preview, acquisitions, and downloads", () => {
  it("rejects missing, bogus, expired, and revoked credentials with 401 before Turnstile or siteverify", async () => {
    await seedUserWithSession({ userId: "author", token: "author-tok" });
    const clientHeaders = await seedPublishedProject("author");
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const futurePassIso = new Date(Date.now() + TURNSTILE_PASS_TTL_MS).toISOString();

    const expiredHash = await seedUserWithSession({
      userId: "u-expired",
      token: "expired-tok",
      expiresAt: pastIso,
      passExpiresAt: futurePassIso,
      passRemaining: 5,
    });
    const revokedHash = await seedUserWithSession({
      userId: "u-revoked",
      token: "revoked-tok",
      revokedAt: pastIso,
      passExpiresAt: futurePassIso,
      passRemaining: 5,
    });

    const siteverify = stubSiteverify();

    const unauthenticatedHeaderVariants: Array<{ caseName: string; headers: Record<string, string> }> = [
      { caseName: "missing Authorization", headers: {} },
      { caseName: "missing Authorization with Turnstile header", headers: { "x-turnstile-token": "valid-tok" } },
      { caseName: "bogus Bearer without Turnstile", headers: { authorization: "Bearer bogus-token" } },
      {
        caseName: "bogus Bearer with Turnstile",
        headers: { authorization: "Bearer bogus-token", "x-turnstile-token": "valid-tok" },
      },
      { caseName: "expired session without Turnstile", headers: { authorization: "Bearer expired-tok" } },
      {
        caseName: "expired session with Turnstile",
        headers: { authorization: "Bearer expired-tok", "x-turnstile-token": "valid-tok" },
      },
      { caseName: "revoked session without Turnstile", headers: { authorization: "Bearer revoked-tok" } },
      {
        caseName: "revoked session with Turnstile",
        headers: { authorization: "Bearer revoked-tok", "x-turnstile-token": "valid-tok" },
      },
    ];

    for (const variant of unauthenticatedHeaderVariants) {
      for (const route of protectedRequests(clientHeaders, variant.headers)) {
        const res = await route.request();
        expect(res.status, `${route.label} (${variant.caseName})`).toBe(401);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code, `${route.label} (${variant.caseName})`).toBe("unauthorized");
      }
    }

    expect(siteverify).toHaveBeenCalledTimes(0);
    expect((await readSessionPass(expiredHash))?.turnstile_pass_remaining).toBe(5);
    expect((await readSessionPass(revokedHash))?.turnstile_pass_remaining).toBe(5);
  });

  it("rejects submission tokens, banned accounts, and policy-unaccepted users before Turnstile without burning passes or calling siteverify", async () => {
    await seedUserWithSession({ userId: "author", token: "author-tok" });
    const clientHeaders = await seedPublishedProject("author");
    const futurePassIso = new Date(Date.now() + TURNSTILE_PASS_TTL_MS).toISOString();

    const { token: submissionToken } = await rotateSubmissionToken(
      bindings.DB,
      "author",
      30,
      bindings.SESSION_HASH_SECRET,
    );
    const bannedHash = await seedUserWithSession({
      userId: "u-banned",
      token: "banned-tok",
      banned: true,
      passExpiresAt: futurePassIso,
      passRemaining: 4,
    });
    const pendingPolicyHash = await seedUserWithSession({
      userId: "u-policy",
      token: "policy-tok",
      policyAccepted: false,
      passExpiresAt: futurePassIso,
      passRemaining: 4,
    });

    const siteverify = stubSiteverify();

    const turnstileHeaderVariants: Array<Record<string, string>> = [{}, { "x-turnstile-token": "valid-tok" }];
    for (const turnstileHeaders of turnstileHeaderVariants) {
      for (const route of protectedRequests(clientHeaders, {
        authorization: `Bearer ${submissionToken}`,
        ...turnstileHeaders,
      })) {
        const res = await route.request();
        expect(res.status, `submission token on ${route.label}`).toBe(403);
        const body = (await res.json()) as { error: { code: string; details?: { reason?: string } } };
        expect(body.error.code).toBe("forbidden");
        expect(body.error.details?.reason).toBe("submission_token_scope");
      }

      for (const route of protectedRequests(clientHeaders, {
        authorization: "Bearer banned-tok",
        ...turnstileHeaders,
      })) {
        const res = await route.request();
        expect(res.status, `banned user on ${route.label}`).toBe(403);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe("account_banned");
      }

      for (const route of protectedRequests(clientHeaders, {
        authorization: "Bearer policy-tok",
        ...turnstileHeaders,
      })) {
        const res = await route.request();
        expect(res.status, `policy-unaccepted user on ${route.label}`).toBe(403);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe("forbidden");
      }
    }

    expect(siteverify).toHaveBeenCalledTimes(0);
    expect((await readSessionPass(bannedHash))?.turnstile_pass_remaining).toBe(4);
    expect((await readSessionPass(pendingPolicyHash))?.turnstile_pass_remaining).toBe(4);
  });

  it("returns 403 turnstile_required for a valid policy-accepted session without a pass or token, without renewing last_seen_at", async () => {
    const staleLastSeen = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const sessionHash = await seedUserWithSession({
      userId: "u-valid",
      token: "valid-session-tok",
      lastSeenAt: staleLastSeen,
    });
    const clientHeaders = await seedPublishedProject("u-valid");
    const siteverify = stubSiteverify();

    for (const route of protectedRequests(clientHeaders, { authorization: "Bearer valid-session-tok" })) {
      const res = await route.request();
      expect(res.status, route.label).toBe(403);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code, route.label).toBe("turnstile_required");
    }

    expect(siteverify).toHaveBeenCalledTimes(0);
    expect((await readSessionPass(sessionHash))?.last_seen_at).toBe(staleLastSeen);
  });
});

describe("Real D1 Turnstile pass lifecycle", () => {
  it("grants 9 follow-up uses after one siteverify, enforces the 10-use total cap, and refreshes on re-verification", async () => {
    const sessionHash = await seedUserWithSession({ userId: "u-pass", token: "pass-session-tok" });
    const clientHeaders = await seedPublishedProject("u-pass");
    const siteverify = stubSiteverify();

    const beforeMs = Date.now();
    // 1st request: fresh Turnstile token hits siteverify and grants TURNSTILE_PASS_MAX_USES - 1 (9) remaining uses
    const first = await SELF.fetch(`${ORIGIN}/api/v1/projects/p1/preview/worldbook`, {
      headers: { authorization: "Bearer pass-session-tok", "x-turnstile-token": "fresh-tok-1" },
    });
    expect(first.status).toBe(200);
    expect(siteverify).toHaveBeenCalledTimes(1);

    const grantedRow = await readSessionPass(sessionHash);
    expect(grantedRow?.turnstile_pass_remaining).toBe(TURNSTILE_PASS_MAX_USES - 1);
    const expiresMs = Date.parse(grantedRow?.turnstile_pass_expires_at ?? "");
    expect(expiresMs).toBeGreaterThanOrEqual(beforeMs + TURNSTILE_PASS_TTL_MS - 5_000);
    expect(expiresMs).toBeLessThanOrEqual(Date.now() + TURNSTILE_PASS_TTL_MS + 5_000);

    // Follow-up requests #2..#10 across all three protected routes consume the D1 pass with zero siteverify calls
    const followUps: Array<{ req: () => Promise<Response>; expectedStatus: number }> = [
      {
        req: () =>
          SELF.fetch(`${ORIGIN}/api/v1/projects/p1/acquisitions`, {
            method: "POST",
            headers: {
              authorization: "Bearer pass-session-tok",
              ...clientHeaders,
              "Idempotency-Key": crypto.randomUUID(),
            },
          }),
        expectedStatus: 201,
      },
      {
        req: () =>
          SELF.fetch(`${ORIGIN}/api/v1/downloads/p1/r1/worldbook`, {
            headers: { authorization: "Bearer pass-session-tok" },
          }),
        expectedStatus: 200,
      },
      ...Array.from({ length: TURNSTILE_PASS_MAX_USES - 3 }, () => ({
        req: () =>
          SELF.fetch(`${ORIGIN}/api/v1/projects/p1/preview/worldbook`, {
            headers: { authorization: "Bearer pass-session-tok" },
          }),
        expectedStatus: 200,
      })),
    ];
    expect(followUps).toHaveLength(TURNSTILE_PASS_MAX_USES - 1);

    for (const [index, step] of followUps.entries()) {
      const res = await step.req();
      expect(res.status, `follow-up #${index + 2}`).toBe(step.expectedStatus);
      await res.body?.cancel().catch(() => {});
    }
    expect(siteverify).toHaveBeenCalledTimes(1);
    expect((await readSessionPass(sessionHash))?.turnstile_pass_remaining).toBe(0);

    // 11th request without a fresh Turnstile token must fail with 403 turnstile_required
    const eleventh = await SELF.fetch(`${ORIGIN}/api/v1/projects/p1/preview/worldbook`, {
      headers: { authorization: "Bearer pass-session-tok" },
    });
    expect(eleventh.status).toBe(403);
    expect(((await eleventh.json()) as { error: { code: string } }).error.code).toBe("turnstile_required");
    expect(siteverify).toHaveBeenCalledTimes(1);

    // Re-verifying with a new token succeeds and grants a fresh pass
    const refreshed = await SELF.fetch(`${ORIGIN}/api/v1/projects/p1/preview/worldbook`, {
      headers: { authorization: "Bearer pass-session-tok", "x-turnstile-token": "fresh-tok-2" },
    });
    expect(refreshed.status).toBe(200);
    expect(siteverify).toHaveBeenCalledTimes(2);
    expect((await readSessionPass(sessionHash))?.turnstile_pass_remaining).toBe(TURNSTILE_PASS_MAX_USES - 1);
  });

  it("refuses expired 8-minute pass TTL and falls back to requiring Turnstile", async () => {
    const expiredPassIso = new Date(Date.now() - 1_000).toISOString();
    const sessionHash = await seedUserWithSession({
      userId: "u-ttl",
      token: "ttl-session-tok",
      passExpiresAt: expiredPassIso,
      passRemaining: 5,
    });
    await seedPublishedProject("u-ttl");
    const siteverify = stubSiteverify();

    const res = await SELF.fetch(`${ORIGIN}/api/v1/projects/p1/preview/worldbook`, {
      headers: { authorization: "Bearer ttl-session-tok" },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("turnstile_required");
    expect(siteverify).toHaveBeenCalledTimes(0);
    expect((await readSessionPass(sessionHash))?.turnstile_pass_remaining).toBe(5);
  });

  it("atomically bounds concurrent consumeTurnstilePass calls to exact remaining count and never goes below 0", async () => {
    const futurePassIso = new Date(Date.now() + TURNSTILE_PASS_TTL_MS).toISOString();

    const hashOne = await seedUserWithSession({
      userId: "u-conc-1",
      token: "conc-tok-1",
      passExpiresAt: futurePassIso,
      passRemaining: 1,
    });
    const resultsOne = await Promise.all(
      Array.from({ length: 5 }, () => consumeTurnstilePass(bindings.DB, "conc-tok-1", bindings.SESSION_HASH_SECRET)),
    );
    expect(resultsOne.filter(Boolean)).toHaveLength(1);
    expect((await readSessionPass(hashOne))?.turnstile_pass_remaining).toBe(0);

    const hashTwo = await seedUserWithSession({
      userId: "u-conc-2",
      token: "conc-tok-2",
      passExpiresAt: futurePassIso,
      passRemaining: 2,
    });
    const resultsTwo = await Promise.all(
      Array.from({ length: 6 }, () => consumeTurnstilePass(bindings.DB, "conc-tok-2", bindings.SESSION_HASH_SECRET)),
    );
    expect(resultsTwo.filter(Boolean)).toHaveLength(2);
    expect((await readSessionPass(hashTwo))?.turnstile_pass_remaining).toBe(0);
  });

  it("never grants or consumes passes on revoked or expired sessions", async () => {
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const futurePassIso = new Date(Date.now() + TURNSTILE_PASS_TTL_MS).toISOString();

    const revokedEmptyHash = await seedUserWithSession({
      userId: "u-rev-grant",
      token: "rev-grant-tok",
      revokedAt: pastIso,
      passExpiresAt: null,
      passRemaining: 0,
    });
    const expiredEmptyHash = await seedUserWithSession({
      userId: "u-exp-grant",
      token: "exp-grant-tok",
      expiresAt: pastIso,
      passExpiresAt: null,
      passRemaining: 0,
    });
    const revokedActivePassHash = await seedUserWithSession({
      userId: "u-rev-consume",
      token: "rev-consume-tok",
      revokedAt: pastIso,
      passExpiresAt: futurePassIso,
      passRemaining: 3,
    });
    const expiredActivePassHash = await seedUserWithSession({
      userId: "u-exp-consume",
      token: "exp-consume-tok",
      expiresAt: pastIso,
      passExpiresAt: futurePassIso,
      passRemaining: 3,
    });

    await grantTurnstilePass(bindings.DB, "rev-grant-tok", bindings.SESSION_HASH_SECRET);
    await grantTurnstilePass(bindings.DB, "exp-grant-tok", bindings.SESSION_HASH_SECRET);
    expect(await readSessionPass(revokedEmptyHash)).toMatchObject({
      turnstile_pass_expires_at: null,
      turnstile_pass_remaining: 0,
    });
    expect(await readSessionPass(expiredEmptyHash)).toMatchObject({
      turnstile_pass_expires_at: null,
      turnstile_pass_remaining: 0,
    });

    expect(await consumeTurnstilePass(bindings.DB, "rev-consume-tok", bindings.SESSION_HASH_SECRET)).toBe(false);
    expect(await consumeTurnstilePass(bindings.DB, "exp-consume-tok", bindings.SESSION_HASH_SECRET)).toBe(false);
    expect((await readSessionPass(revokedActivePassHash))?.turnstile_pass_remaining).toBe(3);
    expect((await readSessionPass(expiredActivePassHash))?.turnstile_pass_remaining).toBe(3);
  });
});

describe("verifyTurnstileRequest siteverify & header edge cases", () => {
  function makeContext(token?: string) {
    return {
      env: {
        ...bindings,
        TURNSTILE_SITE_KEY: TEST_SITE_KEY,
        TURNSTILE_SECRET_KEY: TEST_SECRET_KEY,
      },
      req: {
        header: (name: string) => {
          const lower = name.toLowerCase();
          if (lower === "x-turnstile-token") return token;
          if (lower === "cf-connecting-ip") return "203.0.113.10";
          return undefined;
        },
      },
    } as unknown as Parameters<typeof verifyTurnstileRequest>[0];
  }

  it("sends secret, response, and remoteip to siteverify and classifies invalid, 5xx, timeout, network, and oversized tokens", async () => {
    const okFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    expect(await verifyTurnstileRequest(makeContext("valid-tok"), null, okFetch)).toEqual({ ok: true });
    expect(okFetch).toHaveBeenCalledTimes(1);
    const init = okFetch.mock.calls[0]?.[1];
    expect(String(init?.body)).toContain(`secret=${TEST_SECRET_KEY}`);
    expect(String(init?.body)).toContain("response=valid-tok");
    expect(String(init?.body)).toContain("remoteip=203.0.113.10");

    const invalidFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ success: false }), { status: 200 }));
    expect(await verifyTurnstileRequest(makeContext("bad-tok"), null, invalidFetch)).toEqual({
      ok: false,
      reason: "invalid",
    });

    for (const status of [502, 503]) {
      const serverErrFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("upstream error", { status }));
      expect(await verifyTurnstileRequest(makeContext("any-tok"), null, serverErrFetch)).toEqual({
        ok: false,
        reason: "unavailable",
      });
    }

    const networkErrFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("network down"));
    expect(await verifyTurnstileRequest(makeContext("any-tok"), null, networkErrFetch)).toEqual({
      ok: false,
      reason: "unavailable",
    });

    const timeoutFetch = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    expect(await verifyTurnstileRequest(makeContext("any-tok"), null, timeoutFetch)).toEqual({
      ok: false,
      reason: "unavailable",
    });

    const abortFetch = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("aborted", "AbortError"));
    expect(await verifyTurnstileRequest(makeContext("any-tok"), null, abortFetch)).toEqual({
      ok: false,
      reason: "unavailable",
    });

    const oversizedFetch = vi.fn<typeof fetch>();
    expect(await verifyTurnstileRequest(makeContext("a".repeat(2049)), null, oversizedFetch)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(await verifyTurnstileRequest(makeContext("中".repeat(700)), null, oversizedFetch)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(oversizedFetch).toHaveBeenCalledTimes(0);
  });
});
