import { useRef, useState } from "react";
import { type AdminProject, api, formatUserError, type Recommendation } from "../../api";

type AdminRecommendationsOptions = { onError: (message: string) => void; onNotice: (message: string) => void };
export function useAdminRecommendations({ onError, onNotice }: AdminRecommendationsOptions) {
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [recSearch, setRecSearch] = useState("");
  const [recResults, setRecResults] = useState<AdminProject[]>([]);
  const [recSearched, setRecSearched] = useState(false);
  const [recSearching, setRecSearching] = useState(false);
  const [recSearchError, setRecSearchError] = useState<string | null>(null);
  const [selectedProject, setSelectedProject] = useState<AdminProject | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [recBusy, setRecBusy] = useState(false);
  const [recRefreshError, setRecRefreshError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Recommendation | null>(null);
  /** Same guard for recommendation project searches, which can overlap with form resets. */
  const recSearchGeneration = useRef(0);
  const recBusyRef = useRef(false);
  async function searchRecommendationProjects(): Promise<void> {
    const generation = ++recSearchGeneration.current;
    setRecSearching(true);
    setRecSearchError(null);
    setRecSearched(true);
    try {
      const result = await api.adminProjects(recSearch.trim() || undefined);
      if (generation !== recSearchGeneration.current) return;
      setRecResults(result.items.slice(0, 12));
    } catch (value) {
      if (generation !== recSearchGeneration.current) return;
      const msg = `项目搜索失败：${formatUserError(value)}`;
      onError(msg);
      setRecSearchError(msg);
    } finally {
      if (generation === recSearchGeneration.current) setRecSearching(false);
    }
  }

  function pickProject(project: AdminProject): void {
    const existing = recommendations.find((item) => item.project.id === project.id);
    recSearchGeneration.current += 1;
    setRecSearching(false);
    setSelectedProject(project);
    setEditingId(null);
    setComment(existing?.comment ?? "");
  }

  function editRecommendation(item: Recommendation): void {
    recSearchGeneration.current += 1;
    setRecSearching(false);
    setSelectedProject(null);
    setEditingId(item.project.id);
    setComment(item.comment);
  }

  function clearRecommendationForm(): void {
    recSearchGeneration.current += 1;
    setRecSearching(false);
    setSelectedProject(null);
    setEditingId(null);
    setComment("");
  }

  async function refreshRecommendations(): Promise<void> {
    if (recBusyRef.current) return;
    recBusyRef.current = true;
    setRecBusy(true);
    try {
      const list = await api.recommendations();
      setRecommendations(list.items);
      setRecRefreshError(null);
    } catch (value) {
      setRecRefreshError(`精选列表刷新失败：${formatUserError(value)}`);
    } finally {
      recBusyRef.current = false;
      setRecBusy(false);
    }
  }

  async function saveRecommendation(durationDays: 14 | 30 = 30): Promise<void> {
    const projectId = editingId ?? selectedProject?.id;
    if (!projectId || recBusyRef.current) return;
    recBusyRef.current = true;
    setRecBusy(true);
    try {
      const project = await api.project(projectId);
      if (!project.publishedVersionId) throw new Error("项目没有公开版本");
      await api.updateRecommendation(projectId, {
        comment,
        projectVersionId: project.publishedVersionId,
        ...(editingId ? {} : { durationDays }),
      });
      clearRecommendationForm();
      setRecSearch("");
      setRecResults([]);
      setRecSearched(false);
      onNotice("编辑精选已保存。");
    } catch (value) {
      onError(`精选保存失败：${formatUserError(value)}`);
      return;
    } finally {
      recBusyRef.current = false;
      setRecBusy(false);
    }
    await refreshRecommendations();
  }

  async function confirmRemoveRecommendation(): Promise<void> {
    if (!removeTarget || recBusyRef.current) return;
    recBusyRef.current = true;
    setRecBusy(true);
    try {
      await api.deleteRecommendation(removeTarget.project.id, removeTarget.id);
      setRemoveTarget(null);
      if ((editingId ?? selectedProject?.id) === removeTarget.project.id) clearRecommendationForm();
      onNotice("编辑精选已移除。");
    } catch (value) {
      onError(`精选移除失败：${formatUserError(value)}`);
      return;
    } finally {
      recBusyRef.current = false;
      setRecBusy(false);
    }
    await refreshRecommendations();
  }
  return {
    recommendations,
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
    setRecommendations,
  };
}
