import { useEffect, useRef, useState } from "react";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { FieldHint } from "../../components/ui/field";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { AdminAudit } from "./AdminAudit";
import { AdminConfirmations } from "./AdminConfirmations";
import { AdminMembers } from "./AdminMembers";
import { AdminProjects } from "./AdminProjects";
import { AdminRecommendations } from "./AdminRecommendations";
import { AdminSite } from "./AdminSite";
import { useAdminAudit } from "./useAdminAudit";
import { useAdminMembers } from "./useAdminMembers";
import { useAdminProjects } from "./useAdminProjects";
import { useAdminRecommendations } from "./useAdminRecommendations";
import { useAdminSite } from "./useAdminSite";

const MANAGEMENT_SECTIONS = [
  { id: "site", title: "站点设置", description: "管理社区邀请链接、站点公告与扩展配置，保存后立即生效。" },
  { id: "projects", title: "项目索引", description: "搜索项目，查看发布状态、可见性与作者。" },
  { id: "members", title: "成员权限", description: "按角色查看成员列表与权限状态。" },
  { id: "recommendations", title: "编辑精选", description: "搜索作品，添加、编辑或移除我的精选。" },
  { id: "audit", title: "审计日志", description: "按操作筛选日志，逐页查看详细记录。" },
] as const;

type ManagementSection = (typeof MANAGEMENT_SECTIONS)[number]["id"];

export function AdminTools({
  canManageRoles,
  currentUserId,
  currentUserRole,
  onError,
  onNotice,
  onOpenProject,
}: {
  canManageRoles: boolean;
  currentUserId: string;
  currentUserRole: "member" | "reviewer" | "owner";
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onOpenProject?: (projectId: string) => void;
}) {
  // Hooks stay mounted so returning to the index retains drafts, filters and loaded pages.
  const [section, setSection] = useState<ManagementSection | null>(null);
  const sectionTitle = MANAGEMENT_SECTIONS.find((item) => item.id === section)?.title;
  const indexButtons = useRef<Partial<Record<ManagementSection, HTMLButtonElement | null>>>({});
  const taskHeading = useRef<HTMLHeadingElement>(null);
  const [pendingWrite, setPendingWrite] = useState<{
    title: string;
    description: string;
    confirmLabel?: string;
    danger?: boolean;
    expectedInput?: string;
    expectedLabel?: string;
    run: () => Promise<void>;
  } | null>(null);
  const { busy: writeBusy, run: runWrite } = useAsyncAction();

  async function confirmWrite(): Promise<void> {
    if (!pendingWrite) return;
    const task = pendingWrite;
    await runWrite(async () => {
      await task.run();
      setPendingWrite(null);
    });
  }

  useEffect(() => {
    if (section) taskHeading.current?.focus();
  }, [section]);

  function returnToIndex(): void {
    const previous = section;
    setSection(null);
    requestAnimationFrame(() => {
      if (previous) indexButtons.current[previous]?.focus();
    });
  }
  const members = useAdminMembers({ onError, onNotice });
  const recommendationsState = useAdminRecommendations({ onError, onNotice });
  const projects = useAdminProjects({ onError, onNotice });
  const site = useAdminSite({ onError, onNotice });
  const auditState = useAdminAudit();
  const { saveRecommendation } = recommendationsState;
  const loads = {
    site: site.load,
    projects: projects.load,
    members: members.load,
    recommendations: recommendationsState.load,
    audit: null,
  };
  const load = section && loads[section];
  const ready = !load?.busy && !load?.error;
  return (
    <div className="mx-auto grid min-w-0 max-w-[1120px] grid-cols-1 gap-4">
      {section === null ? (
        <section aria-labelledby="management-index-title">
          <h2 id="management-index-title" className="mb-2.5 mt-0 text-heading font-semibold text-ink">
            管理工具
          </h2>
          <FieldHint>站点配置、成员权限、项目索引与编辑精选管理。</FieldHint>
          <nav className="mt-5 grid grid-cols-2 border-t border-border max-sm:grid-cols-1" aria-label="管理任务">
            {MANAGEMENT_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="grid min-w-0 gap-2 border-0 border-b border-border bg-transparent px-4 py-5 text-left text-inherit whitespace-normal transition-colors hover:bg-surface focus-visible:bg-surface max-sm:min-h-11"
                ref={(node) => {
                  indexButtons.current[item.id] = node;
                }}
                onClick={() => setSection(item.id)}
              >
                <strong className="text-base font-semibold text-ink">{item.title}</strong>
                <span className="text-compact leading-relaxed text-muted">{item.description}</span>
                <span className="text-compact leading-relaxed text-muted" aria-hidden="true">
                  进入 →
                </span>
              </button>
            ))}
          </nav>
        </section>
      ) : (
        <header className="flex flex-wrap items-center gap-3 border-b border-border pb-3 max-sm:sticky max-sm:top-[var(--header-height,56px)] max-sm:z-10 max-sm:bg-surface max-sm:py-2.5">
          <Button type="button" size="sm" className="max-sm:min-h-11" onClick={returnToIndex}>
            ← 工具索引
          </Button>
          <h2 tabIndex={-1} ref={taskHeading} className="m-0 text-md font-semibold text-ink">
            {sectionTitle}
          </h2>
          <span className="ml-auto text-compact text-dim max-sm:hidden">输入与筛选在返回后保留</span>
        </header>
      )}
      {load?.busy ? (
        <p role="status" className="m-0 text-compact text-muted">
          正在加载{sectionTitle}…
        </p>
      ) : null}
      {load?.error ? (
        <Alert tone="danger" role="alert" className="flex flex-wrap items-center gap-2.5">
          <span>
            {sectionTitle}加载失败：{load.error}
          </span>
          <Button type="button" size="sm" onClick={() => void load.reload()}>
            重新加载
          </Button>
        </Alert>
      ) : null}
      {section === "site" && ready ? (
        <AdminSite
          {...site}
          saveSite={async () => {
            setPendingWrite({
              title: "保存站点设置",
              description: "社区邀请链接与顶部公告将立即生效。请确认输入内容。",
              run: site.saveSite,
            });
          }}
        />
      ) : null}
      {section === "projects" && ready ? (
        <AdminProjects
          {...projects}
          onOpenProject={onOpenProject}
          onToggleVisibility={(project) => {
            const nextLabel = project.visibility === "public" ? "设为私有（从公开列表下架）" : "恢复公开展示";
            setPendingWrite({
              title: nextLabel,
              description: `确定将《${project.title}》${nextLabel}吗？`,
              run: () => projects.toggleProjectVisibility(project),
            });
          }}
          onToggleArchive={(project) => {
            const nextLabel = project.archivedAt ? "取消归档" : "归档作品";
            setPendingWrite({
              title: nextLabel,
              description: project.archivedAt
                ? `确定取消《${project.title}》的归档状态吗？`
                : `确定将《${project.title}》归档吗？归档后不会出现在「发现」推荐中，且无法提交新版本。`,
              run: () => projects.toggleProjectArchive(project),
            });
          }}
          onDeleteProject={(project) => {
            setPendingWrite({
              title: "删除项目",
              description: `确定删除项目《${project.title}》（作者：${project.author.name}）吗？删除后该项目将不再在公开目录和作者工作区显示。`,
              confirmLabel: "确认删除",
              danger: true,
              expectedInput: project.title,
              expectedLabel: "请复制并输入以下项目名称以确认删除：",
              run: () => projects.removeAdminProject(project),
            });
          }}
          onRestoreProject={(project) => {
            setPendingWrite({
              title: "恢复项目",
              description: `确定恢复已删除项目《${project.title}》（作者：${project.author.name}）吗？恢复后项目默认处于私有状态，确认内容无误后再决定是否恢复公开。`,
              confirmLabel: "确认恢复",
              run: () => projects.restoreAdminProject(project),
            });
          }}
        />
      ) : null}
      {section === "members" && ready ? (
        <AdminMembers
          {...members}
          canManageRoles={canManageRoles}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
        />
      ) : null}
      {section === "recommendations" && ready ? (
        <AdminRecommendations
          {...recommendationsState}
          saveRecommendation={async () => {
            setPendingWrite({
              title: "保存编辑精选",
              description: `保存我对《${recommendationsState.selection?.projectTitle}》当前公开版本的精选评语。`,
              run: saveRecommendation,
            });
          }}
        />
      ) : null}
      {section === "audit" ? <AdminAudit {...auditState} /> : null}
      <ConfirmDialog
        open={pendingWrite !== null}
        title={pendingWrite?.title ?? "确认管理操作"}
        description={pendingWrite?.description}
        confirmLabel={pendingWrite?.confirmLabel ?? "确认执行"}
        danger={pendingWrite?.danger}
        expectedInput={pendingWrite?.expectedInput}
        expectedLabel={pendingWrite?.expectedLabel}
        busy={writeBusy}
        onConfirm={() => void confirmWrite()}
        onCancel={() => setPendingWrite(null)}
      />
      <AdminConfirmations memberActions={members} recommendations={recommendationsState} />
    </div>
  );
}
