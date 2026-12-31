import {
  adminSiteUpdateSchema,
  companionScriptIdSchema,
  companionVersionInputSchema,
  companionVersionSchema,
  type StartupBlockSource,
  siteSettingsSchema,
} from "@workshop/contracts";
import { parseDiscordInviteUrl, parseUserAgentBucket } from "@workshop/domain";
import type { DataEnv } from "../env.js";
import {
  getClientChannel,
  getCompanionVersion,
  publishCompanionVersion,
  recordStartupBlockDaily,
  verifyClientBuildToken,
} from "../storage/distribution.js";
import { getCommunityInviteUrl, getSiteContent, listRecommendations, updateAdminSite } from "../storage/home.js";
import { getSessionByToken } from "../storage/sessions.js";

async function requireRole(env: DataEnv, authorization: string | null | undefined, ownerOnly: boolean) {
  const session = authorization?.startsWith("Bearer ")
    ? await getSessionByToken(env.DB, authorization.slice(7), env.SESSION_HASH_SECRET)
    : null;
  if (!session) return { kind: "unauthorized" as const };
  if (session.banned) return { kind: "banned" as const };
  if (!session.policyAccepted) return { kind: "forbidden" as const };
  if (ownerOnly ? session.role !== "owner" : session.role !== "reviewer" && session.role !== "owner") {
    return { kind: "forbidden" as const };
  }
  return { kind: "ok" as const, session };
}

export function healthBindings(env: DataEnv) {
  return { db: Boolean(env.DB), r2: Boolean(env.R2) };
}

export function distributionCommunityInviteUrl(env: DataEnv) {
  return getCommunityInviteUrl(env.DB);
}

export async function distributionSite(env: DataEnv) {
  return siteSettingsSchema.parse({ siteContent: await getSiteContent(env.DB) });
}
export async function distributionRecommendations(env: DataEnv) {
  return { items: await listRecommendations(env.DB, env.PUBLIC_ASSETS_BASE_URL) };
}
export async function distributionClientChannel(env: DataEnv, channel: "stable" | "staging" | "compatibility") {
  const current = await getClientChannel(env.DB, channel);
  if (!current) return null;
  const {
    buildTokenHash: _buildTokenHash,
    artifactFormat: _artifactFormat,
    previous: _previous,
    ...publicRecord
  } = current;
  return publicRecord;
}

export async function distributionClientCompatibility(
  env: DataEnv,
  channel: "stable" | "staging" | "compatibility",
  version: string | undefined,
  token: string | undefined,
) {
  const current = await getClientChannel(env.DB, channel);
  if (!current) {
    return {
      compatible: false,
      bootstrap: true,
      channel,
      required: null,
      revision: null,
      publishedAt: null,
      reason: "channel_unavailable" as const,
    };
  }
  const publishedAt = current.publishedAt ?? null;
  if (!version) {
    return {
      compatible: false,
      bootstrap: false,
      channel,
      required: current.version,
      revision: current.revision,
      publishedAt,
      reason: "version_required" as const,
    };
  }
  if (version !== current.version) {
    return {
      compatible: false,
      bootstrap: false,
      channel,
      required: current.version,
      revision: current.revision,
      publishedAt,
      reason: "version_mismatch" as const,
    };
  }
  const verified = await verifyClientBuildToken(current.buildTokenHash, token);
  return {
    compatible: verified,
    bootstrap: false,
    channel,
    required: current.version,
    revision: current.revision,
    publishedAt,
    reason: verified ? null : ("client_unverified" as const),
  };
}

export async function distributionRecordStartupBlock(
  env: DataEnv,
  source: StartupBlockSource,
  userAgent: string | undefined,
): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const bucket = parseUserAgentBucket(userAgent);
  await recordStartupBlockDaily(env.DB, day, source, bucket);
}
export async function distributionCompanion(env: DataEnv, id: string, version?: string) {
  return getCompanionVersion(env.DB, id, version);
}
export async function distributionPublishCompanion(
  env: DataEnv,
  authorization: string | undefined,
  id: string,
  version: string,
  body: unknown,
) {
  const auth = await requireRole(env, authorization, true);
  if (auth.kind !== "ok") return auth;
  const script = companionScriptIdSchema.safeParse(id);
  const release = companionVersionSchema.safeParse(version);
  const input = companionVersionInputSchema.safeParse(body);
  if (!script.success || !release.success || !input.success) return { kind: "invalid" as const };
  return {
    kind: "ok" as const,
    data: await publishCompanionVersion(env.DB, auth.session.userId, script.data, release.data, input.data),
  };
}

function normalizeCommunityInvite(siteContent: unknown) {
  if (!siteContent || typeof siteContent !== "object" || Array.isArray(siteContent)) return;
  const content = siteContent as Record<string, unknown>;
  const invite = content.communityInviteUrl;
  if (invite === null || invite === undefined) return;
  if (typeof invite !== "string") return "社区邀请链接必须是字符串";
  const checked = parseDiscordInviteUrl(invite);
  if (!checked.ok) return checked.reason;
  content.communityInviteUrl = checked.value;
}

export async function distributionUpdateSite(
  env: DataEnv,
  authorization: string | undefined,
  body: unknown,
): Promise<
  | { kind: "unauthorized" }
  | { kind: "banned" }
  | { kind: "forbidden" }
  | { kind: "empty" }
  | { kind: "invalid"; formErrors: string[]; fieldErrors: Array<{ field: string; messages: string[] }> }
  | { kind: "ok"; data: { siteContent: string | number | boolean | object | null } }
> {
  const auth = await requireRole(env, authorization, false);
  if (auth.kind !== "ok") return auth;
  const parsed = adminSiteUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const flattened = parsed.error.flatten();
    const fieldErrors: Array<{ field: string; messages: string[] }> = [];
    for (const [field, messages] of Object.entries(flattened.fieldErrors)) {
      if (messages) fieldErrors.push({ field, messages });
    }
    return { kind: "invalid" as const, formErrors: flattened.formErrors, fieldErrors };
  }
  if (parsed.data.siteContent === undefined) return { kind: "empty" as const };
  const inviteError = normalizeCommunityInvite(parsed.data.siteContent);
  if (inviteError !== undefined) {
    return {
      kind: "invalid",
      formErrors: [inviteError],
      fieldErrors: [{ field: "communityInviteUrl", messages: [inviteError] }],
    };
  }
  const result = await updateAdminSite(env.DB, auth.session.userId, parsed.data.siteContent);
  return {
    kind: "ok" as const,
    data: siteSettingsSchema.parse({
      siteContent: result.siteContent === undefined ? await getSiteContent(env.DB) : result.siteContent,
    }),
  };
}
