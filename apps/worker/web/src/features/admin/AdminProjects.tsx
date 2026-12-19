import type { AdminProject } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Badge, projectTypeBadgeClass } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardHeading } from "../../components/ui/card";
import { FieldHint, FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import {
  ADMIN_CARD_CLASS,
  ADMIN_INPUT_CLASS,
  ADMIN_LIST_CLASS,
  ADMIN_ROW_BTN_CLASS,
  ADMIN_ROW_CLASS,
  ADMIN_ROW_DANGER_BTN_CLASS,
  ADMIN_SECTION_TITLE_CLASS,
} from "./adminStyles";
import type { useAdminProjects } from "./useAdminProjects";

export function AdminProjects({
  projects,
  projectSearch,
  setProjectSearch,
  includeDeleted,
  reloadAfterDelete,
  searchProjects,
  projectBusy,
  projectError,
  onOpenProject,
  onToggleVisibility,
  onToggleArchive,
  onDeleteProject,
  onRestoreProject,
}: {
  projects: ReturnType<typeof useAdminProjects>["projects"];
  projectSearch: ReturnType<typeof useAdminProjects>["projectSearch"];
  setProjectSearch: ReturnType<typeof useAdminProjects>["setProjectSearch"];
  includeDeleted: boolean;
  reloadAfterDelete: () => Promise<void>;
  searchProjects: (includeDeleted?: boolean) => Promise<void>;
  projectBusy: boolean;
  projectError: ReturnType<typeof useAdminProjects>["projectError"];
  onOpenProject?: (projectId: string) => void;
  onToggleVisibility: (project: AdminProject) => void;
  onToggleArchive: (project: AdminProject) => void;
  onDeleteProject: (project: AdminProject) => void;
  onRestoreProject: (project: AdminProject) => void;
}) {
  return (
    <Card className={ADMIN_CARD_CLASS}>
      <CardHeading>
        <h2 className={ADMIN_SECTION_TITLE_CLASS}>项目</h2>
        <span className="text-compact text-dim">{projects.length} 个</span>
      </CardHeading>
      <FieldLabel className="gap-1.5 font-normal text-muted">
        搜索
        <Input
          className={ADMIN_INPUT_CLASS}
          value={projectSearch}
          onChange={(event) => setProjectSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void searchProjects();
          }}
        />
      </FieldLabel>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <label className="inline-flex cursor-pointer items-center gap-2 text-compact text-muted">
          <input
            type="checkbox"
            className="m-0 w-auto"
            checked={includeDeleted}
            onChange={(event) => void searchProjects(event.target.checked)}
          />
          显示已删除项目
        </label>
        <Button
          type="button"
          className="min-h-9 rounded-md border-border-strong bg-surface-raised px-3 py-1.5 text-sm font-normal text-ink hover:border-accent-border hover:bg-accent-soft max-sm:min-h-11"
          disabled={projectBusy}
          onClick={() => void searchProjects()}
        >
          {projectBusy ? "搜索中…" : "搜索项目"}
        </Button>
      </div>
      {projectError ? (
        <Alert tone="danger" role="alert">
          {projectError.message}
          {projectError.retry ? (
            <Button type="button" size="sm" className="ml-2" onClick={() => void reloadAfterDelete()}>
              重新加载项目列表
            </Button>
          ) : null}
        </Alert>
      ) : null}
      {!projectBusy && !projectError && projects.length === 0 ? <FieldHint>没有匹配的项目。</FieldHint> : null}
      <div className={ADMIN_LIST_CLASS}>
        {projects.map((project) => {
          const canOpen = Boolean(
            onOpenProject && project.visibility === "public" && project.publishedVersionId && !project.deletedAt,
          );
          return (
            <div className={ADMIN_ROW_CLASS} key={project.id}>
              <span className="min-w-0 max-sm:max-w-full max-sm:overflow-hidden">
                <strong className="block truncate text-compact font-semibold text-ink max-sm:whitespace-normal max-sm:break-words">
                  {project.title}
                </strong>
                <small className="mt-0.5 block text-xs text-muted">
                  {project.author.name} · {project.visibility === "public" ? "公开" : "私有"} ·{" "}
                  {project.publishedVersionId ? "已发布" : "未发布"}
                </small>
              </span>
              <div className="flex flex-none flex-wrap items-center justify-end gap-x-3 gap-y-2 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
                <span className="status inline-flex flex-wrap items-center gap-1.5">
                  {project.deletedAt ? <Badge tone="danger">已删除</Badge> : null}
                  {project.archivedAt ? <Badge tone="accent">已归档</Badge> : null}
                  <span className={projectTypeBadgeClass(project.projectType)} data-type={project.projectType}>
                    {project.projectType}
                  </span>
                  {project.includedTypes.map((type) => (
                    <Badge key={type} tone="muted">
                      {type}
                    </Badge>
                  ))}
                </span>
                {project.deletedAt ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      className={ADMIN_ROW_BTN_CLASS}
                      onClick={() => onRestoreProject(project)}
                    >
                      恢复项目
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canOpen ? (
                      <Button
                        type="button"
                        size="sm"
                        className={ADMIN_ROW_BTN_CLASS}
                        onClick={() => onOpenProject?.(project.id)}
                      >
                        查看详情
                      </Button>
                    ) : null}
                    {project.publishedVersionId ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          className={ADMIN_ROW_BTN_CLASS}
                          onClick={() => onToggleVisibility(project)}
                        >
                          {project.visibility === "public" ? "设为私有" : "恢复公开"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className={ADMIN_ROW_BTN_CLASS}
                          onClick={() => onToggleArchive(project)}
                        >
                          {project.archivedAt ? "取消归档" : "归档"}
                        </Button>
                      </>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      className={ADMIN_ROW_DANGER_BTN_CLASS}
                      onClick={() => onDeleteProject(project)}
                    >
                      删除
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
