import {
  DEFAULT_PROJECT_PERIOD,
  type ProjectDetail,
  type ProjectListQuery,
  type ProjectSummary,
  projectDetailSchema,
  projectListResponseSchema,
} from "@workshop/contracts";
import { discordAvatarUrl, presetTagGroup } from "@workshop/domain";
import {
  parseAuthorTokenEstimate,
  parseIncludedTypes,
  parseRequirements,
  parseTags,
  parseTokenEstimate,
  parseVariableUsage,
  summarizeAuthorTokenEstimate,
} from "./authoring-model.js";
import { listPublicCollectionsForProject } from "./collections.js";
import { sha256Hex } from "./identity.js";

interface ProjectRow {
  id: string;
  title: string;
  summary: string | null;
  changelog: string | null;
  description: string | null;
  project_type: ProjectSummary["projectType"];
  included_types: string;
  visibility: "public" | "private";
  archived_at: string | null;
  published_at: string | null;
  updated_at: string;
  downloads_count: number;
  likes_count: number;
  subscriptions_count: number;
  author_id: string;
  author_name: string;
  author_avatar: string | null;
  tags: string;
  worldbook_count: number;
  regex_count: number;
  start_count: number;
  schema_version: string | null;
  version_label: string | null;
  requirements: string | null;
  token_estimate: string | null;
  author_token_estimate: string | null;
  cover_position_x: number;
  cover_position_y: number;
  cover_zoom: number;
  discord_thread_url: string | null;
  cover_key: string | null;
  public_cover_key: string | null;
  published_version_id: string | null;
  gallery: string;
  editorial_recommended: number;
  recommendations_count: number;
  catalog_score?: number;
  catalog_total?: number;
}

const PUBLIC_UPDATED_AT = "COALESCE(p.published_updated_at, p.published_at, r.created_at)";

const SELECT_PROJECT = `
  SELECT
    p.id, r.title, r.summary, r.changelog, r.description, r.project_type, r.included_types,
    p.visibility, p.archived_at, p.published_at, ${PUBLIC_UPDATED_AT} AS updated_at, p.published_version_id,
    p.downloads_count, p.likes_count, p.subscriptions_count,
    u.id AS author_id,
    COALESCE(u.global_name, u.username) AS author_name,
    u.avatar AS author_avatar,
    r.tags, r.worldbook_count, r.regex_count, r.start_count,
    r.schema_version,
    r.version_label, r.requirements, r.token_estimate, r.author_token_estimate,
    r.cover_position_x, r.cover_position_y, r.cover_zoom,
    r.discord_thread_url,
    COALESCE(
      (
        SELECT a.r2_key
        FROM assets a
        WHERE a.id = p.published_cover_asset_id
          AND a.project_id = p.id
          AND a.version_id IS NULL
          AND a.kind = 'cover'
      ),
      (
        SELECT a.r2_key
        FROM assets a
        WHERE a.version_id = p.published_version_id AND a.kind = 'cover'
        LIMIT 1
      )
    ) AS cover_key,
    (SELECT c.object_key FROM public_cover_replicas c WHERE c.project_id = p.id AND c.phase = 'ready') AS public_cover_key,
    COALESCE(
      (
        SELECT json_group_array(json_object(
          'slot', CASE g.kind WHEN 'gallery_1' THEN 0 ELSE 1 END,
          'key', g.r2_key,
          'publicKey', replica.object_key
        ) ORDER BY g.kind)
        FROM assets g
        LEFT JOIN public_gallery_replicas replica ON replica.project_id = g.project_id
          AND replica.kind = g.kind AND replica.asset_id = g.id AND replica.phase = 'ready'
        WHERE g.project_id = p.id AND g.version_id IS NULL AND g.kind IN ('gallery_1','gallery_2')
      ),
      '[]'
    ) AS gallery,
    EXISTS (
      SELECT 1 FROM recommendations er
      JOIN users eu ON eu.id = er.curator_id
      WHERE p.archived_at IS NULL
        AND er.project_id = p.id
        AND er.project_version_id = p.published_version_id
        AND er.expires_at IS NOT NULL
        AND er.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        AND eu.role IN ('reviewer', 'owner')
        AND er.curator_id <> p.author_id
        AND trim(er.comment) <> ''
    ) AS editorial_recommended,
    (
      SELECT COUNT(*) FROM recommendations rc
      WHERE p.archived_at IS NULL
        AND rc.project_id = p.id
        AND rc.project_version_id = p.published_version_id
        AND rc.curator_id <> p.author_id
        AND trim(rc.comment) <> ''
        AND rc.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')
    ) AS recommendations_count`;

const PROJECT_SOURCE = "projects p";
const PROJECT_JOINS = `
  JOIN users u ON u.id = p.author_id
  JOIN project_versions r ON r.id = p.published_version_id
`;

const PUBLIC_PROJECT = `
  p.visibility = 'public'
  AND p.published_version_id IS NOT NULL
  AND p.deleted_at IS NULL
`;

function publicImageUrl(key: string, publicKey: string | null, baseUrl?: string): string {
  return baseUrl && publicKey ? `${baseUrl.replace(/\/$/, "")}/${publicKey}` : `/api/v1/public-assets/${key}`;
}

function parseGallery(value: string, baseUrl?: string): ProjectSummary["gallery"] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) =>
      typeof item === "object" && item !== null && typeof item.slot === "number" && typeof item.key === "string"
        ? [
            {
              slot: item.slot,
              url: publicImageUrl(item.key, typeof item.publicKey === "string" ? item.publicKey : null, baseUrl),
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}

const avatarUrl = discordAvatarUrl;

function toSummary(row: ProjectRow, publicAssetsBaseUrl?: string): ProjectSummary {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    changelog: row.changelog,
    description: row.description,
    author: {
      id: row.author_id,
      name: row.author_name,
      avatarUrl: avatarUrl(row.author_id, row.author_avatar),
    },
    projectType: row.project_type,
    includedTypes: parseIncludedTypes(row.included_types),
    tags: parseTags(row.tags),
    entries: {
      worldbook: row.worldbook_count,
      regex: row.regex_count,
      start: row.start_count,
    },
    schemaVersion: row.schema_version,
    discordThreadUrl: row.discord_thread_url,
    versionLabel: row.version_label,
    coverPositionX: row.cover_position_x,
    coverPositionY: row.cover_position_y,
    coverZoom: row.cover_zoom,
    counts: {
      downloads: row.downloads_count,
      likes: row.likes_count,
      subscriptions: row.subscriptions_count,
      recommendations: row.recommendations_count,
    },
    editorialRecommended: Boolean(row.editorial_recommended),
    coverUrl: row.cover_key ? publicImageUrl(row.cover_key, row.public_cover_key, publicAssetsBaseUrl) : null,
    gallery: parseGallery(row.gallery, publicAssetsBaseUrl),
    visibility: row.visibility,
    archivedAt: row.archived_at,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    publishedVersionId: row.published_version_id,
    authorTokenEstimate: summarizeAuthorTokenEstimate(parseAuthorTokenEstimate(row.author_token_estimate)),
  };
}

function toDetail(
  row: ProjectRow,
  collections: ProjectDetail["collections"],
  publicAssetsBaseUrl?: string,
): ProjectDetail {
  const fullAuthorTokenEstimate = parseAuthorTokenEstimate(row.author_token_estimate);
  return {
    ...toSummary(row, publicAssetsBaseUrl),
    requirements: parseRequirements(row.requirements),
    tokenEstimate: parseTokenEstimate(row.token_estimate),
    authorTokenEstimate: fullAuthorTokenEstimate,
    discordThreadUrl: row.discord_thread_url,
    collections,
  };
}

interface CatalogCursor {
  scope: string;
  asOf: string;
  value: string | number;
  id: string;
  total: number;
}

function cursorScope(query: ProjectListQuery): Promise<string> {
  return sha256Hex(
    JSON.stringify([
      query.sort,
      query.sort === "likes" || query.sort === "downloads" ? (query.period ?? DEFAULT_PROJECT_PERIOD) : "all",
      query.projectType,
      query.includeContained,
      query.onlyRecommended,
      query.authorId ?? null,
      query.collectionId ?? null,
      query.tag,
      query.search ?? null,
    ]),
  );
}

function encodeCursor(cursor: CatalogCursor): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(cursor))));
}

function decodeCursor(cursor: string | undefined, query: ProjectListQuery, scope: string): CatalogCursor | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(cursor), (char) => char.charCodeAt(0))),
    ) as Partial<CatalogCursor>;
    const numeric = query.sort === "likes" || query.sort === "downloads";
    if (
      parsed.scope === scope &&
      typeof parsed.id === "string" &&
      typeof parsed.asOf === "string" &&
      Number.isFinite(Date.parse(parsed.asOf)) &&
      new Date(parsed.asOf).toISOString() === parsed.asOf &&
      typeof parsed.total === "number" &&
      Number.isSafeInteger(parsed.total) &&
      parsed.total >= 0 &&
      (numeric ? typeof parsed.value === "number" && Number.isFinite(parsed.value) : typeof parsed.value === "string")
    ) {
      return parsed as CatalogCursor;
    }
  } catch {
    return null;
  }
  return null;
}

export async function isValidProjectListCursor(query: ProjectListQuery): Promise<boolean> {
  return !query.cursor || decodeCursor(query.cursor, query, await cursorScope(query)) !== null;
}

const SORT_COLUMN: Record<ProjectListQuery["sort"], string> = {
  updated: PUBLIC_UPDATED_AT,
  published: "COALESCE(p.published_at, '')",
  downloads: "p.downloads_count",
  likes: "p.likes_count",
};

const PERIOD_SORT_COLUMN: Record<"downloads" | "likes", Record<"7d" | "15d" | "30d" | "90d", string>> = {
  downloads: {
    "7d": "p.downloads_7d",
    "15d": "p.downloads_15d",
    "30d": "p.downloads_30d",
    "90d": "p.downloads_90d",
  },
  likes: {
    "7d": "p.likes_7d",
    "15d": "p.likes_15d",
    "30d": "p.likes_30d",
    "90d": "p.likes_90d",
  },
};

interface PeriodMetricsRow {
  project_id: string;
  downloads_7d: number;
  downloads_15d: number;
  downloads_30d: number;
  downloads_90d: number;
  likes_7d: number;
  likes_15d: number;
  likes_30d: number;
  likes_90d: number;
}

const ZERO_PERIOD_METRICS: Omit<PeriodMetricsRow, "project_id"> = {
  downloads_7d: 0,
  downloads_15d: 0,
  downloads_30d: 0,
  downloads_90d: 0,
  likes_7d: 0,
  likes_15d: 0,
  likes_30d: 0,
  likes_90d: 0,
};

function periodMetricsEqual(
  left: Omit<PeriodMetricsRow, "project_id">,
  right: Omit<PeriodMetricsRow, "project_id">,
): boolean {
  return (
    left.downloads_7d === right.downloads_7d &&
    left.downloads_15d === right.downloads_15d &&
    left.downloads_30d === right.downloads_30d &&
    left.downloads_90d === right.downloads_90d &&
    left.likes_7d === right.likes_7d &&
    left.likes_15d === right.likes_15d &&
    left.likes_30d === right.likes_30d &&
    left.likes_90d === right.likes_90d
  );
}

/**
 * Recompute materialized 7d/15d/30d/90d rolling metrics on projects from project_metrics_daily,
 * updating only rows whose values actually changed.
 */
export async function refreshProjectPeriodMetrics(db: D1Database, now = Date.now()): Promise<{ updated: number }> {
  const today = new Date(now).toISOString().slice(0, 10);
  const todayMs = Date.parse(`${today}T00:00:00.000Z`);
  const startDay = (days: number) => new Date(todayMs - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const start7 = startDay(7);
  const start15 = startDay(15);
  const start30 = startDay(30);
  const start90 = startDay(90);

  const [aggregated, existing] = await db.batch<PeriodMetricsRow>([
    db
      .prepare(`
        SELECT
          project_id,
          COALESCE(SUM(CASE WHEN day_key >= ? THEN downloads ELSE 0 END), 0) AS downloads_7d,
          COALESCE(SUM(CASE WHEN day_key >= ? THEN downloads ELSE 0 END), 0) AS downloads_15d,
          COALESCE(SUM(CASE WHEN day_key >= ? THEN downloads ELSE 0 END), 0) AS downloads_30d,
          COALESCE(SUM(downloads), 0) AS downloads_90d,
          COALESCE(SUM(CASE WHEN day_key >= ? THEN likes_delta ELSE 0 END), 0) AS likes_7d,
          COALESCE(SUM(CASE WHEN day_key >= ? THEN likes_delta ELSE 0 END), 0) AS likes_15d,
          COALESCE(SUM(CASE WHEN day_key >= ? THEN likes_delta ELSE 0 END), 0) AS likes_30d,
          COALESCE(SUM(likes_delta), 0) AS likes_90d
        FROM project_metrics_daily
        WHERE day_key >= ? AND day_key <= ?
        GROUP BY project_id
      `)
      .bind(start7, start15, start30, start7, start15, start30, start90, today),
    db.prepare(`
      SELECT
        id AS project_id,
        downloads_7d, downloads_15d, downloads_30d, downloads_90d,
        likes_7d, likes_15d, likes_30d, likes_90d
      FROM projects
      WHERE downloads_7d <> 0 OR downloads_15d <> 0 OR downloads_30d <> 0 OR downloads_90d <> 0
         OR likes_7d <> 0 OR likes_15d <> 0 OR likes_30d <> 0 OR likes_90d <> 0
    `),
  ]);

  const targetById = new Map<string, Omit<PeriodMetricsRow, "project_id">>();
  for (const row of aggregated!.results) {
    targetById.set(row.project_id, row);
  }
  const currentById = new Map<string, Omit<PeriodMetricsRow, "project_id">>();
  for (const row of existing!.results) {
    currentById.set(row.project_id, row);
  }

  const candidateIds = new Set<string>([...targetById.keys(), ...currentById.keys()]);
  const statements: D1PreparedStatement[] = [];
  for (const projectId of candidateIds) {
    const next = targetById.get(projectId) ?? ZERO_PERIOD_METRICS;
    const prev = currentById.get(projectId) ?? ZERO_PERIOD_METRICS;
    if (periodMetricsEqual(next, prev)) continue;
    statements.push(
      db
        .prepare(`
          UPDATE projects
          SET downloads_7d = ?, downloads_15d = ?, downloads_30d = ?, downloads_90d = ?,
              likes_7d = ?, likes_15d = ?, likes_30d = ?, likes_90d = ?
          WHERE id = ?
        `)
        .bind(
          next.downloads_7d,
          next.downloads_15d,
          next.downloads_30d,
          next.downloads_90d,
          next.likes_7d,
          next.likes_15d,
          next.likes_30d,
          next.likes_90d,
          projectId,
        ),
    );
  }

  for (let offset = 0; offset < statements.length; offset += 100) {
    await db.batch(statements.slice(offset, offset + 100));
  }
  return { updated: statements.length };
}

function sortValue(row: ProjectRow, sort: ProjectListQuery["sort"], periodic: boolean): string | number {
  if (sort === "published") return row.published_at ?? "";
  if (periodic) return row.catalog_score ?? 0;
  if (sort === "downloads") return row.downloads_count;
  if (sort === "likes") return row.likes_count;
  return row.updated_at;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;
const UUID_SEARCH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function searchSource(search: string): {
  from: string;
  bindings: unknown[];
  extraWhere?: { sql: string; bindings: unknown[] };
} {
  const trimmed = search.replaceAll("\u0000", " ").trim();
  if (!trimmed) {
    return {
      from: "(SELECT rowid FROM project_search_short WHERE 0) hits CROSS JOIN projects p ON p.rowid = hits.rowid",
      bindings: [],
    };
  }
  if (UUID_SEARCH.test(trimmed)) {
    return {
      from: "(SELECT rowid FROM projects WHERE id = ?) hits CROSS JOIN projects p ON p.rowid = hits.rowid",
      bindings: [trimmed.toLowerCase()],
    };
  }
  const chars = Array.from(trimmed);
  const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;
  if (chars.length > 2) {
    // CROSS JOIN keeps the FTS hits outermost, avoiding a catalogue scan for rare terms.
    return {
      from: "(SELECT rowid FROM project_search WHERE project_search MATCH ?) hits CROSS JOIN projects p ON p.rowid = hits.rowid",
      bindings: [quote(trimmed)],
    };
  }
  const wordChars = chars.filter((char) => WORD_CHAR.test(char));
  if (wordChars.length === 0) {
    return {
      from: "(SELECT rowid FROM project_search_short WHERE 0) hits CROSS JOIN projects p ON p.rowid = hits.rowid",
      bindings: [],
    };
  }
  const match = quote(wordChars.join(" "));
  if (wordChars.length === chars.length) {
    return {
      from: "(SELECT rowid FROM project_search_short WHERE project_search_short MATCH ?) hits CROSS JOIN projects p ON p.rowid = hits.rowid",
      bindings: [match],
    };
  }
  const needle = trimmed.toLowerCase();
  return {
    from: "(SELECT rowid FROM project_search_short WHERE project_search_short MATCH ?) hits CROSS JOIN projects p ON p.rowid = hits.rowid",
    bindings: [match],
    extraWhere: {
      sql: `(
        instr(lower(r.title), ?) > 0
        OR instr(lower(r.project_type), ?) > 0
        OR EXISTS (SELECT 1 FROM json_each(r.included_types) WHERE instr(lower(value), ?) > 0)
        OR EXISTS (
          SELECT 1 FROM users u2
          WHERE u2.id = p.author_id
            AND (instr(lower(COALESCE(u2.global_name, '')), ?) > 0 OR instr(lower(u2.username), ?) > 0)
        )
        OR EXISTS (
          SELECT 1 FROM project_search_tags pst
          WHERE pst.project_id = p.id AND instr(lower(pst.tag), ?) > 0
        )
      )`,
      bindings: [needle, needle, needle, needle, needle, needle],
    },
  };
}

function groupTags(tags: string[]): string[][] {
  const tagGroups: Record<string, string[]> = Object.create(null);
  for (const tag of tags) {
    const group = presetTagGroup(tag);
    const key = group === null ? `custom:${tag}` : `preset:${group}`;
    tagGroups[key] ??= [];
    tagGroups[key].push(tag);
  }
  return Object.values(tagGroups);
}

function buildCatalogSource(
  query: ProjectListQuery,
  search: ReturnType<typeof searchSource> | null,
  tagGroupList: string[][],
): {
  from: string;
  leadingBindings: unknown[];
  leadingWhere: string[];
  handledCollection: boolean;
  handledTagGroupIndex: number;
} {
  if (search) {
    return {
      from: search.from,
      leadingBindings: [...search.bindings],
      leadingWhere: [],
      handledCollection: false,
      handledTagGroupIndex: -1,
    };
  }
  if (query.collectionId) {
    return {
      from: "collection_projects cp CROSS JOIN collections c ON c.id = cp.collection_id CROSS JOIN projects p ON p.id = cp.project_id",
      leadingBindings: [],
      leadingWhere: ["cp.collection_id = ?", "c.deleted_at IS NULL"],
      handledCollection: true,
      handledTagGroupIndex: -1,
    };
  }
  if (!query.authorId && tagGroupList.length > 0) {
    const singleIdx = tagGroupList.findIndex((group) => group.length === 1);
    const leadIdx = Math.max(singleIdx, 0);
    const leadTags = tagGroupList[leadIdx]!;
    if (leadTags.length === 1) {
      return {
        from: "project_search_tags tag_hits CROSS JOIN projects p ON p.id = tag_hits.project_id",
        leadingBindings: [],
        leadingWhere: ["tag_hits.tag = ?"],
        handledCollection: false,
        handledTagGroupIndex: leadIdx,
      };
    }
    const placeholders = leadTags.map(() => "?").join(", ");
    return {
      from: `(SELECT DISTINCT project_id FROM project_search_tags WHERE tag IN (${placeholders})) tag_hits CROSS JOIN projects p ON p.id = tag_hits.project_id`,
      leadingBindings: [...leadTags],
      leadingWhere: [],
      handledCollection: false,
      handledTagGroupIndex: leadIdx,
    };
  }
  return {
    from: PROJECT_SOURCE,
    leadingBindings: [],
    leadingWhere: [],
    handledCollection: false,
    handledTagGroupIndex: -1,
  };
}

function buildCatalogWhere(
  query: ProjectListQuery,
  asOf: string,
  search: ReturnType<typeof searchSource> | null,
  tagGroupList: string[][],
  source: ReturnType<typeof buildCatalogSource>,
): { where: string[]; bindings: unknown[] } {
  const where = [...source.leadingWhere, PUBLIC_PROJECT];
  const bindings: unknown[] = [...source.leadingBindings];
  if (source.handledCollection && query.collectionId) {
    bindings.push(query.collectionId);
  }
  if (source.handledTagGroupIndex >= 0 && source.leadingWhere.length > 0) {
    bindings.push(tagGroupList[source.handledTagGroupIndex]![0]);
  }
  if (search?.extraWhere) {
    where.push(search.extraWhere.sql);
    bindings.push(...search.extraWhere.bindings);
  }
  if (query.projectType.length > 0) {
    if (query.includeContained) {
      for (const type of query.projectType) {
        where.push("(r.project_type = ? OR EXISTS (SELECT 1 FROM json_each(r.included_types) WHERE value = ?))");
        bindings.push(type, type);
      }
    } else if (query.projectType.length === 1) {
      where.push("p.published_project_type = ?");
      bindings.push(query.projectType[0]);
    } else {
      const placeholders = query.projectType.map(() => "?").join(", ");
      where.push(`p.published_project_type IN (${placeholders})`);
      bindings.push(...query.projectType);
    }
  }
  if (query.onlyRecommended) {
    where.push(
      `p.archived_at IS NULL AND EXISTS (
        SELECT 1 FROM recommendations er
        JOIN users eu ON eu.id = er.curator_id
        WHERE er.project_id = p.id
          AND er.project_version_id = p.published_version_id
          AND er.expires_at IS NOT NULL
          AND er.expires_at > ?
          AND eu.role IN ('reviewer', 'owner')
          AND er.curator_id <> p.author_id
          AND trim(er.comment) <> ''
      )`,
    );
    bindings.push(asOf);
  }
  if (query.authorId) {
    where.push("p.author_id = ?");
    bindings.push(query.authorId);
  }
  if (query.collectionId && !source.handledCollection) {
    where.push(
      `EXISTS (
        SELECT 1
        FROM collection_projects cp
        JOIN collections c ON c.id = cp.collection_id
        WHERE cp.collection_id = ? AND cp.project_id = p.id AND c.deleted_at IS NULL
      )`,
    );
    bindings.push(query.collectionId);
  }
  for (let i = 0; i < tagGroupList.length; i++) {
    if (i === source.handledTagGroupIndex) continue;
    const tags = tagGroupList[i]!;
    where.push(
      `EXISTS (SELECT 1 FROM project_search_tags WHERE project_id = p.id AND tag IN (${tags.map(() => "?").join(", ")}))`,
    );
    bindings.push(...tags);
  }
  return { where, bindings };
}

function catalogCounterKeys(query: ProjectListQuery): string[] | null {
  if (
    query.search ||
    query.tag.length > 0 ||
    query.authorId ||
    query.collectionId ||
    query.onlyRecommended ||
    query.includeContained ||
    query.sort === "updated"
  ) {
    return null;
  }
  if (query.projectType.length === 0) return ["public_total"];
  return [...new Set(query.projectType)].map((type) => `public_type:${type}`);
}

function buildMultiTypePaged(
  types: string[],
  column: string,
  cursor: CatalogCursor | null,
  limitPlusOne: number,
): { sql: string; bindings: unknown[] } {
  const cursorClause = cursor ? ` AND (${column} < ? OR (${column} = ? AND p.id < ?))` : "";
  const branches: string[] = [];
  const bindings: unknown[] = [];
  for (const type of types) {
    branches.push(`SELECT * FROM (
      SELECT p.id, ${column} AS sort_val
      FROM projects p
      WHERE ${PUBLIC_PROJECT} AND p.published_project_type = ?${cursorClause}
      ORDER BY ${column} DESC, p.id DESC
      LIMIT ?
    )`);
    bindings.push(type);
    if (cursor) bindings.push(cursor.value, cursor.value, cursor.id);
    bindings.push(limitPlusOne);
  }
  bindings.push(limitPlusOne);
  return {
    sql: `SELECT id, sort_val FROM (${branches.join(" UNION ALL ")}) ORDER BY sort_val DESC, id DESC LIMIT ?`,
    bindings,
  };
}

function buildCatalogCountStatement(db: D1Database, counterKeys: string[] | null, cursor: CatalogCursor | null) {
  if (cursor || counterKeys === null) return null;
  if (counterKeys.length === 1) {
    return db
      .prepare("SELECT COALESCE((SELECT value FROM catalog_counters WHERE key = ?), 0) AS total")
      .bind(counterKeys[0]);
  }
  const placeholders = counterKeys.map(() => "?").join(", ");
  return db
    .prepare(`SELECT COALESCE(SUM(value), 0) AS total FROM catalog_counters WHERE key IN (${placeholders})`)
    .bind(...counterKeys);
}

export async function listPublishedProjects(
  db: D1Database,
  query: ProjectListQuery,
  publicAssetsBaseUrl?: string,
  onMeta?: (meta: { rows_read: number; rows_written: number }) => void,
) {
  const scope = await cursorScope(query);
  const cursor = decodeCursor(query.cursor, query, scope);
  if (query.cursor && !cursor) throw new Error("Invalid catalog cursor");
  const asOf = cursor?.asOf ?? new Date().toISOString();
  const period = query.period ?? DEFAULT_PROJECT_PERIOD;
  const periodic = period !== "all" && (query.sort === "likes" || query.sort === "downloads");
  const search = query.search ? searchSource(query.search) : null;
  const tagGroupList = groupTags(query.tag);
  const source = buildCatalogSource(query, search, tagGroupList);
  const needsVersionInFilter = (query.projectType.length > 0 && query.includeContained) || Boolean(search?.extraWhere);
  const needsVersionInPage = needsVersionInFilter || (!periodic && query.sort === "updated");
  const versionJoin = " JOIN project_versions r ON r.id = p.published_version_id";
  const pageFrom = `FROM ${source.from}${needsVersionInPage ? versionJoin : ""}`;
  const { where, bindings } = buildCatalogWhere(query, asOf, search, tagGroupList, source);
  const counterKeys = catalogCounterKeys(query);
  const useWindowCount = !cursor && counterKeys === null;
  const count = buildCatalogCountStatement(db, counterKeys, cursor);
  const column =
    period !== "all" && (query.sort === "likes" || query.sort === "downloads")
      ? PERIOD_SORT_COLUMN[query.sort][period]
      : SORT_COLUMN[query.sort];
  const outerExtras: string[] = [];
  if (periodic) outerExtras.push("paged.sort_val AS catalog_score");
  if (useWindowCount) outerExtras.push("paged.total_count AS catalog_total");
  const outerSelect =
    outerExtras.length > 0 ? SELECT_PROJECT.replace("p.id,", `${outerExtras.join(", ")}, p.id,`) : SELECT_PROJECT;
  const uniqueTypes = counterKeys !== null && counterKeys.length > 1 ? [...new Set(query.projectType)] : null;
  let pagedSql: string;
  let pageBindings: unknown[];
  if (uniqueTypes) {
    const multi = buildMultiTypePaged(uniqueTypes, column, cursor, query.limit + 1);
    pagedSql = multi.sql;
    pageBindings = multi.bindings;
  } else {
    if (cursor) {
      where.push(`(${column} < ? OR (${column} = ? AND p.id < ?))`);
      bindings.push(cursor.value, cursor.value, cursor.id);
    }
    pagedSql = `SELECT p.id, ${column} AS sort_val${useWindowCount ? ", COUNT(*) OVER() AS total_count" : ""}
        ${pageFrom}
        WHERE ${where.join(" AND ")}
        ORDER BY ${column} DESC, p.id DESC
        LIMIT ?`;
    pageBindings = [...bindings, query.limit + 1];
  }
  const page = db
    .prepare(`${outerSelect}
      FROM (
        ${pagedSql}
      ) paged
      CROSS JOIN projects p ON p.id = paged.id
      CROSS JOIN project_versions r ON r.id = p.published_version_id
      CROSS JOIN users u ON u.id = p.author_id
      ORDER BY paged.sort_val DESC, paged.id DESC`)
    .bind(...pageBindings);
  // Keep the first page and its exact count in the same D1 batch.
  const results = count ? await db.batch([page, count]) : [await page.all()];
  const result = results[0]!;
  const countResult = results[1];
  onMeta?.({
    rows_read: result.meta.rows_read + (countResult?.meta.rows_read ?? 0),
    rows_written: result.meta.rows_written + (countResult?.meta.rows_written ?? 0),
  });
  const allRows = result.results as unknown as ProjectRow[];
  const rows = allRows.slice(0, query.limit);
  const hasMore = allRows.length > query.limit;
  const last = rows.at(-1);
  const total =
    cursor?.total ??
    (useWindowCount
      ? (allRows[0]?.catalog_total ?? 0)
      : (countResult?.results[0] as { total?: unknown } | undefined)?.total);
  if (typeof total !== "number") throw new Error("Invalid catalog count");
  return projectListResponseSchema.parse({
    items: rows.map((row) => toSummary(row, publicAssetsBaseUrl)),
    total,
    nextCursor:
      hasMore && last
        ? encodeCursor({ scope, asOf, value: sortValue(last, query.sort, periodic), id: last.id, total })
        : null,
  });
}

export async function getPublishedVariablePreview(db: D1Database, id: string) {
  const row = await db
    .prepare(`SELECT p.published_version_id, r.variable_usage
    FROM projects p JOIN project_versions r ON r.id = p.published_version_id AND r.project_id = p.id
    WHERE p.id = ? AND ${PUBLIC_PROJECT}`)
    .bind(id)
    .first<{ published_version_id: string; variable_usage: string | null }>();
  return row ? { versionId: row.published_version_id, variableUsage: parseVariableUsage(row.variable_usage) } : null;
}

export async function getPublishedProject(db: D1Database, id: string, publicAssetsBaseUrl?: string) {
  const row = await db
    .prepare(`${SELECT_PROJECT} FROM ${PROJECT_SOURCE} ${PROJECT_JOINS} WHERE p.id = ? AND ${PUBLIC_PROJECT}`)
    .bind(id)
    .first<ProjectRow>();
  if (!row) return null;
  const collections = await listPublicCollectionsForProject(db, row.id);
  return projectDetailSchema.parse(toDetail(row, collections, publicAssetsBaseUrl));
}

export async function getPublishedProjectsByIds(db: D1Database, ids: string[], publicAssetsBaseUrl?: string) {
  if (ids.length === 0) return new Map<string, ProjectSummary>();
  // A member's subscription list can exceed D1's 100 bound parameters per query.
  const result = await db
    .prepare(
      `${SELECT_PROJECT} FROM ${PROJECT_SOURCE} ${PROJECT_JOINS}
       WHERE p.id IN (SELECT value FROM json_each(?)) AND ${PUBLIC_PROJECT}`,
    )
    .bind(JSON.stringify(ids))
    .all<ProjectRow>();
  return new Map(result.results.map((row) => [row.id, toSummary(row, publicAssetsBaseUrl)]));
}
