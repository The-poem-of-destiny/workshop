import { beforeEach, expect, it, vi } from "vitest";
import { canHideProject, resolveProjectRowVersion } from "../web/src/features/catalogue/hideProject";

const api = vi.hoisted(() => ({ myProjects: vi.fn(), adminProjects: vi.fn() }));
vi.mock("../web/src/api", () => ({ api }));
beforeEach(() => {
  vi.resetAllMocks();
});
const project = { id: "p", title: "Work", author: { id: "a", name: "Author" } };

it("uses the author's current version before searching moderation results", async () => {
  api.myProjects.mockResolvedValue({ items: [{ project: { id: "p" }, rowVersion: 7 }] });
  await expect(resolveProjectRowVersion(project, { id: "a", role: "owner" }, () => true)).resolves.toBe(7);
  expect(api.adminProjects).not.toHaveBeenCalled();
});

it("matches by id after paging through title matches and falling back to author", async () => {
  api.adminProjects.mockImplementation(async (search: string, cursor?: string) => {
    if (search === "Work" && !cursor) {
      return { items: [{ id: "other", rowVersion: 1 }], nextCursor: "next" };
    }
    if (search === "Work" && cursor === "next") {
      return { items: [] };
    }
    if (search === "Author" && !cursor) {
      return { items: [{ id: "p", rowVersion: 8 }] };
    }
    return { items: [] };
  });
  await expect(resolveProjectRowVersion(project, { id: "r", role: "reviewer" }, () => true)).resolves.toBe(8);
});

it("does not query private lists for another member", async () => {
  const actor = { id: "m", role: "member" } as const;
  expect(canHideProject(project, actor)).toBe(false);
  expect(canHideProject(project, { ...actor, id: "a" })).toBe(true);
  await expect(resolveProjectRowVersion(project, actor, () => true)).rejects.toThrow("未找到项目最新状态");
  expect(api.myProjects).not.toHaveBeenCalled();
  expect(api.adminProjects).not.toHaveBeenCalled();
});
