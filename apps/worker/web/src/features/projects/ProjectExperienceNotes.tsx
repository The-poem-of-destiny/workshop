import type { ExperienceNotesResponse, ExperienceNoteVersion } from "@workshop/contracts";
import { RefreshCcw, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, formatUserError } from "../../api";

type NoteDraft = { rating: number | null; comment: string };

function hasNoteChanges(version: ExperienceNoteVersion, draft: NoteDraft) {
  return (
    draft.rating !== (version.note?.rating ?? null) || draft.comment.trim() !== (version.note?.comment ?? "").trim()
  );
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
  const [data, setData] = useState<ExperienceNotesResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [completedReload, setCompletedReload] = useState(-1);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  // The parent detail is keyed by account and project. Keep private drafts only for this interaction.
  const [drafts, setDrafts] = useState<ReadonlyMap<string, NoteDraft>>(() => new Map());
  const [writeErrors, setWriteErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const deletePending = useRef(false);
  useEffect(() => {
    if (!loggedIn) return;
    let active = true;
    setData(null);
    setFailed(false);
    api
      .experienceNotes(projectId)
      .then(
        (result) => {
          if (!active) return;
          setData(result);
          setDrafts((current) => {
            if (!current.size) return current;
            const next = new Map(current);
            for (const version of result.versions) {
              const draft = next.get(version.projectVersionId);
              if (draft && !hasNoteChanges(version, draft)) next.delete(version.projectVersionId);
            }
            return next.size === current.size ? current : next;
          });
        },
        () => {
          if (active) setFailed(true);
        },
      )
      .finally(() => {
        if (active) setCompletedReload(reload);
      });
    return () => {
      active = false;
    };
  }, [loggedIn, projectId, reload]);
  function updateDraft(version: ExperienceNoteVersion, draft: NoteDraft | null) {
    setDrafts((current) => {
      const next = new Map(current);
      if (draft && hasNoteChanges(version, draft)) {
        next.set(version.projectVersionId, draft);
      } else {
        next.delete(version.projectVersionId);
      }
      return next;
    });
  }

  function updateWriteError(versionId: string, message: string | null) {
    setWriteErrors((current) => {
      const next = new Map(current);
      if (message) next.set(versionId, message);
      else next.delete(versionId);
      return next;
    });
  }

  const selected =
    data?.versions.find((version) => version.projectVersionId === selectedVersionId) ??
    data?.versions.find((version) => version.isCurrent);
  return (
    <section
      className="rail-section rating-block"
      aria-label="我的评分"
      data-detail-dirty={drafts.size > 0 || undefined}
    >
      <h4>我的评分</h4>
      <p className="hint">仅自己可见的游玩笔记，按版本独立保存。</p>
      {!loggedIn ? (
        <button type="button" className="rail-subtle-btn" onClick={onLogin}>
          登录后评分
        </button>
      ) : failed ? (
        <div className="detail-state detail-state-error" role="alert">
          <p>评分加载失败。</p>
          <button type="button" onClick={() => setReload((value) => value + 1)}>
            <RefreshCcw aria-hidden="true" />
            重试
          </button>
        </div>
      ) : !data || completedReload !== reload ? (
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
              disabled={saving}
              onChange={(event) => setSelectedVersionId(event.target.value)}
            >
              {data.versions.map((version) => (
                <option key={version.projectVersionId} value={version.projectVersionId}>
                  {versionName(version)}
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <VersionNoteEditor
              key={`${selected.projectVersionId}:${selected.note?.updatedAt ?? "new"}`}
              projectId={projectId}
              version={selected}
              draft={drafts.get(selected.projectVersionId)}
              error={writeErrors.get(selected.projectVersionId)}
              onChange={(draft) => updateDraft(selected, draft)}
              onSaving={setSaving}
              onSaved={() => {
                updateDraft(selected, null);
                updateWriteError(selected.projectVersionId, null);
                setReload((value) => value + 1);
              }}
              onError={(message) => updateWriteError(selected.projectVersionId, message)}
            />
          ) : null}
          {data.unversionedNote ? (
            <section className="rating-block" aria-label="未标版本的旧备忘">
              <h4>未标版本的旧备忘</h4>
              <p className="rating-summary">早期评分 {data.unversionedNote.rating} 星</p>
              <p className="hint" style={{ whiteSpace: "pre-wrap" }}>
                {data.unversionedNote.comment ?? "无文字备注"}
              </p>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (deletePending.current) return;
                  deletePending.current = true;
                  setSaving(true);
                  void api
                    .deleteUnversionedNote(projectId)
                    .then(() => setReload((value) => value + 1))
                    .catch((reason) => onError(formatUserError(reason)))
                    .finally(() => {
                      deletePending.current = false;
                      setSaving(false);
                    });
                }}
              >
                删除这条旧备忘
              </button>
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}

function VersionNoteEditor({
  projectId,
  version,
  draft,
  error,
  onChange,
  onSaving,
  onSaved,
  onError,
}: {
  projectId: string;
  version: ExperienceNoteVersion;
  draft: NoteDraft | undefined;
  error: string | undefined;
  onChange: (draft: NoteDraft) => void;
  onSaving: (value: boolean) => void;
  onSaved: () => void;
  onError: (message: string | null) => void;
}) {
  // Keep raw input while typing. Only meaningful drafts survive switching versions or refreshing.
  const [{ rating, comment }, setInput] = useState(
    () => draft ?? { rating: version.note?.rating ?? null, comment: version.note?.comment ?? "" },
  );
  const updateInput = (input: NoteDraft) => {
    setInput(input);
    onChange(input);
  };
  const [saving, setSaving] = useState(false);
  const canSave = rating !== null && hasNoteChanges(version, { rating, comment });
  const pending = useRef(false);
  const save = (remove: boolean): void => {
    if (pending.current) return;
    const request = remove
      ? api.deleteExperienceNote(projectId, version.projectVersionId)
      : canSave
        ? api.setExperienceNote(projectId, version.projectVersionId, rating, comment.trim())
        : null;
    if (!request) return;
    pending.current = true;
    setSaving(true);
    onSaving(true);
    void request
      .then(onSaved)
      .catch((reason) => onError(`${remove ? "删除" : "保存"}失败：${formatUserError(reason)}`))
      .finally(() => {
        pending.current = false;
        setSaving(false);
        onSaving(false);
      });
  };
  return (
    <>
      <fieldset className="rating-stars" disabled={saving} data-detail-saving={saving || undefined}>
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
          placeholder="记录本版游玩体验（仅自己可见）"
          onChange={(event) => updateInput({ rating, comment: event.target.value })}
        />
      </label>
      {error ? (
        <div className="error" role="alert">
          <span className="text-balance wrap-anywhere">{error}</span>
          <button type="button" className="size-8 shrink-0" aria-label="关闭评分提示" onClick={() => onError(null)}>
            ×
          </button>
        </div>
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="primary disabled:opacity-55"
          disabled={!canSave || saving}
          onClick={() => save(false)}
        >
          {saving ? "保存中…" : "保存评分"}
        </button>
        {version.note ? (
          <button type="button" disabled={saving} onClick={() => save(true)}>
            删除评分
          </button>
        ) : null}
      </div>
    </>
  );
}
