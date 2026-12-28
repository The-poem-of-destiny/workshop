import { useState } from "react";
import { getSessionGeneration } from "../api";
import type { NotificationAction } from "../features/notifications/notificationModel";
import { useInboxNotifications } from "../features/notifications/useInboxNotifications";
import type { DetailExitState } from "../features/projects/useDetailExitState";
import type { ProjectNavigation } from "./useProjectNavigation";
import type { useWorkshopNavigation } from "./useWorkshopNavigation";
import type { useWorkshopSession } from "./useWorkshopSession";

export function useInboxNavigation({
  identity,
  unreadNotificationsCount,
  unreadNotificationsByKind,
  policyReceipt,
  reviewer,
  detail,
  setView,
  openAuthorProject,
  setNotice,
  readDetailExitState,
}: {
  identity: ReturnType<typeof useWorkshopSession>["identity"];
  unreadNotificationsCount: number;
  unreadNotificationsByKind: ReturnType<typeof useWorkshopSession>["unreadNotificationsByKind"];
  policyReceipt?: symbol;
  reviewer: boolean;
  detail: ProjectNavigation;
  setView: ReturnType<typeof useWorkshopNavigation>["setView"];
  openAuthorProject: ReturnType<typeof useWorkshopNavigation>["openAuthorProject"];
  setNotice: (message: string) => void;
  readDetailExitState: () => DetailExitState;
}) {
  const [openFor, setOpenFor] = useState<number | null>(null);
  const account = identity?.user.banned ? null : identity;
  const inboxOpen = openFor === account?.generation;
  const setInboxOpen = (open: boolean) => setOpenFor(open ? (account?.generation ?? null) : null);
  const inbox = useInboxNotifications({
    userId: account?.user.id ?? null,
    current: account?.current,
    initialUnreadCount: unreadNotificationsCount,
    initialUnreadByKind: unreadNotificationsByKind,
    policyReceipt,
    open: inboxOpen,
  });
  const setInboxOpenSafe = (open: boolean) => {
    detail.cancelLookup();
    setInboxOpen(open);
  };

  const detailSaving = () => {
    if (!detail.selected || readDetailExitState() !== "saving") return false;
    setNotice("请等待当前项目详情保存完成后再跳转。");
    return true;
  };

  const handleInboxNavigate = (action: NotificationAction): void => {
    if (detailSaving()) return;
    if (action.kind === "review_workbench" && !reviewer) return;
    if (action.kind === "published_project") {
      detail.openProjectById(action.projectId, {
        dismiss: () => setInboxOpen(false),
        unavailable: () => setNotice("该项目当前未公开或已删除，可在「我的项目」中查看。"),
      });
      return;
    }

    const session = getSessionGeneration();
    const move = async () => {
      const moved =
        action.kind === "author_project"
          ? await openAuthorProject(action.projectId, action.tab)
          : await setView(action.kind === "review_workbench" ? "admin" : "projects");
      if (moved && session === getSessionGeneration()) {
        setInboxOpen(false);
      }
    };

    detail.cancelLookup();
    if (!detail.selected) {
      void move();
      return;
    }
    setInboxOpen(false);
    requestAnimationFrame(() => {
      if (session === getSessionGeneration()) void move();
    });
  };

  return {
    inboxOpen,
    setInboxOpen: setInboxOpenSafe,
    inbox,
    handleInboxNavigate,
  };
}
