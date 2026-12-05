import type { Context } from "hono";
import type { Env } from "../../env.js";
import { ACCOUNT_BANNED_MESSAGE, jsonError } from "../errors.js";
import { requireSession } from "../session.js";

export const POLICY_REQUIRED_MESSAGE = "请先阅读并同意工坊使用政策并完成准入问答";
export const AUTHOR_GUILD_REQUIRED_MESSAGE =
  "需要加入自有 Discord 社区服务器后才能创建或编辑作品；已有旧作仍可查看、撤回审核或删除。";

export function authorGuildRequired(c: Context<{ Bindings: Env }>) {
  return jsonError(c, "forbidden", AUTHOR_GUILD_REQUIRED_MESSAGE, { reason: "author_guild_required" });
}

export async function sessionOrError(c: Context<{ Bindings: Env }>, options?: { allowBanned?: boolean }) {
  const session = await requireSession(c);
  if (!session) return { response: jsonError(c, "unauthorized", "Login required") };
  if (session.banned) {
    if (!options?.allowBanned) {
      return { response: jsonError(c, "account_banned", ACCOUNT_BANNED_MESSAGE) };
    }
    return { session };
  }
  if (!session.policyAccepted) {
    return { response: jsonError(c, "forbidden", POLICY_REQUIRED_MESSAGE) };
  }
  return { session };
}
