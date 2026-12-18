-- Keep materialized rolling popularity columns fresh on live downloads and likes;
-- scheduled refreshProjectPeriodMetrics remains responsible for window roll-off.

CREATE TRIGGER project_metrics_daily_period_insert AFTER INSERT ON project_metrics_daily
WHEN NEW.day_key >= date('now', '-89 days') AND NEW.day_key <= date('now')
BEGIN
  UPDATE projects
  SET
    downloads_7d = downloads_7d + CASE WHEN NEW.day_key >= date('now', '-6 days') THEN NEW.downloads ELSE 0 END,
    downloads_15d = downloads_15d + CASE WHEN NEW.day_key >= date('now', '-14 days') THEN NEW.downloads ELSE 0 END,
    downloads_30d = downloads_30d + CASE WHEN NEW.day_key >= date('now', '-29 days') THEN NEW.downloads ELSE 0 END,
    downloads_90d = downloads_90d + NEW.downloads,
    likes_7d = likes_7d + CASE WHEN NEW.day_key >= date('now', '-6 days') THEN NEW.likes_delta ELSE 0 END,
    likes_15d = likes_15d + CASE WHEN NEW.day_key >= date('now', '-14 days') THEN NEW.likes_delta ELSE 0 END,
    likes_30d = likes_30d + CASE WHEN NEW.day_key >= date('now', '-29 days') THEN NEW.likes_delta ELSE 0 END,
    likes_90d = likes_90d + NEW.likes_delta
  WHERE id = NEW.project_id;
END;

CREATE TRIGGER project_metrics_daily_period_update AFTER UPDATE OF downloads, likes_delta ON project_metrics_daily
WHEN NEW.day_key >= date('now', '-89 days') AND NEW.day_key <= date('now')
  AND (NEW.downloads <> OLD.downloads OR NEW.likes_delta <> OLD.likes_delta)
BEGIN
  UPDATE projects
  SET
    downloads_7d = downloads_7d + CASE WHEN NEW.day_key >= date('now', '-6 days') THEN NEW.downloads - OLD.downloads ELSE 0 END,
    downloads_15d = downloads_15d + CASE WHEN NEW.day_key >= date('now', '-14 days') THEN NEW.downloads - OLD.downloads ELSE 0 END,
    downloads_30d = downloads_30d + CASE WHEN NEW.day_key >= date('now', '-29 days') THEN NEW.downloads - OLD.downloads ELSE 0 END,
    downloads_90d = downloads_90d + (NEW.downloads - OLD.downloads),
    likes_7d = likes_7d + CASE WHEN NEW.day_key >= date('now', '-6 days') THEN NEW.likes_delta - OLD.likes_delta ELSE 0 END,
    likes_15d = likes_15d + CASE WHEN NEW.day_key >= date('now', '-14 days') THEN NEW.likes_delta - OLD.likes_delta ELSE 0 END,
    likes_30d = likes_30d + CASE WHEN NEW.day_key >= date('now', '-29 days') THEN NEW.likes_delta - OLD.likes_delta ELSE 0 END,
    likes_90d = likes_90d + (NEW.likes_delta - OLD.likes_delta)
  WHERE id = NEW.project_id;
END;
