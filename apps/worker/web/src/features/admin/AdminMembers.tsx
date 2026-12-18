import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Card, CardHeading } from "../../components/ui/card";
import { FieldHint, FieldLabel } from "../../components/ui/field";
import {
  ADMIN_CARD_CLASS,
  ADMIN_LIST_CLASS,
  ADMIN_ROW_BTN_CLASS,
  ADMIN_ROW_CLASS,
  ADMIN_ROW_DANGER_BTN_CLASS,
  ADMIN_SECTION_TITLE_CLASS,
  ADMIN_SELECT_CLASS,
} from "./adminStyles";
import type { useAdminMembers } from "./useAdminMembers";

type Role = "member" | "reviewer" | "owner";

const ROLE_LABELS: Record<Role, string> = {
  member: "成员",
  reviewer: "审核员",
  owner: "站长",
};

export function AdminMembers({
  canManageRoles,
  currentUserId,
  currentUserRole,
  visibleMembers,
  memberRoleFilter,
  setMemberRoleFilter,
  memberError,
  requestRoleChange,
  requestBanChange,
  memberCursor,
  memberLoadingMore,
  loadMoreMembers,
}: {
  canManageRoles: boolean;
  currentUserId: string;
  currentUserRole: Role;
  visibleMembers: ReturnType<typeof useAdminMembers>["visibleMembers"];
  memberRoleFilter: ReturnType<typeof useAdminMembers>["memberRoleFilter"];
  setMemberRoleFilter: ReturnType<typeof useAdminMembers>["setMemberRoleFilter"];
  memberError: ReturnType<typeof useAdminMembers>["memberError"];
  requestRoleChange: ReturnType<typeof useAdminMembers>["requestRoleChange"];
  requestBanChange: ReturnType<typeof useAdminMembers>["requestBanChange"];
  memberCursor: ReturnType<typeof useAdminMembers>["memberCursor"];
  memberLoadingMore: ReturnType<typeof useAdminMembers>["memberLoadingMore"];
  loadMoreMembers: ReturnType<typeof useAdminMembers>["loadMoreMembers"];
}) {
  return (
    <Card className={ADMIN_CARD_CLASS}>
      <CardHeading>
        <h2 className={ADMIN_SECTION_TITLE_CLASS}>成员</h2>
        <span className="text-compact text-dim">{visibleMembers.length} 人</span>
      </CardHeading>
      <FieldLabel className="gap-1.5 font-normal text-muted">
        角色筛选
        <select
          className={ADMIN_SELECT_CLASS}
          value={memberRoleFilter}
          onChange={(event) => setMemberRoleFilter(event.target.value as "all" | Role)}
        >
          <option value="all">全部角色</option>
          <option value="member">成员</option>
          <option value="reviewer">审核员</option>
          <option value="owner">站长</option>
        </select>
      </FieldLabel>
      {memberError ? (
        <Alert tone="danger" role="alert">
          {memberError}
        </Alert>
      ) : null}
      <div className={ADMIN_LIST_CLASS}>
        {visibleMembers.length === 0 ? (
          <FieldHint>没有符合筛选条件的成员。</FieldHint>
        ) : (
          visibleMembers.map((member) => {
            const isBanned = Boolean(member.bannedAt);
            const canToggleBan =
              member.id !== currentUserId &&
              member.role !== "owner" &&
              (currentUserRole === "owner" || member.role === "member");
            return (
              <div className={ADMIN_ROW_CLASS} key={member.id}>
                <span className="min-w-0 max-sm:max-w-full max-sm:overflow-hidden">
                  <strong className="block truncate text-compact font-semibold text-ink max-sm:whitespace-normal max-sm:break-words">
                    {member.globalName || member.username}
                    {isBanned ? <span className="status text-xs text-danger"> · 已封禁</span> : null}
                  </strong>
                  <small className="mt-0.5 block text-xs text-muted">
                    {ROLE_LABELS[member.role as Role] ?? member.role} · {member.id}
                    {isBanned && member.banReason ? ` · 封禁原因：${member.banReason}` : ""}
                  </small>
                </span>
                <div className="flex flex-none flex-nowrap items-center gap-2 max-sm:w-full max-sm:justify-between">
                  {canManageRoles ? (
                    <select
                      className={`${ADMIN_SELECT_CLASS} w-auto min-w-25 max-sm:min-w-0 max-sm:flex-1`}
                      value={member.role}
                      onChange={(event) => requestRoleChange(member, event.target.value as Role)}
                    >
                      <option value="member">成员</option>
                      <option value="reviewer">审核员</option>
                      <option value="owner">站长</option>
                    </select>
                  ) : (
                    <span className="status shrink-0 whitespace-nowrap text-xs text-muted">
                      {ROLE_LABELS[member.role as Role] ?? member.role}
                    </span>
                  )}
                  <span className="inline-flex min-w-14 justify-end empty:max-sm:hidden">
                    {canToggleBan ? (
                      isBanned ? (
                        <Button
                          type="button"
                          size="sm"
                          className={ADMIN_ROW_BTN_CLASS}
                          onClick={() => requestBanChange(member, false)}
                        >
                          解封
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          className={ADMIN_ROW_DANGER_BTN_CLASS}
                          onClick={() => requestBanChange(member, true)}
                        >
                          封禁
                        </Button>
                      )
                    ) : null}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
      {memberCursor ? (
        <Button
          type="button"
          className="w-full max-sm:min-h-11"
          disabled={memberLoadingMore}
          onClick={() => void loadMoreMembers()}
        >
          {memberLoadingMore ? "加载中…" : "加载更多成员"}
        </Button>
      ) : null}
    </Card>
  );
}
