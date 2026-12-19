import { useState } from "react";
import { type AdminProject, api, formatUserError } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useAdminLoad } from "./useAdminLoad";

export function useAdminProjects({
  onError,
  onNotice,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);
  const searchGuard = useSessionRequestGuard();
  const load = useAdminLoad(
    () => api.adminProjects(),
    (list) => setProjects(list.items),
  );

  async function searchProjects(nextIncludeDeleted = includeDeleted): Promise<void> {
    const search = projectSearch.trim() || undefined;
    const req = searchGuard.begin();
    setProjectBusy(true);
    setProjectError(null);
    try {
      const result = await api.adminProjects(search, undefined, nextIncludeDeleted);
      if (!req.isCurrent()) return;
      setProjects(result.items);
    } catch (value) {
      if (!req.isCurrent()) return;
      setProjectError(`项目搜索失败：${formatUserError(value)}`);
    } finally {
      if (req.isCurrent()) setProjectBusy(false);
    }
  }

  function toggleIncludeDeleted(checked: boolean): void {
    setIncludeDeleted(checked);
    void searchProjects(checked);
  }

  async function toggleProjectVisibility(project: AdminProject): Promise<void> {
    const next = project.visibility === "public" ? "private" : "public";
    try {
      const result = await api.setVisibility(project.id, project.rowVersion, next);
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id ? { ...item, visibility: next, rowVersion: result.rowVersion } : item,
        ),
      );
      onNotice(next === "private" ? `已将《${project.title}》设为私有（下架）。` : `已恢复公开《${project.title}》。`);
    } catch (value) {
      onError(`更新项目可见性失败：${formatUserError(value)}`);
    }
  }

  async function toggleProjectArchive(project: AdminProject): Promise<void> {
    const next = !project.archivedAt;
    try {
      const result = await api.setArchive(project.id, project.rowVersion, next);
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id ? { ...item, archivedAt: result.archivedAt, rowVersion: result.rowVersion } : item,
        ),
      );
      onNotice(next ? `已归档《${project.title}》。` : `已取消《${project.title}》的归档状态。`);
    } catch (value) {
      onError(`更新项目归档状态失败：${formatUserError(value)}`);
    }
  }

  async function removeAdminProject(project: AdminProject): Promise<void> {
    try {
      await api.deleteProject(project.id, project.rowVersion);
      if (includeDeleted) {
        await searchProjects(true);
      } else {
        setProjects((prev) => prev.filter((item) => item.id !== project.id));
      }
      onNotice(`已删除项目《${project.title}》。`);
    } catch (value) {
      onError(`删除项目失败：${formatUserError(value)}`);
    }
  }

  async function restoreAdminProject(project: AdminProject): Promise<void> {
    try {
      const result = await api.restoreProject(project.id, project.rowVersion);
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id
            ? { ...item, deletedAt: null, visibility: result.visibility, rowVersion: result.rowVersion }
            : item,
        ),
      );
      onNotice(`已恢复项目《${project.title}》，当前默认设为私有状态。`);
    } catch (value) {
      onError(`恢复项目失败：${formatUserError(value)}`);
    }
  }

  return {
    load,
    projectBusy,
    projectError,
    includeDeleted,
    toggleIncludeDeleted,
    searchProjects,
    toggleProjectVisibility,
    toggleProjectArchive,
    removeAdminProject,
    restoreAdminProject,
    projects,
    projectSearch,
    setProjectSearch,
  };
}
