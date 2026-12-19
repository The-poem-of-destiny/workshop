CREATE TABLE user_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'submission_approved',
    'submission_rejected',
    'discovery_featured',
    'project_recommended',
    'project_admin_action',
    'member_role_changed',
    'member_unbanned'
  )),
  dedupe_key TEXT NOT NULL UNIQUE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'object'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at TEXT
) STRICT;

CREATE INDEX idx_user_notifications_user_created
  ON user_notifications(user_id, created_at DESC, id DESC);

CREATE INDEX idx_user_notifications_user_unread
  ON user_notifications(user_id, created_at DESC, id DESC)
  WHERE read_at IS NULL;

CREATE INDEX idx_user_notifications_created
  ON user_notifications(created_at ASC, id);

CREATE TRIGGER user_notifications_cancel_unshown_discovery
AFTER UPDATE OF ended_at ON recommendation_batch_eligibility
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
BEGIN
  DELETE FROM user_notifications
  WHERE dedupe_key = 'discovery:' || NEW.batch_id || ':' || NEW.project_id
    AND created_at >= NEW.ended_at;
END;

CREATE TRIGGER user_notifications_cancel_unshown_batch
AFTER UPDATE OF ended_at ON recommendation_batch_activations
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NEW.ended_at <= NEW.activated_at
BEGIN
  DELETE FROM user_notifications
  WHERE kind = 'discovery_featured'
    AND dedupe_key >= 'discovery:' || NEW.batch_id || ':'
    AND dedupe_key < 'discovery:' || NEW.batch_id || ';'
    AND created_at >= NEW.ended_at;
END;
