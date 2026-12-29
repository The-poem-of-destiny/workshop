import type {
  ExperienceNote,
  ExperienceNoteInput,
  NotificationKind,
  NotificationsReadRequest,
  PolicyAcceptanceInput,
} from "@workshop/contracts";
import { listMyEditorialRecommendations } from "../storage/admin-recommendations.js";
import { listAuthorProjects, listAuthorSubmissions } from "../storage/authoring.js";
import * as experienceNotes from "../storage/experience-notes.js";
import { acceptUserPolicy, getMe, revokeSessionByToken, sha256Hex } from "../storage/identity.js";
import * as interactions from "../storage/interactions.js";
import * as notifications from "../storage/notifications.js";
import type { NewOAuthFlow } from "../storage/oauth.js";
import * as oauth from "../storage/oauth.js";
import {
  consumeTurnstilePass,
  getSessionByToken,
  getSubmissionTokenStatus,
  grantTurnstilePass,
  revokeSubmissionToken,
  rotateSubmissionToken,
} from "../storage/sessions.js";
import type { DataEnv } from "./storage-guard";

export async function identityCreateFlow(env: DataEnv, flow: NewOAuthFlow) {
  await oauth.insertOAuthFlow(env.DB, flow);
}

export async function identityFlowStatus(env: DataEnv, id: string, bindings: string[], deviceSecret: string) {
  const flow = await oauth.getFlowById(env.DB, id);
  if (!flow) return null;
  const hashes = await Promise.all(bindings.map(sha256Hex));
  if (flow.mode !== "browser" && (!flow.browser_binding_hash || !hashes.includes(flow.browser_binding_hash)))
    return null;
  if (
    flow.mode === "device" &&
    (!deviceSecret || !flow.redeem_hash || (await sha256Hex(deviceSecret)) !== flow.redeem_hash)
  )
    return null;
  const expired =
    (flow.status === "pending" || flow.status === "authorized") && Date.parse(flow.expires_at) <= Date.now();
  if (expired)
    await env.DB.prepare(
      "UPDATE oauth_flows SET status = 'expired' WHERE id = ? AND status IN ('pending', 'authorized')",
    )
      .bind(flow.id)
      .run();
  return {
    status: expired ? ("expired" as const) : flow.status,
    expiresAt: flow.expires_at,
    ...(flow.error ? { error: flow.error } : {}),
  };
}

export async function identityFlowByState(env: DataEnv, state: string) {
  return oauth.getFlowByState(env.DB, state);
}

export async function identityFlowForLaunch(env: DataEnv, id: string, binding: string) {
  const flow = await oauth.getFlowById(env.DB, id);
  if (!flow) return { ok: false as const, error: "not_found" as const };
  if (!flow.browser_binding_hash || (await sha256Hex(binding)) !== flow.browser_binding_hash) {
    return { ok: false as const, error: "binding" as const };
  }
  if (
    flow.status !== "pending" ||
    flow.error !== null ||
    flow.consumed_at !== null ||
    !flow.code_verifier ||
    Date.parse(flow.expires_at) <= Date.now()
  ) {
    return { ok: false as const, error: "not_pending" as const };
  }
  const state = await oauth.deriveOAuthState(flow.id, flow.code_verifier, binding);
  if ((await sha256Hex(state)) !== flow.state_hash) {
    return { ok: false as const, error: "not_pending" as const };
  }
  return {
    ok: true as const,
    flow: {
      id: flow.id,
      state,
      codeVerifier: flow.code_verifier,
      origin: flow.origin,
      mode: flow.mode,
    },
  };
}

export async function identityFlowError(env: DataEnv, id: string, error: string) {
  await oauth.markFlowError(env.DB, id, error);
}

export async function identityAuthorizeFlow(
  env: DataEnv,
  flowId: string,
  user: {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
    isFeaturedCreator?: boolean;
    inHomeGuild?: boolean;
  },
  guildId: string,
  redeemCode: string | null,
) {
  const flow = await oauth.getFlowById(env.DB, flowId);
  if (!flow) return null;
  await oauth.upsertDiscordUser(env.DB, user);
  if (!(await oauth.markFlowAuthorized(env.DB, flow.id, user.id, guildId, redeemCode))) return null;
  if (flow.mode !== "browser") return { token: null };
  const { token } = await oauth.createOpaqueSession(env.DB, user.id, env.SESSION_HASH_SECRET);
  await oauth.markFlowRedeemed(env.DB, flow.id);
  return { token };
}

export async function identityRedeemFlow(
  env: DataEnv,
  flowId: string,
  bindings: string[],
  input: { deviceCode?: string; code?: string; verifier?: string },
) {
  const flow = await oauth.getFlowById(env.DB, flowId);
  if (!flow) return { ok: false as const, error: "not_ready" as const };
  const hashes = await Promise.all(bindings.map(sha256Hex));
  if (flow.mode !== "browser" && (!flow.browser_binding_hash || !hashes.includes(flow.browser_binding_hash)))
    return { ok: false as const, error: "binding" as const };
  if (flow.status !== "authorized" || !flow.user_id) return { ok: false as const, error: "not_ready" as const };
  if (Date.parse(flow.expires_at) <= Date.now()) return { ok: false as const, error: "expired" as const };
  let secretOk = false;
  if (flow.mode === "device") {
    secretOk = Boolean(
      input.deviceCode && flow.redeem_hash && (await sha256Hex(input.deviceCode)) === flow.redeem_hash,
    );
  } else if (flow.mode === "embed" && input.code && input.verifier && flow.redeem_hash && flow.code_challenge) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.verifier));
    let binary = "";
    for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
    const challenge = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    secretOk = (await sha256Hex(input.code)) === flow.redeem_hash && challenge === flow.code_challenge;
  }
  if (!secretOk) return { ok: false as const, error: "secret" as const };
  if (!(await oauth.markFlowRedeemed(env.DB, flow.id))) return { ok: false as const, error: "redeemed" as const };
  const { token, expiresAt } = await oauth.createOpaqueSession(env.DB, flow.user_id, env.SESSION_HASH_SECRET);
  const me = await getMe(env.DB, flow.user_id, env.DISCORD_AUTHOR_GUILD_ID, { includeUnreadNotifications: false });
  if (!me) return { ok: false as const, error: "user_not_found" as const };
  return { ok: true as const, token, expiresAt, user: me.user };
}

export type IdentityMeOperation =
  | { kind: "me" }
  | { kind: "accept_policy"; input: PolicyAcceptanceInput }
  | { kind: "projects" }
  | { kind: "submissions"; projectId: string }
  | { kind: "subscriptions" }
  | { kind: "recommendations" }
  | { kind: "notifications"; limit: number; cursor?: string; unreadOnly?: boolean; kinds?: NotificationKind[] }
  | { kind: "notifications_unread" }
  | { kind: "notifications_read"; input: NotificationsReadRequest }
  | { kind: "state"; ids: string[] }
  | { kind: "like"; projectId: string; enabled: boolean }
  | { kind: "subscription"; projectId: string; enabled: boolean }
  | { kind: "experience_notes"; projectId: string }
  | {
      kind: "experience_note";
      projectId: string;
      projectVersionId: string;
      input: ExperienceNoteInput | null | "invalid_json" | "invalid_note";
      expectedDeleteNote?: ExperienceNote | null;
    };

export async function identitySession(
  env: DataEnv,
  token: string,
  options?: { allowRenew?: boolean; allowSubmissionToken?: boolean },
) {
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET, {
    allowRenew: options?.allowRenew,
    allowSubmissionToken: options?.allowSubmissionToken === true,
  });
  if (!session) return null;
  const { tokenHash: _tokenHash, ...publicSession } = session;
  return publicSession;
}

export async function identityConsumeTurnstilePass(env: DataEnv, token: string): Promise<boolean> {
  return consumeTurnstilePass(env.DB, token, env.SESSION_HASH_SECRET);
}

export async function identityGrantTurnstilePass(env: DataEnv, token: string): Promise<void> {
  await grantTurnstilePass(env.DB, token, env.SESSION_HASH_SECRET);
}

export async function identitySubmissionTokenGet(env: DataEnv, token: string) {
  if (!token) return { ok: false as const, error: "unauthorized" as const };
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET, { allowRenew: false });
  if (!session) return { ok: false as const, error: "unauthorized" as const };
  if (session.authKind === "submission_token") return { ok: false as const, error: "submission_token_scope" as const };
  if (session.banned) return { ok: false as const, error: "account_banned" as const };
  if (!session.policyAccepted) return { ok: false as const, error: "policy_required" as const };
  return { ok: true as const, data: { token: await getSubmissionTokenStatus(env.DB, session.userId) } };
}

export async function identitySubmissionTokenRotate(env: DataEnv, token: string, expiresInDays: number) {
  if (!token) return { ok: false as const, error: "unauthorized" as const };
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET, { allowRenew: false });
  if (!session) return { ok: false as const, error: "unauthorized" as const };
  if (session.authKind === "submission_token") return { ok: false as const, error: "submission_token_scope" as const };
  if (session.banned) return { ok: false as const, error: "account_banned" as const };
  if (!session.policyAccepted) return { ok: false as const, error: "policy_required" as const };
  const authorGuildId = (env.DISCORD_AUTHOR_GUILD_ID ?? "").trim();
  if (authorGuildId && session.role === "member" && !session.inHomeGuild) {
    return { ok: false as const, error: "author_guild_required" as const };
  }
  const rotated = await rotateSubmissionToken(env.DB, session.userId, expiresInDays, env.SESSION_HASH_SECRET);
  return { ok: true as const, data: rotated };
}

export async function identitySubmissionTokenRevoke(env: DataEnv, token: string) {
  if (!token) return { ok: false as const, error: "unauthorized" as const };
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET, { allowRenew: false });
  if (!session) return { ok: false as const, error: "unauthorized" as const };
  if (session.authKind === "submission_token") return { ok: false as const, error: "submission_token_scope" as const };
  if (session.banned) return { ok: false as const, error: "account_banned" as const };
  await revokeSubmissionToken(env.DB, session.userId);
  return { ok: true as const };
}

export async function identityRevoke(env: DataEnv, token: string) {
  if (!(await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET))) return false;
  await revokeSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  return true;
}

const READ_ONLY_ME_OPERATIONS = new Set<IdentityMeOperation["kind"]>([
  "projects",
  "submissions",
  "subscriptions",
  "recommendations",
  "notifications",
  "notifications_unread",
  "state",
  "experience_notes",
]);

const SUBMISSION_TOKEN_ME_OPERATIONS = new Set<IdentityMeOperation["kind"]>(["me", "projects", "submissions"]);

export async function identityMe(env: DataEnv, token: string, operation: IdentityMeOperation) {
  if (!token) return { ok: false as const, error: "unauthorized" as const };
  const conditionalNote =
    operation.kind === "experience_note" &&
    (operation.expectedDeleteNote !== undefined ||
      (typeof operation.input === "object" && operation.input?.expectedNote !== undefined));
  const session = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET, {
    // A rejected conditional write must not touch the session or the note.
    allowRenew: !READ_ONLY_ME_OPERATIONS.has(operation.kind) && !conditionalNote,
    allowSubmissionToken: SUBMISSION_TOKEN_ME_OPERATIONS.has(operation.kind),
  });
  if (!session) return { ok: false as const, error: "unauthorized" as const };
  if (operation.kind === "me") {
    const data = await getMe(env.DB, session.userId, env.DISCORD_AUTHOR_GUILD_ID);
    return data ? { ok: true as const, data } : { ok: false as const, error: "unauthorized" as const };
  }
  if (operation.kind === "projects") {
    if (!session.banned && !session.policyAccepted) {
      return { ok: false as const, error: "policy_required" as const };
    }
    return { ok: true as const, data: { items: await listAuthorProjects(env.DB, session) } };
  }
  if (session.banned) {
    return { ok: false as const, error: "account_banned" as const };
  }
  if (operation.kind === "accept_policy") {
    return acceptUserPolicy(env.DB, session.userId, operation.input);
  }
  if (!session.policyAccepted) {
    return { ok: false as const, error: "policy_required" as const };
  }
  switch (operation.kind) {
    case "submissions": {
      const items = await listAuthorSubmissions(env.DB, session, operation.projectId);
      return items ? { ok: true as const, data: { items } } : { ok: false as const, error: "not_found" as const };
    }
    case "subscriptions":
      return {
        ok: true as const,
        data: { items: await interactions.listSubscribedProjects(env.DB, session.userId, env.PUBLIC_ASSETS_BASE_URL) },
      };
    case "recommendations":
      return {
        ok: true as const,
        data: await listMyEditorialRecommendations(env.DB, session.userId, session.role),
      };
    case "notifications":
      return notifications.listUserNotifications(env.DB, session.userId, {
        limit: operation.limit,
        cursor: operation.cursor,
        unreadOnly: operation.unreadOnly,
        kinds: operation.kinds,
      });
    case "notifications_unread":
      return {
        ok: true as const,
        data: await notifications.getUnreadNotificationSummary(env.DB, session.userId),
      };
    case "notifications_read":
      return {
        ok: true as const,
        data: await notifications.markUserNotificationsRead(env.DB, session.userId, operation.input),
      };
    case "state":
      if (operation.ids.length > 50) return { ok: false as const, error: "too_many_ids" as const };
      return {
        ok: true as const,
        data: await interactions.getInteractionState(env.DB, session.userId, operation.ids, session.role),
      };
    case "like":
    case "subscription": {
      if (!(await interactions.interactionProjectExists(env.DB, operation.projectId)))
        return { ok: false as const, error: "not_found" as const };
      if (operation.kind === "like") {
        if (operation.enabled) await interactions.setLike(env.DB, session.userId, operation.projectId);
        else await interactions.unsetLike(env.DB, session.userId, operation.projectId);
      } else {
        if (operation.enabled) await interactions.setSubscription(env.DB, session.userId, operation.projectId);
        else await interactions.unsetSubscription(env.DB, session.userId, operation.projectId);
      }
      return { ok: true as const, data: null };
    }
    case "experience_notes": {
      const data = await experienceNotes.getExperienceNotes(env.DB, session.userId, operation.projectId);
      return data ? { ok: true as const, data } : { ok: false as const, error: "not_found" as const };
    }
    case "experience_note": {
      if (typeof operation.input === "string") return { ok: false as const, error: operation.input };
      const saved = operation.input
        ? await experienceNotes.setExperienceNote(
            env.DB,
            session.userId,
            operation.projectId,
            operation.projectVersionId,
            operation.input,
          )
        : await experienceNotes.deleteExperienceNote(
            env.DB,
            session.userId,
            operation.projectId,
            operation.projectVersionId,
            operation.expectedDeleteNote,
          );
      return saved === "saved" ? { ok: true as const, data: null } : { ok: false as const, error: saved };
    }
  }
}
