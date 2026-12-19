import { AUDIT_ACTIONS, type AuditAction } from "@workshop/domain";
import type { JsonValue } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Card, CardHeading } from "../../components/ui/card";
import { FieldHint, FieldLabel } from "../../components/ui/field";
import { ADMIN_CARD_CLASS, ADMIN_SECTION_TITLE_CLASS, ADMIN_SELECT_CLASS } from "./adminStyles";
import type { useAdminAudit } from "./useAdminAudit";

const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  "project.patch": "编辑项目",
  "project.delete": "删除项目",
  "project.restore": "恢复项目",
  "member.role_change": "修改成员角色",
  "member.policy_accept": "同意使用政策与准入问答",
  "member.ban": "封禁成员",
  "member.unban": "解封成员",
  "recommendation.update": "更新玩家推荐",
  "recommendation.delete": "撤回玩家推荐",
  "site.update": "更新站点设置",
  "submission.withdraw": "撤回投稿",
  "submission.cutover_supersede": "切换时替代投稿",
  "companion.publish": "发布配套脚本",
  "collection.create": "创建作品合集",
  "collection.update": "更新作品合集",
  "collection.delete": "删除作品合集",
  "legacy.admin_added": "历史：添加管理员",
  "legacy.admin_removed": "历史：移除管理员",
  "legacy.character_reference_created": "历史：创建角色参考",
  "legacy.character_reference_version_created": "历史：创建角色参考版本",
  "legacy.editor_pick_removed": "历史：移除编辑精选",
  "legacy.editor_pick_saved": "历史：保存编辑精选",
};

const AUDIT_TARGET_TYPE_LABELS: Record<string, string> = {
  project: "项目",
  member: "成员",
  user: "用户",
  site: "站点",
  collection: "合集",
  submission: "审核提交",
  recommendation: "玩家推荐",
  companion: "配套脚本",
  character_reference: "角色参考",
  editor_pick: "编辑精选",
};

const AUDIT_ACTION_OPTIONS = AUDIT_ACTIONS;

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });
}

function auditReason(detail: JsonValue): string | null {
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) return null;
  const reason = (detail as Record<string, JsonValue>).reason;
  return typeof reason === "string" && reason.trim() ? reason : null;
}

export function AdminAudit({
  auditBusy,
  loadAudit,
  auditAction,
  changeAuditAction,
  audit,
  auditCursor,
  auditLoadingMore,
  auditError,
}: {
  auditBusy: ReturnType<typeof useAdminAudit>["auditBusy"];
  loadAudit: ReturnType<typeof useAdminAudit>["loadAudit"];
  auditAction: ReturnType<typeof useAdminAudit>["auditAction"];
  changeAuditAction: ReturnType<typeof useAdminAudit>["changeAuditAction"];
  audit: ReturnType<typeof useAdminAudit>["audit"];
  auditCursor: ReturnType<typeof useAdminAudit>["auditCursor"];
  auditLoadingMore: ReturnType<typeof useAdminAudit>["auditLoadingMore"];
  auditError: string | null;
}) {
  return (
    <Card className={ADMIN_CARD_CLASS}>
      <CardHeading>
        <h2 className={ADMIN_SECTION_TITLE_CLASS}>审计日志</h2>
        <Button
          type="button"
          size="sm"
          className="max-sm:min-h-11"
          disabled={auditBusy}
          onClick={() => void loadAudit(auditAction)}
        >
          刷新
        </Button>
      </CardHeading>
      <FieldLabel className="gap-1.5 font-normal text-muted">
        操作类型
        <select
          className={ADMIN_SELECT_CLASS}
          value={auditAction}
          onChange={(event) => changeAuditAction(event.target.value)}
        >
          <option value="">全部操作</option>
          {AUDIT_ACTION_OPTIONS.map((action) => (
            <option key={action} value={action}>
              {AUDIT_ACTION_LABELS[action]}
            </option>
          ))}
        </select>
      </FieldLabel>
      {auditError ? (
        <Alert tone="danger" role="alert">
          {auditError}
        </Alert>
      ) : null}
      <div className="grid grid-cols-1 gap-2">
        {audit.length === 0 ? (
          <FieldHint>{auditBusy ? "加载中…" : auditError ? "日志未能加载，请重试。" : "暂无审计事件。"}</FieldHint>
        ) : (
          audit.map((event) => {
            const reason = auditReason(event.detail);
            return (
              <article className="min-w-0 rounded-md border border-border bg-surface-muted p-2.5" key={event.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong className="block text-compact font-semibold text-ink" title={event.action}>
                    {AUDIT_ACTION_LABELS[event.action] ?? event.action}
                  </strong>
                  <time className="flex-none whitespace-nowrap text-xs text-dim" dateTime={event.createdAt}>
                    {formatDateTime(event.createdAt)}
                  </time>
                </div>
                <small className="mt-1 block text-xs text-muted">
                  {event.actorName ?? event.actorId ?? "系统"} ·{" "}
                  {AUDIT_TARGET_TYPE_LABELS[event.targetType] ?? event.targetType}
                  {event.targetId ? ` · ${event.targetId}` : ""}
                </small>
                {reason ? (
                  <p className="mb-0 mt-1.5 text-xs leading-normal text-accent-strong [overflow-wrap:anywhere]">
                    原因：{reason}
                  </p>
                ) : null}
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-xs text-muted hover:text-accent-strong">原始数据</summary>
                  <pre className="mb-0 mt-1.5 max-h-36 max-w-full overflow-auto text-xs text-muted">
                    {JSON.stringify(event.detail, null, 2)}
                  </pre>
                </details>
              </article>
            );
          })
        )}
      </div>
      {auditCursor ? (
        <Button
          type="button"
          className="w-full max-sm:min-h-11"
          disabled={auditLoadingMore}
          onClick={() => void loadAudit(auditAction, auditCursor)}
        >
          {auditLoadingMore ? "加载中…" : "加载更多审计"}
        </Button>
      ) : null}
    </Card>
  );
}
