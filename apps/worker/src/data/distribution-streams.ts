import { type ClientAsset, clientChannelAsset, versionedCheckerAsset } from "../cache/public-cache";
import type { DataEnv } from "../env";
import { getClientChannel, getReleaseAssets } from "../storage/distribution.js";
import { getSessionByToken } from "../storage/sessions.js";
import { ACCOUNT_BANNED_MESSAGE } from "./auth-guard.js";
import { fetchImmutableObject } from "./read-cache.js";

function missingClientAsset(checker: boolean): Response {
  return Response.json(
    { error: { code: "not_found", message: checker ? "Checker asset not found" : "Client asset not found" } },
    { status: 404, headers: { "cache-control": "no-store" } },
  );
}

export async function distributionClientAsset(request: Request, env: DataEnv): Promise<Response> {
  const pathname = new URL(request.url).pathname;
  const ifNoneMatch = request.headers.get("if-none-match");
  const checker = versionedCheckerAsset(pathname);
  if (checker) return readClientAsset(checker, env, ifNoneMatch);
  const alias = clientChannelAsset(pathname);
  if (!alias) return missingClientAsset(pathname.startsWith("/client/checker/"));

  const current = await getClientChannel(env.DB, alias.channel);
  // Old channel records retain their exact URL and bytes during the rollout.
  // Once a pointer is enabled, a missing/invalid artifact must not serve mismatched legacy bytes.
  const response =
    current?.artifactFormat === undefined
      ? await readClientAsset(alias, env, ifNoneMatch)
      : current.artifactFormat === "sha256-v1" && /^[a-f0-9]{64}$/.test(current.revision)
        ? await readClientAsset({ ...alias, key: `client/v/${current.revision}/index.js` }, env, ifNoneMatch)
        : missingClientAsset(false);
  response.headers.set("x-workshop-client-release", "d1-pointer-v1");
  response.headers.set("x-workshop-client-authority", env.PUBLIC_ORIGIN ?? "");
  return response;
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

export async function download(
  request: Request,
  env: DataEnv,
  context: Pick<ExecutionContext, "waitUntil">,
): Promise<Response> {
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
    const object = await fetchImmutableObject(env, context, {
      r2Key: row.r2Key,
      sha256: row.sha256,
      identity: row.r2Key,
    });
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
