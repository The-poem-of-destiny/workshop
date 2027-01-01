-- Preserve the final historical update-time fallback on the project row.
-- Leave first publication time and all existing non-null dates unchanged.
UPDATE projects
SET published_updated_at = (
  SELECT created_at FROM project_versions
  WHERE id = projects.published_version_id AND project_id = projects.id
)
WHERE published_version_id IS NOT NULL
  AND published_updated_at IS NULL AND published_at IS NULL;

CREATE INDEX idx_projects_pub_updated
  ON projects(COALESCE(published_updated_at, published_at) DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX idx_projects_pub_type_updated
  ON projects(published_project_type, COALESCE(published_updated_at, published_at) DESC, id DESC)
  WHERE visibility = 'public' AND published_version_id IS NOT NULL AND deleted_at IS NULL;

-- A version already identifies its owning project; no reverse table scan needed.
DROP TRIGGER project_search_version_insert;
CREATE TRIGGER project_search_version_insert AFTER INSERT ON project_versions
WHEN EXISTS (
  SELECT 1 FROM projects WHERE id = NEW.project_id AND published_version_id = NEW.id
)
BEGIN
  UPDATE projects SET published_version_id = published_version_id
  WHERE id = NEW.project_id AND published_version_id = NEW.id;
END;
