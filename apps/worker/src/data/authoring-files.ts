import { coverCropSchema, ERROR_STATUS, type ErrorCode, uploadKindSchema } from "@workshop/contracts";
import {
  fitsProjectImageDimensions,
  ifMatchVersion,
  PROJECT_IMAGE_ERRORS,
  PROJECT_IMAGE_FORMATS,
  type ProjectContentValidation,
  WORKSHOP_LIMITS,
} from "@workshop/domain";
import { INTERNAL_REQUEST_ID_HEADER, logEvent } from "../observability.js";
import { isStorageQuotaError } from "../quota-error.js";
import { getVersionAsset, type UploadResult, upsertStreamedAsset } from "../storage/authoring-assets.js";
import { getAuthoringProject } from "../storage/authoring-model.js";
import { getVersionForProject } from "../storage/authoring-versions.js";
import { uploadGalleryImage } from "../storage/project-gallery.js";
import type { AuthenticatedSession } from "../storage/sessions.js";
import { isMaintenanceUnavailableError } from "../write-barrier.js";
import {
  ACCOUNT_BANNED_MESSAGE,
  AUTHOR_GUILD_REQUIRED_MESSAGE,
  POLICY_REQUIRED_MESSAGE,
  requireAuthorWriteSession,
  requirePolicySession,
} from "./auth-guard.js";
import { replicatePublicGallery, withdrawPublicGallery } from "./public-images.js";
import type { DataEnv } from "./storage-guard.js";
import { streamImage, UploadLimitError } from "./streaming-image.js";
import { type StagedStream, stageStream, UploadStreamReadError } from "./streaming-staging.js";

function hashContentStream(source: ReadableStream<Uint8Array>): {
  body: ReadableStream<Uint8Array>;
  digest: Promise<string>;
} {
  const digest = new crypto.DigestStream("SHA-256");
  void digest.digest.catch(() => {});
  const writer = digest.getWriter();
  const reader = source.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) {
          await writer.close();
          controller.close();
        } else {
          await writer.write(next.value);
          controller.enqueue(next.value);
        }
      } catch (error) {
        await reader.cancel(error).catch(() => {});
        await writer.abort(error).catch(() => {});
        controller.error(error);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
      await writer.abort(reason).catch(() => {});
    },
  });
  const hash = digest.digest.then((value) =>
    [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
  );
  void hash.catch(() => {});
  return { body, digest: hash };
}

const ALLOWED_MIME: Record<string, readonly string[]> = {
  worldbook: ["application/json", "text/plain"],
  regex: ["application/json", "text/plain"],
  start: ["application/json", "text/plain"],
  cover: PROJECT_IMAGE_FORMATS.map(({ mime }) => mime),
};

function errorResponse(code: ErrorCode, message: string, details?: unknown): Response {
  return Response.json(
    {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    },
    { status: ERROR_STATUS[code] },
  );
}

function versionConflictResponse(resource: string, expectedVersion: number | null, currentVersion: number): Response {
  return errorResponse("precondition_failed", "Resource version does not match", {
    resource,
    expectedVersion,
    currentVersion,
  });
}

function emptyBodyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.close();
    },
  });
}

async function persistNormalizedContent(
  env: DataEnv,
  response: Response,
  projectId: string,
  revisionId: string,
  version: number,
  kind: "worldbook" | "start",
  mime: string,
) {
  if (!response.body) throw new Error("Normalized content body missing");
  const normalized = hashContentStream(response.body);
  const output = await stageStream(
    env.R2,
    normalized.body,
    WORKSHOP_LIMITS.projectUploadBytes,
    Number(response.headers.get("content-length")),
  );
  try {
    return await upsertStreamedAsset(
      env.DB,
      env.R2,
      projectId,
      revisionId,
      version,
      kind,
      await normalized.digest,
      output.bytes,
      mime,
      Number(response.headers.get("x-entry-count")),
      output.copyTo.bind(output),
    );
  } finally {
    await output.dispose().catch(() => {});
  }
}

function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function handleGetVersionFile(
  env: DataEnv,
  session: AuthenticatedSession,
  projectId: string,
  versionId: string,
  rawKind: string,
  head: boolean,
): Promise<Response> {
  const kind = uploadKindSchema.safeParse(rawKind);
  if (!kind.success) return errorResponse("bad_request", "Unsupported file kind");
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (!project) return errorResponse("not_found", "Project not found");
  const lookup = await getVersionAsset(env.DB, project.id, versionId, kind.data);
  if (lookup.kind === "missing_revision") return errorResponse("not_found", "Revision not found");
  if (lookup.kind === "missing_asset") return errorResponse("not_found", "Asset not found");
  const object = await env.R2.get(lookup.r2_key);
  if (!object) return errorResponse("not_found", "Asset not found");
  const headers = {
    "content-type": lookup.mime,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
  if (head) {
    await object.body.cancel().catch(() => {});
    return new Response(null, { headers });
  }
  return new Response(object.body, { headers });
}

async function stageValidatedContentUpload(
  request: Request,
  env: DataEnv,
  projectId: string,
  revisionId: string,
  expectedVersion: number,
  kind: "worldbook" | "regex" | "start",
  declaredLength: number,
  maxBytes: number,
  sizeError: string,
  mime: string,
  projectType?: string,
  projectTitle?: string,
): Promise<UploadResult | Response | null> {
  if (!request.body) return errorResponse("bad_request", "项目 JSON 无法解析");
  const hashed = hashContentStream(request.body);
  let staged: StagedStream;
  try {
    staged = await stageStream(env.R2, hashed.body, maxBytes, declaredLength);
  } catch (error) {
    if (error instanceof RangeError && error.message === "Upload exceeds staging size")
      return errorResponse("payload_too_large", sizeError);
    if (error instanceof UploadStreamReadError) return errorResponse("bad_request", "上传内容读取中断，请重试");
    throw error;
  }
  try {
    const id = env.CONTENT_SERVICE.idFromName(`content-validator:${projectId}`);
    const shouldNormalize = kind === "worldbook" || kind === "start";
    const endpoint = shouldNormalize ? "normalize-content" : "validate-stream";
    const query = new URLSearchParams({
      kind,
      ...(shouldNormalize ? { projectId } : {}),
      ...(kind === "worldbook" && projectType ? { projectType } : {}),
      ...(kind === "worldbook" && projectTitle ? { projectTitle } : {}),
    });
    const response = await env.CONTENT_SERVICE.get(id).fetch(
      `https://content-service/${endpoint}?${query.toString()}`,
      {
        method: "POST",
        body: await staged.open(),
      },
    );
    if (!response.ok) throw new Error("Content validation service unavailable");
    const count = response.headers.get("x-entry-count");
    if ((kind === "worldbook" || kind === "start") && count !== null) {
      return await persistNormalizedContent(env, response, projectId, revisionId, expectedVersion, kind, mime);
    }
    const validation = (await response.json()) as ProjectContentValidation;
    if (!validation.valid) return errorResponse("bad_request", validation.error);
    return await upsertStreamedAsset(
      env.DB,
      env.R2,
      projectId,
      revisionId,
      expectedVersion,
      kind,
      await hashed.digest,
      staged.bytes,
      mime,
      validation.entryCount,
      staged.copyTo.bind(staged),
    );
  } finally {
    await staged.dispose().catch(() => {});
  }
}

async function stageCoverUpload(
  request: Request,
  env: DataEnv,
  projectId: string,
  revisionId: string,
  expectedVersion: number,
  declaredLength: number,
  maxBytes: number,
  sizeError: string,
  mime: string,
): Promise<UploadResult | Response | null> {
  // Older clients send just the bytes. A supplied crop must be complete and valid before staging.
  const query = new URL(request.url).searchParams;
  const fields = Object.keys(coverCropSchema.shape);
  const values = Object.fromEntries(
    fields.map((key) => {
      const parts = query.getAll(key);
      return [key, parts.length === 1 && parts[0]?.trim() ? Number(parts[0]) : undefined];
    }),
  );
  const crop = fields.some((key) => query.has(key)) ? coverCropSchema.safeParse(values) : null;
  if (crop && !crop.success) return errorResponse("bad_request", "封面构图参数无效");
  const image = streamImage(request.body ?? emptyBodyStream(), maxBytes);
  let staged: StagedStream;
  try {
    staged = await stageStream(env.R2, image.body, maxBytes, declaredLength);
  } catch (error) {
    if (
      error instanceof UploadLimitError ||
      (error instanceof RangeError && error.message === "Upload exceeds staging size")
    )
      return errorResponse("payload_too_large", sizeError);
    if (error instanceof UploadStreamReadError) return errorResponse("bad_request", "封面上传读取中断，请重试");
    throw error;
  }
  try {
    const { sha256, dimensions } = await image.result;
    if (!dimensions || dimensions.mime !== mime)
      return errorResponse("bad_request", "Image format does not match content type");
    if (!fitsProjectImageDimensions(dimensions.width, dimensions.height))
      return errorResponse("payload_too_large", PROJECT_IMAGE_ERRORS.coverDimensions);
    return await upsertStreamedAsset(
      env.DB,
      env.R2,
      projectId,
      revisionId,
      expectedVersion,
      "cover",
      sha256,
      staged.bytes,
      mime,
      undefined,
      staged.copyTo.bind(staged),
      crop?.data,
    );
  } finally {
    await staged.dispose().catch(() => {});
  }
}

async function handlePutVersionFile(
  request: Request,
  env: DataEnv,
  session: AuthenticatedSession,
  projectId: string,
  versionId: string,
  rawKind: string,
): Promise<Response> {
  const parsedKind = uploadKindSchema.safeParse(rawKind);
  if (!parsedKind.success) return errorResponse("bad_request", "Unsupported file kind");
  const expectedVersion = ifMatchVersion(request.headers.get("if-match"));
  if (expectedVersion === null) return errorResponse("precondition_failed", "If-Match is required");
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (!project) return errorResponse("not_found", "Project not found");
  if (expectedVersion !== project.row_version)
    return versionConflictResponse("project", expectedVersion, project.row_version);
  if (project.archived_at !== null) return errorResponse("conflict", "作品已归档，更新内容前请先取消归档");
  if (project.published_version_id !== null && project.visibility !== "public")
    return errorResponse("conflict", "作品已设为私有，更新内容前请先公开展示");
  const revision = await getVersionForProject(env.DB, project.id, versionId, session);
  if (!revision) return errorResponse("not_found", "Revision not found");

  const declaredLength = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declaredLength) || declaredLength <= 0)
    return errorResponse("bad_request", "Content-Length required");
  const maxBytes =
    parsedKind.data === "cover" ? WORKSHOP_LIMITS.projectImageUploadBytes : WORKSHOP_LIMITS.projectUploadBytes;
  const sizeError = parsedKind.data === "cover" ? PROJECT_IMAGE_ERRORS.coverBytes : "File exceeds 10 MiB limit";
  if (declaredLength > maxBytes) return errorResponse("payload_too_large", sizeError);
  const mime = (request.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
  if (!ALLOWED_MIME[parsedKind.data]?.includes(mime))
    return errorResponse("unsupported_media_type", "Unsupported content type");

  const result =
    parsedKind.data === "cover"
      ? await stageCoverUpload(
          request,
          env,
          project.id,
          revision.id,
          expectedVersion,
          declaredLength,
          maxBytes,
          sizeError,
          mime,
        )
      : await stageValidatedContentUpload(
          request,
          env,
          project.id,
          revision.id,
          expectedVersion,
          parsedKind.data,
          declaredLength,
          maxBytes,
          sizeError,
          mime,
          project.project_type,
          project.title,
        );
  if (result instanceof Response) return result;
  if (!result) {
    const latest = await getAuthoringProject(env.DB, project.id, session);
    if (latest && latest.row_version !== expectedVersion)
      return versionConflictResponse("project", expectedVersion, latest.row_version);
    return errorResponse("conflict", "Revision is no longer editable");
  }
  return Response.json(result);
}

async function handlePutGalleryImage(
  request: Request,
  env: DataEnv,
  session: AuthenticatedSession,
  projectId: string,
  rawSlot: string,
): Promise<Response> {
  const project = await getAuthoringProject(env.DB, projectId, session);
  if (!project) return errorResponse("not_found", "Project not found");
  if (project.archived_at !== null) return errorResponse("conflict", "作品已归档，编辑画廊前请先取消归档");
  const expectedVersion = ifMatchVersion(request.headers.get("if-match"));
  if (expectedVersion === null || expectedVersion !== project.row_version)
    return versionConflictResponse("project", expectedVersion, project.row_version);
  const declaredLength = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declaredLength) || declaredLength <= 0)
    return errorResponse("bad_request", "Content-Length required");
  if (declaredLength > WORKSHOP_LIMITS.projectImageUploadBytes)
    return errorResponse("payload_too_large", PROJECT_IMAGE_ERRORS.galleryBytes);
  const mime = (request.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
  if (!ALLOWED_MIME.cover!.includes(mime)) return errorResponse("unsupported_media_type", "Unsupported content type");

  const image = streamImage(request.body ?? emptyBodyStream(), WORKSHOP_LIMITS.projectImageUploadBytes);
  let staged: StagedStream;
  try {
    staged = await stageStream(env.R2, image.body, WORKSHOP_LIMITS.projectImageUploadBytes, declaredLength);
  } catch (error) {
    if (
      error instanceof UploadLimitError ||
      (error instanceof RangeError && error.message === "Upload exceeds staging size")
    )
      return errorResponse("payload_too_large", PROJECT_IMAGE_ERRORS.galleryBytes);
    if (error instanceof UploadStreamReadError) return errorResponse("bad_request", "预览图上传读取中断，请重试");
    throw error;
  }
  const slot = Number(rawSlot);
  let result: Awaited<ReturnType<typeof uploadGalleryImage>>;
  try {
    const metadata = await image.result;
    result = await uploadGalleryImage(
      env.DB,
      session,
      project.id,
      slot,
      expectedVersion,
      { ...metadata, copyTo: staged.copyTo.bind(staged) },
      mime,
      () => withdrawPublicGallery(env, project.id, slot, expectedVersion),
      (error) => isMaintenanceUnavailableError(error) || isStorageQuotaError(error),
    );
  } finally {
    await staged.dispose().catch(() => {});
  }
  if (result.kind === "conflict") {
    const latest = await getAuthoringProject(env.DB, project.id, session);
    return versionConflictResponse("project", expectedVersion, latest?.row_version ?? project.row_version);
  }
  if (result.kind === "invalid") return errorResponse("bad_request", result.message);
  if (result.kind === "withdrawal_pending")
    return errorResponse("conflict", "Public gallery withdrawal pending; retry");
  await replicatePublicGallery(env, project.id, slot).catch((error) => {
    // The original and its row are already committed; the private bucket
    // still serves the current image through the public authorization route.
    logEvent("error", "public_gallery_replication_failed", {
      requestId: request.headers.get(INTERNAL_REQUEST_ID_HEADER) ?? undefined,
      projectId: project.id,
      slot,
      error,
    });
  });
  return Response.json({
    rowVersion: result.rowVersion,
    sha256: result.sha256,
    bytes: result.bytes,
    mime: result.mime,
  });
}

function authGuardError(auth: { kind: "unauthorized" | "banned" | "forbidden" | "author_guild_required" }): Response {
  if (auth.kind === "unauthorized") return errorResponse("unauthorized", "Login required");
  if (auth.kind === "banned") return errorResponse("account_banned", ACCOUNT_BANNED_MESSAGE);
  if (auth.kind === "author_guild_required") {
    return errorResponse("forbidden", AUTHOR_GUILD_REQUIRED_MESSAGE, { reason: "author_guild_required" });
  }
  return errorResponse("forbidden", POLICY_REQUIRED_MESSAGE);
}

export async function authoringFilesFetch(request: Request, env: DataEnv): Promise<Response> {
  const authorization = request.headers.get("authorization") ?? undefined;
  const { pathname } = new URL(request.url);
  const versionMatch = /^\/api\/v1\/projects\/([^/]+)\/versions\/([^/]+)\/files\/([^/]+)$/.exec(pathname);
  if (versionMatch) {
    const projectId = decodeParam(versionMatch[1]!);
    const versionId = decodeParam(versionMatch[2]!);
    const kind = decodeParam(versionMatch[3]!);
    if (request.method === "GET" || request.method === "HEAD") {
      const auth = await requirePolicySession(env, authorization, { allowSubmissionToken: true });
      if (auth.kind !== "ok") return authGuardError(auth);
      return handleGetVersionFile(env, auth.session, projectId, versionId, kind, request.method === "HEAD");
    }
    if (request.method === "PUT") {
      const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
      if (auth.kind !== "ok") return authGuardError(auth);
      return handlePutVersionFile(request, env, auth.session, projectId, versionId, kind);
    }
  }
  const galleryMatch = /^\/api\/v1\/projects\/([^/]+)\/gallery\/([^/]+)$/.exec(pathname);
  if (galleryMatch && request.method === "PUT") {
    const auth = await requireAuthorWriteSession(env, authorization, { allowSubmissionToken: true });
    if (auth.kind !== "ok") return authGuardError(auth);
    return handlePutGalleryImage(
      request,
      env,
      auth.session,
      decodeParam(galleryMatch[1]!),
      decodeParam(galleryMatch[2]!),
    );
  }
  const auth = await requirePolicySession(env, authorization);
  if (auth.kind !== "ok") return authGuardError(auth);
  return errorResponse("not_found", "Not found");
}
