import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import type { useAdminMembers } from "./useAdminMembers";

import type { useAdminRecommendations } from "./useAdminRecommendations";

type Role = "member" | "reviewer" | "owner";

const ROLE_LABELS: Record<Role, string> = {
  member: "成员",
  reviewer: "审核员",
  owner: "站长",
};

export function AdminConfirmations({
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
  removeTarget,
  recBusy,
  confirmRemoveRecommendation,
  setRemoveTarget,
}: {
  pendingRole: ReturnType<typeof useAdminMembers>["pendingRole"];
  roleBusy: ReturnType<typeof useAdminMembers>["roleBusy"];
  confirmRoleChange: ReturnType<typeof useAdminMembers>["confirmRoleChange"];
  setPendingRole: ReturnType<typeof useAdminMembers>["setPendingRole"];
  pendingBan: ReturnType<typeof useAdminMembers>["pendingBan"];
  banReason: ReturnType<typeof useAdminMembers>["banReason"];
  setBanReason: ReturnType<typeof useAdminMembers>["setBanReason"];
  banBusy: ReturnType<typeof useAdminMembers>["banBusy"];
  confirmBanChange: ReturnType<typeof useAdminMembers>["confirmBanChange"];
  setPendingBan: ReturnType<typeof useAdminMembers>["setPendingBan"];
  removeTarget: ReturnType<typeof useAdminRecommendations>["removeTarget"];
  recBusy: ReturnType<typeof useAdminRecommendations>["recBusy"];
  confirmRemoveRecommendation: ReturnType<typeof useAdminRecommendations>["confirmRemoveRecommendation"];
  setRemoveTarget: ReturnType<typeof useAdminRecommendations>["setRemoveTarget"];
}) {
  const banMemberName = pendingBan ? pendingBan.member.globalName || pendingBan.member.username : "";
  return (
    <>
      <ConfirmDialog
        open={pendingRole !== null}
        title="确认修改成员角色"
        description={
          pendingRole
            ? `将把 ${pendingRole.member.globalName || pendingRole.member.username} 的角色从「${
                ROLE_LABELS[pendingRole.member.role as Role] ?? pendingRole.member.role
              }」改为「${ROLE_LABELS[pendingRole.role]}」。该成员的所有会话将被撤销，需要重新登录。`
            : undefined
        }
        confirmLabel="确认修改"
        busy={roleBusy}
        onConfirm={() => void confirmRoleChange()}
        onCancel={() => setPendingRole(null)}
      />

      <ConfirmDialog
        open={pendingBan !== null}
        title={pendingBan?.banned ? "确认封禁成员" : "确认解封成员"}
        description={
          pendingBan
            ? pendingBan.banned
              ? `封禁 ${banMemberName} 后，该成员将无法浏览、下载、互动、创作或管理；仅保留查看并删除自己已有项目与退出登录的权限。`
              : `解封 ${banMemberName} 后，该成员将立即恢复工坊的正常使用权限。`
            : undefined
        }
        confirmLabel={pendingBan?.banned ? "确认封禁" : "确认解封"}
        danger={Boolean(pendingBan?.banned)}
        expectedInput={pendingBan?.banned ? banMemberName : undefined}
        expectedLabel="请复制并输入以下成员名称以确认封禁："
        busy={banBusy}
        onConfirm={() => void confirmBanChange()}
        onCancel={() => setPendingBan(null)}
      >
        {pendingBan?.banned ? (
          <FieldLabel className="gap-1.5 font-normal">
            <span className="text-compact text-muted">封禁原因（可选，最多 240 字）</span>
            <Input
              type="text"
              maxLength={240}
              value={banReason}
              disabled={banBusy}
              placeholder="例如：违反社区规范"
              onChange={(event) => setBanReason(event.target.value)}
            />
          </FieldLabel>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={removeTarget !== null}
        title="移除编辑精选"
        description={
          removeTarget ? `将把《${removeTarget.project.title}》从编辑精选中移除，站点首页不再展示这条推荐。` : undefined
        }
        confirmLabel="移除"
        danger
        busy={recBusy}
        onConfirm={() => void confirmRemoveRecommendation()}
        onCancel={() => setRemoveTarget(null)}
      />
    </>
  );
}
