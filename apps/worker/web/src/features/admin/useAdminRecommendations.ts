import { useState } from "react";
import { type AdminProject, api, formatUserError, type MyRecommendationsResponse } from "../../api";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useRecommendationDuration } from "../../hooks/useRecommendationDuration";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useAdminLoad } from "./useAdminLoad";

type Recommendation = MyRecommendationsResponse["items"][number];
type Selection = Pick<Recommendation, "projectId" | "projectVersionId" | "projectTitle"> & { id?: string };

type AdminRecommendationsOptions = { onError: (message: string) => void; onNotice: (message: string) => void };
export function useAdminRecommendations({ onError, onNotice }: AdminRecommendationsOptions) {
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const load = useAdminLoad(api.myRecommendations, (list) => setRecommendations(list.items));
  const [recSearch, setRecSearch] = useState("");
  const [recResults, setRecResults] = useState<AdminProject[]>([]);
  const [recSearched, setRecSearched] = useState(false);
  const [recSearching, setRecSearching] = useState(false);
  const [recSearchError, setRecSearchError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const duration = useRecommendationDuration();
  const [comment, setComment] = useState("");
  const { busy: recBusy, run: runRec } = useAsyncAction();
  const [recRefreshError, setRecRefreshError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Recommendation | null>(null);
  /** Same guard for recommendation project searches, which can overlap with form resets. */
  const searchGuard = useSessionRequestGuard();
  async function searchRecommendationProjects(): Promise<void> {
    const req = searchGuard.begin();
    setRecSearching(true);
    setRecSearchError(null);
    setRecSearched(true);
    try {
      const result = await api.adminProjects(recSearch.trim() || undefined);
      if (!req.isCurrent()) return;
      setRecResults(result.items.slice(0, 12));
    } catch (value) {
      if (!req.isCurrent()) return;
      const msg = `项目搜索失败：${formatUserError(value)}`;
      onError(msg);
      setRecSearchError(msg);
    } finally {
      if (req.isCurrent()) setRecSearching(false);
    }
  }

  function myRecommendation(project: AdminProject) {
    return recommendations.find(
      (item) => item.projectId === project.id && item.projectVersionId === project.publishedVersionId,
    );
  }

  function pickProject(project: AdminProject): void {
    if (!project.publishedVersionId) return;
    const existing = myRecommendation(project);
    if (existing) {
      editRecommendation(existing);
      return;
    }
    clearRecommendationForm();
    duration.reset();
    setSelection({ projectId: project.id, projectVersionId: project.publishedVersionId, projectTitle: project.title });
  }

  function editRecommendation(item: Recommendation): void {
    searchGuard.invalidate();
    setRecSearching(false);
    setSelection(item);
    setComment(item.comment);
  }

  function clearRecommendationForm(): void {
    searchGuard.invalidate();
    setRecSearching(false);
    setSelection(null);
    setComment("");
  }

  async function reloadRecommendationsList(isCurrent: () => boolean): Promise<void> {
    try {
      const list = await api.myRecommendations();
      if (!isCurrent()) return;
      setRecommendations(list.items);
      setRecRefreshError(null);
    } catch (value) {
      if (!isCurrent()) return;
      setRecRefreshError(`精选列表刷新失败：${formatUserError(value)}`);
    }
  }

  async function refreshRecommendations(): Promise<void> {
    await runRec((isCurrent) => reloadRecommendationsList(isCurrent));
  }

  async function saveRecommendation(): Promise<void> {
    if (!selection || (!selection.id && !duration.valid)) return;
    const { id, projectId, projectVersionId } = selection;
    await runRec(async (isCurrent) => {
      try {
        await api.updateRecommendation(projectId, {
          comment,
          projectVersionId,
          expectedRecommendationId: id ?? null,
          ...(id ? {} : { durationDays: duration.days }),
        });
        if (!isCurrent()) return;
        clearRecommendationForm();
        setRecSearch("");
        setRecResults([]);
        setRecSearched(false);
        onNotice("编辑精选已保存。");
      } catch (value) {
        if (!isCurrent()) return;
        onError(`精选保存失败：${formatUserError(value)}`);
        return;
      }
      await reloadRecommendationsList(isCurrent);
    });
  }

  async function confirmRemoveRecommendation(): Promise<void> {
    if (!removeTarget) return;
    const target = removeTarget;
    await runRec(async (isCurrent) => {
      try {
        await api.deleteRecommendation(target.projectId, target.id);
        if (!isCurrent()) return;
        setRemoveTarget(null);
        if (selection?.id === target.id) clearRecommendationForm();
        onNotice("编辑精选已移除。");
      } catch (value) {
        if (!isCurrent()) return;
        onError(`精选移除失败：${formatUserError(value)}`);
        return;
      }
      await reloadRecommendationsList(isCurrent);
    });
  }
  return {
    recommendations,
    duration,
    comment,
    editRecommendation,
    setRemoveTarget,
    selection,
    myRecommendation,
    clearRecommendationForm,
    recSearch,
    setRecSearch,
    searchRecommendationProjects,
    recSearching,
    recSearchError,
    recResults,
    pickProject,
    recSearched,
    setComment,
    recBusy,
    recRefreshError,
    refreshRecommendations,
    saveRecommendation,
    removeTarget,
    confirmRemoveRecommendation,
    load,
  };
}
