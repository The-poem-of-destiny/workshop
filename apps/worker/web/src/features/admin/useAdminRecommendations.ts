import { useState } from "react";
import { type AdminProject, api, formatUserError, type Recommendation } from "../../api";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useRecommendationDuration } from "../../hooks/useRecommendationDuration";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useAdminLoad } from "./useAdminLoad";

type AdminRecommendationsOptions = { onError: (message: string) => void; onNotice: (message: string) => void };
export function useAdminRecommendations({ onError, onNotice }: AdminRecommendationsOptions) {
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const load = useAdminLoad(api.recommendations, (list) => setRecommendations(list.items));
  const [recSearch, setRecSearch] = useState("");
  const [recResults, setRecResults] = useState<AdminProject[]>([]);
  const [recSearched, setRecSearched] = useState(false);
  const [recSearching, setRecSearching] = useState(false);
  const [recSearchError, setRecSearchError] = useState<string | null>(null);
  const [selectedProject, setSelectedProject] = useState<AdminProject | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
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

  function pickProject(project: AdminProject): void {
    const existing = recommendations.find((item) => item.project.id === project.id);
    searchGuard.invalidate();
    setRecSearching(false);
    duration.reset();
    setSelectedProject(project);
    setEditingId(null);
    setComment(existing?.comment ?? "");
  }

  function editRecommendation(item: Recommendation): void {
    searchGuard.invalidate();
    setRecSearching(false);
    setSelectedProject(null);
    setEditingId(item.project.id);
    setComment(item.comment);
  }

  function clearRecommendationForm(): void {
    searchGuard.invalidate();
    setRecSearching(false);
    setSelectedProject(null);
    setEditingId(null);
    setComment("");
  }

  async function reloadRecommendationsList(isCurrent: () => boolean): Promise<void> {
    try {
      const list = await api.recommendations();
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
    const projectId = editingId ?? selectedProject?.id;
    if (!projectId || (!editingId && !duration.valid)) return;
    await runRec(async (isCurrent) => {
      try {
        const project = await api.project(projectId);
        if (!isCurrent()) return;
        if (!project.publishedVersionId) throw new Error("项目没有公开版本");
        await api.updateRecommendation(projectId, {
          comment,
          projectVersionId: project.publishedVersionId,
          ...(editingId ? {} : { durationDays: duration.days }),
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
        await api.deleteRecommendation(target.project.id, target.id);
        if (!isCurrent()) return;
        setRemoveTarget(null);
        if ((editingId ?? selectedProject?.id) === target.project.id) clearRecommendationForm();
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
    editingId,
    selectedProject,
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
