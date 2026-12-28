import { useRef, useState } from "react";
import { type AdminProject, api, formatUserError, type Recommendation } from "../../api";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useLatestRead } from "../../hooks/useLatestRead";
import { outcomeUnknown } from "../../lib/api-errors";

type Project = Pick<AdminProject, "id" | "title">;
export type RecommendationDraft = {
  project: Project;
  versionId: string;
  comment: string;
  unconfirmed?: boolean;
} & ({ original: null; durationDays: 14 | 30 } | { original: string });
type AdminRecommendationsOptions = {
  currentUserId: string;
  accountIsCurrent: () => boolean;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
};

// Public recommendations are a limited, cached window. Only the private record can seed an edit.
async function readMine(id: string, versionId: string) {
  const item = await api.meState(id);
  if (!item || (item.recommendation !== null && item.recommendation?.projectVersionId !== versionId))
    throw new Error("作品的公开版本已变化或暂时无法核对，请重新选择。");
  return item.recommendation;
}

export function useAdminRecommendations({
  currentUserId,
  accountIsCurrent,
  onError,
  onNotice,
}: AdminRecommendationsOptions) {
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const { load } = useLatestRead({ input: undefined }, api.recommendations, (list) => setRecommendations(list.items));
  const [recSearch, setRecSearch] = useState("");
  const [recResults, setRecResults] = useState<AdminProject[] | null>(null);
  const [draft, setDraft] = useState<RecommendationDraft | null>(null);
  const removedIds = useRef(new Set<string>());
  const { busy: recBusy, run: runRec } = useAsyncAction(
    (error) => onError(typeof error === "string" ? error : error.message),
    accountIsCurrent,
  );
  const [recRefreshError, setRecRefreshError] = useState<string | null>(null);
  const search = useLatestRead(
    null,
    (text: string) => api.adminProjects(text.trim() || undefined),
    (list) => setRecResults(list.items.slice(0, 12)),
    (cause) => onError(`项目搜索失败：${formatUserError(cause)}`),
  );
  function searchRecommendationProjects() {
    setRecResults((previous) => previous ?? []);
    return search.run(recSearch);
  }
  function changeDraft(next: RecommendationDraft | null): void {
    search.cancel(true);
    setDraft(next);
  }

  function pickProject(project: Project, versionId: string | null) {
    if (!versionId) {
      onError("项目没有公开版本");
      return;
    }
    return runRec(async (current) => {
      const mine = await readMine(project.id, versionId);
      if (!current()) return;
      changeDraft(
        mine
          ? { project, versionId, original: mine.comment, comment: mine.comment }
          : { project, versionId, original: null, comment: "", durationDays: 30 },
      );
    });
  }

  async function reloadRecommendationsList(isCurrent: () => boolean): Promise<void> {
    try {
      const list = await api.recommendations();
      if (!isCurrent()) return;
      setRecommendations(list.items.filter((row) => !removedIds.current.has(row.id)));
      setRecRefreshError(null);
    } catch (value) {
      if (!isCurrent()) return;
      setRecRefreshError(`精选列表刷新失败：${formatUserError(value)}`);
    }
  }

  async function finishSave(current: () => boolean, message: string) {
    changeDraft(null);
    setRecSearch("");
    setRecResults(null);
    onNotice(message + "公开列表可能稍后更新。");
    await reloadRecommendationsList(current);
  }

  function verifyRecommendation() {
    if (!draft?.unconfirmed) return;
    return runRec(async (current) => {
      const mine = await readMine(draft.project.id, draft.versionId);
      if (!current()) return;
      if (mine?.comment !== draft.comment) {
        onError("尚未查到相同的推荐，请稍后再核对。");
        return;
      }
      await finishSave(current, "已核对，你当前的推荐与所填评语一致。");
    });
  }

  async function saveRecommendation(draft: RecommendationDraft): Promise<void> {
    if (draft.unconfirmed || !draft.comment.trim()) return;
    const { versionId, comment, original } = draft;
    const id = draft.project.id;
    await runRec(async (current) => {
      const [project, mine] = await Promise.all([api.project(id), readMine(id, versionId)]);
      if (!current()) return;
      if (project.id !== id || project.publishedVersionId !== versionId || (mine?.comment ?? null) !== original) {
        onError("公开版本或你的推荐已变化，请重新选择后确认。");
        return;
      }
      try {
        const saved = await api.updateRecommendation(id, {
          comment,
          projectVersionId: versionId,
          ...(draft.original === null ? { durationDays: draft.durationDays } : {}),
        });
        if (!current()) return;
        if (saved.projectVersionId !== versionId || saved.comment !== comment) throw new Error("推荐内容需要核对");
      } catch (error) {
        if (!current()) return;
        if (outcomeUnknown(error)) setDraft({ ...draft, unconfirmed: true });
        else onError(`精选保存失败：${formatUserError(error)}`);
        return;
      }
      await finishSave(current, `你为《${draft.project.title}》写的推荐已保存。`);
    });
  }

  async function removeRecommendation(target: Recommendation, close: () => void): Promise<void> {
    if (!target.id.trim()) return;
    await runRec(async (isCurrent) => {
      await api.deleteRecommendation(target.project.id, target.id);
      if (!isCurrent()) return;
      close();
      removedIds.current.add(target.id);
      setRecommendations((previous) => previous.filter((row) => row.id !== target.id));
      if (
        target.curator.id === currentUserId &&
        draft?.project.id === target.project.id &&
        draft.versionId === target.projectVersionId
      )
        changeDraft(null);
      onNotice("编辑精选已移除。");
      await reloadRecommendationsList(isCurrent);
    });
  }
  return {
    recommendations,
    draft,
    currentUserId,
    clearRecommendationForm: () => changeDraft(null),
    recSearch,
    setRecSearch,
    searchRecommendationProjects,
    recSearching: search.state.stage === "busy",
    recSearchError: search.state.stage === "failed" ? `项目搜索失败：${formatUserError(search.state.cause)}` : null,
    recResults,
    pickProject,
    setComment: (comment: string) => {
      if (draft) setDraft({ ...draft, comment });
    },
    setDurationDays: (durationDays: 14 | 30) => {
      if (draft?.original === null) setDraft({ ...draft, durationDays });
    },
    recBusy,
    recRefreshError,
    refreshRecommendations: () => runRec(reloadRecommendationsList),
    verifyRecommendation,
    saveRecommendation,
    removeRecommendation,
    load,
  };
}
