import { useEffect, useRef, useState } from "react";
import { type AdminMember, ApiError, api, formatUserError, subscribeSessionChange } from "../../api";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
import { useAdminLoad } from "./useAdminLoad";

type Role = "member" | "reviewer" | "owner";

const ROLE_LABELS: Record<Role, string> = {
  member: "成员",
  reviewer: "审核员",
  owner: "站长",
};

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
  const [memberLoadingMore, setMemberLoadingMore] = useState(false);
  const [memberRoleFilter, setMemberRoleFilter] = useState<"all" | Role>("all");
  const [memberError, setMemberError] = useState<string | null>(null);
  const [pendingRole, setPendingRole] = useState<{ member: AdminMember; role: Role } | null>(null);
  const { busy: roleBusy, run: runRole } = useAsyncAction();
  const [pendingBan, setPendingBan] = useState<{ member: AdminMember; banned: boolean } | null>(null);
  const [banReason, setBanReason] = useState("");
  const { busy: banBusy, run: runBan } = useAsyncAction();
  const memberLoadingRef = useRef(false);
  const { begin: beginMemberLoad, invalidate: invalidateMemberLoad } = useSessionRequestGuard();

  useEffect(() => {
    return subscribeSessionChange(() => {
      invalidateMemberLoad();
      memberLoadingRef.current = false;
      setMemberLoadingMore(false);
    });
  }, [invalidateMemberLoad]);

  const load = useAdminLoad(
    () => {
      invalidateMemberLoad();
      memberLoadingRef.current = false;
      setMemberLoadingMore(false);
      return api.adminMembers();
    },
    (list) => {
      setMembers(list.items);
      setMemberCursor(list.nextCursor);
    },
  );

  async function loadMoreMembers(): Promise<void> {
    if (!memberCursor || memberLoadingRef.current) return;
    const req = beginMemberLoad();
    memberLoadingRef.current = true;
    setMemberLoadingMore(true);
    try {
      const result = await api.adminMembers(memberCursor);
      if (!req.isCurrent()) return;
      setMembers((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...result.items.filter((item) => !seen.has(item.id))];
      });
      setMemberCursor(result.nextCursor);
    } catch (value) {
      if (!req.isCurrent()) return;
      const msg = `成员加载失败：${formatUserError(value)}`;
      onError(msg);
      setMemberError(msg);
    } finally {
      if (req.isCurrent()) {
        memberLoadingRef.current = false;
        setMemberLoadingMore(false);
      }
    }
  }
  function requestRoleChange(member: AdminMember, role: Role): void {
    if (role === member.role) return;
    setMemberError(null);
    setPendingRole({ member, role });
  }

  async function confirmRoleChange(): Promise<void> {
    if (!pendingRole) return;
    const { member, role } = pendingRole;
    await runRole(async (isCurrent) => {
      try {
        await api.adminSetRole(member.id, role);
        if (!isCurrent()) return;
        setMembers((previous) => previous.map((item) => (item.id === member.id ? { ...item, role } : item)));
        setMemberError(null);
        setPendingRole(null);
        onNotice(`已将 ${member.globalName || member.username} 的角色改为${ROLE_LABELS[role]}。`);
      } catch (value) {
        if (!isCurrent()) return;
        setMemberError(roleErrorMessage(value));
        setPendingRole(null);
      }
    });
  }
  function requestBanChange(member: AdminMember, banned: boolean): void {
    setMemberError(null);
    setBanReason("");
    setPendingBan({ member, banned });
  }

  async function confirmBanChange(): Promise<void> {
    if (!pendingBan) return;
    const { member, banned } = pendingBan;
    const reason = banned ? banReason.trim() || undefined : undefined;
    await runBan(async (isCurrent) => {
      try {
        const result = await api.adminSetBan(member.id, { banned, ...(reason ? { reason } : {}) });
        if (!isCurrent()) return;
        setMembers((previous) =>
          previous.map((item) =>
            item.id === member.id ? { ...item, bannedAt: result.bannedAt, banReason: result.banReason } : item,
          ),
        );
        setMemberError(null);
        setPendingBan(null);
        setBanReason("");
        const name = member.globalName || member.username;
        onNotice(banned ? `已封禁成员 ${name}。` : `已解封成员 ${name}。`);
      } catch (value) {
        if (!isCurrent()) return;
        setMemberError(formatUserError(value));
        setPendingBan(null);
      }
    });
  }

  const visibleMembers =
    memberRoleFilter === "all" ? members : members.filter((member) => member.role === memberRoleFilter);
  return {
    visibleMembers,
    memberRoleFilter,
    setMemberRoleFilter,
    memberError,
    requestRoleChange,
    requestBanChange,
    memberCursor,
    memberLoadingMore,
    loadMoreMembers,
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
    load,
  };
}
