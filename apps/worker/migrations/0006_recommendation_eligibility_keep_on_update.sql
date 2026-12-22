-- Keep active discovery batch eligibility when a project publishes a new version
-- mid-slot so authors are not evicted from an active discovery slot on update.
-- Still end eligibility if the project becomes non-public, deleted, archived, or
-- loses its published version altogether.
DROP TRIGGER IF EXISTS recommendation_eligibility_end;

CREATE TRIGGER recommendation_eligibility_end AFTER UPDATE OF visibility,deleted_at,published_version_id,archived_at ON projects
WHEN NEW.visibility <> 'public' OR NEW.deleted_at IS NOT NULL OR NEW.archived_at IS NOT NULL OR NEW.published_version_id IS NULL
BEGIN
  UPDATE recommendation_batch_eligibility SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE project_id=NEW.id AND ended_at IS NULL;
END;
