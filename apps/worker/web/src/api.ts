import type * as Contract from "@workshop/contracts";
import { MAX_SELECTED_TAGS, normalizeProjectBatchIds, PROJECT_TYPES, type ProjectType } from "@workshop/domain";
import {
  jsonRequest,
  publicGet,
  publicJson,
  requestBlob,
  requestJson,
  requestJsonWithHeaders,
  requestReleaseFile,
} from "./lib/api-client";
import { ApiError } from "./lib/api-errors";
import { newId } from "./lib/newId";
import { projectPeriodParam } from "./lib/projectPeriod";
import {
  authHeaders,
  captureSession,
  finishRevokedSession,
  getSessionGeneration,
  hasSessionToken,
  type LogoutResult,
} from "./lib/session";
import { acquireTurnstileToken } from "./lib/turnstile";

export type {
  AdminAuditEvent,
  AdminMember,
  AdminProject,
  AdminSubmissionDetail,
  AdminSubmissionListResponse,
  AuthorCollection,
  AuthorProfileResponse,
  AuthorProject,
  AuthorSubmission,
  CollectionSummary,
  DiscoveryResponse,
  HomeResponse,
  JsonValue,
  MeResponse,
  MyRecommendationsResponse,
  NotificationItem,
  NotificationKind,
  ProjectDetail,
  ProjectListResponse,
  ProjectPeriod,
  ProjectPreview,
  ProjectPreviewKind,
  ProjectSummary,
  PublishedBaseline,
  Recommendation,
  SiteSettings,
  SubmissionDiff,
  SubmissionTokenMetadata,
  UnreadNotificationsByKind,
  UserPolicyState,
} from "@workshop/contracts";
export {
  ApiError,
  DiagnosticError,
  formatApiErrorMessage,
  formatEmbeddedApiError,
  formatUserError,
  formatUserErrorDetail,
  type ReportError,
  type ReportRequiredError,
  type UserFacingError,
  withErrorPrefix,
} from "./lib/api-errors";
export { captureSession, getSessionGeneration, setSessionToken, subscribeSessionChange } from "./lib/session";

const ifMatch = (version: number) => ({ "if-match": String(version) });
export type AcquisitionPayload = Contract.AcquisitionResponse;
export type AdminSubmissionListItem = Contract.AdminSubmissionListResponse["items"][number];

const encode = encodeURIComponent;

async function withTurnstileHeader<T>(
  run: (headers: Record<string, string>) => Promise<T>,
  current: () => boolean,
  signal?: AbortSignal,
): Promise<T> {
  function check() {
    signal?.throwIfAborted();
    if (!current()) throw new Error("登录状态已变化，请重新获取。");
  }
  let headers: Record<string, string> = {};
  for (let attempt = 0; ; attempt++) {
    check();
    try {
      return await run(headers);
    } catch (error) {
      if (attempt === 2 || !(error instanceof ApiError && error.code === "turnstile_required")) throw error;
      check();
      const token = await acquireTurnstileToken(attempt > 0, check, signal);
      if (!token) throw error;
      headers = { "x-turnstile-token": token };
    }
  }
}

type PublicReadOptions = { revalidate?: boolean; signal?: AbortSignal };
type ProjectFilters = {
  search?: string;
  sort?: string;
  period?: Contract.ProjectPeriod;
  limit?: number;
  projectTypes?: readonly ProjectType[];
  includeContained?: boolean;
  onlyRecommended?: boolean;
  authorId?: string;
  collectionId?: string;
  tags?: readonly string[];
};

// The list and its continuation cursors must use exactly the same canonical filters.
const projectsPath = "/api/v1/projects";
type ProjectListPath = typeof projectsPath | `${typeof projectsPath}?${string}` | null;

export function projectListPath(params: ProjectFilters): ProjectListPath {
  const tags = [...new Set((params.tags ?? []).map((tag) => tag.trim()).filter(Boolean))].sort();
  if (tags.length > MAX_SELECTED_TAGS) return null;
  const query = new URLSearchParams();
  if (params.limit !== undefined && params.limit !== 25) query.set("limit", String(params.limit));
  if (params.search?.trim()) query.set("search", params.search.trim());
  if (params.sort && params.sort !== "published") query.set("sort", params.sort);
  const period = projectPeriodParam(params.sort, params.period);
  if (period) query.set("period", period);
  for (const type of PROJECT_TYPES) {
    if (params.projectTypes?.includes(type)) query.append("projectType", type);
  }
  if (params.includeContained) query.set("includeContained", "true");
  if (params.onlyRecommended) query.set("onlyRecommended", "true");
  if (params.authorId?.trim()) query.set("authorId", params.authorId.trim());
  if (params.collectionId?.trim()) query.set("collectionId", params.collectionId.trim());
  for (const tag of tags) query.append("tag", tag);
  query.sort();
  const search = query.toString();
  return search ? `${projectsPath}?${search}` : projectsPath;
}

async function publicSnapshot<T>(path: string, options?: PublicReadOptions) {
  const { data, headers } = await publicGet<T>(path, options);
  const seconds = Number(/max-age=(\d+)/.exec(headers.get("cache-control") ?? "")?.[1]);
  return { data, freshUntil: seconds > 0 ? Date.now() + (seconds + 1) * 1000 : undefined };
}

function isRevokedSession(reason: unknown) {
  return reason instanceof ApiError && reason.status === 401 && reason.code === "unauthorized";
}

export const api = {
  hasSession: hasSessionToken,
  // Bind both the read and any invalidation to the same credential, even before a storage event.
  checkSession: (expected?: string, signal?: AbortSignal) => {
    const headers = authHeaders();
    const { authorization } = headers;
    if (!authorization || (expected !== undefined && authorization !== `Bearer ${expected}`)) return null;
    const generation = getSessionGeneration();
    return {
      generation,
      response: requestJson<Contract.MeResponse>("/api/v1/me", { signal, headers }),
      matches: captureSession(generation, authorization),
      revokeIfConfirmed: (reason: unknown) => (isRevokedSession(reason) ? finishRevokedSession(authorization) : null),
    };
  },
  notifications: (
    params: {
      limit?: number;
      cursor?: string | null;
      unreadOnly?: boolean;
      kinds?: readonly Contract.NotificationKind[];
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    if (params.unreadOnly) query.set("unreadOnly", "1");
    if (params.kinds && params.kinds.length > 0) query.set("kinds", params.kinds.join(","));
    const qs = query.toString();
    return requestJson<Contract.NotificationsListResponse>(`/api/v1/me/notifications${qs ? `?${qs}` : ""}`);
  },
  unreadNotifications: () => requestJson<Contract.NotificationsUnreadResponse>("/api/v1/me/notifications/unread"),
  markNotificationsRead: (body: Contract.NotificationsReadRequest) =>
    jsonRequest<Contract.NotificationsReadResponse>("/api/v1/me/notifications/read", "POST", body),
  acceptPolicy: (body: Contract.PolicyAcceptanceInput) =>
    jsonRequest<Contract.PolicyAcceptanceResponse>("/api/v1/me/policy-acceptance", "POST", body),
  myCollections: () => requestJson<Contract.AuthorCollectionListResponse>("/api/v1/me/collections"),
  createCollection: (body: { title: string; description?: string; projectIds?: string[] }) =>
    jsonRequest<Contract.AuthorCollection>("/api/v1/collections", "POST", body),
  patchCollection: (
    id: string,
    body: Contract.PatchCollection & { expected: NonNullable<Contract.PatchCollection["expected"]> },
  ) => jsonRequest<Contract.AuthorCollection>(`/api/v1/collections/${encode(id)}`, "PATCH", body),
  deleteCollection: (id: string) => requestJson<void>(`/api/v1/collections/${encode(id)}`, { method: "DELETE" }),
  setProjectCollections: (id: string, collectionIds: string[], expectedCollectionIds: string[]) =>
    jsonRequest<{ collectionIds: string[] }>(`/api/v1/projects/${encode(id)}/collections`, "PUT", {
      collectionIds,
      expectedCollectionIds,
    }),
  collections: (params: { search?: string; limit?: number; cursor?: string } = {}) => {
    const query = new URLSearchParams();
    if (params.search?.trim()) query.set("search", params.search.trim());
    if (params.limit !== undefined && params.limit !== 24) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    query.sort();
    const qs = query.toString();
    return publicJson<Contract.CollectionListResponse>(`/api/v1/collections${qs ? `?${qs}` : ""}`);
  },
  collection: (id: string) => publicJson<Contract.CollectionSummary>(`/api/v1/collections/${encode(id)}`),
  authorProfile: (id: string) => publicJson<Contract.AuthorProfileResponse>(`/api/v1/authors/${encode(id)}`),
  home: (options?: PublicReadOptions) => publicSnapshot<Contract.HomeResponse>("/api/v1/home", options),
  projectsByIds: async (ids: string[]): Promise<Contract.ProjectBatchResponse> => {
    const normalized = normalizeProjectBatchIds(ids);
    if (normalized.length === 0) return { items: [], missingIds: [] };
    const query = new URLSearchParams({ ids: normalized.join(",") });
    const raw = await publicJson<Contract.ProjectBatchResponse>(`/api/v1/projects/batch?${query}`);
    const remaining = new Set(normalized);
    if (
      !Array.isArray(raw?.items) ||
      !Array.isArray(raw.missingIds) ||
      !raw.items.every((item) => remaining.delete(item?.id)) ||
      !raw.missingIds.every((id) => remaining.delete(id)) ||
      remaining.size
    )
      throw new Error("Invalid project batch response");
    return raw;
  },
  project: (id: string) => publicJson<Contract.ProjectDetail>(`/api/v1/projects/${encode(id)}`),
  projectVariablePreview: (id: string, signal?: AbortSignal) =>
    withTurnstileHeader(
      (headers) =>
        requestJson<Contract.ProjectVariablePreview>(`/api/v1/projects/${encode(id)}/preview/variables`, {
          headers,
          signal,
        }),
      captureSession(),
      signal,
    ),
  projectPreview: (id: string, kind: Contract.ProjectPreviewKind, signal?: AbortSignal) =>
    withTurnstileHeader(
      (turnstileHeaders) =>
        requestJson<Contract.ProjectPreview>(`/api/v1/projects/${encode(id)}/preview/${encode(kind)}`, {
          headers: turnstileHeaders,
          signal,
        }),
      captureSession(),
      signal,
    ),
  projectGallery: (id: string) =>
    requestJson<Contract.ProjectGalleryResponse>(`/api/v1/projects/${encode(id)}/gallery`),
  galleryImage: requestBlob,
  uploadGalleryImage: (id: string, slot: number, rowVersion: number, file: File) =>
    requestJson<{ rowVersion: number; sha256: string; bytes: number; mime: string }>(
      `/api/v1/projects/${encode(id)}/gallery/${slot}`,
      {
        method: "PUT",
        headers: { "content-type": file.type || "application/octet-stream", ...ifMatch(rowVersion) },
        body: file,
      },
    ),
  deleteGalleryImage: (id: string, slot: number, rowVersion: number) =>
    requestJson<{ rowVersion: number }>(`/api/v1/projects/${encode(id)}/gallery/${slot}`, {
      method: "DELETE",
      headers: ifMatch(rowVersion),
    }),
  projects: async (path: ProjectListPath, { cursor, ...options }: PublicReadOptions & { cursor?: string } = {}) => {
    if (!path) throw new Error(`最多可同时筛选 ${MAX_SELECTED_TAGS} 个标签。`);
    if (cursor) {
      const query = new URLSearchParams(path.slice(projectsPath.length));
      query.set("cursor", cursor);
      query.sort();
      path = `${projectsPath}?${query}`;
    }
    return publicSnapshot<Contract.ProjectListResponse>(path, options);
  },
  myProjects: () => requestJson<Contract.AuthorProjectListResponse>("/api/v1/me/projects"),
  authorDraftIdentity: (id: string, signal?: AbortSignal) =>
    requestJson<
      Pick<
        Contract.AuthorProject,
        "project" | "workingVersionId" | "rowVersion" | "publishedBaseline" | "remoteCheckerEnabled"
      >
    >("/api/v1/projects/" + encode(id) + "/draft", { cache: "no-store", signal }),
  myRecommendations: () => requestJson<Contract.MyRecommendationsResponse>("/api/v1/me/recommendations"),
  subscriptions: () => requestJson<{ items: Contract.ProjectSummary[] }>("/api/v1/me/subscriptions"),
  authorSubmissions: (id: string) =>
    requestJson<Contract.AuthorSubmissionListResponse>(`/api/v1/me/projects/${encode(id)}/submissions`),
  experienceNotes: (id: string) =>
    requestJson<Contract.ExperienceNotesResponse>(`/api/v1/me/experience-notes/${encode(id)}`),
  writeExperienceNote: (
    id: string,
    versionId: string,
    body: { expectedNote: Contract.ExperienceNote | null; rating?: number | null; comment?: string },
  ) =>
    jsonRequest<null>(
      "/api/v1/me/experience-notes/" + encode(id) + "/versions/" + encode(versionId),
      body.rating == null ? "DELETE" : "PUT",
      body,
    ),
  recommendations: () => publicJson<{ items: Contract.Recommendation[] }>("/api/v1/recommendations"),
  meState: async (id: string) => {
    const { items } = await requestJson<Contract.MeStateResponse>(`/api/v1/me/state?ids=${encode(id)}`);
    return items.find((item) => item.projectId === id);
  },
  setLike: (id: string, liked: boolean) =>
    requestJson<null>(`/api/v1/me/likes/${encode(id)}`, { method: liked ? "PUT" : "DELETE" }),
  setSubscription: (id: string, subscribed: boolean) =>
    requestJson<null>(`/api/v1/me/subscriptions/${encode(id)}`, { method: subscribed ? "PUT" : "DELETE" }),
  createProject: (body: Record<string, unknown>, intent: string) =>
    jsonRequest<Contract.AuthorProject>("/api/v1/projects", "POST", body, { "Idempotency-Key": intent }),
  patchProject: (id: string, rowVersion: number, body: Record<string, unknown>) =>
    jsonRequest<{ rowVersion: number; versionId: string }>(
      `/api/v1/projects/${encode(id)}`,
      "PATCH",
      body,
      ifMatch(rowVersion),
    ),
  createVersion: (id: string, rowVersion: number, body: Record<string, unknown>) =>
    jsonRequest<{ rowVersion: number; versionId: string }>(
      `/api/v1/projects/${encode(id)}/versions`,
      "POST",
      body,
      ifMatch(rowVersion),
    ),
  deleteUnsubmittedDraft: (id: string, versionId: string, rowVersion: number) =>
    requestJson<void>(`/api/v1/projects/${encode(id)}/drafts/${encode(versionId)}`, {
      method: "DELETE",
      headers: ifMatch(rowVersion),
    }),
  deleteProject: (id: string, rowVersion: number) =>
    requestJson<void>(`/api/v1/projects/${encode(id)}`, {
      method: "DELETE",
      headers: ifMatch(rowVersion),
    }),
  setVisibility: (id: string, rowVersion: number, visibility: Contract.Visibility) =>
    jsonRequest<{ rowVersion: number }>(
      `/api/v1/projects/${encode(id)}/visibility`,
      "PATCH",
      { visibility },
      ifMatch(rowVersion),
    ),
  setArchive: (id: string, rowVersion: number, archived: boolean) =>
    jsonRequest<{ rowVersion: number; archivedAt: string | null }>(
      `/api/v1/projects/${encode(id)}/archive`,
      "PATCH",
      { archived },
      ifMatch(rowVersion),
    ),
  authorAsset: (id: string, versionId: string, kind: "worldbook" | "regex" | "start") =>
    requestJson<unknown>(`/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/files/${kind}`),
  deleteProjectEntry: (
    id: string,
    versionId: string,
    rowVersion: number,
    kind: "worldbook" | "regex" | "start",
    entryKey: string,
  ) =>
    requestJson<Contract.DeleteProjectEntryResponse>(
      `/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/entries/${kind}/${encode(entryKey)}`,
      { method: "DELETE", headers: ifMatch(rowVersion) },
    ),
  authorCover: (snapshotUrl: string) => requestBlob(snapshotUrl),
  uploadFile: (
    id: string,
    versionId: string,
    rowVersion: number,
    kind: "worldbook" | "regex" | "start" | "cover",
    file: File,
    crop?: Contract.CoverCrop,
  ) => {
    const query =
      kind === "cover" && crop
        ? `?coverPositionX=${crop.coverPositionX}&coverPositionY=${crop.coverPositionY}&coverZoom=${crop.coverZoom}`
        : "";
    const contentType =
      kind === "cover"
        ? file.type || "application/octet-stream"
        : file.type && /^(?:application\/json|text\/plain)(?:;|$)/i.test(file.type)
          ? file.type
          : "application/json";
    return requestJson<Contract.UploadResponse>(
      `/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/files/${kind}${query}`,
      {
        method: "PUT",
        headers: { "content-type": contentType, ...ifMatch(rowVersion) },
        body: file,
      },
    );
  },
  withdrawSubmission: (id: string, submissionId: string, rowVersion: number) =>
    requestJson<{ rowVersion: number; submissionId: string; status: "superseded"; withdrawnAt: string }>(
      `/api/v1/projects/${encode(id)}/submissions/${encode(submissionId)}/withdraw`,
      { method: "POST", headers: ifMatch(rowVersion) },
    ),
  submitProject: (
    id: string,
    versionId: string,
    rowVersion: number,
    body: { gate?: "pass" | "warn" | "block"; checkerVersion?: string },
  ) =>
    jsonRequest<Contract.SubmitResponse>(
      `/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/submit`,
      "POST",
      body,
      ifMatch(rowVersion),
    ),
  adminSubmissions: (status: string, cursor?: string) =>
    requestJson<Contract.AdminSubmissionListResponse>(
      `/api/v1/admin/submissions?status=${encode(status)}${cursor ? `&cursor=${encode(cursor)}` : ""}`,
    ),
  adminSubmission: (id: string) =>
    requestJson<Contract.AdminSubmissionDetail>(`/api/v1/admin/submissions/${encode(id)}`),
  adminDiff: (id: string) => requestJson<Contract.SubmissionDiff>(`/api/v1/admin/submissions/${encode(id)}/diff`),
  adminFile: (id: string, kind: "worldbook" | "regex" | "start" | "cover") =>
    requestBlob(`/api/v1/admin/submissions/${encode(id)}/files/${kind}`),
  adminRecheck: (id: string) =>
    requestJson<{ ok: boolean; status: string }>(`/api/v1/admin/submissions/${encode(id)}/recheck`, { method: "POST" }),
  adminReview: (
    id: string,
    body: {
      decision: "approve" | "reject";
      reason?: string;
      versionId?: string;
      manifestHash?: string;
      reportHash?: string;
    },
  ) => jsonRequest<{ id: string; status: string }>(`/api/v1/admin/submissions/${encode(id)}/review`, "POST", body),
  createAuthFlow: async (
    mode: "browser" | "device" = "browser",
  ): Promise<{ flow: Contract.AuthFlowResponse; binding: string | null }> => {
    const { data, headers } = await requestJsonWithHeaders<Contract.AuthFlowResponse>("/api/v1/auth/flows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    return { flow: data, binding: headers.get("x-oauth-binding") };
  },
  authFlowStatus: (id: string, deviceCode: string, binding: string | null, signal?: AbortSignal) =>
    requestJson<{
      status: "pending" | "authorized" | "redeemed" | "expired";
      expiresAt: string;
      error?: string | null;
    }>(`/api/v1/auth/flows/${encode(id)}`, {
      signal,
      cache: "no-store",
      headers: { "x-device-secret": deviceCode, ...(binding ? { "x-oauth-binding": binding } : {}) },
    }),
  redeemFlow: (id: string, deviceCode: string, binding: string | null, signal?: AbortSignal) =>
    requestJson<{ token: string; expiresAt: string }>(`/api/v1/auth/flows/${encode(id)}/redeem`, {
      signal,
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(binding ? { "x-oauth-binding": binding } : {}),
      },
      body: JSON.stringify({ deviceCode }),
    }),
  clientVersion: (channel: "stable" | "staging" | "compatibility", signal?: AbortSignal) =>
    publicJson<{ channel: string; version: string; revision: string; publishedAt?: string }>(
      `/api/v1/client/version?channel=${encode(channel)}`,
      signal,
    ),
  acquisitions: (
    projectId: string,
    versionId: string,
    client?: { version?: string; channel?: "stable" | "staging" | "compatibility"; buildToken?: string },
  ) => {
    const params = new URLSearchParams(location.search);
    const version = client?.version ?? params.get("clientVersion");
    const channel = client?.channel ?? params.get("clientChannel");
    const headers: Record<string, string> = { "Idempotency-Key": newId() };
    if (version) headers["x-client-version"] = version;
    if (channel === "stable" || channel === "staging" || channel === "compatibility")
      headers["x-client-channel"] = channel;
    if (client?.buildToken) headers["x-client-build-token"] = client.buildToken;
    const current = captureSession();
    const send = (turnstileHeaders: Record<string, string>) => {
      return requestJson<AcquisitionPayload>(
        `/api/v1/projects/${encode(projectId)}/acquisitions?versionId=${encode(versionId)}`,
        {
          method: "POST",
          headers: { ...headers, ...turnstileHeaders },
        },
      );
    };
    // Replay only the acquisition POST. Challenges share its UUID and one network retry.
    let retried = false;
    return withTurnstileHeader(async (challenge) => {
      try {
        return await send(challenge);
      } catch (error) {
        const transient =
          error instanceof TypeError ||
          error instanceof SyntaxError ||
          (error instanceof ApiError && !error.code && [502, 503, 504].includes(error.status));
        if (!transient || retried || !current()) throw error;
        retried = true;
        return send({});
      }
    }, current);
  },
  downloadFile: (url: string, current: () => boolean) =>
    withTurnstileHeader((headers) => requestReleaseFile(url, headers), current),
  adminProjects: (search?: string, cursor?: string, includeDeleted?: boolean) =>
    requestJson<Contract.AdminProjectList>(
      `/api/v1/admin/projects?limit=50${search ? `&search=${encode(search)}` : ""}${cursor ? `&cursor=${encode(cursor)}` : ""}${includeDeleted ? "&includeDeleted=true" : ""}`,
    ),
  restoreProject: (id: string, rowVersion: number) =>
    requestJson<{ ok: boolean; rowVersion: number; visibility: "private" }>(
      `/api/v1/admin/projects/${encode(id)}/restore`,
      {
        method: "POST",
        headers: ifMatch(rowVersion),
      },
    ),
  adminMembers: (cursor?: string) =>
    requestJson<Contract.AdminMemberList>(`/api/v1/admin/members${cursor ? `?cursor=${encode(cursor)}` : ""}`),
  adminSetRole: (id: string, role: "member" | "reviewer" | "owner") =>
    jsonRequest<{ ok: boolean }>(`/api/v1/admin/members/${encode(id)}/role`, "PUT", { role }),
  adminSetBan: (id: string, body: { banned: boolean; reason?: string }) =>
    jsonRequest<{ ok: boolean; bannedAt: string | null; banReason: string | null }>(
      `/api/v1/admin/members/${encode(id)}/ban`,
      "PUT",
      body,
    ),
  site: () => publicJson<Contract.SiteSettings>("/api/v1/site"),
  updateSite: (body: { siteContent?: Contract.JsonValue }) =>
    jsonRequest<Contract.SiteSettings>("/api/v1/site", "PUT", body),
  auditEvents: (params: { action?: Contract.AuditAction; cursor?: string } = {}) => {
    const query = new URLSearchParams({ limit: "20" });
    if (params.action) query.set("action", params.action);
    if (params.cursor) query.set("cursor", params.cursor);
    return requestJson<Contract.AdminAuditList>(`/api/v1/admin/audit-events?${query}`);
  },
  playerRecommendation: (
    projectId: string,
    body: { projectVersionId: string; comment?: string; durationDays?: 14 | 30 },
    remove: boolean,
  ) =>
    jsonRequest<{ kind: "ok"; id?: string; expiresAt?: string | null }>(
      `/api/v1/recommendations/${encode(projectId)}`,
      remove ? "DELETE" : "PUT",
      body,
    ),
  updateRecommendation: (
    projectId: string,
    body: { comment?: string; projectVersionId: string; durationDays?: 14 | 30 },
  ) =>
    jsonRequest<{ id: string; comment: string; projectVersionId: string; expiresAt?: string | null }>(
      `/api/v1/admin/recommendations/${encode(projectId)}`,
      "PUT",
      body,
    ),
  deleteRecommendation: (projectId: string, id?: string) =>
    requestJson<void>(`/api/v1/admin/recommendations/${encode(projectId)}${id ? `?id=${encode(id)}` : ""}`, {
      method: "DELETE",
    }),
  submissionToken: () => requestJson<Contract.SubmissionTokenStatusResponse>("/api/v1/me/submission-token"),
  rotateSubmissionToken: (expiresInDays: number) =>
    jsonRequest<Contract.RotateSubmissionTokenResponse>("/api/v1/me/submission-token", "PUT", { expiresInDays }),
  revokeSubmissionToken: () => requestJson<void>("/api/v1/me/submission-token", { method: "DELETE" }),
  logout: async (signal?: AbortSignal): Promise<LogoutResult> => {
    const generation = getSessionGeneration();
    const headers = authHeaders();
    if (!headers.authorization) throw new Error("无法读取登录状态，请检查浏览器的网站存储权限后重试。");
    try {
      await requestJson<void>("/api/v1/sessions/current", { method: "DELETE", signal, headers });
    } catch (reason) {
      // An earlier logout may have succeeded before the browser timed out waiting for its receipt.
      if (!isRevokedSession(reason)) throw reason;
    }
    if (signal?.aborted || generation !== getSessionGeneration()) return "superseded";
    return finishRevokedSession(headers.authorization);
  },
};
