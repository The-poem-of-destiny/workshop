import {
  type CompanionVersionInput,
  type CompanionVersionRecord,
  companionVersionRecordSchema,
  type Session,
  type StartupBlockSource,
  serializeAuditDetail,
} from "@workshop/contracts";
import type { UserAgentBucket } from "@workshop/domain";
import type { AuthenticatedSession } from "./sessions";

interface ReleaseRow {
  version_id: string;
  manifest_hash: string | null;
  kind: string;
  r2_key: string;
  sha256: string;
  bytes: number;
  mime: string;
}

export async function getReleaseAssets(db: D1Database, projectId: string, versionId: string | null, session: Session) {
  const rows = await db
    .prepare(`
    SELECT r.id AS version_id, r.manifest_hash,
           a.kind, a.r2_key, a.sha256, a.bytes, a.mime
    FROM projects p
    JOIN project_versions r ON r.id = p.published_version_id
    JOIN assets a ON a.version_id = r.id
    WHERE p.id = ?
      AND (? IS NULL OR p.published_version_id = ?)
      AND p.deleted_at IS NULL
      AND (p.visibility = 'public' OR p.author_id = ? OR ? IN ('reviewer', 'owner'))
      AND a.kind IN ('worldbook', 'regex', 'start')
    ORDER BY a.kind
  `)
    .bind(projectId, versionId, versionId, session.userId, session.role)
    .all<ReleaseRow>();

  if (rows.results.length === 0) return null;
  const first = rows.results[0]!;
  return {
    versionId: first.version_id,
    manifestHash: first.manifest_hash,
    files: rows.results.map((row) => ({
      kind: row.kind as "worldbook" | "regex" | "start",
      sha256: row.sha256,
      bytes: row.bytes,
      mime: row.mime,
      r2Key: row.r2_key,
    })),
  };
}

export function releaseDownloads(
  projectId: string,
  versionId: string,
  files: ReadonlyArray<{ kind: "worldbook" | "regex" | "start" }>,
) {
  return files.map(({ kind }) => ({
    kind,
    url: `/api/v1/downloads/${encodeURIComponent(projectId)}/${encodeURIComponent(versionId)}/${kind}`,
  }));
}

/** One caller-generated UUID per logical acquisition; retries reuse it, file GETs never count.
 * At most 128 distinct acquisitions per user/version/UTC day bounds deduplication storage.
 * Authorization and publication are rechecked in the same SQL statement as accounting.
 */
export async function recordAcquisition(
  db: D1Database,
  session: AuthenticatedSession,
  projectId: string,
  versionId: string | null,
  acquisitionId: string,
): Promise<"ok" | "conflict" | "not_found" | "rate_limited"> {
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const insert = db
    .prepare(`
    INSERT INTO download_daily_stats(user_id,project_id,project_version_id,day_key,count,first_downloaded_at,last_downloaded_at,acquisition_ids)
    SELECT ?,p.id,?,?,1,?,?,json_array(?) FROM projects p
    JOIN users u ON u.id = ?
    WHERE p.id = ? AND p.published_version_id = ? AND p.deleted_at IS NULL
      AND (p.visibility = 'public' OR p.author_id = u.id OR u.role IN ('reviewer','owner'))
      AND EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash = ? AND s.user_id = u.id
        AND s.session_version = ? AND s.revoked_at IS NULL AND s.expires_at > ?)
      AND NOT EXISTS(SELECT 1 FROM download_daily_stats previous, json_each(previous.acquisition_ids) ids
        WHERE previous.user_id = u.id AND previous.project_id = p.id AND ids.value = ?)
    ON CONFLICT(user_id,project_version_id,day_key) DO UPDATE SET
      count = count + 1, last_downloaded_at = excluded.last_downloaded_at,
      acquisition_ids = json_insert(acquisition_ids,'$[#]',json_extract(excluded.acquisition_ids,'$[0]'))
    WHERE count < 128 AND NOT EXISTS(SELECT 1 FROM json_each(acquisition_ids)
      WHERE value = json_extract(excluded.acquisition_ids,'$[0]'))
  `)
    .bind(
      session.userId,
      versionId,
      day,
      now,
      now,
      acquisitionId,
      session.userId,
      projectId,
      versionId,
      session.tokenHash,
      session.sessionVersion,
      now,
      acquisitionId,
    );
  if (versionId !== null && ((await insert.run()).meta.changes ?? 0) > 0) return "ok";
  const replay = await db
    .prepare(`SELECT d.project_version_id AS version_id,
    CASE WHEN p.deleted_at IS NULL AND p.published_version_id = d.project_version_id
      AND (p.visibility = 'public' OR p.author_id = u.id OR u.role IN ('reviewer','owner'))
      THEN 1 ELSE 0 END AS available
    FROM download_daily_stats d, json_each(d.acquisition_ids) ids
    JOIN projects p ON p.id = d.project_id JOIN users u ON u.id = d.user_id
    JOIN sessions s ON s.user_id = u.id AND s.token_hash = ?
    WHERE d.user_id = ? AND d.project_id = ? AND ids.value = ?
      AND s.revoked_at IS NULL AND s.session_version = ? AND s.expires_at > ?`)
    .bind(session.tokenHash, session.userId, projectId, acquisitionId, session.sessionVersion, now)
    .first<{ version_id: string; available: number }>();
  if (replay) return replay.available && replay.version_id === versionId ? "ok" : "conflict";
  if (versionId === null) return "not_found";
  const quota = await db
    .prepare(`SELECT 1 FROM download_daily_stats d
      JOIN projects p ON p.id = d.project_id JOIN users u ON u.id = d.user_id
      JOIN sessions s ON s.user_id = u.id AND s.token_hash = ?
      WHERE d.user_id = ? AND d.project_id = ? AND d.project_version_id = ? AND d.day_key = ? AND d.count >= 128
        AND p.deleted_at IS NULL AND p.published_version_id = d.project_version_id
        AND (p.visibility = 'public' OR p.author_id = u.id OR u.role IN ('reviewer','owner'))
        AND s.revoked_at IS NULL AND s.session_version = ? AND s.expires_at > ?`)
    .bind(session.tokenHash, session.userId, projectId, versionId, day, session.sessionVersion, now)
    .first();
  return quota ? "rate_limited" : "not_found";
}

export interface ClientChannel {
  revision: string;
  version: string;
  buildTokenHash?: string;
  size?: number;
  sha256?: string;
  publishedAt?: string;
  artifactFormat?: "sha256-v1";
  previous?: Omit<ClientChannel, "previous">;
}

const BUILD_TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
const BUILD_TOKEN_PATTERN = /^[0-9A-Za-z_-]{16,128}$/;

export async function verifyClientBuildToken(
  expectedHash: string | undefined,
  token: string | undefined,
): Promise<boolean> {
  if (!expectedHash || !BUILD_TOKEN_HASH_PATTERN.test(expectedHash)) return false;
  if (!token || !BUILD_TOKEN_PATTERN.test(token)) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const actualHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actualHash.length !== expectedHash.length) return false;
  let mismatch = 0;
  for (let index = 0; index < actualHash.length; index += 1) {
    mismatch |= actualHash.charCodeAt(index) ^ expectedHash.charCodeAt(index);
  }
  return mismatch === 0;
}

type ClientChannels = Record<string, ClientChannel>;

async function getClientChannels(db: D1Database): Promise<ClientChannels> {
  const row = await db
    .prepare("SELECT value FROM site_settings WHERE key = 'client_channels'")
    .first<{ value: string }>();
  if (!row) return {};
  const parsed = JSON.parse(row.value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid client channel registry");
  }
  return parsed as ClientChannels;
}

export async function getClientChannel(db: D1Database, channel: string): Promise<ClientChannel | null> {
  if (channel !== "stable" && channel !== "staging" && channel !== "compatibility") return null;
  const channels = await getClientChannels(db);
  return Object.hasOwn(channels, channel) ? (channels[channel] ?? null) : null;
}

export async function getCompanionVersion(
  db: D1Database,
  scriptId: string,
  version?: string,
): Promise<CompanionVersionRecord | null> {
  const key = version === undefined ? `companion:latest:${scriptId}` : `companion:version:${scriptId}:${version}`;
  const row = await db.prepare("SELECT value FROM site_settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row ? companionVersionRecordSchema.parse(JSON.parse(row.value)) : null;
}

export async function publishCompanionVersion(
  db: D1Database,
  actorId: string,
  scriptId: string,
  version: string,
  input: CompanionVersionInput,
): Promise<{ status: "created" | "existing" | "conflict"; record: CompanionVersionRecord }> {
  const record: CompanionVersionRecord = {
    ...input,
    scriptId,
    version,
    releaseId: crypto.randomUUID(),
    publishedAt: new Date().toISOString(),
  };
  const key = `companion:version:${scriptId}:${version}`;
  const value = JSON.stringify(record);
  // The exact record's unique releaseId guards both effects in the same D1
  // transaction. Replays (including concurrent ones) never move latest backwards.
  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO site_settings (key, value, updated_at, updated_by)
      VALUES (?, ?, ?, ?)`)
      .bind(key, value, record.publishedAt, actorId),
    db
      .prepare(`INSERT INTO site_settings (key, value, updated_at, updated_by)
      SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM site_settings WHERE key = ? AND value = ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
        updated_by = excluded.updated_by`)
      .bind(`companion:latest:${scriptId}`, value, record.publishedAt, actorId, key, value),
    db
      .prepare(`INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'companion.publish', 'companion_script', ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM site_settings WHERE key = ? AND value = ?)`)
      .bind(
        record.releaseId,
        scriptId,
        actorId,
        serializeAuditDetail("companion.publish", { version }),
        record.publishedAt,
        key,
        value,
      ),
  ]);
  const stored = await getCompanionVersion(db, scriptId, version);
  if (!stored) throw new Error("Companion version registration missing after transaction");
  const status =
    stored.releaseId === record.releaseId
      ? "created"
      : stored.displayName === input.displayName && stored.downloadUrl === input.downloadUrl
        ? "existing"
        : "conflict";
  return { status, record: stored };
}

export async function recordStartupBlockDaily(
  db: D1Database,
  day: string,
  source: StartupBlockSource,
  bucket: UserAgentBucket,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO startup_block_daily (day, source, engine, major, platform, count)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(day, source, engine, major, platform) DO UPDATE SET count = count + 1`,
    )
    .bind(day, source, bucket.engine, bucket.major, bucket.platform)
    .run();
}
