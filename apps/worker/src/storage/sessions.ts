import type { Session } from "@workshop/contracts";
import { hasAcceptedCurrentPolicy } from "@workshop/domain";
import { hashSessionToken } from "./session-hash.js";

export interface AuthenticatedSession extends Session {
  tokenHash: string;
  policyAccepted: boolean;
  inHomeGuild: boolean;
  banned: boolean;
  banReason: string | null;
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

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 24 * 60 * 60 * 1000;

export async function getSessionByToken(
  db: D1Database,
  token: string,
  secret?: string,
): Promise<AuthenticatedSession | null> {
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
  if (now - Date.parse(row.last_seen_at) >= TOUCH_INTERVAL_MS) {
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
  };
}
