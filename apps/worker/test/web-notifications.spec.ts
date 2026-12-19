import type { NotificationItem } from "@workshop/contracts";
import { describe, expect, it } from "vitest";
import {
  applyOptimisticRead,
  applyOptimisticReadAll,
  formatDisplayWindow,
  formatNotificationTime,
  formatUnreadBadge,
  mergeNotificationPages,
  presentNotification,
} from "../web/src/features/notifications/notificationModel";

const baseTime = "2026-12-19T12:00:00.000Z";

function sampleNotifications(): NotificationItem[] {
  return [
    {
      id: "n-auto",
      kind: "submission_approved",
      projectId: "p1",
      createdAt: baseTime,
      readAt: null,
      payload: {
        projectId: "p1",
        projectTitle: "星海序曲",
        versionId: "v2",
        versionNo: 2,
        versionLabel: "1.1",
        submissionId: "s1",
        mode: "auto",
      },
    },
    {
      id: "n-reject",
      kind: "submission_rejected",
      projectId: "p1",
      createdAt: baseTime,
      readAt: null,
      payload: {
        projectId: "p1",
        projectTitle: "星海序曲",
        versionId: "v3",
        versionNo: 3,
        versionLabel: null,
        submissionId: "s2",
        reason: "缺少必要的开局说明",
      },
    },
    {
      id: "n-discovery",
      kind: "discovery_featured",
      projectId: "p2",
      createdAt: baseTime,
      readAt: null,
      payload: {
        projectId: "p2",
        projectTitle: "黄昏图鉴",
        projectVersionId: "v1",
        pool: "underexposed",
        batchId: "b1",
        displayStartAt: "2026-12-19T12:00:00.000Z",
        displayEndAt: "2026-12-19T16:00:00.000Z",
      },
    },
    {
      id: "n-rec",
      kind: "project_recommended",
      projectId: "p2",
      createdAt: baseTime,
      readAt: null,
      payload: {
        projectId: "p2",
        projectTitle: "黄昏图鉴",
        projectVersionId: "v1",
        tier: "editorial",
        curatorName: "编辑甲",
        commentPreview: "文风细腻，系统设计扎实",
        expiresAt: "2027-01-18T12:00:00.000Z",
      },
    },
    {
      id: "n-admin",
      kind: "project_admin_action",
      projectId: "p3",
      createdAt: baseTime,
      readAt: null,
      payload: {
        projectId: "p3",
        projectTitle: "旧日残响",
        action: "visibility_changed",
        visibility: "private",
      },
    },
    {
      id: "n-role",
      kind: "member_role_changed",
      projectId: null,
      createdAt: baseTime,
      readAt: null,
      payload: {
        fromRole: "member",
        toRole: "reviewer",
      },
    },
    {
      id: "n-unban",
      kind: "member_unbanned",
      projectId: null,
      createdAt: baseTime,
      readAt: null,
      payload: {},
    },
  ];
}

describe("notificationModel", () => {
  it("formats unread badges with 99+ cap", () => {
    expect(formatUnreadBadge(0)).toBeNull();
    expect(formatUnreadBadge(-2)).toBeNull();
    expect(formatUnreadBadge(1)).toBe("1");
    expect(formatUnreadBadge(99)).toBe("99");
    expect(formatUnreadBadge(100)).toBe("99+");
    expect(formatUnreadBadge(150)).toBe("99+");
  });

  it("formats relative notification times and display windows", () => {
    const now = Date.parse("2026-12-19T12:00:00.000Z");
    expect(formatNotificationTime("2026-12-19T11:59:30.000Z", now)).toBe("刚刚");
    expect(formatNotificationTime("2026-12-19T11:45:00.000Z", now)).toBe("15 分钟前");
    expect(formatNotificationTime("2026-12-19T09:00:00.000Z", now)).toBe("3 小时前");
    expect(formatNotificationTime("2026-12-17T12:00:00.000Z", now)).toBe("2 天前");
    expect(formatDisplayWindow("2026-12-19T12:00:00.000Z", "2026-12-19T16:00:00.000Z")).toContain("~");
  });

  it("presents all 7 notification kinds with expected navigation targets", () => {
    const items = sampleNotifications();

    const approved = presentNotification(items[0]!, { isReviewer: false });
    expect(approved.badge).toBe("自动过审");
    expect(approved.action).toEqual({ kind: "author_project", projectId: "p1", tab: "release" });

    const rejected = presentNotification(items[1]!, { isReviewer: false });
    expect(rejected.body).toContain("缺少必要的开局说明");
    expect(rejected.action).toEqual({ kind: "author_project", projectId: "p1", tab: "release" });

    const discovery = presentNotification(items[2]!, { isReviewer: false });
    expect(discovery.badge).toBe("小众发掘");
    expect(discovery.title).toContain("小众发掘");
    expect(discovery.action).toEqual({ kind: "published_project", projectId: "p2" });

    const rec = presentNotification(items[3]!, { isReviewer: false });
    expect(rec.title).toContain("编辑甲");
    expect(rec.body).toContain("2027-01-18");
    expect(rec.action).toEqual({ kind: "published_project", projectId: "p2" });

    const admin = presentNotification(items[4]!, { isReviewer: false });
    expect(admin.action).toEqual({ kind: "author_project", projectId: "p3", tab: "manage" });

    // Role change only links to review workbench when user is currently a reviewer.
    const roleAsReviewer = presentNotification(items[5]!, { isReviewer: true });
    expect(roleAsReviewer.action).toEqual({ kind: "review_workbench" });
    const roleAsDemotedMember = presentNotification(items[5]!, { isReviewer: false });
    expect(roleAsDemotedMember.action).toBeNull();

    const unbanned = presentNotification(items[6]!, { isReviewer: false });
    expect(unbanned.action).toBeNull();
  });

  it("reduces optimistic single-read, read-all and page merging cleanly", () => {
    const items = sampleNotifications().slice(0, 2);
    const merged = mergeNotificationPages([items[0]!], [items[0]!, items[1]!]);
    expect(merged.map((i) => i.id)).toEqual(["n-auto", "n-reject"]);

    const readInAll = applyOptimisticRead(items, 2, "n-auto", "all", "2026-12-19T12:05:00.000Z");
    expect(readInAll.changed).toBe(true);
    expect(readInAll.unreadCount).toBe(1);
    expect(readInAll.items).toHaveLength(2);
    expect(readInAll.items[0]!.readAt).toBe("2026-12-19T12:05:00.000Z");

    // Re-marking an already-read item is a no-op.
    const repeat = applyOptimisticRead(readInAll.items, 1, "n-auto", "all", "2026-12-19T12:06:00.000Z");
    expect(repeat.changed).toBe(false);
    expect(repeat.unreadCount).toBe(1);

    const readInUnread = applyOptimisticRead(items, 2, "n-auto", "unread", "2026-12-19T12:05:00.000Z");
    expect(readInUnread.items.map((i) => i.id)).toEqual(["n-reject"]);

    const allInUnread = applyOptimisticReadAll(items, "unread", "2026-12-19T12:05:00.000Z");
    expect(allInUnread.items).toEqual([]);
    expect(allInUnread.unreadCount).toBe(0);
  });
});
