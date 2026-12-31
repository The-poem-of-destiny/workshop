import type { Context } from "hono";
import { dataClient } from "../data-client.js";
import type { Env } from "../env";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;
const tokenEncoder = new TextEncoder();

export const TURNSTILE_HEADER = "x-turnstile-token";
export const TURNSTILE_REQUIRED_MESSAGE = "请先完成人机验证后再继续。";

export function turnstilePublicConfig(env: Pick<Env, "TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET_KEY">): {
  enabled: boolean;
  siteKey: string | null;
} {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() || "";
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim() || "";
  if (!siteKey || !secretKey) {
    return { enabled: false, siteKey: null };
  }
  return { enabled: true, siteKey };
}

function resolveDataClient(c: Context<{ Bindings: Env }>) {
  try {
    return dataClient(c.executionCtx);
  } catch {
    return null;
  }
}

export async function verifyTurnstileRequest(
  c: Context<{ Bindings: Env }>,
  sessionTokenStr?: string | null,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; reason: "missing" | "invalid" | "unavailable" }> {
  const config = turnstilePublicConfig(c.env);
  if (!config.enabled) return { ok: true };

  const client = sessionTokenStr ? resolveDataClient(c) : null;
  if (sessionTokenStr && client) {
    try {
      const consumed = await client.identityConsumeTurnstilePass(sessionTokenStr);
      if (consumed) return { ok: true };
    } catch {
      // Fall back to fresh Turnstile verification if pass check fails.
    }
  }

  const token = c.req.header(TURNSTILE_HEADER)?.trim() ?? "";
  if (!token || token.length > MAX_TOKEN_LENGTH || tokenEncoder.encode(token).byteLength > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: "missing" };
  }

  const secret = c.env.TURNSTILE_SECRET_KEY?.trim() ?? "";
  const body = new URLSearchParams({ secret, response: token });
  const remoteIp = c.req.header("cf-connecting-ip")?.trim();
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const response = await fetcher(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, reason: "unavailable" };
    }
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") return { ok: false, reason: "unavailable" };
    const result = payload as { success?: unknown; "error-codes"?: unknown };
    if (result.success !== true) {
      const errors = result["error-codes"];
      const unavailable =
        typeof result.success !== "boolean" ||
        (Array.isArray(errors) &&
          errors.some((code) =>
            ["internal-error", "missing-input-secret", "invalid-input-secret", "bad-request"].includes(code),
          ));
      return { ok: false, reason: unavailable ? "unavailable" : "invalid" };
    }
    if (sessionTokenStr && client) {
      try {
        await client.identityGrantTurnstilePass(sessionTokenStr);
      } catch {
        // Grant failure does not invalidate this verified request.
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
