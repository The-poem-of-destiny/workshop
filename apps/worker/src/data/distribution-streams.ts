import { WORKSHOP_LIMITS } from "@workshop/domain";
import { type ClientAsset, clientChannelAsset, versionedCheckerAsset } from "../cache/public-cache";
import { getReleaseAssets } from "../storage/distribution.js";
import { bannerSourceUrl, getBanner, projectBanner, readBannerState, updateAdminSite } from "../storage/home.js";
import { getSessionByToken } from "../storage/sessions.js";
import { ACCOUNT_BANNED_MESSAGE } from "./auth-guard.js";
import { replicatePublicBanner, withdrawPublicBanner } from "./public-images.js";
import { type DataEnv, fetchImmutableObject } from "./storage-guard.js";
import { streamImage, UploadLimitError } from "./streaming-image.js";
import { type StagedStream, stageStream, UploadStreamReadError } from "./streaming-staging.js";

export async function distributionBannerUpload(request: Request, env: DataEnv): Promise<Response> {
  const error = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status, headers: { "cache-control": "private, no-store" } });
  const authorization = request.headers.get("authorization");
  const session = authorization?.startsWith("Bearer ")
    ? await getSessionByToken(env.DB, authorization.slice(7), env.SESSION_HASH_SECRET)
    : null;
  if (!session) return error(401, "unauthorized", "Login required");
  if (session.banned) return error(403, "account_banned", ACCOUNT_BANNED_MESSAGE);
  if (!session.policyAccepted || session.role !== "owner") return error(403, "forbidden", "Owner role required");
  const mime = (request.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
  if (!["image/png", "image/jpeg", "image/webp"].includes(mime))
    return error(415, "unsupported_media_type", "Unsupported content type");
  if (!request.body) return error(400, "bad_request", "Empty banner");
  const current = await readBannerState(env.DB);
  const image = streamImage(request.body, WORKSHOP_LIMITS.bannerUploadBytes);
  let staged: StagedStream;
  try {
    staged = await stageStream(
      env.R2,
      image.body,
      WORKSHOP_LIMITS.bannerUploadBytes,
      Number(request.headers.get("content-length")),
    );
  } catch (cause) {
    if (
      cause instanceof UploadLimitError ||
      (cause instanceof RangeError && cause.message === "Upload exceeds staging size")
    )
      return error(413, "payload_too_large", "Banner is too large");
    if (cause instanceof UploadStreamReadError) return error(400, "bad_request", "Banner 上传读取中断，请重试");
    throw cause;
  }
  try {
    const { bytes, dimensions, sha256 } = await image.result;
    if (!bytes) return error(400, "bad_request", "Empty banner");
    if (!dimensions || dimensions.mime !== mime)
      return error(400, "bad_request", "无法识别 Banner 图片格式或格式与类型不匹配");
    if (dimensions.width > WORKSHOP_LIMITS.coverMaxDimension || dimensions.height > WORKSHOP_LIMITS.coverMaxDimension)
      return error(413, "payload_too_large", "Banner 尺寸不能超过 4096×4096");
    const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";
    const key = `banners/${sha256}.${ext}`;
    const imageUrl = `/api/v1/public-assets/${key}`;
    const banner = { ...projectBanner(current), imageUrl };
    await staged.copyTo(key, { httpMetadata: { contentType: mime } });
    if (
      (imageUrl !== bannerSourceUrl(current) && !(await withdrawPublicBanner(env, current))) ||
      !(await updateAdminSite(env.DB, session.userId, { banner, current }, undefined))
    ) {
      return error(409, "conflict", "Banner changed or is being updated; refresh and try again");
    }
    await replicatePublicBanner(env, imageUrl);
    return Response.json(
      { banner: await getBanner(env.DB, env) },
      { status: 201, headers: { "cache-control": "private, no-store" } },
    );
  } finally {
    await staged.dispose();
  }
}

function missingClientAsset(checker: boolean): Response {
  return Response.json(
    { error: { code: "not_found", message: checker ? "Checker asset not found" : "Client asset not found" } },
    { status: 404, headers: { "cache-control": "no-store" } },
  );
}

export function distributionClientAsset(request: Request, env: DataEnv): Promise<Response> | Response {
  const pathname = new URL(request.url).pathname;
  const asset = versionedCheckerAsset(pathname) ?? clientChannelAsset(pathname);
  return asset
    ? readClientAsset(asset, env, request.headers.get("if-none-match"))
    : missingClientAsset(pathname.startsWith("/client/checker/"));
}

export async function readClientAsset(
  asset: ClientAsset,
  env: DataEnv,
  ifNoneMatch?: string | null,
): Promise<Response> {
  const object = await env.R2.get(asset.key);
  if (!object) return missingClientAsset(asset.key.startsWith("checker/"));
  const headers = new Headers({
    "content-type": asset.contentType,
    "access-control-allow-origin": "*",
    "cross-origin-resource-policy": "cross-origin",
    "x-content-type-options": "nosniff",
    "cache-control": asset.immutable ? "public, max-age=31536000, immutable" : "no-store",
    etag: object.httpEtag,
  });
  const etagMatched = Boolean(
    ifNoneMatch?.split(",").some((value) => {
      const candidate = value.trim();
      return candidate === "*" || candidate.replace(/^W\//, "") === object.httpEtag.replace(/^W\//, "");
    }),
  );
  if (etagMatched) {
    await object.body.cancel();
    return new Response(null, { status: 304, headers });
  }
  return new Response(object.body, { headers });
}

export async function download(request: Request, env: DataEnv, context: ExecutionContext): Promise<Response> {
  const headers = { "cache-control": "private, no-store" };
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  const session = token ? await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET) : null;
  if (!session)
    return Response.json({ error: { code: "unauthorized", message: "Login required" } }, { status: 401, headers });
  if (session.banned)
    return Response.json(
      { error: { code: "account_banned", message: ACCOUNT_BANNED_MESSAGE } },
      { status: 403, headers },
    );
  if (!session.policyAccepted)
    return Response.json(
      { error: { code: "forbidden", message: "请先阅读并同意工坊使用政策并完成准入问答" } },
      { status: 403, headers },
    );
  const match = /^\/api\/v1\/downloads\/([^/]+)\/([^/]+)\/(worldbook|regex|start)$/.exec(new URL(request.url).pathname);
  const missing = () =>
    Response.json({ error: { code: "not_found", message: "Download not found" } }, { status: 404, headers });
  if (!match || request.method !== "GET") return missing();
  let projectId: string;
  let versionId: string;
  try {
    projectId = decodeURIComponent(match[1]!);
    versionId = decodeURIComponent(match[2]!);
  } catch {
    return missing();
  }
  const release = await getReleaseAssets(env.DB, projectId, versionId, session);
  const row = release?.files.find((file) => file.kind === match[3]);
  if (!row) return missing();
  const cacheable =
    /^[a-f0-9]{64}$/.test(row.sha256) && row.r2Key.split("/").pop()?.includes(`-${row.sha256}.`) === true;
  let body: ReadableStream<Uint8Array>;
  if (cacheable) {
    const object = await fetchImmutableObject(context, { r2Key: row.r2Key, sha256: row.sha256, identity: row.r2Key });
    if (!object.ok || !object.body) {
      await object.body?.cancel().catch(() => {});
      return missing();
    }
    body = object.body;
  } else {
    const object = await env.R2.get(row.r2Key);
    if (!object) return missing();
    body = object.body;
  }
  const currentSession = await getSessionByToken(env.DB, token, env.SESSION_HASH_SECRET);
  const current =
    currentSession && !currentSession.banned && currentSession.policyAccepted
      ? await getReleaseAssets(env.DB, projectId, versionId, currentSession)
      : null;
  if (
    !current?.files.some((file) => file.kind === row.kind && file.r2Key === row.r2Key && file.sha256 === row.sha256)
  ) {
    await body.cancel().catch(() => {});
    return missing();
  }
  return new Response(body, {
    headers: {
      ...headers,
      "content-type": row.mime,
      "content-length": String(row.bytes),
      "content-disposition": `attachment; filename="${row.r2Key.split("/").pop() ?? "download"}"`,
    },
  });
}
