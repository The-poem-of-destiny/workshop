import { useRef, useState } from "react";
import { type AdminProject, api, formatUserError } from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useAdminLoad } from "./useAdminLoad";

type ProjectQuery = { search?: string; includeDeleted: boolean };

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
  const [projectError, setProjectError] = useState<{ message: string; retry: boolean } | null>(null);
  // A confirmation can outlive the render that opened it. Keep the query that produced the visible rows.
  const applied = useRef<ProjectQuery>({ includeDeleted: false });
  const searchGuard = useSessionRequestGuard();
  const load = useAdminLoad(
    () => api.adminProjects(),
    (list) => setProjects(list.items),
  );

  async function readProjects(query: ProjectQuery, reason: "search" | "afterDelete"): Promise<void> {
    const req = searchGuard.begin();
    setProjectBusy(true);
    setProjectError(null);
    setIncludeDeleted(query.includeDeleted);
    try {
      const result = await api.adminProjects(query.search, undefined, query.includeDeleted);
      if (!req.isCurrent()) return;
      applied.current = query;
      setProjects(result.items);
    } catch (value) {
      if (!req.isCurrent()) return;
      setIncludeDeleted(applied.current.includeDeleted);
      const retry = reason === "afterDelete";
      const prefix = retry ? "项目已删除，但列表刷新失败" : "项目搜索失败";
      setProjectError({ message: `${prefix}：${formatUserError(value)}`, retry });
    } finally {
      if (req.isCurrent()) setProjectBusy(false);
    }
  }

  function searchProjects(nextIncludeDeleted = includeDeleted): Promise<void> {
    return readProjects({ search: projectSearch.trim() || undefined, includeDeleted: nextIncludeDeleted }, "search");
  }

  function reloadAfterDelete(): Promise<void> {
    return readProjects(applied.current, "afterDelete");
  }

  // Reads started before a confirmed write may still contain the old row version.
  function acceptWrite(): void {
    searchGuard.invalidate();
    setProjectBusy(false);
    setIncludeDeleted(applied.current.includeDeleted);
  }

  async function toggleProjectVisibility(project: AdminProject): Promise<void> {
    const next = project.visibility === "public" ? "private" : "public";
    try {
      const result = await api.setVisibility(project.id, project.rowVersion, next);
      acceptWrite();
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
      acceptWrite();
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
      acceptWrite();
      setProjects((prev) => prev.filter((item) => item.id !== project.id));
      if (applied.current.includeDeleted) void reloadAfterDelete();
      onNotice(`已删除项目《${project.title}》。`);
    } catch (value) {
      onError(`删除项目失败：${formatUserError(value)}`);
    }
  }

  async function restoreAdminProject(project: AdminProject): Promise<void> {
    try {
      const result = await api.restoreProject(project.id, project.rowVersion);
      acceptWrite();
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
    reloadAfterDelete,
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
