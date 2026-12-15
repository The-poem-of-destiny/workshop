import type { ExperienceNote, ExperienceNoteInput, ExperienceNotesResponse } from "@workshop/contracts";

interface NoteRow {
  rating: number | null;
  comment_text: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface VersionNoteRow extends NoteRow {
  id: string;
  version_no: number;
  version_label: string | null;
  is_current: number;
}

function note(row: NoteRow): ExperienceNote | null {
  return row.rating === null || row.created_at === null || row.updated_at === null
    ? null
    : { rating: row.rating, comment: row.comment_text, createdAt: row.created_at, updatedAt: row.updated_at };
}

export async function getExperienceNotes(
  db: D1Database,
  userId: string,
  projectId: string,
): Promise<ExperienceNotesResponse | null> {
  const rows = await db
    .prepare(`SELECT v.id, v.version_no, v.version_label, v.id = p.published_version_id AS is_current,
      n.rating, n.comment_text, n.created_at, n.updated_at
    FROM projects p
    JOIN project_versions v ON v.project_id = p.id
    LEFT JOIN project_experience_notes n ON n.project_id = p.id AND n.project_version_id = v.id AND n.user_id = ?
    WHERE p.id = ? AND p.deleted_at IS NULL AND p.visibility = 'public' AND p.published_version_id IS NOT NULL
      AND (v.id = p.published_version_id OR n.user_id IS NOT NULL)
    ORDER BY is_current DESC, v.version_no DESC`)
    .bind(userId, projectId)
    .all<VersionNoteRow>();
  if (!rows.results.length) return null;
  return {
    projectId,
    versions: rows.results.map((row) => ({
      projectVersionId: row.id,
      versionNo: row.version_no,
      versionLabel: row.version_label,
      isCurrent: Boolean(row.is_current),
      note: note(row),
    })),
  };
}

type NoteWriteResult = "saved" | "not_found" | "precondition_failed";

// The same predicate handles both a complete snapshot and the absent row in the PUT's LEFT JOIN.
const matchesExpectedNote = `(? OR (n.rating IS ? AND n.comment_text IS ? AND n.created_at IS ? AND n.updated_at IS ?))`;

function expectedNoteBindings(expected: ExperienceNote | null | undefined) {
  return [
    expected === undefined ? 1 : 0,
    expected?.rating ?? null,
    expected?.comment ?? null,
    expected?.createdAt ?? null,
    expected?.updatedAt ?? null,
  ] as const;
}

async function writeNote(
  db: D1Database,
  statement: D1PreparedStatement,
  userId: string,
  projectId: string,
  projectVersionId: string,
  expected: ExperienceNote | null | undefined,
  remove = false,
): Promise<NoteWriteResult> {
  if (expected === undefined) return (await statement.run()).meta.changes > 0 ? "saved" : "not_found";
  // Check eligibility in the same transaction, but do not use this read to authorize the write.
  // A version that is neither current nor already noted by this user stays undisclosed.
  const [mutation, eligible] = await db.batch([
    statement,
    db
      .prepare(`SELECT 1 FROM projects p WHERE p.id = ? AND p.deleted_at IS NULL
        AND p.visibility = 'public' AND p.published_version_id IS NOT NULL
        AND ((? AND p.published_version_id = ?) OR EXISTS (
          SELECT 1 FROM project_experience_notes n WHERE n.project_id = p.id AND n.project_version_id = ? AND n.user_id = ?
        ))`)
      .bind(projectId, remove && expected === null ? 0 : 1, projectVersionId, projectVersionId, userId),
  ]);
  if (!mutation || !eligible) throw new Error("Incomplete experience note write");
  if (mutation.meta.changes > 0) return "saved";
  return eligible.results.length ? "precondition_failed" : "not_found";
}

export async function setExperienceNote(
  db: D1Database,
  userId: string,
  projectId: string,
  projectVersionId: string,
  input: ExperienceNoteInput,
): Promise<NoteWriteResult> {
  const statement = db
    .prepare(`INSERT INTO project_experience_notes (project_id, user_id, project_version_id, rating, comment_text)
    SELECT p.id, ?, v.id, ?, ? FROM projects p JOIN project_versions v ON v.project_id = p.id
    LEFT JOIN project_experience_notes n ON n.project_id = p.id AND n.project_version_id = v.id AND n.user_id = ?
    WHERE p.id = ? AND v.id = ? AND p.deleted_at IS NULL AND p.visibility = 'public' AND p.published_version_id IS NOT NULL
      AND (p.published_version_id = v.id OR n.user_id IS NOT NULL)
      AND ${matchesExpectedNote}
    ON CONFLICT(user_id, project_version_id) DO UPDATE SET rating = excluded.rating,
      comment_text = CASE WHEN ? THEN excluded.comment_text ELSE project_experience_notes.comment_text END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
    .bind(
      userId,
      input.rating,
      input.comment ?? null,
      userId,
      projectId,
      projectVersionId,
      ...expectedNoteBindings(input.expectedNote),
      input.comment !== undefined ? 1 : 0,
    );
  return writeNote(db, statement, userId, projectId, projectVersionId, input.expectedNote);
}

export async function deleteExperienceNote(
  db: D1Database,
  userId: string,
  projectId: string,
  projectVersionId: string,
  expected: ExperienceNote | null | undefined,
): Promise<NoteWriteResult> {
  const statement = db
    .prepare(`DELETE FROM project_experience_notes AS n
    WHERE project_id = ? AND project_version_id = ? AND user_id = ?
      AND EXISTS (SELECT 1 FROM projects p WHERE p.id = n.project_id
        AND p.deleted_at IS NULL AND p.visibility = 'public' AND p.published_version_id IS NOT NULL)
      AND ${matchesExpectedNote}`)
    .bind(projectId, projectVersionId, userId, ...expectedNoteBindings(expected));
  return writeNote(db, statement, userId, projectId, projectVersionId, expected, true);
}
