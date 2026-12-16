import { type Dispatch, type RefObject, type SetStateAction, useState } from "react";
import { type AuthorProject, api, getSessionGeneration } from "../../../api";

export function useArchiveReload(
  { selectedId, checkCover, dirty }: { selectedId: string | null; checkCover: boolean; dirty: boolean },
  {
    refreshGeneration,
    setItems,
    setLoading,
    refresh,
  }: {
    refreshGeneration: RefObject<number>;
    setItems: Dispatch<SetStateAction<AuthorProject[]>>;
    setLoading: (loading: boolean) => void;
    refresh: (scope: "visibility") => Promise<void>;
  },
) {
  const [reloadedEditor, setReloadedEditor] = useState<{ projectId: string; serial: number } | null>(null);

  async function reloadProject() {
    if (dirty && !window.confirm("刷新项目可能会丢失未保存的修改和未上传的文件，确定刷新吗？")) return false;
    await refresh("visibility");
    return true;
  }

  async function reloadArchiveProject(minimumVersion: number): Promise<boolean> {
    if (!selectedId) return false;
    if (checkCover) throw new Error("请先取消并核对上次保存的封面，再刷新项目。");
    if (dirty && !window.confirm("刷新会放弃此编辑页里未保存的修改和未上传的文件，确定刷新吗？")) return false;
    const generation = ++refreshGeneration.current;
    const session = getSessionGeneration();
    setLoading(true);
    try {
      const { items } = await api.myProjects();
      if (generation !== refreshGeneration.current || session !== getSessionGeneration()) return false;
      const snapshot = items.find((item) => item.project.id === selectedId);
      if (!snapshot) throw new Error("项目已移除或不再可编辑，请返回「我的项目」检查。");
      if (!Number.isSafeInteger(snapshot.rowVersion) || snapshot.rowVersion < minimumVersion) {
        throw new Error("暂时没有读到最新版本，请再次刷新。");
      }
      // Update the selected snapshot and replace its editor in the same render.
      // A new lock alone would let old form values overwrite another author's edits.
      setItems((current) => current.map((item) => (item.project.id === selectedId ? snapshot : item)));
      setReloadedEditor((previous) => ({ projectId: selectedId, serial: (previous?.serial ?? 0) + 1 }));
      return true;
    } finally {
      if (generation === refreshGeneration.current && session === getSessionGeneration()) setLoading(false);
    }
  }

  return { reloadedEditor, reloadArchiveProject, reloadProject };
}
