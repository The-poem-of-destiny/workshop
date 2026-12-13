import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { AdminAudit } from "./AdminAudit";
import { AdminConfirmations } from "./AdminConfirmations";
import { AdminMembers } from "./AdminMembers";
import { AdminProjects } from "./AdminProjects";
import { AdminRecommendations } from "./AdminRecommendations";
import { AdminSite } from "./AdminSite";
import { useAdminAudit } from "./useAdminAudit";
import { useAdminData } from "./useAdminData";
import { useAdminMembers } from "./useAdminMembers";
import { useAdminRecommendations } from "./useAdminRecommendations";
import "./management-sections.css";

const MANAGEMENT_SECTIONS = [
  { id: "site", title: "站点设置", description: "管理社区邀请链接、站点公告与扩展配置，保存后立即生效。" },
  { id: "projects", title: "项目索引", description: "搜索项目，查看发布状态、可见性与作者。" },
  { id: "members", title: "成员权限", description: "按角色查看成员列表与权限状态。" },
  { id: "recommendations", title: "编辑精选", description: "搜索、添加、编辑和移除首页精选。" },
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
  const [writeBusy, setWriteBusy] = useState(false);
  const writeBusyRef = useRef(false);

  async function confirmWrite(): Promise<void> {
    if (!pendingWrite || writeBusyRef.current) return;
    writeBusyRef.current = true;
    setWriteBusy(true);
    try {
      await pendingWrite.run();
      setPendingWrite(null);
    } finally {
      writeBusyRef.current = false;
      setWriteBusy(false);
    }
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
  const data = useAdminData({ ...members, ...recommendationsState, onError, onNotice });
  const auditState = useAdminAudit({ onError });
  const {
    pendingRole,
    roleBusy,
    confirmRoleChange,
    setPendingRole,
    pendingBan,
    banReason,
    setBanReason,
    banBusy,
    confirmBanChange,
    setPendingBan,
  } = members;
  const { recBusy, saveRecommendation, removeTarget, confirmRemoveRecommendation } = recommendationsState;
  const { busy, refresh, site, siteText, setSiteText, saveSite } = data;
  const { loadAudit } = auditState;
  const loadInitial = useEffectEvent(() => {
    void refresh();
    void loadAudit("");
  });
  useEffect(() => {
    loadInitial();
  }, []);
  return (
    <div className="admin-tools management-sections">
      {section === null ? (
        <section className="management-index" aria-labelledby="management-index-title">
          <h2 id="management-index-title">管理工具</h2>
          <p className="hint">站点配置、成员权限、项目索引与编辑精选管理。</p>
          <nav className="management-index-links" aria-label="管理任务">
            {MANAGEMENT_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                ref={(node) => {
                  indexButtons.current[item.id] = node;
                }}
                onClick={() => setSection(item.id)}
              >
                <strong>{item.title}</strong>
                <span>{item.description}</span>
                <span aria-hidden="true">进入 →</span>
              </button>
            ))}
          </nav>
        </section>
      ) : (
        <header className="management-task-heading">
          <button type="button" onClick={returnToIndex}>
            ← 工具索引
          </button>
          <h2 tabIndex={-1} ref={taskHeading}>
            {sectionTitle}
          </h2>
          <span className="hint">输入与筛选在返回后保留</span>
        </header>
      )}
      {busy ? <p role="status">正在加载管理数据…</p> : null}
      {data.loadError ? (
        <div className="panel-error" role="alert">
          {data.loadError}{" "}
          <button type="button" disabled={busy} onClick={() => void refresh()}>
            重新加载
          </button>
        </div>
      ) : null}
      {section === "site" && !busy && !data.loadError ? (
        <AdminSite
          busy={busy}
          refresh={refresh}
          site={site}
          communityInviteInput={data.communityInviteInput}
          setCommunityInviteInput={data.setCommunityInviteInput}
          announcementInput={data.announcementInput}
          setAnnouncementInput={data.setAnnouncementInput}
          siteText={siteText}
          setSiteText={setSiteText}
          saveSite={async () => {
            setPendingWrite({
              title: "保存站点设置",
              description: "社区邀请链接与顶部公告将立即生效。请确认输入内容。",
              run: saveSite,
            });
          }}
        />
      ) : null}
      {section === "projects" && !busy && !data.loadError ? (
        <AdminProjects
          {...data}
          onOpenProject={onOpenProject}
          onToggleVisibility={(project) => {
            const nextLabel = project.visibility === "public" ? "设为私有（从公开列表下架）" : "恢复公开展示";
            setPendingWrite({
              title: nextLabel,
              description: `确定将《${project.title}》${nextLabel}吗？`,
              run: () => data.toggleProjectVisibility(project),
            });
          }}
          onToggleArchive={(project) => {
            const nextLabel = project.archivedAt ? "取消归档" : "归档作品";
            setPendingWrite({
              title: nextLabel,
              description: project.archivedAt
                ? `确定取消《${project.title}》的归档状态吗？`
                : `确定将《${project.title}》归档吗？归档后不会出现在「发现」推荐中，且无法提交新版本。`,
              run: () => data.toggleProjectArchive(project),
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
              run: () => data.removeAdminProject(project),
            });
          }}
          onRestoreProject={(project) => {
            setPendingWrite({
              title: "恢复项目",
              description: `确定恢复已删除项目《${project.title}》（作者：${project.author.name}）吗？恢复后项目默认处于私有状态，确认内容无误后再决定是否恢复公开。`,
              confirmLabel: "确认恢复",
              run: () => data.restoreAdminProject(project),
            });
          }}
        />
      ) : null}
      {section === "members" && !busy && !data.loadError ? (
        <AdminMembers
          {...members}
          canManageRoles={canManageRoles}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
        />
      ) : null}
      {section === "recommendations" && !busy && !data.loadError ? (
        <AdminRecommendations
          {...recommendationsState}
          saveRecommendation={async (days) => {
            setPendingWrite({
              title: "保存编辑精选",
              description: "保存对当前公开版本的推荐及评语。",
              run: () => saveRecommendation(days),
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
      <AdminConfirmations
        pendingRole={pendingRole}
        roleBusy={roleBusy}
        confirmRoleChange={confirmRoleChange}
        setPendingRole={setPendingRole}
        pendingBan={pendingBan}
        banReason={banReason}
        setBanReason={setBanReason}
        banBusy={banBusy}
        confirmBanChange={confirmBanChange}
        setPendingBan={setPendingBan}
        removeTarget={removeTarget}
        recBusy={recBusy}
        confirmRemoveRecommendation={confirmRemoveRecommendation}
        setRemoveTarget={recommendationsState.setRemoveTarget}
      />
    </div>
  );
}
