import { api, type MeResponse, type ProjectSummary } from "../../api";

type Actor = Pick<MeResponse["user"], "id" | "role">;
type HideProject = Pick<ProjectSummary, "id" | "title"> & { author: Pick<ProjectSummary["author"], "id" | "name"> };

function canModerate(me: Actor) {
  return me.role === "owner" || me.role === "reviewer";
}

export function canHideProject(project: HideProject, me: Actor | null) {
  return !!me && (me.id === project.author.id || canModerate(me));
}

async function findAdminProjectRowVersion(projectId: string, search: string): Promise<number | null> {
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await api.adminProjects(search, cursor);
    const match = result.items.find((item) => item.id === projectId);
    if (match) return match.rowVersion;
    if (!result.nextCursor) return null;
    cursor = result.nextCursor;
  }
  return null;
}

export async function resolveProjectRowVersion(project: HideProject, me: Actor): Promise<number> {
  if (me.id === project.author.id) {
    const mine = await api.myProjects();
    const match = mine.items.find((item) => item.project.id === project.id);
    if (match) return match.rowVersion;
  }
  if (canModerate(me)) {
    const byTitle = await findAdminProjectRowVersion(project.id, project.title);
    if (byTitle !== null) return byTitle;
    const byAuthor = await findAdminProjectRowVersion(project.id, project.author.name);
    if (byAuthor !== null) return byAuthor;
  }
  throw new Error("未找到项目最新状态，请刷新页面后重试。");
}
