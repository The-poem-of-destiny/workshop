import type { ExperienceNote, ExperienceNotesResponse, ExperienceNoteVersion } from "@workshop/contracts";
import { RefreshCcw, Star } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ApiError, api, formatUserError } from "../../api";

type WriteNote = (request: () => Promise<null>, done: () => void, failed: (reason: unknown) => void) => void;
type NoteRead = { review?: string };
type NoteVersion = ExperienceNoteVersion & { unavailable?: true };

type NoteInput = { rating: number | null; comment: string };
type NoteEdit = {
  version: ExperienceNoteVersion;
  expectedNote: ExperienceNote | null;
  input: NoteInput;
  error?: string;
  // Undefined means no conflict; otherwise whether the latest note has been read.
  conflict?: boolean;
};

function noteEdit(version: ExperienceNoteVersion): NoteEdit {
  const note = version.note;
  return { version, expectedNote: note, input: { rating: note?.rating ?? null, comment: note?.comment ?? "" } };
}

function hasNoteChanges(note: ExperienceNote | null, input: NoteInput) {
  return input.rating !== (note?.rating ?? null) || input.comment.trim() !== (note?.comment ?? "").trim();
}

function isDirty(edit: NoteEdit) {
  return hasNoteChanges(edit.expectedNote, edit.input);
}

function versionName(version: ExperienceNoteVersion): string {
  return `${version.versionLabel ? `${version.versionLabel} · ` : ""}第 ${version.versionNo} 版${version.isCurrent ? "（当前发布）" : "（已记备忘）"}`;
}

export function ProjectExperienceNotes({
  projectId,
  loggedIn,
  onLogin,
  onError,
}: {
  projectId: string;
  loggedIn: boolean;
  onLogin: () => void;
  onError: (message: string) => void;
}) {
  const [{ seq, review, data }, setRead] = useState<NoteRead & { seq: number; data?: ExperienceNotesResponse | null }>({
    seq: 0,
  });
  const reload = (review?: string) => setRead({ seq: seq + 1, review });
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  // The parent detail is keyed by account and project. Keep private drafts only for this interaction.
  const [edits, setEdits] = useState<ReadonlyMap<string, NoteEdit>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const write: WriteNote = async (request, done, failed) => {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      await request();
      done();
    } catch (reason) {
      failed(reason);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  useEffect(() => {
    if (!loggedIn) return;
    let active = true;
    api.experienceNotes(projectId).then(
      (result) => {
        if (!active) return;
        setRead({ seq, review, data: result });
        setEdits((current) => {
          if (!current.size) return current;
          const next = new Map(current);
          for (const [id, edit] of current) {
            const version = result.versions.find((item) => item.projectVersionId === id);
            if (edit.conflict !== undefined) {
              if (id === review) next.set(id, { ...edit, conflict: true });
            } else if (version && !hasNoteChanges(version.note, edit.input)) {
              if (edit.error) next.set(id, { ...noteEdit(version), error: edit.error });
              else next.delete(id);
            }
          }
          return next;
        });
      },
      () => {
        if (active) setRead({ seq, review, data: null });
      },
    );
    return () => {
      active = false;
    };
  }, [loggedIn, projectId, review, seq]);
  function updateEdit(id: string, edit?: NoteEdit) {
    setEdits((current) => {
      const next = new Map(current);
      if (edit && (edit.conflict !== undefined || edit.error || isDirty(edit))) next.set(id, edit);
      else next.delete(id);
      return next;
    });
  }

  // Only a successful response can say a version disappeared. A pending or failed
  // conflict read must still show the original, copyable draft without unlocking it.
  const reviewing = !data && review ? edits.get(review) : undefined;
  const options: NoteVersion[] = [...(data?.versions ?? [])];
  for (const { version } of edits.values()) {
    if (!options.some((item) => item.projectVersionId === version.projectVersionId)) {
      options.push(data ? { ...version, note: null, unavailable: true } : version);
    }
  }
  const selected =
    reviewing?.version ?? options.find((version) => version.projectVersionId === selectedVersionId) ?? options[0];
  const dirty = [...edits.values()].some(isDirty);
  return (
    <section className="rail-section rating-block" aria-label="我的评分" data-detail-dirty={dirty || undefined}>
      <h4>我的评分</h4>
      <p className="hint">仅自己可见的游玩笔记，按版本独立保存。</p>
      {!loggedIn ? (
        <button type="button" className="rail-subtle-btn" onClick={onLogin}>
          登录后评分
        </button>
      ) : data === null && !reviewing ? (
        <div className="detail-state detail-state-error" role="alert">
          <p>评分加载失败。</p>
          <button type="button" onClick={() => reload(review)}>
            <RefreshCcw aria-hidden="true" />
            重试
          </button>
        </div>
      ) : !data && !reviewing ? (
        <p className="hint" role="status">
          正在加载评分…
        </p>
      ) : (
        <>
          <label className="rating-comment">
            <span>查看版本评分</span>
            <select
              aria-label="查看版本评分"
              value={selected?.projectVersionId ?? ""}
              disabled={saving || !data}
              onChange={(event) => setSelectedVersionId(event.target.value)}
            >
              {options.map((version) => (
                <option key={version.projectVersionId} value={version.projectVersionId}>
                  {versionName(version)}
                  {version.unavailable && " · 已不可用"}
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <VersionNoteEditor
              key={selected.projectVersionId}
              projectId={projectId}
              version={selected}
              edit={edits.get(selected.projectVersionId)}
              onEdit={(edit) => updateEdit(selected.projectVersionId, edit)}
              latestRead={data ? undefined : data === null ? "failed" : "loading"}
              saving={saving}
              write={write}
              onSaved={() => {
                updateEdit(selected.projectVersionId);
                reload();
              }}
              onReadLatest={() => reload(selected.projectVersionId)}
            />
          ) : null}
          {data?.unversionedNote ? (
            <RatingReadback title="未标版本的旧备忘" note={data.unversionedNote}>
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  write(
                    () => api.deleteUnversionedNote(projectId),
                    () => reload(),
                    (reason) => onError(formatUserError(reason)),
                  )
                }
              >
                删除这条旧备忘
              </button>
            </RatingReadback>
          ) : null}
        </>
      )}
    </section>
  );
}

function RatingReadback({
  title,
  note,
  children,
}: {
  title: string;
  note: ExperienceNote | null;
  children?: ReactNode;
}) {
  return (
    <section className="rating-block" aria-label={title}>
      <h4>{title}</h4>
      {note ? <p className="rating-summary">{note.rating} 星</p> : null}
      <p className="hint whitespace-pre-wrap wrap-anywhere">{note ? note.comment || "无文字备注" : "暂无评分。"}</p>
      {children}
    </section>
  );
}

function VersionNoteEditor({
  projectId,
  version,
  edit,
  latestRead,
  onEdit,
  saving,
  write,
  onSaved,
  onReadLatest,
}: {
  projectId: string;
  version: NoteVersion;
  edit: NoteEdit | undefined;
  latestRead?: "loading" | "failed";
  onEdit: (edit?: NoteEdit) => void;
  saving: boolean;
  write: WriteNote;
  onSaved: () => void;
  onReadLatest: () => void;
}) {
  const unavailable = version.unavailable;
  const blocked = Boolean(unavailable || latestRead) || edit?.conflict !== undefined;
  // Keep the original server snapshot even when another version's save refreshes this note.
  const [local, setInput] = useState(() => edit ?? noteEdit(version));
  const { input, expectedNote } = local;
  const { rating, comment } = input;
  const updateInput = (input: NoteInput) => {
    const next = { ...local, input, error: edit?.error };
    setInput(next);
    onEdit(next);
  };
  const canSave = rating !== null && hasNoteChanges(expectedNote, input) && hasNoteChanges(version.note, input);
  function save(remove: boolean) {
    if (saving || blocked || (remove ? !expectedNote : !canSave)) return;
    const text = comment.trim();
    const changedComment = text !== (expectedNote?.comment ?? "").trim() ? text : undefined;
    write(
      () =>
        api.writeExperienceNote(
          projectId,
          version.projectVersionId,
          remove ? { expectedNote } : { expectedNote, rating, comment: changedComment },
        ),
      onSaved,
      (reason) => {
        if (reason instanceof ApiError && (reason.status === 412 || reason.status === 404)) {
          onEdit({ ...local, error: undefined, conflict: false });
        } else {
          onEdit({ ...local, error: (remove ? "删除" : "保存") + "失败：" + formatUserError(reason) });
        }
      },
    );
  }
  const reviewed = !latestRead && (unavailable || edit?.conflict);
  const readLabel = latestRead === "loading" ? "正在读取最新评分…" : latestRead === "failed" ? "重试" : "读取最新评分";
  const dirty = isDirty(local);
  function adopt() {
    if (dirty && !window.confirm("确定放弃这一版未保存的修改？")) return;
    onEdit();
    setInput(noteEdit(version));
  }

  return (
    <>
      <fieldset className="rating-stars" disabled={saving || blocked} data-detail-saving={saving || undefined}>
        <legend className="sr-only">本版体验评分</legend>
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            className={rating !== null && rating >= value ? "rating-star is-active" : "rating-star"}
            aria-label={`${value} 星`}
            aria-pressed={rating === value}
            onClick={() => updateInput({ rating: value, comment })}
          >
            <Star aria-hidden="true" fill={rating !== null && rating >= value ? "currentColor" : "none"} />
          </button>
        ))}
      </fieldset>
      <label className="rating-comment">
        <span className="sr-only">本版体验文字</span>
        <textarea
          aria-label="本版体验文字"
          rows={2}
          maxLength={2000}
          value={comment}
          disabled={saving}
          readOnly={blocked}
          placeholder="记录本版游玩体验（仅自己可见）"
          onChange={(event) => updateInput({ rating, comment: event.target.value })}
        />
      </label>
      {blocked || edit?.error ? (
        <div className="error" role="alert">
          <span className="text-balance wrap-anywhere">
            {latestRead === "failed" ? "读取最新评分失败。" : blocked ? "评分已更新，本次未写入。" : edit?.error}
            {blocked && dirty ? " 草稿仍可复制。" : null}
          </span>
          {!blocked ? (
            <button
              type="button"
              className="size-8 shrink-0"
              aria-label="关闭评分提示"
              onClick={() => onEdit({ ...local, error: undefined })}
            >
              ×
            </button>
          ) : null}
        </div>
      ) : null}
      {blocked ? (
        <div className="space-y-2">
          {reviewed ? <RatingReadback title="最新评分" note={version.note} /> : null}
          <button
            type="button"
            className="rail-subtle-btn"
            disabled={latestRead === "loading"}
            onClick={reviewed ? adopt : onReadLatest}
          >
            {unavailable ? "关闭提示" : reviewed ? "采用最新评分" : readLabel}
          </button>
        </div>
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="primary disabled:opacity-55"
          disabled={!canSave || saving || blocked}
          onClick={() => save(false)}
        >
          {saving ? "保存中…" : "保存评分"}
        </button>
        {expectedNote ? (
          <button type="button" disabled={saving || blocked} onClick={() => save(true)}>
            删除评分
          </button>
        ) : null}
      </div>
    </>
  );
}
