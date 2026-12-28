import type { Role } from "@workshop/contracts";
import { useState } from "react";
import { type AdminMember, ApiError, api, formatUserError } from "../../api";
import { useLatestRead } from "../../hooks/useLatestRead";
export type MemberAction =
  { kind: "role"; member: AdminMember; role: Role } | { kind: "ban"; member: AdminMember; banned: boolean };

const ROLE_LABELS: Record<Role, string> = {
  member: "成员",
  reviewer: "审核员",
  owner: "站长",
};

export function memberRoleLabel(role: string): string {
  return ROLE_LABELS[role as Role] ?? role;
}

function roleErrorMessage(value: unknown): string {
  if (value instanceof ApiError) {
    if (value.status === 409) {
      return /站长|last owner/i.test(value.message)
        ? "无法降级最后一位站长：站点必须至少保留一名站长。"
        : value.message;
    }
    if (value.status === 403) return "只有站长可以修改成员角色。";
    return value.message;
  }
  return formatUserError(value);
}
type AdminMembersOptions = { onError: (message: string) => void; onNotice: (message: string) => void };
export function useAdminMembers({ onError, onNotice }: AdminMembersOptions) {
  const [members, setMembers] = useState<AdminMember[]>([]);
  const [memberCursor, setMemberCursor] = useState<string | null>(null);
  const [memberRoleFilter, setMemberRoleFilter] = useState<"all" | Role>("all");
  const [memberError, setMemberError] = useState<string | null>(null);
  const { load, state, run, active } = useLatestRead(
    { input: undefined },
    (cursor: string | undefined) => api.adminMembers(cursor),
    (list, cursor) => {
      setMembers((previous) => {
        if (!cursor) return list.items;
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...list.items.filter((item) => !seen.has(item.id))];
      });
      setMemberCursor(list.nextCursor);
    },
    (cause, cursor) => {
      if (!cursor) return;
      const message = `成员加载失败：${formatUserError(cause)}`;
      setMemberError(message);
      onError(message);
    },
  );
  function loadMoreMembers() {
    if (!memberCursor || active()) return;
    setMemberError(null);
    return run(memberCursor);
  }
  async function commit(action: MemberAction, banReason: string, current: () => boolean) {
    const { member } = action;
    const name = member.globalName || member.username;
    try {
      let patch: Partial<AdminMember>;
      let message: string;
      if (action.kind === "role") {
        await api.adminSetRole(member.id, action.role);
        patch = { role: action.role };
        message = `已将 ${name} 的角色改为${ROLE_LABELS[action.role]}。`;
      } else {
        const { banned } = action;
        const reason = banned && banReason.trim();
        const result = await api.adminSetBan(member.id, { banned, ...(reason ? { reason } : {}) });
        patch = { bannedAt: result.bannedAt, banReason: result.banReason };
        message = banned ? `已封禁成员 ${name}。` : `已解封成员 ${name}。`;
      }
      if (!current()) return;
      setMembers((previous) => previous.map((item) => (item.id === member.id ? { ...item, ...patch } : item)));
      setMemberError(null);
      onNotice(message);
    } catch (value) {
      if (current()) setMemberError(action.kind === "role" ? roleErrorMessage(value) : formatUserError(value));
    }
  }
  const visibleMembers =
    memberRoleFilter === "all" ? members : members.filter((member) => member.role === memberRoleFilter);
  return {
    visibleMembers,
    memberRoleFilter,
    setMemberRoleFilter,
    memberError,
    memberCursor,
    memberLoadingMore: state.stage === "busy" && !state.initial,
    loadMoreMembers,
    clearError: () => setMemberError(null),
    commit,
    load,
  };
}
