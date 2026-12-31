import { projectPreviewSchema } from "@workshop/contracts";
import { PUBLIC_READ_PATH, type PublicRead } from "../cache/public-cache";
import type { DataEnv } from "../env";
import { loadProjectPreview } from "../storage/content-index";
import type { ProjectPreviewTarget } from "./contracts";
import { publicProjection } from "./public-projections";
import { fetchCached, noStore } from "./read-cache";

const PUBLIC_CACHE_IDENTITY = { kind: "public" } as const;

export async function fetchPublic(
  env: DataEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  method: string,
  read: PublicRead,
  requestId?: string,
): Promise<Response> {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { "cache-control": "private, no-store", allow: "GET, HEAD" } });
  }
  return fetchCached(
    env,
    ctx,
    read.category,
    PUBLIC_READ_PATH + read.pathname,
    read.search,
    PUBLIC_CACHE_IDENTITY,
    () => publicProjection(read.operation, env, requestId),
    method === "HEAD",
  );
}

export async function fetchProjectPreview(
  env: DataEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  target: ProjectPreviewTarget,
  _requestId?: string,
): Promise<Response> {
  if (!target.r2Key || !target.sha256) return noStore(404, "Project preview not found");
  if (
    !target.projectId ||
    !target.versionId ||
    !/^[a-f0-9]{64}$/.test(target.sha256) ||
    !Number.isSafeInteger(target.entryCount) ||
    target.entryCount < 0 ||
    (target.kind !== "worldbook" && target.kind !== "regex" && target.kind !== "start")
  ) {
    return noStore(400, "Invalid read properties");
  }
  const path = `/preview/v1/${encodeURIComponent(target.projectId)}/${encodeURIComponent(target.versionId)}/${target.kind}/${target.sha256}`;
  return fetchCached(env, ctx, "internal", path, "", { kind: "preview", target }, async () => {
    const preview = await loadProjectPreview(env.R2, target);
    return preview ? Response.json(projectPreviewSchema.parse(preview)) : noStore(404, "Project preview not found");
  });
}
