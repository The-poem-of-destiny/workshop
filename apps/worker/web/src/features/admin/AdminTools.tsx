import { useEffect, useRef, useState } from "react";
import type { MeResponse } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { FieldHint, FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { AdminAudit } from "./AdminAudit";
import { AdminMembers } from "./AdminMembers";
import { AdminProjects } from "./AdminProjects";
import { AdminRecommendations } from "./AdminRecommendations";
import { AdminSite } from "./AdminSite";
import { type AdminAction, describe } from "./adminAction";
import { useAdminAudit } from "./useAdminAudit";
import { useAdminMembers } from "./useAdminMembers";
import { useAdminProjects } from "./useAdminProjects";
import { useAdminRecommendations } from "./useAdminRecommendations";
import { useAdminSite } from "./useAdminSite";

const MANAGEMENT_SECTIONS = [
  { id: "site", title: "站点设置", description: "管理社区邀请链接、站点公告与扩展配置，保存后立即生效。" },
  { id: "projects", title: "项目索引", description: "搜索项目，查看发布状态、可见性与作者。" },
  { id: "members", title: "成员权限", description: "按角色查看成员列表与权限状态。" },
  { id: "recommendations", title: "编辑精选", description: "搜索、添加、编辑和移除首页精选。" },
  { id: "audit", title: "审计日志", description: "按操作筛选日志，逐页查看详细记录。" },
] as const;

type ManagementSection = (typeof MANAGEMENT_SECTIONS)[number]["id"];

export function AdminTools({
  actor,
  accountIsCurrent,
  onError,
  onNotice,
  onOpenProject,
}: {
  actor: Pick<MeResponse["user"], "id" | "role">;
  accountIsCurrent: () => boolean;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onOpenProject?: (projectId: string) => void;
}) {
  // Hooks stay mounted so returning to the index retains drafts, filters and loaded pages.
  const [section, setSection] = useState<ManagementSection | null>(null);
  const sectionTitle = MANAGEMENT_SECTIONS.find((item) => item.id === section)?.title;
  const indexButtons = useRef<Partial<Record<ManagementSection, HTMLButtonElement | null>>>({});
  const taskHeading = useRef<HTMLHeadingElement>(null);
  const [pending, setPending] = useState<{ action: AdminAction; reason: string } | null>(null);
  const { busy: writeBusy, run: runWrite } = useAsyncAction(undefined, accountIsCurrent);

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
  const recommendationsState = useAdminRecommendations({
    currentUserId: actor.id,
    accountIsCurrent,
    onError,
    onNotice,
  });
  const projects = useAdminProjects({ onError, onNotice });
  const site = useAdminSite({ onError, onNotice });
  const auditState = useAdminAudit();
  const { draft, recBusy } = recommendationsState;
  const dialog = pending ? describe(pending.action) : null;
  const busy = pending?.action.kind === "save" || pending?.action.kind === "remove" ? recBusy : writeBusy;
  function ask(action: AdminAction) {
    if (action.kind === "role" || action.kind === "ban") members.clearError();
    setPending({ action, reason: "" });
  }
  async function confirm() {
    if (!pending || !accountIsCurrent()) return;
    const { action, reason } = pending;
    const close = () => setPending((previous) => (previous?.action === action ? null : previous));
    if (action.kind === "remove") return recommendationsState.removeRecommendation(action.item, close);
    if (action.kind === "save") {
      await recommendationsState.saveRecommendation(action.draft);
      if (accountIsCurrent()) close();
      return;
    }
    await runWrite(async (current) => {
      switch (action.kind) {
        case "site":
          await site.saveSite(action.fields, current);
          break;
        case "role":
        case "ban":
          await members.commit(action, reason, current);
          break;
        default:
          await projects.commit(action, current);
      }
      if (current()) close();
    });
  }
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
        <AdminSite {...site} onSave={() => ask({ kind: "site", fields: site.fields })} />
      ) : null}
      {section === "projects" && ready ? (
        <AdminProjects {...projects} onOpenProject={onOpenProject} onAction={ask} />
      ) : null}
      {section === "members" && ready ? (
        <AdminMembers {...members} currentUserId={actor.id} currentUserRole={actor.role} onAction={ask} />
      ) : null}
      {section === "recommendations" && ready ? (
        <AdminRecommendations
          {...recommendationsState}
          onSave={() => draft && ask({ kind: "save", draft })}
          onRemove={(item) => ask({ kind: "remove", item })}
        />
      ) : null}
      {section === "audit" ? <AdminAudit {...auditState} /> : null}
      <ConfirmDialog
        open={!!pending}
        title={dialog?.title ?? "确认管理操作"}
        description={dialog?.description}
        confirmLabel={dialog?.confirmLabel ?? "确认执行"}
        danger={dialog?.danger}
        expectedInput={dialog?.expectedInput}
        expectedLabel={dialog?.expectedLabel}
        busy={busy}
        onConfirm={() => void confirm()}
        onCancel={() => setPending(null)}
      >
        {pending?.action.kind === "ban" && pending.action.banned ? (
          <FieldLabel className="gap-1.5 font-normal">
            <span className="text-compact text-muted">封禁原因（可选，最多 240 字）</span>
            <Input
              type="text"
              maxLength={240}
              value={pending.reason}
              disabled={busy}
              placeholder="例如：违反社区规范"
              onChange={(event) => setPending({ ...pending, reason: event.target.value })}
            />
          </FieldLabel>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
