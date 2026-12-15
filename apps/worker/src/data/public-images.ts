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
    if (!reservation) throw new Error("Public cover reservation collision");
    await env.DB.prepare(`UPDATE public_cover_replicas SET phase = 'copying', reservation_etag = ?
      WHERE project_id = ? AND object_key = ? AND phase = 'reserving'`)
      .bind(reservation.etag, projectId, key)
      .run();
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

// False means an unconditional reservation is still in flight or uncertain.
// The D1 guard also rejects any mutation that races a new generation.
export async function withdrawPublicCover(env: ReplicaEnv, projectId: string): Promise<boolean> {
  const bucket = env.PUBLIC_COVERS;
  if (!bucket) return true;
  const replica = await env.DB.prepare(`UPDATE public_cover_replicas SET phase = 'withdrawing'
    WHERE project_id = ? AND phase <> 'reserving' RETURNING object_key`)
    .bind(projectId)
    .first<{ object_key: string }>();
  if (!replica) {
    const pending = await env.DB.prepare("SELECT 1 FROM public_cover_replicas WHERE project_id = ?")
      .bind(projectId)
      .first();
    return !pending;
  }
  await deleteCoverReplica(bucket, replica.object_key);
  await env.DB.prepare(`DELETE FROM public_cover_replicas
    WHERE project_id = ? AND object_key = ? AND phase = 'withdrawing'`)
    .bind(projectId, replica.object_key)
    .run();
  return true;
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
    if (!reservation) throw new Error("Public gallery reservation collision");
    await env.DB.prepare(`UPDATE public_gallery_replicas SET phase = 'copying', reservation_etag = ?
      WHERE project_id = ? AND kind = ? AND object_key = ? AND phase = 'reserving'`)
      .bind(reservation.etag, projectId, kind, key)
      .run();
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

// A reserving row may still have a PUT in flight. Leave it fenced. A copying
// row can be deleted: its conditional image PUT cannot land after deletion.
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
  if (bucket) {
    const replicas = await env.DB.prepare(`UPDATE public_gallery_replicas SET phase = 'withdrawing'
      WHERE ${scope} AND phase <> 'reserving' RETURNING object_key`)
      .bind(...binds)
      .all<{ object_key: string }>();
    for (const replica of replicas.results) {
      await deleteCoverReplica(bucket, replica.object_key);
      await env.DB.prepare(`DELETE FROM public_gallery_replicas
        WHERE object_key = ? AND phase = 'withdrawing'`)
        .bind(replica.object_key)
        .run();
    }
  }
  const pending = await env.DB.prepare(`SELECT 1 FROM public_gallery_replicas WHERE ${scope}`)
    .bind(...binds)
    .first();
  return !pending;
}
