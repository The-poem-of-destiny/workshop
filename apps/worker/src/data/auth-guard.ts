import { SUBMISSION_TOKEN_PREFIX } from "@workshop/domain";
import { type AuthenticatedSession, getSessionByToken } from "../storage/sessions.js";
import type { DataEnv } from "./storage-guard.js";

export type PolicySessionGuard =
  { kind: "ok"; session: AuthenticatedSession } | { kind: "unauthorized" } | { kind: "banned" } | { kind: "forbidden" };

export type AuthorWriteSessionGuard = PolicySessionGuard | { kind: "author_guild_required" };

export const POLICY_REQUIRED_MESSAGE = "请先阅读并同意工坊使用政策并完成准入问答";
export const ACCOUNT_BANNED_MESSAGE = "您的账号已被封禁，仅可查看并删除自己已创建的项目或退出登录。";
export const AUTHOR_GUILD_REQUIRED_MESSAGE =
  "需要加入自有 Discord 社区服务器后才能创建或编辑作品；已有旧作仍可查看、撤回审核或删除。";

function extractToken(tokenOrAuth: string | undefined): string {
  if (!tokenOrAuth) return "";
  if (tokenOrAuth.startsWith("Bearer ")) return tokenOrAuth.slice(7);
  // Submission tokens must always arrive via standard Bearer auth so the gateway allowlist applies.
  if (tokenOrAuth.startsWith(SUBMISSION_TOKEN_PREFIX)) return "";
  return tokenOrAuth;
}

export async function requirePolicySession(
  env: DataEnv,
  tokenOrAuth: string | undefined,
  options?: { allowBanned?: boolean; allowRenew?: boolean; allowSubmissionToken?: boolean },
): Promise<PolicySessionGuard> {
  const token = extractToken(tokenOrAuth);
  if (!token) return { kind: "unauthorized" };
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET, {
    allowRenew: options?.allowRenew,
    allowSubmissionToken: options?.allowSubmissionToken ?? true,
  });
  if (!session) return { kind: "unauthorized" };
  if (session.banned) {
    if (!options?.allowBanned) return { kind: "banned" };
    return { kind: "ok", session };
  }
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
