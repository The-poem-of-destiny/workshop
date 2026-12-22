import type {
  AcquisitionResponse,
  AdminAuditEvent,
  AdminAuditList,
  AdminMember,
  AdminMemberList,
  AdminProject,
  AdminProjectList,
  AdminSubmissionDetail,
  AdminSubmissionListResponse,
  AuditAction,
  AuthFlowResponse,
  AuthorCollection,
  AuthorCollectionListResponse,
  AuthorProfileResponse,
  AuthorProject,
  AuthorProjectListResponse,
  AuthorSubmission,
  AuthorSubmissionListResponse,
  CollectionListResponse,
  CollectionSummary,
  CoverCrop,
  DeleteProjectEntryResponse,
  DiscoveryResponse,
  ExperienceNote,
  ExperienceNotesResponse,
  HomeResponse,
  JsonValue,
  MeResponse,
  MeStateResponse,
  MyRecommendationsResponse,
  NotificationItem,
  NotificationKind,
  NotificationsListResponse,
  NotificationsReadRequest,
  NotificationsReadResponse,
  NotificationsUnreadResponse,
  PatchCollection,
  PolicyAcceptanceInput,
  PolicyAcceptanceResponse,
  ProjectBatchResponse,
  ProjectDetail,
  ProjectExternalLinksPreview,
  ProjectGalleryResponse,
  ProjectListResponse,
  ProjectPeriod,
  ProjectPreview,
  ProjectPreviewKind,
  ProjectSummary,
  ProjectVariablePreview,
  PublishedBaseline,
  Recommendation,
  RotateSubmissionTokenResponse,
  SiteSettings,
  SubmissionDiff,
  SubmissionTokenMetadata,
  SubmissionTokenStatusResponse,
  SubmitResponse,
  UnreadNotificationsByKind,
  UploadResponse,
  UserPolicyState,
  Visibility,
} from "@workshop/contracts";
import { MAX_SELECTED_TAGS, normalizeProjectBatchIds, PROJECT_TYPES, type ProjectType } from "@workshop/domain";
import {
  ApiError,
  DiagnosticError,
  formatApiErrorMessage,
  formatUserError,
  formatUserErrorDetail,
  getSessionGeneration,
  hasSessionToken,
  jsonRequest,
  requestBlob,
  requestJson,
  requestJsonWithHeaders,
  requestReleaseFile,
  setSessionToken,
  subscribeSessionChange,
  type UserFacingError,
} from "./lib/api-client";
import { newId } from "./lib/newId";
import { acquireTurnstileToken } from "./lib/turnstile";

export type {
  AdminAuditEvent,
  AdminAuditList,
  AdminMember,
  AdminMemberList,
  AdminProject,
  AdminProjectList,
  AdminSubmissionDetail,
  AdminSubmissionListResponse,
  AuditAction,
  AuthorCollection,
  AuthorCollectionListResponse,
  AuthorProfileResponse,
  AuthorProject,
  AuthorProjectListResponse,
  AuthorSubmission,
  CollectionListResponse,
  CollectionSummary,
  DiscoveryResponse,
  HomeResponse,
  JsonValue,
  MeResponse,
  MyRecommendationsResponse,
  NotificationItem,
  NotificationKind,
  PolicyAcceptanceInput,
  PolicyAcceptanceResponse,
  ProjectBatchResponse,
  ProjectDetail,
  ProjectExternalLinksPreview,
  ProjectGalleryResponse,
  ProjectListResponse,
  ProjectPeriod,
  ProjectPreview,
  ProjectPreviewKind,
  ProjectSummary,
  PublishedBaseline,
  Recommendation,
  RotateSubmissionTokenResponse,
  SiteSettings,
  SubmissionDiff,
  SubmissionTokenMetadata,
  UnreadNotificationsByKind,
  UserFacingError,
  UserPolicyState,
  Visibility,
};
export {
  ApiError,
  DiagnosticError,
  formatApiErrorMessage,
  formatUserError,
  formatUserErrorDetail,
  getSessionGeneration,
  setSessionToken,
  subscribeSessionChange,
};

export type AcquisitionPayload = AcquisitionResponse;
export type AdminSubmissionListItem = AdminSubmissionListResponse["items"][number];

const encode = encodeURIComponent;

async function withTurnstileHeader<T>(run: (turnstileHeaders: Record<string, string>) => Promise<T>): Promise<T> {
  try {
    return await run({});
  } catch (error) {
    if (!(error instanceof ApiError && error.code === "turnstile_required")) throw error;
    const silentToken = await acquireTurnstileToken(false);
    if (silentToken) {
      try {
        return await run({ "x-turnstile-token": silentToken });
      } catch (retryError) {
        if (!(retryError instanceof ApiError && retryError.code === "turnstile_required")) throw retryError;
      }
    }
    const interactiveToken = await acquireTurnstileToken(true);
    if (interactiveToken) {
      return await run({ "x-turnstile-token": interactiveToken });
    }
    throw error;
  }
}

// A confirmed write needs a network read, without bypassing the Worker's shared cache.
async function readPublicSnapshot<T>(
  path: string,
  refresh?: (time: number) => void,
  revalidate = Boolean(refresh),
  signal?: AbortSignal,
): Promise<T> {
  const { data, headers } = await requestJsonWithHeaders<T>(
    path,
    { ...(revalidate ? { cache: "no-cache" } : {}), signal },
    true,
  );
  if (refresh) {
    const seconds = Number(/max-age=(\d+)/.exec(headers.get("cache-control") ?? "")?.[1]);
    if (seconds > 0) refresh(Date.now() + (seconds + 1) * 1000);
  }
  return data;
}

export const api = {
  hasSession: hasSessionToken,
  me: (signal?: AbortSignal) => requestJson<MeResponse>("/api/v1/me", { signal }),
  notifications: (
    params: { limit?: number; cursor?: string | null; unreadOnly?: boolean; kinds?: readonly NotificationKind[] } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    if (params.unreadOnly) query.set("unreadOnly", "1");
    if (params.kinds && params.kinds.length > 0) query.set("kinds", params.kinds.join(","));
    const qs = query.toString();
    return requestJson<NotificationsListResponse>(`/api/v1/me/notifications${qs ? `?${qs}` : ""}`);
  },
  unreadNotifications: () => requestJson<NotificationsUnreadResponse>("/api/v1/me/notifications/unread"),
  markNotificationsRead: (body: NotificationsReadRequest) =>
    jsonRequest<NotificationsReadResponse>("/api/v1/me/notifications/read", "POST", body),
  acceptPolicy: (body: PolicyAcceptanceInput) =>
    jsonRequest<PolicyAcceptanceResponse>("/api/v1/me/policy-acceptance", "POST", body),
  myCollections: () => requestJson<AuthorCollectionListResponse>("/api/v1/me/collections"),
  createCollection: (body: { title: string; description?: string; projectIds?: string[] }) =>
    jsonRequest<AuthorCollection>("/api/v1/collections", "POST", body),
  patchCollection: (id: string, body: PatchCollection & { expected: NonNullable<PatchCollection["expected"]> }) =>
    jsonRequest<AuthorCollection>(`/api/v1/collections/${encode(id)}`, "PATCH", body),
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
    return requestJson<CollectionListResponse>(`/api/v1/collections${qs ? `?${qs}` : ""}`, {}, true);
  },
  collection: (id: string) => requestJson<CollectionSummary>(`/api/v1/collections/${encode(id)}`, {}, true),
  authorProfile: (id: string) => requestJson<AuthorProfileResponse>(`/api/v1/authors/${encode(id)}`, {}, true),
  home: (reportFreshUntil?: (time: number) => void, revalidate?: boolean, signal?: AbortSignal) =>
    readPublicSnapshot<HomeResponse>("/api/v1/home", reportFreshUntil, revalidate, signal),
  projectsByIds: async (ids: string[]): Promise<ProjectBatchResponse> => {
    const normalized = normalizeProjectBatchIds(ids);
    if (normalized.length === 0) return { items: [], missingIds: [] };
    const query = new URLSearchParams({ ids: normalized.join(",") });
    const raw = await requestJson<ProjectBatchResponse>(`/api/v1/projects/batch?${query}`, {}, true);
    if (
      !raw ||
      typeof raw !== "object" ||
      !Array.isArray(raw.items) ||
      !Array.isArray(raw.missingIds) ||
      raw.items.some((item) => !item || typeof item !== "object" || typeof item.id !== "string") ||
      raw.missingIds.some((id) => typeof id !== "string")
    ) {
      throw new Error("Invalid project batch response");
    }
    const returned = [...raw.items.map((item) => item.id), ...raw.missingIds];
    if (
      returned.length !== normalized.length ||
      new Set(returned).size !== normalized.length ||
      returned.some((id) => !normalized.includes(id))
    ) {
      throw new Error("Invalid project batch response");
    }
    return raw;
  },
  project: (id: string) => requestJson<ProjectDetail>(`/api/v1/projects/${encode(id)}`, {}, true),
  projectVariablePreview: (id: string) =>
    withTurnstileHeader((headers) =>
      requestJson<ProjectVariablePreview>(`/api/v1/projects/${encode(id)}/preview/variables`, { headers }),
    ),
  projectExternalLinksPreview: (id: string) =>
    withTurnstileHeader((headers) =>
      requestJson<ProjectExternalLinksPreview>(`/api/v1/projects/${encode(id)}/preview/external-links`, { headers }),
    ),
  projectPreview: (id: string, kind: ProjectPreviewKind) =>
    withTurnstileHeader((turnstileHeaders) =>
      requestJson<ProjectPreview>(`/api/v1/projects/${encode(id)}/preview/${encode(kind)}`, {
        headers: turnstileHeaders,
      }),
    ),
  projectGallery: (id: string) => requestJson<ProjectGalleryResponse>(`/api/v1/projects/${encode(id)}/gallery`),
  galleryImage: requestBlob,
  uploadGalleryImage: (id: string, slot: number, rowVersion: number, file: File) =>
    requestJson<{ rowVersion: number; sha256: string; bytes: number; mime: string }>(
      `/api/v1/projects/${encode(id)}/gallery/${slot}`,
      {
        method: "PUT",
        headers: { "content-type": file.type || "application/octet-stream", "if-match": String(rowVersion) },
        body: file,
      },
    ),
  deleteGalleryImage: (id: string, slot: number, rowVersion: number) =>
    requestJson<{ rowVersion: number }>(`/api/v1/projects/${encode(id)}/gallery/${slot}`, {
      method: "DELETE",
      headers: { "if-match": String(rowVersion) },
    }),
  projects: (
    params: {
      search?: string;
      sort?: string;
      period?: ProjectPeriod;
      cursor?: string;
      limit?: number;
      projectTypes?: readonly ProjectType[];
      includeContained?: boolean;
      onlyRecommended?: boolean;
      authorId?: string;
      collectionId?: string;
      tags?: readonly string[];
    },
    reportFreshUntil?: (time: number) => void,
    options?: { revalidate?: boolean; signal?: AbortSignal },
  ) => {
    const tags = [...new Set((params.tags ?? []).map((tag) => tag.trim()).filter(Boolean))].sort();
    if (tags.length > MAX_SELECTED_TAGS) {
      return Promise.reject(new Error(`最多可同时筛选 ${MAX_SELECTED_TAGS} 个标签。`));
    }
    const query = new URLSearchParams();
    if (params.limit !== undefined && params.limit !== 25) query.set("limit", String(params.limit));
    if (params.search?.trim()) query.set("search", params.search.trim());
    if (params.sort && params.sort !== "published") query.set("sort", params.sort);
    if (params.period && params.period !== "7d" && (params.sort === "likes" || params.sort === "downloads")) {
      query.set("period", params.period);
    }
    if (params.cursor) query.set("cursor", params.cursor);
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
    return readPublicSnapshot<ProjectListResponse>(
      `/api/v1/projects${search ? `?${search}` : ""}`,
      reportFreshUntil,
      options?.revalidate,
      options?.signal,
    );
  },
  myProjects: () => requestJson<AuthorProjectListResponse>("/api/v1/me/projects"),
  authorDraftIdentity: (id: string, signal?: AbortSignal) =>
    requestJson<
      Pick<AuthorProject, "project" | "workingVersionId" | "rowVersion" | "publishedBaseline" | "remoteCheckerEnabled">
    >("/api/v1/projects/" + encode(id) + "/draft", { cache: "no-store", signal }),
  myRecommendations: () => requestJson<MyRecommendationsResponse>("/api/v1/me/recommendations"),
  subscriptions: () => requestJson<{ items: ProjectSummary[] }>("/api/v1/me/subscriptions"),
  authorSubmissions: (id: string) =>
    requestJson<AuthorSubmissionListResponse>(`/api/v1/me/projects/${encode(id)}/submissions`),
  experienceNotes: (id: string) => requestJson<ExperienceNotesResponse>(`/api/v1/me/experience-notes/${encode(id)}`),
  writeExperienceNote: (
    id: string,
    versionId: string,
    body: { expectedNote: ExperienceNote | null; rating?: number | null; comment?: string },
  ) =>
    jsonRequest<null>(
      "/api/v1/me/experience-notes/" + encode(id) + "/versions/" + encode(versionId),
      body.rating == null ? "DELETE" : "PUT",
      body,
    ),
  recommendations: () => requestJson<{ items: Recommendation[] }>("/api/v1/recommendations", {}, true),
  meState: (ids: string[]) => requestJson<MeStateResponse>(`/api/v1/me/state?ids=${encode(ids.join(","))}`),
  setLike: (id: string, liked: boolean) =>
    requestJson<null>(`/api/v1/me/likes/${encode(id)}`, { method: liked ? "PUT" : "DELETE" }),
  setSubscription: (id: string, subscribed: boolean) =>
    requestJson<null>(`/api/v1/me/subscriptions/${encode(id)}`, { method: subscribed ? "PUT" : "DELETE" }),
  createProject: (body: Record<string, unknown>, intent: string) =>
    jsonRequest<AuthorProject>("/api/v1/projects", "POST", body, { "Idempotency-Key": intent }),
  patchProject: (id: string, rowVersion: number, body: Record<string, unknown>) =>
    jsonRequest<{ rowVersion: number; versionId: string }>(`/api/v1/projects/${encode(id)}`, "PATCH", body, {
      "if-match": String(rowVersion),
    }),
  createVersion: (id: string, rowVersion: number, body: Record<string, unknown>) =>
    jsonRequest<{ rowVersion: number; versionId: string }>(`/api/v1/projects/${encode(id)}/versions`, "POST", body, {
      "if-match": String(rowVersion),
    }),
  deleteUnsubmittedDraft: (id: string, versionId: string, rowVersion: number) =>
    requestJson<void>(`/api/v1/projects/${encode(id)}/drafts/${encode(versionId)}`, {
      method: "DELETE",
      headers: { "if-match": String(rowVersion) },
    }),
  deleteProject: (id: string, rowVersion: number) =>
    requestJson<void>(`/api/v1/projects/${encode(id)}`, {
      method: "DELETE",
      headers: { "if-match": String(rowVersion) },
    }),
  setVisibility: (id: string, rowVersion: number, visibility: Visibility) =>
    jsonRequest<{ rowVersion: number }>(
      `/api/v1/projects/${encode(id)}/visibility`,
      "PATCH",
      { visibility },
      { "if-match": String(rowVersion) },
    ),
  setArchive: (id: string, rowVersion: number, archived: boolean) =>
    jsonRequest<{ rowVersion: number; archivedAt: string | null }>(
      `/api/v1/projects/${encode(id)}/archive`,
      "PATCH",
      { archived },
      { "if-match": String(rowVersion) },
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
    requestJson<DeleteProjectEntryResponse>(
      `/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/entries/${kind}/${encode(entryKey)}`,
      { method: "DELETE", headers: { "if-match": String(rowVersion) } },
    ),
  authorCover: (snapshotUrl: string) => requestBlob(snapshotUrl),
  uploadFile: (
    id: string,
    versionId: string,
    rowVersion: number,
    kind: "worldbook" | "regex" | "start" | "cover",
    file: File,
    crop?: CoverCrop,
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
    return requestJson<UploadResponse>(
      `/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/files/${kind}${query}`,
      {
        method: "PUT",
        headers: { "content-type": contentType, "if-match": String(rowVersion) },
        body: file,
      },
    );
  },
  withdrawSubmission: (id: string, submissionId: string, rowVersion: number) =>
    requestJson<{ rowVersion: number; submissionId: string; status: "superseded"; withdrawnAt: string }>(
      `/api/v1/projects/${encode(id)}/submissions/${encode(submissionId)}/withdraw`,
      { method: "POST", headers: { "if-match": String(rowVersion) } },
    ),
  reportProjectChange: async (projectId: string, versionId: string) => {
    type Evidence = {
      versionId: string;
      manifestHash: string;
      index: { entries: Array<{ kind: string; entryKey: string; contentHash: string }> };
    };
    const { current, previous } = await requestJson<{ current: Evidence; previous: Evidence }>(
      `/api/v1/projects/${encode(projectId)}/versions/${encode(versionId)}/change-evidence`,
    );
    const before = new Map(previous.index.entries.map((e) => [`${e.kind}:${e.entryKey}`, e.contentHash]));
    const after = new Map(current.index.entries.map((e) => [`${e.kind}:${e.entryKey}`, e.contentHash]));
    const keys = new Set([...before.keys(), ...after.keys()]);
    const changedEntries = [...keys].filter((key) => before.get(key) !== after.get(key)).length;
    if (!changedEntries) return;
    await jsonRequest("/api/v1/recommendations/changes", "POST", {
      projectId,
      projectVersionId: versionId,
      previousVersionId: previous.versionId,
      previousManifestHash: previous.manifestHash,
      currentManifestHash: current.manifestHash,
      changedEntries,
      totalEntries: keys.size,
    });
  },
  submitProject: (
    id: string,
    versionId: string,
    rowVersion: number,
    body: { gate?: "pass" | "warn" | "block"; checkerVersion?: string },
  ) =>
    jsonRequest<SubmitResponse>(`/api/v1/projects/${encode(id)}/versions/${encode(versionId)}/submit`, "POST", body, {
      "if-match": String(rowVersion),
    }),
  adminSubmissions: (status: string, cursor?: string) =>
    requestJson<AdminSubmissionListResponse>(
      `/api/v1/admin/submissions?status=${encode(status)}${cursor ? `&cursor=${encode(cursor)}` : ""}`,
    ),
  adminSubmission: (id: string) => requestJson<AdminSubmissionDetail>(`/api/v1/admin/submissions/${encode(id)}`),
  adminDiff: (id: string) => requestJson<SubmissionDiff>(`/api/v1/admin/submissions/${encode(id)}/diff`),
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
  ): Promise<{ flow: AuthFlowResponse; binding: string | null }> => {
    const { data, headers } = await requestJsonWithHeaders<AuthFlowResponse>("/api/v1/auth/flows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    return { flow: data, binding: headers.get("x-oauth-binding") };
  },
  authFlowStatus: (id: string, deviceCode?: string, binding?: string | null) =>
    requestJson<{
      status: "pending" | "authorized" | "redeemed" | "expired";
      expiresAt: string;
      error?: string | null;
    }>(`/api/v1/auth/flows/${encode(id)}${deviceCode ? `?deviceCode=${encode(deviceCode)}` : ""}`, {
      ...(binding ? { headers: { "x-oauth-binding": binding } } : {}),
    }),
  redeemFlow: (id: string, deviceCode: string, binding?: string | null) =>
    requestJson<{ token: string; expiresAt: string }>(`/api/v1/auth/flows/${encode(id)}/redeem`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(binding ? { "x-oauth-binding": binding } : {}),
      },
      body: JSON.stringify({ deviceCode }),
    }),
  clientVersion: (channel: "stable" | "staging" | "compatibility", signal?: AbortSignal) =>
    requestJson<{ channel: string; version: string; revision: string; publishedAt?: string }>(
      `/api/v1/client/version?channel=${encode(channel)}`,
      { signal },
      true,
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
    const generation = getSessionGeneration();
    const send = (turnstileHeaders: Record<string, string>) => {
      if (generation !== getSessionGeneration()) throw new Error("登录状态已变化，请重新获取。");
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
        if (!transient || retried) throw error;
        retried = true;
        return send({});
      }
    });
  },
  downloadFile: (url: string) => withTurnstileHeader((headers) => requestReleaseFile(url, headers)),
  adminProjects: (search?: string, cursor?: string, includeDeleted?: boolean) =>
    requestJson<AdminProjectList>(
      `/api/v1/admin/projects?limit=50${search ? `&search=${encode(search)}` : ""}${cursor ? `&cursor=${encode(cursor)}` : ""}${includeDeleted ? "&includeDeleted=true" : ""}`,
    ),
  restoreProject: (id: string, rowVersion: number) =>
    requestJson<{ ok: boolean; rowVersion: number; visibility: "private" }>(
      `/api/v1/admin/projects/${encode(id)}/restore`,
      {
        method: "POST",
        headers: { "If-Match": String(rowVersion) },
      },
    ),
  adminMembers: (cursor?: string) =>
    requestJson<AdminMemberList>(`/api/v1/admin/members${cursor ? `?cursor=${encode(cursor)}` : ""}`),
  adminSetRole: (id: string, role: "member" | "reviewer" | "owner") =>
    jsonRequest<{ ok: boolean }>(`/api/v1/admin/members/${encode(id)}/role`, "PUT", { role }),
  adminSetBan: (id: string, body: { banned: boolean; reason?: string }) =>
    jsonRequest<{ ok: boolean; bannedAt: string | null; banReason: string | null }>(
      `/api/v1/admin/members/${encode(id)}/ban`,
      "PUT",
      body,
    ),
  site: () => requestJson<SiteSettings>("/api/v1/site", {}, true),
  updateSite: (body: { siteContent?: JsonValue }) => jsonRequest<SiteSettings>("/api/v1/site", "PUT", body),
  auditEvents: (params: { action?: AuditAction; cursor?: string } = {}) => {
    const query = new URLSearchParams({ limit: "20" });
    if (params.action) query.set("action", params.action);
    if (params.cursor) query.set("cursor", params.cursor);
    return requestJson<AdminAuditList>(`/api/v1/admin/audit-events?${query}`);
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
  submissionToken: () => requestJson<SubmissionTokenStatusResponse>("/api/v1/me/submission-token"),
  rotateSubmissionToken: (expiresInDays: number) =>
    jsonRequest<RotateSubmissionTokenResponse>("/api/v1/me/submission-token", "PUT", { expiresInDays }),
  revokeSubmissionToken: () => requestJson<void>("/api/v1/me/submission-token", { method: "DELETE" }),
  logout: async () => {
    const generation = getSessionGeneration();
    await requestJson<void>("/api/v1/sessions/current", { method: "DELETE" });
    if (generation === getSessionGeneration()) setSessionToken(null);
  },
};
