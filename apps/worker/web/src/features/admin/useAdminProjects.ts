import { useRef, useState } from "react";
import { type AdminProject, api, formatUserError } from "../../api";
import { useLatestRead } from "../../hooks/useLatestRead";

type ProjectQuery = { search?: string; includeDeleted: boolean };
type ProjectRead = { query: ProjectQuery; afterDelete?: boolean };
export type ProjectAction = { kind: "visibility" | "archive" | "delete" | "restore"; project: AdminProject };
const errors = {
  visibility: "更新项目可见性失败",
  archive: "更新项目归档状态失败",
  delete: "删除项目失败",
  restore: "恢复项目失败",
};

export function useAdminProjects({
  onError,
  onNotice,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  // Confirmation may outlive a new search. Reload using the last query that actually supplied rows.
  const applied = useRef<ProjectQuery>({ includeDeleted: false });
  const { load, state, run, cancel } = useLatestRead(
    { input: { query: { includeDeleted: false } } },
    ({ query }: ProjectRead) => api.adminProjects(query.search, undefined, query.includeDeleted),
    (list, { query }) => {
      applied.current = query;
      setProjects(list.items);
    },
  );
  const includeDeleted = state.stage === "busy" ? state.input.query.includeDeleted : applied.current.includeDeleted;
  const retry = state.stage === "failed" && !!state.input.afterDelete;
  function reloadAfterDelete() {
    return run({ query: applied.current, afterDelete: true });
  }
  async function commit({ kind, project }: ProjectAction, current: () => boolean) {
    const { id, title, rowVersion } = project;
    try {
      let patch: (Partial<AdminProject> & { rowVersion: number }) | null;
      let message: string;
      switch (kind) {
        case "visibility": {
          const visibility = project.visibility === "public" ? "private" : "public";
          const result = await api.setVisibility(id, rowVersion, visibility);
          patch = { visibility, rowVersion: result.rowVersion };
          message = visibility === "private" ? `已将《${title}》设为私有（下架）。` : `已恢复公开《${title}》。`;
          break;
        }
        case "archive": {
          const next = !project.archivedAt;
          const result = await api.setArchive(id, rowVersion, next);
          patch = { archivedAt: result.archivedAt, rowVersion: result.rowVersion };
          message = next ? `已归档《${title}》。` : `已取消《${title}》的归档状态。`;
          break;
        }
        case "restore": {
          const result = await api.restoreProject(id, rowVersion);
          patch = { deletedAt: null, visibility: result.visibility, rowVersion: result.rowVersion };
          message = `已恢复项目《${title}》，当前默认设为私有状态。`;
          break;
        }
        case "delete":
          await api.deleteProject(id, rowVersion);
          patch = null;
          message = `已删除项目《${title}》。`;
      }
      if (!current()) return;
      cancel();
      setProjects((rows) =>
        patch
          ? rows.map((item) => (item.id === id && item.rowVersion < patch.rowVersion ? { ...item, ...patch } : item))
          : rows.filter((item) => item.id !== id),
      );
      if (!patch && applied.current.includeDeleted) void reloadAfterDelete();
      onNotice(message);
    } catch (value) {
      if (current()) onError(`${errors[kind]}：${formatUserError(value)}`);
    }
  }
  return {
    load,
    projectBusy: state.stage === "busy",
    projectError:
      state.stage === "failed" && !state.initial
        ? {
            message: `${retry ? "项目已删除，但列表刷新失败" : "项目搜索失败"}：${formatUserError(state.cause)}`,
            retry,
          }
        : null,
    includeDeleted,
    reloadAfterDelete,
    searchProjects: (next = includeDeleted) =>
      run({ query: { search: projectSearch.trim() || undefined, includeDeleted: next } }),
    commit,
    projects,
    projectSearch,
    setProjectSearch,
  };
}
