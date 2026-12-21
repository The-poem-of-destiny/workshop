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
