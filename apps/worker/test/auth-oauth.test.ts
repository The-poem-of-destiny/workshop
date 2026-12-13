import { env, SELF } from "cloudflare:test";
import { DEFAULT_COMMUNITY_INVITE_URL } from "@workshop/domain";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { DataEnv } from "../src/data/storage-guard";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const ORIGIN = "https://workshop.test";
const GUILD = "123456789012345678";
const originalSettings = {
  ALLOWED_ORIGINS: bindings.ALLOWED_ORIGINS,
  PUBLIC_ORIGIN: bindings.PUBLIC_ORIGIN,
  DISCORD_CLIENT_ID: bindings.DISCORD_CLIENT_ID,
  DISCORD_CLIENT_SECRET: bindings.DISCORD_CLIENT_SECRET,
  DISCORD_ALLOWED_GUILD_IDS: bindings.DISCORD_ALLOWED_GUILD_IDS,
  DISCORD_AUTHOR_GUILD_ID: bindings.DISCORD_AUTHOR_GUILD_ID,
  DISCORD_GUILD_ROLE_IDS: bindings.DISCORD_GUILD_ROLE_IDS,
  DISCORD_FEATURED_CREATOR_ROLE: bindings.DISCORD_FEATURED_CREATOR_ROLE,
};

function request(path: string, init?: RequestInit): Promise<Response> {
  return SELF.fetch(new URL(path, ORIGIN).toString(), init);
}

async function s256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function mockDiscord(guilds: string[] = [GUILD], rolesByGuild: Record<string, string[]> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith("https://discord.com/api/")) throw new Error(`unexpected fetch ${url}`);
      if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "access-token" });
      if (url.endsWith("/users/@me")) {
        return Response.json({ id: "discord-user", username: "tester", global_name: "Tester", avatar: null });
      }
      if (url.endsWith("/users/@me/guilds")) return Response.json(guilds.map((id) => ({ id })));
      const member = /\/users\/@me\/guilds\/(\d+)\/member$/.exec(url);
      if (member) return Response.json({ roles: rolesByGuild[member[1] ?? ""] ?? [] });
      throw new Error(`unexpected fetch ${url}`);
    }),
  );
}

let bindingCookie = "";

async function createFlow(body: unknown) {
  const response = await request("/api/v1/auth/flows", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
  });
  const raw = response.headers.get("set-cookie") ?? "";
  const match = /cw_oauth_binding=([^;]+)/.exec(raw);
  bindingCookie = match ? `cw_oauth_binding=${match[1]}` : "";
  return response;
}

function withBinding(headers: Record<string, string> = {}): Record<string, string> {
  return bindingCookie ? { ...headers, cookie: bindingCookie } : headers;
}

async function callback(state: string) {
  return request(`/api/v1/auth/callback?state=${encodeURIComponent(state)}&code=code`, {
    headers: withBinding(),
  });
}

beforeAll(async () => {
  await applySchema(bindings.DB);
  Object.assign(bindings, {
    ALLOWED_ORIGINS: ORIGIN,
    PUBLIC_ORIGIN: ORIGIN,
    DISCORD_CLIENT_ID: "client-id",
    DISCORD_CLIENT_SECRET: "client-secret",
    DISCORD_ALLOWED_GUILD_IDS: GUILD,
    DISCORD_AUTHOR_GUILD_ID: GUILD,
    DISCORD_GUILD_ROLE_IDS: "",
    DISCORD_FEATURED_CREATOR_ROLE: "",
  });
});

beforeEach(async () => {
  await bindings.DB.exec("DELETE FROM oauth_flows; DELETE FROM sessions; DELETE FROM users;");
  mockDiscord();
});

afterEach(() => {
  vi.unstubAllGlobals();
  bindings.DISCORD_ALLOWED_GUILD_IDS = GUILD;
  bindings.DISCORD_AUTHOR_GUILD_ID = GUILD;
  bindings.DISCORD_GUILD_ROLE_IDS = "";
  bindings.DISCORD_FEATURED_CREATOR_ROLE = "";
});

afterAll(() => {
  Object.assign(bindings, originalSettings);
});

describe("OAuth flows", () => {
  it("completes an embed login with an iframe verifier", async () => {
    const verifier = "a".repeat(64);
    const created = await createFlow({ mode: "embed", codeChallenge: await s256(verifier) });
    expect(created.status).toBe(201);
    const flow = (await created.json()) as { id: string; state: string; url: string; mode: string };
    expect(flow.mode).toBe("embed");
    expect(flow.url).toContain("discord.com/oauth2/authorize");

    const done = await callback(flow.state);
    expect(done.status).toBe(200);
    const html = await done.text();
    const code = /"code":"([^"]+)"/.exec(html)?.[1];
    expect(code).toBeTruthy();
    const stored = await bindings.DB.prepare("SELECT detail FROM oauth_flows WHERE id = ?")
      .bind(flow.id)
      .first<{ detail: string }>();
    const evidence = JSON.parse(stored!.detail) as Record<string, unknown>;
    expect(evidence).toEqual({
      schemaVersion: 1,
      guildId: GUILD,
      eligibility: "member",
      verifiedAt: expect.any(String),
    });
    expect(Number.isFinite(Date.parse(String(evidence.verifiedAt)))).toBe(true);
    expect(stored!.detail).not.toContain("access-token");
    expect(stored!.detail).not.toContain(verifier);

    const status = await request(`/api/v1/auth/flows/${flow.id}`, { headers: withBinding() });
    await expect(status.json()).resolves.toMatchObject({ status: "authorized" });

    const redeemed = await request(`/api/v1/auth/flows/${flow.id}/redeem`, {
      method: "POST",
      headers: withBinding({ "content-type": "application/json" }),
      body: JSON.stringify({ code, verifier }),
    });
    expect(redeemed.status).toBe(200);
    const session = (await redeemed.json()) as { token: string; user: { id: string } };
    expect(session.user.id).toBe("discord-user");
    const me = await request("/api/v1/me", {
      headers: { authorization: `Bearer ${session.token}` },
    });
    expect(me.status).toBe(200);

    const replay = await request(`/api/v1/auth/flows/${flow.id}/redeem`, {
      method: "POST",
      headers: withBinding({ "content-type": "application/json" }),
      body: JSON.stringify({ code, verifier }),
    });
    expect(replay.status).toBe(409);
  });

  it("completes a device flow and rejects wrong device secrets", async () => {
    const created = await createFlow({ mode: "device" });
    const flow = (await created.json()) as { id: string; state: string; deviceCode: string };
    expect(flow.deviceCode).toEqual(expect.any(String));
    expect((await callback(flow.state)).status).toBe(200);
    const wrongStatus = await request(`/api/v1/auth/flows/${flow.id}?deviceCode=wrong-wrong-wrong-wrong`, {
      headers: withBinding(),
    });
    expect(wrongStatus.status).toBe(404);
    const authorized = await request(`/api/v1/auth/flows/${flow.id}?deviceCode=${flow.deviceCode}`, {
      headers: withBinding(),
    });
    expect(authorized.status).toBe(200);
    await expect(authorized.json()).resolves.toMatchObject({ status: "authorized" });

    const wrong = await request(`/api/v1/auth/flows/${flow.id}/redeem`, {
      method: "POST",
      headers: withBinding({ "content-type": "application/json" }),
      body: JSON.stringify({ deviceCode: "wrong-wrong-wrong-wrong" }),
    });
    expect(wrong.status).toBe(403);

    const redeemed = await request(`/api/v1/auth/flows/${flow.id}/redeem`, {
      method: "POST",
      headers: withBinding({ "content-type": "application/json" }),
      body: JSON.stringify({ deviceCode: flow.deviceCode }),
    });
    expect(redeemed.status).toBe(200);
    await expect(redeemed.json()).resolves.toMatchObject({ user: { id: "discord-user" } });
  });

  it("rejects a device flow callback and redemption from another browser", async () => {
    const created = await createFlow({ mode: "device" });
    const flow = (await created.json()) as { id: string; state: string; deviceCode: string };
    const withoutCookie = await request(
      `/api/v1/auth/callback?state=${encodeURIComponent(flow.state)}&code=code`,
      undefined,
    );
    expect(withoutCookie.status).toBe(400);
    const status = await request(`/api/v1/auth/flows/${flow.id}?deviceCode=${flow.deviceCode}`, undefined);
    expect(status.status).toBe(404);
    const redeemed = await request(`/api/v1/auth/flows/${flow.id}/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceCode: flow.deviceCode }),
    });
    expect(redeemed.status).toBe(403);
  });

  it("expires pending device flows only after validating their reader", async () => {
    const created = await createFlow({ mode: "device" });
    const flow = (await created.json()) as { id: string; deviceCode: string };
    await bindings.DB.prepare("UPDATE oauth_flows SET expires_at = ? WHERE id = ?")
      .bind("2000-01-01T00:00:00.000Z", flow.id)
      .run();
    const denied = await request(`/api/v1/auth/flows/${flow.id}?deviceCode=wrong-wrong-wrong-wrong`, {
      headers: withBinding(),
    });
    expect(denied.status).toBe(404);
    await expect(
      bindings.DB.prepare("SELECT status FROM oauth_flows WHERE id = ?").bind(flow.id).first(),
    ).resolves.toMatchObject({ status: "pending" });
    const expired = await request(`/api/v1/auth/flows/${flow.id}?deviceCode=${flow.deviceCode}`, {
      headers: withBinding(),
    });
    expect(expired.status).toBe(200);
    await expect(expired.json()).resolves.toEqual({ status: "expired", expiresAt: "2000-01-01T00:00:00.000Z" });
    await expect(
      bindings.DB.prepare("SELECT status FROM oauth_flows WHERE id = ?").bind(flow.id).first(),
    ).resolves.toMatchObject({ status: "expired" });
  });

  it("creates a browser session and rejects callback replay", async () => {
    const created = await createFlow({ mode: "browser" });
    const flow = (await created.json()) as { state: string };
    const done = await callback(flow.state);
    expect(done.status).toBe(200);
    const html = await done.text();
    const token = /"token":"([^"]+)"/.exec(html)?.[1];
    expect(token).toBeTruthy();
    expect(html).toContain(`"targetOrigin":"${ORIGIN}"`);
    expect(
      (
        await request("/api/v1/me", {
          headers: { authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(200);
    expect((await callback(flow.state)).status).toBe(400);
  });

  it("rejects a Discord account outside the allowed guild", async () => {
    mockDiscord(["323456789012345678"]);
    const created = await createFlow({ mode: "device" });
    const flow = (await created.json()) as { id: string; state: string; deviceCode: string };
    const done = await callback(flow.state);
    expect(done.status).toBe(400);
    const status = await request(`/api/v1/auth/flows/${flow.id}?deviceCode=${flow.deviceCode}`, {
      headers: withBinding(),
    });
    await expect(status.json()).resolves.toMatchObject({
      status: "pending",
      error: "你的账号不在允许的 Discord 服务器中",
    });

    const browserCreated = await createFlow({ mode: "browser" });
    const browserFlow = (await browserCreated.json()) as { state: string };
    const browserDone = await callback(browserFlow.state);
    expect(browserDone.status).toBe(400);
    const browserHtml = await browserDone.text();
    expect(browserHtml).toContain(DEFAULT_COMMUNITY_INVITE_URL);
    expect(browserHtml).toContain('"type":"oauth-error"');
    expect((await callback(browserFlow.state)).status).toBe(400);
  });

  it("requires a configured role in the matching guild", async () => {
    const role = "423456789012345678";
    bindings.DISCORD_GUILD_ROLE_IDS = `${GUILD}:${role}`;
    mockDiscord([GUILD], { [GUILD]: [] });

    const deniedCreated = await createFlow({ mode: "device" });
    const deniedFlow = (await deniedCreated.json()) as { id: string; state: string; deviceCode: string; url: string };
    expect(deniedFlow.url).toContain("guilds.members.read");
    expect((await callback(deniedFlow.state)).status).toBe(400);
    const deniedStatus = await request(`/api/v1/auth/flows/${deniedFlow.id}?deviceCode=${deniedFlow.deviceCode}`, {
      headers: withBinding(),
    });
    await expect(deniedStatus.json()).resolves.toMatchObject({
      status: "pending",
      error: "你的账号缺少允许的 Discord 身份组",
    });

    mockDiscord([GUILD], { [GUILD]: [role] });
    const allowedCreated = await createFlow({ mode: "device" });
    const allowedFlow = (await allowedCreated.json()) as { state: string };
    expect((await callback(allowedFlow.state)).status).toBe(200);
  });

  it("checks every allowed guild that belongs to the user", async () => {
    const otherGuild = "323456789012345678";
    const role = "423456789012345678";
    bindings.DISCORD_ALLOWED_GUILD_IDS = `${GUILD},${otherGuild}`;
    bindings.DISCORD_GUILD_ROLE_IDS = `${GUILD}:${role};${otherGuild}:${role}`;
    mockDiscord([GUILD, otherGuild], { [GUILD]: [], [otherGuild]: [role] });

    const created = await createFlow({ mode: "device" });
    const flow = (await created.json()) as { state: string };
    expect((await callback(flow.state)).status).toBe(200);
  });

  it("keeps guild-only admission for guilds without a role rule", async () => {
    bindings.DISCORD_GUILD_ROLE_IDS = `323456789012345678:423456789012345678`;
    mockDiscord([GUILD], { [GUILD]: [] });

    const created = await createFlow({ mode: "device" });
    const flow = (await created.json()) as { state: string };
    expect((await callback(flow.state)).status).toBe(200);
  });

  it("only allows configured origins for auth and CORS preflight", async () => {
    const disallowed = await request("/api/v1/auth/flows", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ mode: "browser" }),
    });
    expect(disallowed.status).toBe(403);

    const preflight = await request("/api/v1/projects/public-project/acquisitions", {
      method: "OPTIONS",
      headers: {
        origin: ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers":
          "authorization,idempotency-key,x-client-version,x-client-channel,x-client-build-token",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const allowedHeaders = preflight.headers.get("access-control-allow-headers")?.split(",") ?? [];
    for (const name of [
      "authorization",
      "idempotency-key",
      "x-client-version",
      "x-client-channel",
      "x-client-build-token",
    ]) {
      expect(allowedHeaders).toContain(name);
    }

    const denied = await request("/api/v1/projects", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example" },
    });
    expect(denied.status).toBe(403);
  });

  it("supports cross-site popup launch/bind handshake, multi-cookie hardening, and no-opener callback safety", async () => {
    const verifier = "v".repeat(64);
    const created = await request("/api/v1/auth/flows", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ mode: "embed", codeChallenge: await s256(verifier) }),
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(created.headers.get("access-control-expose-headers") ?? "").not.toContain("x-oauth-binding");
    const binding = created.headers.get("x-oauth-binding");
    expect(binding).toBeTruthy();
    const setCookies = created.headers.get("set-cookie") ?? "";
    expect(setCookies).toContain("__Host-cw_oauth_binding=");
    expect(setCookies).toContain("cw_oauth_binding_p=");
    const flow = (await created.json()) as { id: string; state: string; url: string };

    // Launch page serves strict CSP + no-store + no-referrer + opener handshake script
    const launch = await request(`/api/v1/auth/flows/${encodeURIComponent(flow.id)}/launch`);
    expect(launch.status).toBe(200);
    expect(launch.headers.get("cache-control")).toBe("no-store");
    expect(launch.headers.get("referrer-policy")).toBe("no-referrer");
    expect(launch.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(launch.headers.get("content-security-policy")).toContain("connect-src 'self'");
    const launchHtml = await launch.text();
    expect(launchHtml).toContain("cw:oauth-launch-ready");
    expect(launchHtml).toContain("cw:oauth-launch-bind");
    expect(launchHtml).toContain("confirm-btn");
    expect(launchHtml).toContain("未检测到原创意工坊页面，请返回创意工坊重新发起登录。");

    // Bind rejects disallowed origin and wrong binding secret
    const badOriginBind = await request(`/api/v1/auth/flows/${flow.id}/bind`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ binding }),
    });
    expect(badOriginBind.status).toBe(403);

    const wrongSecretBind = await request(`/api/v1/auth/flows/${flow.id}/bind`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ binding: "wrong-binding-token" }),
    });
    expect(wrongSecretBind.status).toBe(403);

    // Valid bind sets first-party cookies on popup and reconstructs the exact authorize URL & state
    const bound = await request(`/api/v1/auth/flows/${flow.id}/bind`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ binding }),
    });
    expect(bound.status).toBe(200);
    expect(bound.headers.get("set-cookie") ?? "").toContain(`__Host-cw_oauth_binding=${binding}`);
    const boundBody = (await bound.json()) as { url: string };
    expect(boundBody.url).toBe(flow.url);

    // Multi-cookie lookup resists path-ordered tossed stale cookies ahead of __Host- cookie
    const tossedCookies = `cw_oauth_binding=stale-tossed-1; cw_oauth_binding=stale-tossed-2; __Host-cw_oauth_binding=${binding}`;
    const done = await request(`/api/v1/auth/callback?state=${encodeURIComponent(flow.state)}&code=code`, {
      headers: { cookie: tossedCookies },
    });
    expect(done.status).toBe(200);
    const cbHtml = await done.text();
    expect(cbHtml).toContain(`"targetOrigin":"${ORIGIN}"`);
    expect(cbHtml).not.toContain('|| "*"');
    const redeemCode = /"code":"([^"]+)"/.exec(cbHtml)?.[1];
    expect(redeemCode).toBeTruthy();

    const status = await request(`/api/v1/auth/flows/${flow.id}`, { headers: { cookie: tossedCookies } });
    expect(status.status).toBe(200);
    const redeemed = await request(`/api/v1/auth/flows/${flow.id}/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: tossedCookies },
      body: JSON.stringify({ code: redeemCode, verifier }),
    });
    expect(redeemed.status).toBe(200);

    // Redeemed flow can no longer be bound
    const rebind = await request(`/api/v1/auth/flows/${flow.id}/bind`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ binding }),
    });
    expect(rebind.status).toBe(409);

    // Browser mode callback checks window.opener before claiming login result was sent
    const browserCreated = await createFlow({ mode: "browser" });
    const browserFlow = (await browserCreated.json()) as { state: string };
    const browserDone = await callback(browserFlow.state);
    const browserHtml = await browserDone.text();
    expect(browserHtml).toContain("const requiresOpener = true;");
    expect(browserHtml).toContain("未检测到原创意工坊页面，请返回创意工坊重新发起登录。");

    // Device flow polling and redemption work via x-oauth-binding header even without third-party iframe cookies
    const deviceCreated = await request("/api/v1/auth/flows", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ mode: "device" }),
    });
    expect(deviceCreated.status).toBe(201);
    const deviceBinding = deviceCreated.headers.get("x-oauth-binding") ?? "";
    expect(deviceBinding).toBeTruthy();
    const deviceFlow = (await deviceCreated.json()) as { id: string; state: string; deviceCode: string };
    const deviceBind = await request(`/api/v1/auth/flows/${deviceFlow.id}/bind`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ binding: deviceBinding }),
    });
    expect(deviceBind.status).toBe(200);
    const deviceCb = await request(`/api/v1/auth/callback?state=${encodeURIComponent(deviceFlow.state)}&code=code`, {
      headers: { cookie: `__Host-cw_oauth_binding=${deviceBinding}` },
    });
    expect(deviceCb.status).toBe(200);
    const deviceStatus = await request(
      `/api/v1/auth/flows/${deviceFlow.id}?deviceCode=${encodeURIComponent(deviceFlow.deviceCode)}`,
      { headers: { "x-oauth-binding": deviceBinding } },
    );
    expect(deviceStatus.status).toBe(200);
    expect(((await deviceStatus.json()) as { status: string }).status).toBe("authorized");
    const deviceRedeem = await request(`/api/v1/auth/flows/${deviceFlow.id}/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-oauth-binding": deviceBinding },
      body: JSON.stringify({ deviceCode: deviceFlow.deviceCode }),
    });
    expect(deviceRedeem.status).toBe(200);
    expect(((await deviceRedeem.json()) as { token?: string }).token).toBeTruthy();

    // Direct host-opened embed PKCE flow works with explicit hostOrigin without top-level binding cookie on callback
    const hostVerifier = "h".repeat(64);
    const hostOrigin = "http://127.0.0.1:8000";
    const hostCreated = await request("/api/v1/auth/flows", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ mode: "embed", codeChallenge: await s256(hostVerifier), hostOrigin }),
    });
    expect(hostCreated.status).toBe(201);
    const hostBinding = hostCreated.headers.get("x-oauth-binding") ?? "";
    const hostFlow = (await hostCreated.json()) as { id: string; state: string };
    const hostCb = await request(`/api/v1/auth/callback?state=${encodeURIComponent(hostFlow.state)}&code=code`);
    expect(hostCb.status).toBe(200);
    const hostCbHtml = await hostCb.text();
    expect(hostCbHtml).toContain(`"targetOrigin":"${hostOrigin}"`);
    expect(hostCbHtml).toContain("const requiresOpener = true;");
    const hostCode = /"code":"([^"]+)"/.exec(hostCbHtml)?.[1] ?? "";
    expect(hostCode).toBeTruthy();

    const hostRedeemNoBinding = await request(`/api/v1/auth/flows/${hostFlow.id}/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: hostCode, verifier: hostVerifier }),
    });
    expect(hostRedeemNoBinding.status).toBe(403);

    const hostRedeem = await request(`/api/v1/auth/flows/${hostFlow.id}/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-oauth-binding": hostBinding },
      body: JSON.stringify({ code: hostCode, verifier: hostVerifier }),
    });
    expect(hostRedeem.status).toBe(200);
    expect(((await hostRedeem.json()) as { token?: string }).token).toBeTruthy();
  });

  it("syncs DISCORD_FEATURED_CREATOR_ROLE on login and fails open on transient Discord errors", async () => {
    const FEATURED_ROLE = "999999999999999999";
    bindings.DISCORD_FEATURED_CREATOR_ROLE = `${GUILD}:${FEATURED_ROLE}`;
    mockDiscord([GUILD], { [GUILD]: [FEATURED_ROLE] });

    const created = await createFlow({ mode: "browser" });
    expect(created.status).toBe(201);
    const flow = (await created.json()) as { state: string; url: string };
    expect(new URL(flow.url).searchParams.get("scope")).toContain("guilds.members.read");
    expect((await callback(flow.state)).status).toBe(200);
    const synced = await bindings.DB.prepare("SELECT is_featured_creator FROM users WHERE id = 'discord-user'").first<{
      is_featured_creator: number;
    }>();
    expect(synced?.is_featured_creator).toBe(1);

    // Transient 500 on member endpoint does NOT block login and preserves existing DB value (1)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "access-token" });
        if (url.endsWith("/users/@me"))
          return Response.json({ id: "discord-user", username: "tester", global_name: "Tester", avatar: null });
        if (url.endsWith("/users/@me/guilds")) return Response.json([{ id: GUILD }]);
        if (url.endsWith(`/users/@me/guilds/${GUILD}/member`)) return new Response("rate limited", { status: 429 });
        throw new Error(`unexpected fetch ${url}`);
      }),
    );
    const created2 = await createFlow({ mode: "browser" });
    const flow2 = (await created2.json()) as { state: string };
    expect((await callback(flow2.state)).status).toBe(200);
    const preserved = await bindings.DB.prepare(
      "SELECT is_featured_creator FROM users WHERE id = 'discord-user'",
    ).first<{ is_featured_creator: number }>();
    expect(preserved?.is_featured_creator).toBe(1);

    // Missing role sets is_featured_creator back to 0
    mockDiscord([GUILD], { [GUILD]: [] });
    const created3 = await createFlow({ mode: "browser" });
    const flow3 = (await created3.json()) as { state: string };
    expect((await callback(flow3.state)).status).toBe(200);
    const cleared = await bindings.DB.prepare("SELECT is_featured_creator FROM users WHERE id = 'discord-user'").first<{
      is_featured_creator: number;
    }>();
    expect(cleared?.is_featured_creator).toBe(0);
  });

  it("sets in_home_guild = 1 iff the user belongs to DISCORD_AUTHOR_GUILD_ID", async () => {
    const homeGuild = "1417861565679669272";
    const otherGuild = "1134557553011998840";
    bindings.DISCORD_ALLOWED_GUILD_IDS = `${homeGuild},${otherGuild}`;
    bindings.DISCORD_AUTHOR_GUILD_ID = homeGuild;

    mockDiscord([otherGuild]);
    const otherCreated = await createFlow({ mode: "browser" });
    const otherFlow = (await otherCreated.json()) as { state: string };
    expect((await callback(otherFlow.state)).status).toBe(200);
    const outside = await bindings.DB.prepare("SELECT in_home_guild FROM users WHERE id = 'discord-user'").first<{
      in_home_guild: number;
    }>();
    expect(outside?.in_home_guild).toBe(0);

    mockDiscord([homeGuild, otherGuild]);
    const homeCreated = await createFlow({ mode: "browser" });
    const homeFlow = (await homeCreated.json()) as { state: string };
    expect((await callback(homeFlow.state)).status).toBe(200);
    const inside = await bindings.DB.prepare("SELECT in_home_guild FROM users WHERE id = 'discord-user'").first<{
      in_home_guild: number;
    }>();
    expect(inside?.in_home_guild).toBe(1);
  });
});
