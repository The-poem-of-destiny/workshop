import { type AuthenticatedSession, getSessionByToken } from "../storage/sessions.js";
import type { DataEnv } from "./env.js";

export type PolicySessionGuard =
  | { kind: "ok"; session: AuthenticatedSession }
  | { kind: "unauthorized" }
  | { kind: "forbidden" };

export type AuthorWriteSessionGuard = PolicySessionGuard | { kind: "author_guild_required" };

export const POLICY_REQUIRED_MESSAGE = "请先阅读并同意工坊使用政策并完成准入问答";
export const AUTHOR_GUILD_REQUIRED_MESSAGE =
  "需要加入自有 Discord 社区服务器后才能创建或编辑作品；已有旧作仍可查看、撤回审核或删除。";

function extractToken(tokenOrAuth: string | undefined): string {
  return tokenOrAuth?.startsWith("Bearer ") ? tokenOrAuth.slice(7) : (tokenOrAuth ?? "");
}

export async function requirePolicySession(env: DataEnv, tokenOrAuth: string | undefined): Promise<PolicySessionGuard> {
  const token = extractToken(tokenOrAuth);
  if (!token) return { kind: "unauthorized" };
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  if (!session) return { kind: "unauthorized" };
  if (!session.policyAccepted) return { kind: "forbidden" };
  return { kind: "ok", session };
}

export async function requireAuthorWriteSession(
  env: DataEnv,
  tokenOrAuth: string | undefined,
): Promise<AuthorWriteSessionGuard> {
  const auth = await requirePolicySession(env, tokenOrAuth);
  if (auth.kind !== "ok") return auth;
  const authorGuildId = (env.DISCORD_AUTHOR_GUILD_ID ?? "").trim();
  if (authorGuildId && auth.session.role === "member" && !auth.session.inHomeGuild) {
    return { kind: "author_guild_required" };
  }
  return auth;
}
