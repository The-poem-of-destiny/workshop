import {
  type HomeResponse,
  type JsonValue,
  jsonValueSchema,
  type Recommendation,
  serializeAuditDetail,
  siteSettingsSchema,
} from "@workshop/contracts";
import { DEFAULT_COMMUNITY_INVITE_URL, discordAvatarUrl, parseDiscordInviteUrl } from "@workshop/domain";
import { getPublishedProjectsByIds, listPublishedProjects } from "./projects.js";
import { readRecommendationBatch } from "./recommendation-batches.js";
import { logStorageError } from "./stored-json.js";

interface RecommendationRow {
  id: string;
  curator_id: string;
  project_id: string;
  comment: string;
  project_version_id: string;
  curator_name: string;
  curator_avatar: string | null;
  curator_role: "member" | "reviewer" | "owner";
  is_featured_creator: number;
  expires_at: string | null;
}

interface PublicAssetOrigins {
  PUBLIC_ASSETS_BASE_URL?: string;
}

export async function getSiteContent(db: D1Database): Promise<unknown> {
  const row = await db
    .prepare("SELECT value FROM site_settings WHERE key = ?")
    .bind("site_content")
    .first<{ value: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.value) as unknown;
  } catch {
    return null;
  }
}

export async function getCommunityInviteUrl(db: D1Database): Promise<string> {
  const content = await getSiteContent(db);
  if (content && typeof content === "object" && "communityInviteUrl" in content) {
    const raw = (content as { communityInviteUrl?: unknown }).communityInviteUrl;
    if (typeof raw === "string") {
      const parsed = parseDiscordInviteUrl(raw);
      if (parsed.ok && parsed.value) return parsed.value;
    }
  }
  return DEFAULT_COMMUNITY_INVITE_URL;
}

export async function listRecommendations(db: D1Database, publicAssetsBaseUrl?: string): Promise<Recommendation[]> {
  const rows = await db
    .prepare(`
    SELECT r.id, r.curator_id, r.project_id, r.comment, r.project_version_id,
           COALESCE(u.global_name, u.username) AS curator_name, u.avatar AS curator_avatar,
           u.role AS curator_role, u.is_featured_creator, r.expires_at
    FROM recommendations r
    CROSS JOIN users u ON u.id = r.curator_id
    CROSS JOIN projects p ON p.id=r.project_id AND p.published_version_id=r.project_version_id
      AND p.visibility='public' AND p.deleted_at IS NULL AND p.archived_at IS NULL
    ORDER BY r.updated_at DESC
    LIMIT 20
  `)
    .all<RecommendationRow>();

  const projects = await getPublishedProjectsByIds(
    db,
    rows.results.map((row) => row.project_id),
    publicAssetsBaseUrl,
  );
  return rows.results.flatMap((row) => {
    const project = projects.get(row.project_id);
    if (!project || project.publishedVersionId !== row.project_version_id) return [];
    const tier =
      row.curator_role === "reviewer" || row.curator_role === "owner"
        ? ("editorial" as const)
        : row.is_featured_creator
          ? ("creator" as const)
          : ("player" as const);
    return [
      {
        id: row.id,
        curator: {
          id: row.curator_id,
          name: row.curator_name,
          avatarUrl: discordAvatarUrl(row.curator_id, row.curator_avatar),
        },
        comment: row.comment,
        projectVersionId: row.project_version_id,
        tier,
        expiresAt: row.expires_at,
        project,
      },
    ];
  });
}

async function getDiscovery(db: D1Database, publicAssetsBaseUrl?: string) {
  const batch = await readRecommendationBatch(db, undefined, publicAssetsBaseUrl);
  return {
    batchId: batch?.batchId ?? null,
    scheduledAt: batch?.scheduledAt ?? null,
    items:
      batch?.items.map((item) => ({ ...item.project, pool: item.pool, recommendations: item.recommendations })) ?? [],
  };
}

export async function getHome(
  db: D1Database,
  sort: "published" | "updated",
  origins?: PublicAssetOrigins,
  classifyError?: (reason: unknown) => { code: "quota_exceeded"; message: string; details?: string } | null,
  requestId?: string,
): Promise<HomeResponse> {
  const [site, discovery, projects] = await Promise.allSettled([
    getSiteContent(db).then((siteContent) => siteSettingsSchema.parse({ siteContent })),
    getDiscovery(db, origins?.PUBLIC_ASSETS_BASE_URL),
    listPublishedProjects(
      db,
      {
        limit: 25,
        sort,
        period: "all",
        projectType: [],
        tag: [],
        includeContained: false,
        onlyRecommended: false,
      },
      origins?.PUBLIC_ASSETS_BASE_URL,
    ),
  ]);
  function section<T>(name: "site" | "discovery" | "projects", result: PromiseSettledResult<T>, message: string) {
    if (result.status === "fulfilled") return { ok: true as const, data: result.value };
    logStorageError("home_section_failed", result.reason, { section: name, requestId });
    const classified = classifyError?.(result.reason);
    if (classified) return { ok: false as const, error: classified };
    return { ok: false as const, error: { code: "internal" as const, message } };
  }
  return {
    site: section("site", site, "Site unavailable"),
    discovery: section("discovery", discovery, "Discovery unavailable"),
    projects: section("projects", projects, "Projects unavailable"),
  };
}

export async function updateAdminSite(db: D1Database, actorId: string, siteContent: unknown) {
  const current = await db
    .prepare("SELECT key, value FROM site_settings WHERE key = 'site_content'")
    .all<{ key: string; value: string }>();
  const before: Record<string, JsonValue> = {};
  for (const row of current.results) {
    try {
      before[row.key] = jsonValueSchema.parse(JSON.parse(row.value));
    } catch {
      before[row.key] = row.value;
    }
  }
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  if (siteContent !== undefined) {
    statements.push(
      db
        .prepare(`
      INSERT INTO site_settings (key, value, updated_at, updated_by)
      VALUES ('site_content', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `)
        .bind(JSON.stringify(siteContent), now, actorId),
    );
  }
  const after = {
    ...(siteContent === undefined ? {} : { site_content: jsonValueSchema.parse(siteContent) }),
  };
  statements.push(
    db
      .prepare(`
    INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
    VALUES (?, 'site.update', 'site', 'site', ?, ?, ?)
  `)
      .bind(crypto.randomUUID(), actorId, serializeAuditDetail("site.update", { before, after }), now),
  );
  await db.batch(statements);
  return { siteContent };
}
