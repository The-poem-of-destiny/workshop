import type { Session, SubmissionTokenMetadata } from "@workshop/contracts";
import { hasAcceptedCurrentPolicy, SUBMISSION_TOKEN_PREFIX } from "@workshop/domain";

const sessionTokenEncoder = new TextEncoder();

/**
 * Session tokens are random 32-byte values. HMAC with a server secret keeps
 * the stored verifier useless if the D1 dump leaks; plain SHA-256 is retained
 * only for local tests and old rows until a secret is configured.
 */
export async function hashSessionToken(token: string, secret?: string): Promise<string> {
  if (!secret) {
    const digest = await crypto.subtle.digest("SHA-256", sessionTokenEncoder.encode(token));
    return toHex(digest);
  }
  const key = await crypto.subtle.importKey(
    "raw",
    sessionTokenEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, sessionTokenEncoder.encode(token));
  return toHex(signature);
}

function toHex(value: ArrayBuffer): string {
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface AuthenticatedSession extends Session {
  tokenHash: string;
  policyAccepted: boolean;
  inHomeGuild: boolean;
  banned: boolean;
  banReason: string | null;
  authKind?: "session" | "submission_token";
}

interface SessionRow {
  user_id: string;
  role: Session["role"];
  in_home_guild: number;
  policy_accepted_version: string | null;
  banned_at: string | null;
  ban_reason: string | null;
  session_version: number;
  expires_at: string;
  last_seen_at: string;
  revoked_at: string | null;
}

interface SubmissionTokenAuthRow {
  user_id: string;
  role: Session["role"];
  in_home_guild: number;
  policy_accepted_version: string | null;
  banned_at: string | null;
  ban_reason: string | null;
  expires_at: string;
  last_used_at: string | null;
}

interface SubmissionTokenRow {
  token_prefix: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SUBMISSION_TOKEN_TOUCH_INTERVAL_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

async function getSubmissionTokenPrincipal(
  db: D1Database,
  token: string,
  secret?: string,
  options?: { allowRenew?: boolean },
): Promise<AuthenticatedSession | null> {
  const tokenHash = await hashSessionToken(token, secret);
  const row = await db
    .prepare(`
    SELECT t.user_id, u.role, u.in_home_guild, u.policy_accepted_version, u.banned_at, u.ban_reason,
           t.expires_at, t.last_used_at
    FROM author_submission_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ?
  `)
    .bind(tokenHash)
    .first<SubmissionTokenAuthRow>();

  if (!row) return null;
  const now = Date.now();
  const expiresMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= now) return null;

  const lastUsedMs = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (
    options?.allowRenew !== false &&
    (!row.last_used_at || !Number.isFinite(lastUsedMs) || now - lastUsedMs >= SUBMISSION_TOKEN_TOUCH_INTERVAL_MS)
  ) {
    const nowIso = new Date(now).toISOString();
    const touched = await db
      .prepare(`UPDATE author_submission_tokens SET last_used_at = ? WHERE token_hash = ? AND expires_at > ?`)
      .bind(nowIso, tokenHash, nowIso)
      .run();
    if (!touched.meta.changes) return null;
  }

  // Always clamp submission tokens to non-privileged `member` so owner/reviewer
  // tokens can never access or mutate other authors' projects, while preserving
  // staff eligibility to submit their own projects even if in_home_guild is 0.
  return {
    tokenHash,
    userId: row.user_id,
    role: "member",
    sessionVersion: 1,
    expiresAt: row.expires_at,
    policyAccepted: hasAcceptedCurrentPolicy(row.policy_accepted_version),
    inHomeGuild: Boolean(row.in_home_guild) || row.role !== "member",
    banned: Boolean(row.banned_at),
    banReason: row.ban_reason ?? null,
    authKind: "submission_token",
  };
}

export async function getSessionByToken(
  db: D1Database,
  token: string,
  secret?: string,
  options?: { allowRenew?: boolean; allowSubmissionToken?: boolean },
): Promise<AuthenticatedSession | null> {
  if (token.startsWith(SUBMISSION_TOKEN_PREFIX)) {
    if (!options?.allowSubmissionToken) return null;
    return getSubmissionTokenPrincipal(db, token, secret, options);
  }
  const tokenHash = await hashSessionToken(token, secret);
  const row = await db
    .prepare(`
    SELECT s.user_id, u.role, u.in_home_guild, u.policy_accepted_version, u.banned_at, u.ban_reason,
           s.session_version, s.expires_at, s.last_seen_at, s.revoked_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `)
    .bind(tokenHash)
    .first<SessionRow>();

  if (!row || row.revoked_at) return null;
  const now = Date.now();
  if (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= now) return null;

  let expiresAt = row.expires_at;
  if (options?.allowRenew !== false && now - Date.parse(row.last_seen_at) >= TOUCH_INTERVAL_MS) {
    expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
    const touched = await db
      .prepare(`UPDATE sessions SET last_seen_at = ?, expires_at = ?
        WHERE token_hash = ? AND session_version = ? AND revoked_at IS NULL AND expires_at > ?`)
      .bind(new Date(now).toISOString(), expiresAt, tokenHash, row.session_version, new Date(now).toISOString())
      .run();
    if (!touched.meta.changes) return null;
  }
  return {
    tokenHash,
    userId: row.user_id,
    role: row.role,
    sessionVersion: row.session_version,
    expiresAt,
    policyAccepted: hasAcceptedCurrentPolicy(row.policy_accepted_version),
    inHomeGuild: Boolean(row.in_home_guild),
    banned: Boolean(row.banned_at),
    banReason: row.ban_reason ?? null,
    authKind: "session",
  };
}

function mapSubmissionTokenRow(row: SubmissionTokenRow): SubmissionTokenMetadata {
  const expiresMs = Date.parse(row.expires_at);
  return {
    tokenPrefix: row.token_prefix,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    expired: !Number.isFinite(expiresMs) || expiresMs <= Date.now(),
  };
}

export async function getSubmissionTokenStatus(
  db: D1Database,
  userId: string,
): Promise<SubmissionTokenMetadata | null> {
  const row = await db
    .prepare(
      `SELECT token_prefix, expires_at, created_at, updated_at, last_used_at
       FROM author_submission_tokens
       WHERE user_id = ?`,
    )
    .bind(userId)
    .first<SubmissionTokenRow>();
  return row ? mapSubmissionTokenRow(row) : null;
}

export async function rotateSubmissionToken(
  db: D1Database,
  userId: string,
  expiresInDays: number,
  secret?: string,
): Promise<{ token: string; status: SubmissionTokenMetadata }> {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const rawSuffix = toBase64Url(randomBytes);
  const token = `${SUBMISSION_TOKEN_PREFIX}${rawSuffix}`;
  const tokenPrefix = `${SUBMISSION_TOKEN_PREFIX}${rawSuffix.slice(0, 6)}…`;
  const tokenHash = await hashSessionToken(token, secret);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = new Date(now + expiresInDays * DAY_MS).toISOString();

  const row = await db
    .prepare(
      `INSERT INTO author_submission_tokens (user_id, token_hash, token_prefix, expires_at, created_at, updated_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(user_id) DO UPDATE SET
         token_hash = excluded.token_hash,
         token_prefix = excluded.token_prefix,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at,
         last_used_at = NULL
       RETURNING token_prefix, expires_at, created_at, updated_at, last_used_at`,
    )
    .bind(userId, tokenHash, tokenPrefix, expiresAt, nowIso, nowIso)
    .first<SubmissionTokenRow>();
  if (!row) throw new Error("Failed to persist submission token");
  return { token, status: mapSubmissionTokenRow(row) };
}

export async function revokeSubmissionToken(db: D1Database, userId: string): Promise<void> {
  await db.prepare(`DELETE FROM author_submission_tokens WHERE user_id = ?`).bind(userId).run();
}

export const TURNSTILE_PASS_TTL_MS = 30 * 60 * 1000;
export const TURNSTILE_PASS_MAX_USES = 30;

export async function consumeTurnstilePass(db: D1Database, token: string, secret?: string): Promise<boolean> {
  const tokenHash = await hashSessionToken(token, secret);
  const nowIso = new Date().toISOString();
  const result = await db
    .prepare(`
      UPDATE sessions
      SET turnstile_pass_remaining = turnstile_pass_remaining - 1
      WHERE token_hash = ?
        AND revoked_at IS NULL
        AND expires_at > ?
        AND turnstile_pass_remaining > 0
        AND turnstile_pass_expires_at IS NOT NULL
        AND turnstile_pass_expires_at > ?
    `)
    .bind(tokenHash, nowIso, nowIso)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function grantTurnstilePass(
  db: D1Database,
  token: string,
  secret?: string,
  ttlMs: number = TURNSTILE_PASS_TTL_MS,
  remainingAfterCurrent: number = TURNSTILE_PASS_MAX_USES - 1,
): Promise<void> {
  const tokenHash = await hashSessionToken(token, secret);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const passExpiresAt = new Date(now + ttlMs).toISOString();
  await db
    .prepare(`
      UPDATE sessions
      SET turnstile_pass_expires_at = ?, turnstile_pass_remaining = ?
      WHERE token_hash = ?
        AND revoked_at IS NULL
        AND expires_at > ?
    `)
    .bind(passExpiresAt, Math.max(0, remainingAfterCurrent), tokenHash, nowIso)
    .run();
}
