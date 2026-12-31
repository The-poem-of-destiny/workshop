import type { DataEnv } from "../env";

const coverCacheControl = "public, max-age=0, must-revalidate";

// A reservation carries no user bytes. Its ETag is the capability to write this
// generation. The caller must persist the generation before reserving it and
// must never reserve a generation again after revocation starts.
export function reserveCoverReplica(bucket: R2Bucket, key: string): Promise<R2Object | null> {
  return bucket.put(key, crypto.randomUUID(), {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: "text/plain", cacheControl: "no-store" },
  });
}

export function copyCoverReplica(
  bucket: R2Bucket,
  key: string,
  reservationETag: string,
  bytes: ReadableStream | ArrayBuffer,
  contentType: string,
): Promise<R2Object | null> {
  return bucket.put(key, bytes, {
    onlyIf: { etagMatches: reservationETag },
    httpMetadata: { contentType, cacheControl: coverCacheControl },
  });
}

// The caller must confirm that no reservation PUT for this generation can
// arrive later. An outstanding conditional image PUT is safe: it either lands
// before this deletion or fails its ETag precondition after it.
export function deleteCoverReplica(bucket: R2Bucket, key: string): Promise<void> {
  return bucket.delete(key);
}

interface ReplicaEnv {
  DB: D1Database;
  R2: R2Bucket;
  PUBLIC_COVERS?: R2Bucket;
}

export async function replicatePublicCover(env: ReplicaEnv, projectId: string): Promise<void> {
  const bucket = env.PUBLIC_COVERS;
  if (!bucket) return;
  const key = `covers/${crypto.randomUUID()}`;
  const candidate = await env.DB.prepare(`INSERT INTO public_cover_replicas (project_id, object_key, phase)
    SELECT p.id, ?, 'reserving' FROM projects p
    WHERE p.id = ? AND p.visibility = 'public' AND p.deleted_at IS NULL AND p.published_version_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM assets a WHERE a.project_id = p.id AND a.kind = 'cover'
        AND ((a.id = p.published_cover_asset_id AND a.version_id IS NULL)
          OR (p.published_cover_asset_id IS NULL AND a.version_id = p.published_version_id)))
    ON CONFLICT(project_id) DO NOTHING RETURNING project_id`)
    .bind(key, projectId)
    .first();

  if (candidate) {
    const reservation = await reserveCoverReplica(bucket, key);
    if (!reservation) {
      if ((await bucket.head(key))?.customMetadata?.workshopReplica === retiredMarker) return;
      throw new Error("Public cover reservation collision");
    }
    const advanced = await env.DB.prepare(`UPDATE public_cover_replicas SET phase = 'copying', reservation_etag = ?
      WHERE project_id = ? AND object_key = ? AND phase = 'reserving'`)
      .bind(reservation.etag, projectId, key)
      .run();
    if (!advanced.meta.changes) return;
  }

  const asset = await env.DB.prepare(`SELECT c.object_key, c.reservation_etag, a.r2_key, a.mime
    FROM projects p JOIN assets a ON a.project_id = p.id
    JOIN public_cover_replicas c ON c.project_id = p.id
    WHERE p.id = ? AND c.phase = 'copying'
      AND p.visibility = 'public' AND p.deleted_at IS NULL AND p.published_version_id IS NOT NULL AND a.kind = 'cover'
      AND ((a.id = p.published_cover_asset_id AND a.version_id IS NULL)
        OR (p.published_cover_asset_id IS NULL AND a.version_id = p.published_version_id))
    LIMIT 1`)
    .bind(projectId)
    .first<{ object_key: string; reservation_etag: string | null; r2_key: string; mime: string }>();
  if (!asset || !asset.reservation_etag) return;
  const source = await env.R2.get(asset.r2_key);
  if (!source) return;
  try {
    const type = source.httpMetadata?.contentType ?? asset.mime;
    if (!type || !["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"].includes(type)) {
      return;
    }
    const copied = await copyCoverReplica(bucket, asset.object_key, asset.reservation_etag, source.body, type);
    if (!copied) {
      const existing = await bucket.head(asset.object_key);
      if (
        !existing ||
        existing.etag === asset.reservation_etag ||
        existing.size !== source.size ||
        existing.httpMetadata?.contentType !== type
      ) {
        return;
      }
    }
  } finally {
    if (!source.bodyUsed && !source.body.locked) await source.body.cancel().catch(() => {});
  }
  await env.DB.prepare(`UPDATE public_cover_replicas SET phase = 'ready'
    WHERE project_id = ? AND object_key = ? AND phase = 'copying'`)
    .bind(projectId, asset.object_key)
    .run();
}

// Keep the existing phase so an older Worker still leaves a fenced generation
// alone. Re-keying the D1 row atomically prevents even an older in-flight writer
// from publishing its reservation ETag: its UPDATE matches the original key.
const retiredPrefix = "revoked:";
const retiredMarker = "workshop-retired-image-generation";

async function fenceRetiredReplica(bucket: R2Bucket, key: string): Promise<boolean> {
  // There can be only one original reservation. If it wins between HEAD and
  // PUT, re-read its ETag and replace it conditionally. The marker is permanent:
  // deleting it would let a delayed If-None-Match reservation recreate the key.
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await bucket.head(key);
    if (current?.customMetadata?.workshopReplica === retiredMarker) return true;
    const marker = await bucket.put(key, retiredMarker, {
      onlyIf: current ? { etagMatches: current.etag } : new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: "text/plain", cacheControl: "no-store" },
      customMetadata: { workshopReplica: retiredMarker },
    });
    if (marker) return true;
  }
  return false;
}

async function withdrawReplicas(
  db: D1Database,
  bucket: R2Bucket | undefined,
  table: "public_cover_replicas" | "public_gallery_replicas",
  scope: string,
  args: Array<string | number>,
): Promise<boolean> {
  if (bucket) {
    const replicas = await db
      .prepare(`UPDATE ${table}
      SET object_key = CASE WHEN phase = 'reserving' AND instr(object_key, '${retiredPrefix}') <> 1
                            THEN '${retiredPrefix}' || object_key ELSE object_key END,
          phase = CASE WHEN phase = 'reserving' THEN 'reserving' ELSE 'withdrawing' END
      WHERE ${scope} RETURNING object_key, phase`)
      .bind(...args)
      .all<{ object_key: string; phase: "reserving" | "withdrawing" }>();
    for (const { object_key: key, phase } of replicas.results) {
      if (phase === "reserving") {
        if (!(await fenceRetiredReplica(bucket, key.slice(retiredPrefix.length)))) continue;
      } else {
        await deleteCoverReplica(bucket, key);
      }
      await db.prepare(`DELETE FROM ${table} WHERE object_key = ? AND phase = ?`).bind(key, phase).run();
    }
  }
  const pending = await db
    .prepare(`SELECT 1 FROM ${table} WHERE ${scope}`)
    .bind(...args)
    .first();
  return !pending;
}

export async function withdrawPublicCover(env: ReplicaEnv, projectId: string): Promise<boolean> {
  if (!env.PUBLIC_COVERS) return true;
  return withdrawReplicas(env.DB, env.PUBLIC_COVERS, "public_cover_replicas", "project_id = ?", [projectId]);
}

const galleryKinds = ["gallery_1", "gallery_2"] as const;
type GalleryKind = (typeof galleryKinds)[number];

async function replicateSlot(env: ReplicaEnv, bucket: R2Bucket, projectId: string, kind: GalleryKind) {
  const key = `covers/gallery/${crypto.randomUUID()}`;
  const candidate =
    await env.DB.prepare(`INSERT INTO public_gallery_replicas (project_id, kind, asset_id, object_key, phase)
    SELECT p.id, a.kind, a.id, ?, 'reserving' FROM projects p JOIN assets a ON a.project_id = p.id
    WHERE p.id = ? AND p.visibility = 'public' AND p.deleted_at IS NULL AND p.published_version_id IS NOT NULL
      AND a.kind = ? AND a.version_id IS NULL
      AND a.mime IN ('image/png', 'image/jpeg', 'image/webp')
    ON CONFLICT(project_id, kind) DO NOTHING RETURNING object_key`)
      .bind(key, projectId, kind)
      .first();

  if (candidate) {
    // Only the request that created the durable row may reserve this key. A
    // failed/ambiguous reservation must never be retried or withdrawn blindly.
    const reservation = await reserveCoverReplica(bucket, key);
    if (!reservation) {
      if ((await bucket.head(key))?.customMetadata?.workshopReplica === retiredMarker) return;
      throw new Error("Public gallery reservation collision");
    }
    const advanced = await env.DB.prepare(`UPDATE public_gallery_replicas SET phase = 'copying', reservation_etag = ?
      WHERE project_id = ? AND kind = ? AND object_key = ? AND phase = 'reserving'`)
      .bind(reservation.etag, projectId, kind, key)
      .run();
    if (!advanced.meta.changes) return;
  }

  const asset = await env.DB.prepare(`SELECT g.object_key, g.reservation_etag, a.r2_key, a.sha256, a.bytes, a.mime
    FROM public_gallery_replicas g JOIN assets a ON a.project_id = g.project_id AND a.id = g.asset_id
    WHERE g.project_id = ? AND g.kind = ? AND g.phase = 'copying'
      AND a.kind = g.kind AND a.version_id IS NULL`)
    .bind(projectId, kind)
    .first<{
      object_key: string;
      reservation_etag: string;
      r2_key: string;
      sha256: string;
      bytes: number;
      mime: string;
    }>();
  if (!asset) return;

  const source = await env.R2.get(asset.r2_key);
  if (!source) return;
  try {
    if (source.size !== asset.bytes) return;
    const copy = await bucket.put(asset.object_key, source.body, {
      onlyIf: { etagMatches: asset.reservation_etag },
      httpMetadata: { contentType: asset.mime, cacheControl: coverCacheControl },
      sha256: asset.sha256,
    });
    if (!copy) {
      // A retry can observe that the earlier conditional copy succeeded before
      // its D1 acknowledgement. Only recognize the complete expected image.
      const existing = await bucket.head(asset.object_key);
      if (
        existing?.size !== asset.bytes ||
        existing.httpMetadata?.contentType !== asset.mime ||
        existing.checksums.toJSON().sha256 !== asset.sha256
      )
        return;
    }
  } finally {
    if (!source.body.locked) await source.body.cancel();
  }
  await env.DB.prepare(`UPDATE public_gallery_replicas SET phase = 'ready'
    WHERE project_id = ? AND kind = ? AND object_key = ? AND phase = 'copying'`)
    .bind(projectId, kind, asset.object_key)
    .run();
}

export async function replicatePublicGallery(env: ReplicaEnv, projectId: string, slot?: number): Promise<void> {
  const bucket = env.PUBLIC_COVERS;
  if (!bucket) return;
  if (slot !== undefined) {
    const kind = galleryKinds[slot];
    if (kind !== undefined) await replicateSlot(env, bucket, projectId, kind);
    return;
  }
  for (const kind of galleryKinds) await replicateSlot(env, bucket, projectId, kind);
}

export async function withdrawPublicGallery(
  env: ReplicaEnv,
  projectId: string,
  slot?: number,
  expectedVersion?: number,
): Promise<boolean> {
  const bucket = env.PUBLIC_COVERS;
  const kind = slot === undefined ? null : galleryKinds[slot];
  if (kind === undefined) return true;
  const scope = `project_id = ?${kind === null ? "" : " AND kind = ?"}${
    expectedVersion === undefined
      ? ""
      : " AND EXISTS (SELECT 1 FROM projects p WHERE p.id = public_gallery_replicas.project_id AND p.row_version = ?)"
  }`;
  const binds: Array<string | number> = [projectId];
  if (kind !== null) binds.push(kind);
  if (expectedVersion !== undefined) binds.push(expectedVersion);
  return withdrawReplicas(env.DB, bucket, "public_gallery_replicas", scope, binds);
}

export async function backfillPublicImages(env: DataEnv, projectId: string) {
  if (!env.PUBLIC_COVERS || !env.PUBLIC_ASSETS_BASE_URL) return null;
  await replicatePublicCover(env, projectId);
  await replicatePublicGallery(env, projectId);
  const cover = await env.DB.prepare("SELECT phase FROM public_cover_replicas WHERE project_id = ?")
    .bind(projectId)
    .first<string>("phase");
  const gallery = await env.DB.prepare(
    "SELECT kind, phase FROM public_gallery_replicas WHERE project_id = ? ORDER BY kind",
  )
    .bind(projectId)
    .all<{ kind: string; phase: string }>();
  return { cover, gallery: gallery.results };
}
