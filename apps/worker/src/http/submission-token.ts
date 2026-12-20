import { SUBMISSION_TOKEN_PREFIX } from "@workshop/domain";

export const SUBMISSION_TOKEN_SCOPE_MESSAGE =
  "此投稿令牌仅限作者投稿使用（创建/编辑草稿、上传文件、查看投稿状态、送审与撤回），无权访问该接口。";

export function isSubmissionToken(token: string): boolean {
  return token.startsWith(SUBMISSION_TOKEN_PREFIX);
}

/**
 * Strict allowlist for author submission tokens (`cw_sub_*`).
 * Allows full submission workflow including direct submit for review,
 * while blocking project deletion, visibility/archive changes, token management,
 * downloads, collections, social interactions, and admin/review endpoints.
 */
export function isSubmissionTokenRouteAllowed(method: string, pathname: string): boolean {
  const upper = method.toUpperCase();
  if (upper === "OPTIONS") return true;
  if (upper === "HEAD") return isSubmissionTokenRouteAllowed("GET", pathname);

  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

  if (upper === "GET") {
    if (normalized === "/api/v1/me" || normalized === "/api/v1/me/projects") return true;
    if (/^\/api\/v1\/me\/projects\/[^/]+\/submissions$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/draft$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/gallery$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/versions\/[^/]+\/files\/(worldbook|regex|start|cover)$/.test(normalized)) {
      return true;
    }
    if (/^\/api\/v1\/projects\/[^/]+\/versions\/[^/]+\/change-evidence$/.test(normalized)) return true;
    return false;
  }

  if (upper === "POST") {
    if (normalized === "/api/v1/projects") return true;
    if (/^\/api\/v1\/projects\/[^/]+\/versions$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/versions\/[^/]+\/submit$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/submissions\/[^/]+\/withdraw$/.test(normalized)) return true;
    return false;
  }

  if (upper === "PATCH") {
    if (/^\/api\/v1\/projects\/[^/]+$/.test(normalized)) return true;
    return false;
  }

  if (upper === "PUT") {
    if (/^\/api\/v1\/projects\/[^/]+\/gallery\/(0|1)$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/versions\/[^/]+\/files\/(worldbook|regex|start|cover)$/.test(normalized)) {
      return true;
    }
    return false;
  }

  if (upper === "DELETE") {
    if (/^\/api\/v1\/projects\/[^/]+\/gallery\/(0|1)$/.test(normalized)) return true;
    if (/^\/api\/v1\/projects\/[^/]+\/versions\/[^/]+\/entries\/(worldbook|regex|start)\/[^/]+$/.test(normalized)) {
      return true;
    }
    return false;
  }

  return false;
}
