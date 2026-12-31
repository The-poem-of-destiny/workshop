import { ERROR_STATUS, type ErrorCode } from "@workshop/contracts";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { identitySession } from "../data/identity-operations";
import type { DataEnv } from "../env";
import { getOrCreateRequestId } from "../observability";

export const ACCOUNT_BANNED_MESSAGE = "您的账号已被封禁，仅可查看并删除自己已创建的项目或退出登录。";

export function getContextRequestId(c: Context): string {
  const fromContext = c.get("requestId") as unknown;
  if (typeof fromContext === "string" && fromContext.length > 0) return fromContext;
  return getOrCreateRequestId(c.req.raw);
}

export function jsonError(c: Context, code: ErrorCode, message: string, details?: unknown) {
  const requestId = getContextRequestId(c);
  return c.json(
    {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        requestId,
      },
    },
    ERROR_STATUS[code] as ContentfulStatusCode,
  );
}

export function versionConflict(c: Context, resource: string, expectedVersion: number | null, currentVersion: number) {
  return jsonError(c, "precondition_failed", "Resource version does not match", {
    resource,
    expectedVersion,
    currentVersion,
  });
}

export function sessionToken(c: Context): string {
  const header = c.req.header("authorization");
  return header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

export async function requireSession(c: Context<{ Bindings: DataEnv }>, options?: { allowSubmissionToken?: boolean }) {
  const token = sessionToken(c);
  if (!token) return null;
  return identitySession(c.env, token, options);
}

export function shouldSampleRequest(status: number, rate: number, random: number): boolean {
  if (status >= 400) return true;
  if (!Number.isFinite(rate) || rate <= 0) return false;
  return random < Math.min(1, rate);
}
