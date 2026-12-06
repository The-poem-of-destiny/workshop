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
    <section className="panel">
      <div className="panel-heading">
        <h2>成员</h2>
        <span className="hint">{visibleMembers.length} 人</span>
      </div>
      <label>
        角色筛选
        <select value={memberRoleFilter} onChange={(event) => setMemberRoleFilter(event.target.value as "all" | Role)}>
          <option value="all">全部角色</option>
          <option value="member">成员</option>
          <option value="reviewer">审核员</option>
          <option value="owner">站长</option>
        </select>
      </label>
      {memberError ? (
        <p className="panel-error" role="alert">
          {memberError}
        </p>
      ) : null}
      <div className="project-list">
        {visibleMembers.length === 0 ? (
          <p className="hint">没有符合筛选条件的成员。</p>
        ) : (
          visibleMembers.map((member) => {
            const isBanned = Boolean(member.bannedAt);
            const canToggleBan =
              member.id !== currentUserId &&
              member.role !== "owner" &&
              (currentUserRole === "owner" || member.role === "member");
            return (
              <div className="member-row admin-member-row" key={member.id}>
                <span>
                  <strong>
                    {member.globalName || member.username}
                    {isBanned ? <span className="status"> · 已封禁</span> : null}
                  </strong>
                  <small>
                    {ROLE_LABELS[member.role as Role] ?? member.role} · {member.id}
                    {isBanned && member.banReason ? ` · 封禁原因：${member.banReason}` : ""}
                  </small>
                </span>
                <div className="admin-member-actions">
                  {canManageRoles ? (
                    <select
                      value={member.role}
                      onChange={(event) => requestRoleChange(member, event.target.value as Role)}
                    >
                      <option value="member">成员</option>
                      <option value="reviewer">审核员</option>
                      <option value="owner">站长</option>
                    </select>
                  ) : (
                    <span className="status">{ROLE_LABELS[member.role as Role] ?? member.role}</span>
                  )}
                  <span className="admin-member-ban-slot">
                    {canToggleBan ? (
                      isBanned ? (
                        <button type="button" onClick={() => requestBanChange(member, false)}>
                          解封
                        </button>
                      ) : (
                        <button type="button" className="link-danger" onClick={() => requestBanChange(member, true)}>
                          封禁
                        </button>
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
        <button type="button" className="load-more" disabled={memberLoadingMore} onClick={() => void loadMoreMembers()}>
          {memberLoadingMore ? "加载中…" : "加载更多成员"}
        </button>
      ) : null}
    </section>
  );
}
