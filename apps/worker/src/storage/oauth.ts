import type { AuthFlowMode, Session } from "@workshop/contracts";
import { hasAcceptedCurrentPolicy } from "@workshop/domain";
import { z } from "zod";
import { sha256Hex } from "./identity.js";
import { hashSessionToken } from "./session-hash.js";

export interface AuthFlowRow {
  id: string;
  state_hash: string;
  code_verifier: string | null;
  code_challenge: string | null;
  redeem_hash: string | null;
  origin: string;
  mode: AuthFlowMode;
  status: "pending" | "authorized" | "redeemed" | "expired";
  user_id: string | null;
  detail: string | null;
  error: string | null;
  expires_at: string;
  consumed_at: string | null;
  authorized_at: string | null;
  browser_binding_hash: string | null;
}

export interface NewOAuthFlow {
  id: string;
  state: string;
  verifier: string;
  codeChallenge: string | null;
  redeemHash: string | null;
  origin: string;
  mode: AuthFlowMode;
  expiresAt: string;
  browserBindingHash: string;
}

const oauthAuthorizationDetailSchema = z
  .object({
    schemaVersion: z.literal(1),
    guildId: z.string().min(1),
    eligibility: z.literal("member"),
    verifiedAt: z.string().datetime(),
  })
  .strict();

export async function insertOAuthFlow(db: D1Database, flow: NewOAuthFlow): Promise<void> {
  await db
    .prepare(`
    INSERT INTO oauth_flows
      (id, state_hash, code_verifier, code_challenge, redeem_hash, origin, mode, expires_at, browser_binding_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
    .bind(
      flow.id,
      await sha256Hex(flow.state),
      flow.verifier,
      flow.codeChallenge,
      flow.redeemHash,
      flow.origin,
      flow.mode,
      flow.expiresAt,
      flow.browserBindingHash,
    )
    .run();
}

export async function getFlowByState(db: D1Database, state: string): Promise<AuthFlowRow | null> {
  return db
    .prepare("SELECT * FROM oauth_flows WHERE state_hash = ?")
    .bind(await sha256Hex(state))
    .first<AuthFlowRow>();
}

export async function deriveOAuthState(id: string, verifier: string, binding: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`cw-oauth-state-v1:${id}:${verifier}:${binding}`),
  );
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function getFlowById(db: D1Database, id: string): Promise<AuthFlowRow | null> {
  return db.prepare("SELECT * FROM oauth_flows WHERE id = ?").bind(id).first<AuthFlowRow>();
}

export async function markFlowAuthorized(
  db: D1Database,
  flowId: string,
  userId: string,
  guildId: string,
  redeemCode: string | null,
): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await db
    .prepare(`
    UPDATE oauth_flows
    SET status = 'authorized', user_id = ?, detail = ?, redeem_hash = COALESCE(?, redeem_hash), authorized_at = ?, error = NULL
    WHERE id = ? AND status = 'pending' AND error IS NULL AND expires_at > ? AND consumed_at IS NULL
  `)
    .bind(
      userId,
      JSON.stringify(
        oauthAuthorizationDetailSchema.parse({ schemaVersion: 1, guildId, eligibility: "member", verifiedAt: now }),
      ),
      redeemCode ? await sha256Hex(redeemCode) : null,
      now,
      flowId,
      now,
    )
    .run();
  return result.meta.changes > 0;
}

export async function markFlowError(db: D1Database, flowId: string, error: string): Promise<void> {
  await db.prepare("UPDATE oauth_flows SET error = ? WHERE id = ? AND status = 'pending'").bind(error, flowId).run();
}

export async function markFlowRedeemed(db: D1Database, flowId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await db
    .prepare(`
    UPDATE oauth_flows
    SET status = 'redeemed', consumed_at = ?
    WHERE id = ? AND status = 'authorized' AND consumed_at IS NULL AND expires_at > ?
  `)
    .bind(now, flowId, now)
    .run();
  return result.meta.changes > 0;
}

export async function upsertDiscordUser(
  db: D1Database,
  user: {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
    isFeaturedCreator?: boolean;
    inHomeGuild?: boolean;
  },
): Promise<void> {
  const now = new Date().toISOString();
  const featured = user.isFeaturedCreator === undefined ? null : user.isFeaturedCreator ? 1 : 0;
  const inHomeGuild = user.inHomeGuild === undefined ? null : user.inHomeGuild ? 1 : 0;
  await db
    .prepare(`
    INSERT INTO users (id, username, global_name, avatar, role, is_featured_creator, in_home_guild, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'member', COALESCE(?, 0), COALESCE(?, 0), ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      username = excluded.username,
      global_name = excluded.global_name,
      avatar = excluded.avatar,
      is_featured_creator = CASE WHEN ? IS NULL THEN users.is_featured_creator ELSE ? END,
      in_home_guild = CASE WHEN ? IS NULL THEN users.in_home_guild ELSE ? END,
      updated_at = excluded.updated_at
  `)
    .bind(
      user.id,
      user.username,
      user.global_name ?? null,
      user.avatar ?? null,
      featured,
      inHomeGuild,
      now,
      now,
      featured,
      featured,
      inHomeGuild,
      inHomeGuild,
    )
    .run();
}

export async function createOpaqueSession(
  db: D1Database,
  userId: string,
  sessionSecret?: string,
  ttlMs = 30 * 24 * 60 * 60 * 1000,
): Promise<{ token: string; expiresAt: string; session: Session }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const now = new Date().toISOString();
  await db
    .prepare(`
    INSERT INTO sessions (token_hash, user_id, session_version, created_at, last_seen_at, expires_at)
    VALUES (?, ?, 1, ?, ?, ?)
  `)
    .bind(await hashSessionToken(token, sessionSecret), userId, now, now, expiresAt)
    .run();
  const userRow = await db
    .prepare("SELECT role, policy_accepted_version FROM users WHERE id = ?")
    .bind(userId)
    .first<{ role: Session["role"]; policy_accepted_version: string | null }>();
  if (!userRow) throw new Error("Session user not found");
  return {
    token,
    expiresAt,
    session: {
      userId,
      role: userRow.role,
      sessionVersion: 1,
      expiresAt,
      policyAccepted: hasAcceptedCurrentPolicy(userRow.policy_accepted_version),
    },
  };
}
