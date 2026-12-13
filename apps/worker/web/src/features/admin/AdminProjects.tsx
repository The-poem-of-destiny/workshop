import type { AdminProject } from "../../api";
import type { useAdminData } from "./useAdminData";

export function AdminProjects({
  projects,
  projectSearch,
  setProjectSearch,
  includeDeleted,
  toggleIncludeDeleted,
  searchProjects,
  projectBusy,
  projectError,
  onOpenProject,
  onToggleVisibility,
  onToggleArchive,
  onDeleteProject,
  onRestoreProject,
}: {
  projects: ReturnType<typeof useAdminData>["projects"];
  projectSearch: ReturnType<typeof useAdminData>["projectSearch"];
  setProjectSearch: ReturnType<typeof useAdminData>["setProjectSearch"];
  includeDeleted: boolean;
  toggleIncludeDeleted: (checked: boolean) => void;
  searchProjects: () => Promise<void>;
  projectBusy: boolean;
  projectError: string | null;
  onOpenProject?: (projectId: string) => void;
  onToggleVisibility: (project: AdminProject) => void;
  onToggleArchive: (project: AdminProject) => void;
  onDeleteProject: (project: AdminProject) => void;
  onRestoreProject: (project: AdminProject) => void;
}) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>项目</h2>
        <span className="hint">{projects.length} 个</span>
      </div>
      <label>
        搜索
        <input
          value={projectSearch}
          onChange={(event) => setProjectSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void searchProjects();
          }}
        />
      </label>
      <div className="admin-project-toolbar">
        <label className="admin-checkbox-label">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(event) => toggleIncludeDeleted(event.target.checked)}
          />
          显示已删除项目
        </label>
        <button type="button" disabled={projectBusy} onClick={() => void searchProjects()}>
          {projectBusy ? "搜索中…" : "搜索项目"}
        </button>
      </div>
      {projectError ? (
        <p className="panel-error" role="alert">
          {projectError}
        </p>
      ) : null}
      {!projectBusy && !projectError && projects.length === 0 ? <p className="hint">没有匹配的项目。</p> : null}
      <div className="project-list">
        {projects.map((project) => {
          const canOpen = Boolean(
            onOpenProject && project.visibility === "public" && project.publishedVersionId && !project.deletedAt,
          );
          return (
            <div className="member-row admin-project-row" key={project.id}>
              <span>
                <strong>{project.title}</strong>
                <small>
                  {project.author.name} · {project.visibility === "public" ? "公开" : "私有"} ·{" "}
                  {project.publishedVersionId ? "已发布" : "未发布"}
                </small>
              </span>
              <div className="admin-project-controls">
                <span className="status admin-project-types">
                  {project.deletedAt ? <span className="secondary-type-badge is-deleted">已删除</span> : null}
                  {project.archivedAt ? <span className="secondary-type-badge is-archived">已归档</span> : null}
                  <span className="project-type-tag" data-type={project.projectType}>
                    {project.projectType}
                  </span>
                  {project.includedTypes.map((type) => (
                    <span key={type} className="secondary-type-badge">
                      {type}
                    </span>
                  ))}
                </span>
                {project.deletedAt ? (
                  <div className="admin-project-buttons">
                    <button type="button" onClick={() => onRestoreProject(project)}>
                      恢复项目
                    </button>
                  </div>
                ) : (
                  <div className="admin-project-buttons">
                    {canOpen ? (
                      <button type="button" onClick={() => onOpenProject?.(project.id)}>
                        查看详情
                      </button>
                    ) : null}
                    {project.publishedVersionId ? (
                      <>
                        <button type="button" onClick={() => onToggleVisibility(project)}>
                          {project.visibility === "public" ? "设为私有" : "恢复公开"}
                        </button>
                        <button type="button" onClick={() => onToggleArchive(project)}>
                          {project.archivedAt ? "取消归档" : "归档"}
                        </button>
                      </>
                    ) : null}
                    <button type="button" className="link-danger" onClick={() => onDeleteProject(project)}>
                      删除
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
