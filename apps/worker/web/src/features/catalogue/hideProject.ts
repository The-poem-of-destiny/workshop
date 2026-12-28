import { api, type MeResponse, type ProjectSummary } from "../../api";

type Actor = Pick<MeResponse["user"], "id" | "role">;
type HideProject = Pick<ProjectSummary, "id" | "title"> & { author: Pick<ProjectSummary["author"], "id" | "name"> };

function canModerate(me: Actor) {
  return me.role === "owner" || me.role === "reviewer";
}

export function canHideProject(project: HideProject, me: Actor | null) {
  return !!me && (me.id === project.author.id || canModerate(me));
}

export async function resolveProjectRowVersion(
  project: HideProject,
  me: Actor,
  current: () => boolean,
): Promise<number | null> {
  if (me.id === project.author.id) {
    if (!current()) return null;
    const mine = await api.myProjects();
    const match = mine.items.find((item) => item.project.id === project.id);
    if (match) return match.rowVersion;
  }
  if (canModerate(me)) {
    for (const search of [project.title, project.author.name]) {
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        if (!current()) return null;
        const result = await api.adminProjects(search, cursor);
        const match = result.items.find((item) => item.id === project.id);
        if (match) return match.rowVersion;
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
    }
  }
  throw new Error("未找到项目最新状态，请刷新页面后重试。");
}
