import type { ExperienceNote, ExperienceNotesResponse, ExperienceNoteVersion } from "@workshop/contracts";
import { clsx } from "clsx";
import { RefreshCcw, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, api, formatUserErrorDetail, type UserFacingError, withErrorPrefix } from "../../api";
import { Alert } from "../../components/ui/alert";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { RequestIdBadge } from "../../components/ui/error-state";
import {
  DETAIL_ACTION_BTN_CLASS,
  DETAIL_HINT_CLASS,
  DETAIL_PRIMARY_BTN_CLASS,
  DETAIL_SELECT_CLASS,
  DETAIL_STATE_ERROR_CLASS,
  DETAIL_SUBTLE_BTN_CLASS,
  DETAIL_TEXTAREA_CLASS,
  RAIL_SECTION_CLASS,
} from "./detailStyles";
import { type ReportDetailExitState, useReportDetailExitState } from "./useDetailExitState";

type WriteNote = (request: () => Promise<null>, done: () => void, failed: (reason: unknown) => void) => void;
type NoteRead = { review?: string };
type NoteVersion = ExperienceNoteVersion & { unavailable?: true };

type NoteInput = { rating: number | null; comment: string };
type NoteEdit = {
  version: ExperienceNoteVersion;
  expectedNote: ExperienceNote | null;
  input: NoteInput;
  error?: UserFacingError;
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
  reportDetailExitState,
}: {
  projectId: string;
  loggedIn: boolean;
  onLogin: () => void;
  reportDetailExitState: ReportDetailExitState;
}) {
  const [{ seq, review, data, readError }, setRead] = useState<
    NoteRead & { seq: number; data?: ExperienceNotesResponse | null; readError?: UserFacingError | null }
  >({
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
        setRead({ seq, review, data: result, readError: null });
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
      (reason) => {
        if (active) setRead({ seq, review, data: null, readError: formatUserErrorDetail(reason) });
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
  useReportDetailExitState(reportDetailExitState, "rating", dirty, saving);
  return (
    <section className={RAIL_SECTION_CLASS} aria-label="我的评分">
      <h4 className="m-0 text-compact font-semibold text-ink">我的评分</h4>
      <p className={DETAIL_HINT_CLASS}>仅自己可见的游玩笔记，按版本独立保存。</p>
      {!loggedIn ? (
        <button type="button" className={DETAIL_SUBTLE_BTN_CLASS} onClick={onLogin}>
          登录后评分
        </button>
      ) : data === null && !reviewing ? (
        <div className={DETAIL_STATE_ERROR_CLASS} role="alert">
          <div className="min-w-0 flex-1">
            <p className="m-0 [overflow-wrap:anywhere]">
              {readError ? `评分加载失败：${readError.message}` : "评分加载失败。"}
            </p>
            <RequestIdBadge requestId={readError?.requestId} tone="danger" />
            <DiagnosticDetails detail={readError?.detail} tone="danger" />
          </div>
          <button type="button" className={DETAIL_SUBTLE_BTN_CLASS} onClick={() => reload(review)}>
            <RefreshCcw aria-hidden="true" />
            重试
          </button>
        </div>
      ) : !data && !reviewing ? (
        <p className={DETAIL_HINT_CLASS} role="status">
          正在加载评分…
        </p>
      ) : (
        <>
          <label className="m-0 flex flex-col gap-1.5">
            <span className="text-compact leading-snug text-muted">查看版本评分</span>
            <select
              className={DETAIL_SELECT_CLASS}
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
              latestReadError={data === null ? (readError ?? null) : null}
              saving={saving}
              write={write}
              onSaved={() => {
                updateEdit(selected.projectVersionId);
                reload();
              }}
              onReadLatest={() => reload(selected.projectVersionId)}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

function RatingReadback({ title, note }: { title: string; note: ExperienceNote | null }) {
  return (
    <section className="flex flex-col gap-2.5 border-t border-dashed border-border pt-2.5" aria-label={title}>
      <h4 className="m-0 text-compact font-semibold text-ink">{title}</h4>
      {note ? <p className="m-0 text-xs text-muted">{note.rating} 星</p> : null}
      <p className={`${DETAIL_HINT_CLASS} whitespace-pre-wrap wrap-anywhere`}>
        {note ? note.comment || "无文字备注" : "暂无评分。"}
      </p>
    </section>
  );
}

function VersionNoteEditor({
  projectId,
  version,
  edit,
  latestRead,
  latestReadError,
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
  latestReadError?: UserFacingError | null;
  onEdit: (edit?: NoteEdit) => void;
  saving: boolean;
  write: WriteNote;
  onSaved: () => void;
  onReadLatest: () => void;
}) {
  const confirm = useConfirm();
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
          onEdit({ ...local, error: withErrorPrefix(remove ? "删除失败：" : "保存失败：", reason) });
        }
      },
    );
  }
  const reviewed = !latestRead && (unavailable || edit?.conflict);
  const readLabel = latestRead === "loading" ? "正在读取最新评分…" : latestRead === "failed" ? "重试" : "读取最新评分";
  const dirty = isDirty(local);
  async function adopt() {
    if (dirty) {
      const ok = await confirm({
        title: "采用最新评分？",
        description: "采用最新评分会放弃这一版未保存的修改。",
        confirmLabel: "放弃并采用",
        tone: "danger",
        dedupeKey: `experience-note-adopt:${version.projectVersionId}`,
      });
      if (!ok) return;
    }
    onEdit();
    setInput(noteEdit(version));
  }

  return (
    <>
      <fieldset className="m-0 flex min-w-0 gap-0.5 border-0 p-0" disabled={saving || blocked}>
        <legend className="sr-only">本版体验评分</legend>
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            className={clsx(
              "grid size-7.5 place-items-center rounded-md border-0 bg-transparent hover:enabled:bg-accent-soft disabled:opacity-55 [&_svg]:size-5",
              rating !== null && rating >= value ? "text-[#e4cc91]" : "text-muted",
            )}
            aria-label={`${value} 星`}
            aria-pressed={rating === value}
            onClick={() => updateInput({ rating: value, comment })}
          >
            <Star aria-hidden="true" fill={rating !== null && rating >= value ? "currentColor" : "none"} />
          </button>
        ))}
      </fieldset>
      <label className="m-0 flex flex-col gap-1.5">
        <span className="sr-only">本版体验文字</span>
        <textarea
          className={DETAIL_TEXTAREA_CLASS}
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
        <Alert tone="danger" role="alert" className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-balance wrap-anywhere">
              {latestRead === "failed"
                ? latestReadError
                  ? `读取最新评分失败：${latestReadError.message}`
                  : "读取最新评分失败。"
                : blocked
                  ? "评分已更新，本次未写入。"
                  : edit?.error?.message}
              {blocked && dirty ? " 草稿仍可复制。" : null}
            </span>
            {!blocked ? (
              <button
                type="button"
                className="grid size-8 shrink-0 place-items-center rounded border-0 bg-transparent text-danger hover:bg-danger-soft"
                aria-label="关闭评分提示"
                onClick={() => onEdit({ ...local, error: undefined })}
              >
                ×
              </button>
            ) : null}
          </div>
          <RequestIdBadge
            requestId={latestRead === "failed" ? latestReadError?.requestId : edit?.error?.requestId}
            tone="danger"
            className="mt-0 self-start"
          />
          <DiagnosticDetails
            detail={latestRead === "failed" ? latestReadError?.detail : edit?.error?.detail}
            tone="danger"
            className="mt-0"
          />
        </Alert>
      ) : null}
      {blocked ? (
        <div className="space-y-2">
          {reviewed ? <RatingReadback title="最新评分" note={version.note} /> : null}
          <button
            type="button"
            className={DETAIL_SUBTLE_BTN_CLASS}
            disabled={latestRead === "loading"}
            onClick={reviewed ? () => void adopt() : onReadLatest}
          >
            {unavailable ? "关闭提示" : reviewed ? "采用最新评分" : readLabel}
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`${DETAIL_PRIMARY_BTN_CLASS} disabled:opacity-55`}
          disabled={!canSave || saving || blocked}
          onClick={() => save(false)}
        >
          {saving ? "保存中…" : "保存评分"}
        </button>
        {expectedNote ? (
          <button
            type="button"
            className={DETAIL_ACTION_BTN_CLASS}
            disabled={saving || blocked}
            onClick={() => save(true)}
          >
            删除评分
          </button>
        ) : null}
      </div>
    </>
  );
}
