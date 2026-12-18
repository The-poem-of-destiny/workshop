-- Materialize rolling periodic popularity columns on projects and add missing indexes
-- identified from live D1 query analytics.

ALTER TABLE projects ADD COLUMN downloads_7d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN downloads_15d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN downloads_30d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN downloads_90d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN likes_7d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN likes_15d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN likes_30d INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN likes_90d INTEGER NOT NULL DEFAULT 0;

UPDATE projects
SET
  downloads_7d = COALESCE((
    SELECT SUM(m.downloads) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-6 days') AND m.day_key <= date('now')
  ), 0),
  downloads_15d = COALESCE((
    SELECT SUM(m.downloads) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-14 days') AND m.day_key <= date('now')
  ), 0),
  downloads_30d = COALESCE((
    SELECT SUM(m.downloads) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-29 days') AND m.day_key <= date('now')
  ), 0),
  downloads_90d = COALESCE((
    SELECT SUM(m.downloads) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-89 days') AND m.day_key <= date('now')
  ), 0),
  likes_7d = COALESCE((
    SELECT SUM(m.likes_delta) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-6 days') AND m.day_key <= date('now')
  ), 0),
  likes_15d = COALESCE((
    SELECT SUM(m.likes_delta) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-14 days') AND m.day_key <= date('now')
  ), 0),
  likes_30d = COALESCE((
    SELECT SUM(m.likes_delta) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-29 days') AND m.day_key <= date('now')
  ), 0),
  likes_90d = COALESCE((
    SELECT SUM(m.likes_delta) FROM project_metrics_daily m
    WHERE m.project_id = projects.id AND m.day_key >= date('now', '-89 days') AND m.day_key <= date('now')
  ), 0)
WHERE EXISTS (
  SELECT 1 FROM project_metrics_daily m
  WHERE m.project_id = projects.id AND m.day_key >= date('now', '-89 days') AND m.day_key <= date('now')
);

CREATE INDEX idx_projects_pub_downloads_7d ON projects(downloads_7d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_downloads_15d ON projects(downloads_15d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_downloads_30d ON projects(downloads_30d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_downloads_90d ON projects(downloads_90d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_likes_7d ON projects(likes_7d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_likes_15d ON projects(likes_15d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_likes_30d ON projects(likes_30d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_likes_90d ON projects(likes_90d DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_users_created ON users(created_at ASC, id ASC);

CREATE INDEX idx_recommendations_created ON recommendations(created_at DESC, id ASC);

CREATE INDEX idx_project_change_signals_reported ON project_change_signals(reported_at);
