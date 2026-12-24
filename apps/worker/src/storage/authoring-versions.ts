import { type PatchProject, type Session, serializeAuditDetail } from "@workshop/contracts";
import {
  markWorldbookNames,
  resolveWorldbookDlcCategory,
  sanitizeWorldbookGroupName,
  validateProjectContent,
  WORKSHOP_LIMITS,
} from "@workshop/domain";
import {
  getWorkingVersion,
  type VersionResult,
  type VersionValues,
  versionValues,
  type WorkingVersionRow,
} from "./authoring-model.js";

export interface StoredAssetSpec {
  kind: string;
  r2Key: string;
  sha256: string;
  bytes: number;
  mime: string;
}

function extensionForMime(mime: string): string {
  const known: Record<string, string> = {
    "application/json": "json",
    "application/zip": "zip",
    "text/plain": "txt",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  return known[mime] ?? "bin";
}

export function assetKey(projectId: string, kind: string, sha256: string, mime: string): string {
  const ext = extensionForMime(mime);
  return kind === "cover" ? `covers/${projectId}/${sha256}.${ext}` : `projects/${projectId}/${kind}-${sha256}.${ext}`;
}

export async function sha256Hex(body: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", body);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class WorldbookMetadataSyncError extends Error {}

export async function prepareReformattedWorldbookAsset(
  r2: R2Bucket,
  projectId: string,
  asset: StoredAssetSpec,
  previous: { projectType: string; title: string },
  next: { projectType: string; title: string },
): Promise<StoredAssetSpec | null> {
  if (
    resolveWorldbookDlcCategory(previous.projectType) === resolveWorldbookDlcCategory(next.projectType) &&
    sanitizeWorldbookGroupName(previous.title) === sanitizeWorldbookGroupName(next.title)
  ) {
    return null;
  }
  const object = await r2.get(asset.r2Key);
  if (!object) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(await object.text());
  } catch {
    return null;
  }
  const changed = markWorldbookNames(
    raw,
    { projectType: next.projectType, projectTitle: next.title },
    { projectType: previous.projectType, projectTitle: previous.title },
  );
  if (!changed) return null;
  const validation = validateProjectContent(raw, "worldbook", {
    projectType: next.projectType,
    projectTitle: next.title,
  });
  if (!validation.valid) throw new WorldbookMetadataSyncError(validation.error);
  const body = new TextEncoder().encode(JSON.stringify(raw)).buffer;
  if (body.byteLength > WORKSHOP_LIMITS.projectUploadBytes) {
    throw new WorldbookMetadataSyncError("更新标题或分类后世界书文件超过 10 MiB 限制");
  }
  const sha256 = await sha256Hex(body);
  const r2Key = assetKey(projectId, "worldbook", sha256, asset.mime);
  await r2.put(r2Key, body, { httpMetadata: { contentType: asset.mime } });
  return { kind: "worldbook", r2Key, sha256, bytes: body.byteLength, mime: asset.mime };
}

async function syncDraftWorldbookAsset(
  db: D1Database,
  r2: R2Bucket | undefined,
  projectId: string,
  current: WorkingVersionRow,
  values: VersionValues,
): Promise<{ previousR2Key: string; asset: VersionAssetInput } | null> {
  if (!r2 || !current.working_version_id) return null;
  const row = await db
    .prepare("SELECT kind, r2_key, sha256, bytes, mime FROM assets WHERE version_id = ? AND kind = 'worldbook'")
    .bind(current.working_version_id)
    .first<{ kind: string; r2_key: string; sha256: string; bytes: number; mime: string }>();
  if (!row) return null;
  const asset = await prepareReformattedWorldbookAsset(
    r2,
    projectId,
    { kind: row.kind, r2Key: row.r2_key, sha256: row.sha256, bytes: row.bytes, mime: row.mime },
    { projectType: current.version_project_type, title: current.version_title },
    { projectType: values.projectType, title: values.title },
  );
  return asset ? { previousR2Key: row.r2_key, asset } : null;
}

export async function patchProject(
  db: D1Database,
  session: Session,
  projectId: string,
  expectedVersion: number,
  input: PatchProject,
  r2?: R2Bucket,
): Promise<VersionResult | null> {
  const current = await getWorkingVersion(db, projectId, session);
  if (!current || current.row_version !== expectedVersion || !current.working_version_id) return null;
  if (current.working_version_frozen) return null;
  if (current.published_version_id !== null && current.visibility !== "public") return null;
  const values = versionValues(current, input);
  const updatedWorldbook = await syncDraftWorldbookAsset(db, r2, projectId, current, values);
  const now = new Date().toISOString();
  const tags = JSON.stringify(values.tags);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE projects SET row_version = row_version + 1,
        updated_at = CASE WHEN published_version_id IS NULL OR published_version_id = working_version_id THEN ? ELSE updated_at END
        WHERE id = ? AND row_version = ? AND working_version_id = ? AND deleted_at IS NULL AND archived_at IS NULL
          AND (published_version_id IS NULL OR (published_version_id <> working_version_id AND visibility = 'public'))
          AND NOT EXISTS (SELECT 1 FROM submissions WHERE version_id = projects.working_version_id)`)
      .bind(now, projectId, expectedVersion, current.working_version_id),
    db
      .prepare(`UPDATE project_versions
      SET title = ?, summary = ?, changelog = ?, description = ?, project_type = ?, included_types = ?,
          tags = ?, schema_version = ?, version_label = ?, requirements = ?,
          variable_usage = ?, author_token_estimate = ?, cover_position_x = ?, cover_position_y = ?, cover_zoom = ?, discord_thread_url = ?
      WHERE id = ? AND changes() = 1`)
      .bind(
        values.title,
        values.summary,
        values.changelog,
        values.description,
        values.projectType,
        JSON.stringify(values.includedTypes),
        tags,
        values.schemaVersion,
        values.versionLabel,
        values.requirements,
        values.variableUsage,
        values.authorTokenEstimate,
        values.coverPositionX,
        values.coverPositionY,
        values.coverZoom,
        values.discordThreadUrl,
        current.working_version_id,
      ),
    db
      .prepare(`INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
      SELECT ?, 'project.patch', 'project', ?, ?, ?, ?
      WHERE changes() = 1`)
      .bind(
        crypto.randomUUID(),
        projectId,
        session.userId,
        serializeAuditDetail("project.patch", { fields: Object.keys(input), rowVersion: expectedVersion + 1 }),
        now,
      ),
  ];
  if (updatedWorldbook) {
    statements.push(
      db
        .prepare(`UPDATE assets SET r2_key = ?, sha256 = ?, bytes = ?, created_at = ?
        WHERE version_id = ? AND kind = 'worldbook' AND r2_key = ?
          AND changes() = 1
          AND EXISTS (
            SELECT 1 FROM projects
            WHERE id = ? AND row_version = ? AND working_version_id = ? AND deleted_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM submissions WHERE version_id = ?)
          )`)
        .bind(
          updatedWorldbook.asset.r2Key,
          updatedWorldbook.asset.sha256,
          updatedWorldbook.asset.bytes,
          now,
          current.working_version_id,
          updatedWorldbook.previousR2Key,
          projectId,
          expectedVersion + 1,
          current.working_version_id,
          current.working_version_id,
        ),
    );
  }
  const [updated] = await db.batch(statements);
  if (!updated || updated.meta.changes === 0) return null;
  return { rowVersion: expectedVersion + 1, versionId: current.working_version_id };
}

interface VersionCounts {
  worldbook: number;
  regex: number;
  start: number;
}

export type VersionAssetInput = StoredAssetSpec;

interface VersionOptions {
  versionId?: string;
  counts?: VersionCounts;
  assets?: VersionAssetInput[];
}

export async function addVersion(
  db: D1Database,
  session: Session,
  current: WorkingVersionRow,
  expectedVersion: number,
  values: VersionValues,
  options: VersionOptions = {},
): Promise<VersionResult | null> {
  const versionId = options.versionId ?? crypto.randomUUID();
  const counts = options.counts ?? { worldbook: 0, regex: 0, start: 0 };
  const now = new Date().toISOString();
  const tags = JSON.stringify(values.tags);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE projects SET working_version_id = ?, row_version = row_version + 1,
        updated_at = CASE WHEN published_version_id IS NULL OR published_version_id = ? THEN ? ELSE updated_at END
      WHERE id = ? AND row_version = ? AND working_version_id = ? AND deleted_at IS NULL AND archived_at IS NULL
        AND (published_version_id IS NULL OR visibility = 'public')`)
      .bind(versionId, versionId, now, current.id, expectedVersion, current.working_version_id),
    db
      .prepare(`INSERT INTO project_versions
      (id, project_id, version_no, title, summary, changelog, description, project_type, included_types,
       schema_version, version_label, requirements, variable_usage, author_token_estimate, cover_position_x, cover_position_y, cover_zoom,
       discord_thread_url, tags, worldbook_count, regex_count, start_count, created_by, created_at)
      SELECT ?, ?, (SELECT COALESCE(MAX(version_no), 0) + 1 FROM project_versions WHERE project_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM projects
        WHERE id = ? AND row_version = ? AND working_version_id = ?
      )`)
      .bind(
        versionId,
        current.id,
        current.id,
        values.title,
        values.summary,
        values.changelog,
        values.description,
        values.projectType,
        JSON.stringify(values.includedTypes),
        values.schemaVersion,
        values.versionLabel,
        values.requirements,
        values.variableUsage,
        values.authorTokenEstimate,
        values.coverPositionX,
        values.coverPositionY,
        values.coverZoom,
        values.discordThreadUrl,
        tags,
        counts.worldbook,
        counts.regex,
        counts.start,
        session.userId,
        now,
        current.id,
        expectedVersion + 1,
        versionId,
      ),
  ];
  for (const asset of options.assets ?? []) {
    statements.push(
      db
        .prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM projects WHERE id = ? AND working_version_id = ?)
          AND NOT EXISTS (SELECT 1 FROM submissions WHERE version_id = ?)`)
        .bind(
          crypto.randomUUID(),
          current.id,
          versionId,
          asset.kind,
          asset.r2Key,
          asset.sha256,
          asset.bytes,
          asset.mime,
          current.id,
          versionId,
          versionId,
        ),
    );
  }
  const [updated] = await db.batch(statements);
  if (!updated || updated.meta.changes === 0) return null;
  return { rowVersion: expectedVersion + 1, versionId };
}

export async function createVersion(
  db: D1Database,
  session: Session,
  projectId: string,
  expectedVersion: number,
  input: PatchProject,
  r2?: R2Bucket,
): Promise<VersionResult | null> {
  const current = await getWorkingVersion(db, projectId, session);
  if (!current || current.row_version !== expectedVersion) return null;
  const values = versionValues(current, input);
  const sourceAssets = current.working_version_id
    ? await db
        .prepare("SELECT kind, r2_key, sha256, bytes, mime FROM assets WHERE version_id = ?")
        .bind(current.working_version_id)
        .all<{ kind: string; r2_key: string; sha256: string; bytes: number; mime: string }>()
    : { results: [] };
  const assets: VersionAssetInput[] = [];
  for (const asset of sourceAssets.results) {
    const base: VersionAssetInput = {
      kind: asset.kind,
      r2Key: asset.r2_key,
      sha256: asset.sha256,
      bytes: asset.bytes,
      mime: asset.mime,
    };
    if (r2 && asset.kind === "worldbook") {
      const updated = await prepareReformattedWorldbookAsset(
        r2,
        projectId,
        base,
        { projectType: current.version_project_type, title: current.version_title },
        { projectType: values.projectType, title: values.title },
      );
      assets.push(updated ?? base);
    } else {
      assets.push(base);
    }
  }
  return addVersion(db, session, current, expectedVersion, values, {
    counts: {
      worldbook: current.version_worldbook_count ?? 0,
      regex: current.version_regex_count ?? 0,
      start: current.version_start_count ?? 0,
    },
    assets,
  });
}

export interface VersionAccess {
  id: string;
  project_id: string;
  version_no: number;
  working_version_id: string | null;
}

export async function getVersionForProject(
  db: D1Database,
  projectId: string,
  versionId: string,
  session: Session,
): Promise<VersionAccess | null> {
  return db
    .prepare(`SELECT r.id, r.project_id, r.version_no, p.working_version_id
    FROM project_versions r JOIN projects p ON p.id = r.project_id
    WHERE r.id = ? AND r.project_id = ? AND p.deleted_at IS NULL
      AND p.working_version_id = r.id
      AND (p.published_version_id IS NULL OR p.published_version_id <> r.id)
      AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.version_id = r.id)
      AND (p.author_id = ? OR ? = 'owner')`)
    .bind(versionId, projectId, session.userId, session.role)
    .first<VersionAccess>();
}

export async function countRecentMetadataMutations(
  db: D1Database,
  projectId: string,
  userId: string,
  cutoffIso: string,
): Promise<number> {
  const count = await db
    .prepare(`
      SELECT
        (SELECT COUNT(*) FROM audit_events WHERE target_id = ? AND actor_id = ?
          AND action = 'project.patch' AND created_at > ?)
        + (SELECT COUNT(*) FROM project_versions WHERE project_id = ? AND created_by = ? AND created_at > ?) AS total
    `)
    .bind(projectId, userId, cutoffIso, projectId, userId, cutoffIso)
    .first<{ total: number }>();
  return count?.total ?? 0;
}

export async function listVersionsChangeEvidenceRows(db: D1Database, projectId: string, versionIds: [string, string]) {
  const rows = await db
    .prepare("SELECT id, manifest_hash, entry_index FROM project_versions WHERE project_id = ? AND id IN (?, ?)")
    .bind(projectId, versionIds[0], versionIds[1])
    .all<{ id: string; manifest_hash: string | null; entry_index: string | null }>();
  return rows.results;
}

export async function getSubmissionBaselineForVersion(
  db: D1Database,
  projectId: string,
  versionId: string,
): Promise<string | null> {
  const row = await db
    .prepare(`
      SELECT status, base_published_version_id
      FROM submissions
      WHERE project_id = ? AND version_id = ?
      ORDER BY submitted_at DESC, id DESC
      LIMIT 1
    `)
    .bind(projectId, versionId)
    .first<{ status: string; base_published_version_id: string | null }>();
  if (!row || (row.status !== "pending" && row.status !== "checking" && row.status !== "approved")) {
    return null;
  }
  return row.base_published_version_id;
}
