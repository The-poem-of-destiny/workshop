import type { NotificationItem } from "@workshop/contracts";
import { describe, expect, it } from "vitest";
import {
  applyOptimisticReadAll,
  applyOptimisticReadIds,
  computeBadgeUnreadCount,
  countUnreadForCategory,
  formatDisplayWindow,
  formatNotificationTime,
  formatUnreadBadge,
  getCategoryKinds,
  groupInboxEntries,
  mergeNotificationPages,
  type NotificationRead,
  partitionNotificationsByReadState,
  presentNotification,
  readAffectsCategory,
  readMutedDotCategories,
  reconcileNotificationPage,
  type StorageLike,
  shouldFoldNotificationBody,
  toggleMutedDotCategory,
  writeMutedDotCategories,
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

    const ids = new Set(["n-auto"]);
    const now = "2026-12-19T12:05:00.000Z";
    const readInAll = applyOptimisticReadIds(items, 2, undefined, ids, "all", now);
    expect([...readInAll.read.ids]).toEqual(["n-auto"]);
    expect(readInAll.unreadCount).toBe(1);
    expect(readInAll.items).toHaveLength(2);
    expect(readInAll.items[0]!.readAt).toBe(now);

    // Re-marking an already-read item is a no-op.
    const repeat = applyOptimisticReadIds(readInAll.items, 1, undefined, ids, "all", "2026-12-19T12:06:00.000Z");
    expect([...repeat.read.ids]).toEqual([]);
    expect(repeat.unreadCount).toBe(1);

    const readInUnread = applyOptimisticReadIds(items, 2, undefined, ids, "unread", now);
    expect(readInUnread.items.map((i) => i.id)).toEqual(["n-reject"]);

    const allInUnread = applyOptimisticReadAll(items, "unread", "2026-12-19T12:05:00.000Z");
    expect(allInUnread.items).toEqual([]);
    expect(allInUnread.unreadCount).toBe(0);
  });

  it("keeps confirmed reads over a late page without hiding newer or unrelated notices", () => {
    const [approved, rejected, featured] = sampleNotifications();
    const readAt = "2026-12-19T12:04:00.000Z";
    const page = [approved!, rejected!, featured!, { ...approved!, id: "new", createdAt: readAt }];
    const receipts = new Set<NotificationRead>([
      { ids: new Set(["n-reject"]), kinds: ["submission_rejected"], readAt },
      { kinds: ["submission_approved"], before: baseTime, readAt },
    ]);
    expect(reconcileNotificationPage(page, "all", receipts).map((item) => item.readAt)).toEqual([
      readAt,
      readAt,
      null,
      null,
    ]);
    expect(reconcileNotificationPage(page, "unread", receipts).map((item) => item.id)).toEqual(["n-discovery", "new"]);
  });

  it("computes header badge unread count excluding muted categories with safe fallback", () => {
    const byKind = {
      discovery_featured: 4,
      submission_approved: 1,
      submission_rejected: 1,
      project_recommended: 2,
    };
    expect(countUnreadForCategory(byKind, "review")).toBe(2);
    expect(countUnreadForCategory(byKind, "discovery")).toBe(4);
    expect(countUnreadForCategory(byKind, "all")).toBe(8);

    // Muting discovery leaves review + recommendation = 4
    expect(computeBadgeUnreadCount(8, byKind, ["discovery"])).toBe(4);

    // When only muted category has unread notifications, header dot count drops to 0
    expect(computeBadgeUnreadCount(3, { discovery_featured: 3 }, ["discovery"])).toBe(0);

    // Safe fallback when unreadByKind is unavailable
    expect(computeBadgeUnreadCount(5, undefined, ["discovery"])).toBe(5);
    expect(computeBadgeUnreadCount(5, {}, ["discovery"])).toBe(5);
    expect(computeBadgeUnreadCount(0, {}, ["discovery"])).toBe(0);
  });

  it("persists per-user muted-dot preferences safely across storage errors and malformed input", () => {
    const store = new Map<string, string>();
    const memoryStorage: StorageLike = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value);
      },
      removeItem: (key) => {
        store.delete(key);
      },
    };

    expect(readMutedDotCategories("u1", memoryStorage)).toEqual([]);
    const muted = toggleMutedDotCategory([], "discovery");
    writeMutedDotCategories("u1", muted, memoryStorage);
    expect(readMutedDotCategories("u1", memoryStorage)).toEqual(["discovery"]);
    // Isolated per account
    expect(readMutedDotCategories("u2", memoryStorage)).toEqual([]);

    // Filters unknown categories and handles corrupt JSON gracefully
    store.set(
      "workshop:notifications:muted-dot:v1:u1",
      JSON.stringify(["discovery", "unknown", "account", "discovery"]),
    );
    expect(readMutedDotCategories("u1", memoryStorage)).toEqual(["discovery", "account"]);
    store.set("workshop:notifications:muted-dot:v1:u1", "{not-json");
    expect(readMutedDotCategories("u1", memoryStorage)).toEqual([]);

    // Removing all muted categories clears storage key
    writeMutedDotCategories("u1", [], memoryStorage);
    expect(store.has("workshop:notifications:muted-dot:v1:u1")).toBe(false);

    // Restricted / throwing storage does not throw
    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readMutedDotCategories("u1", brokenStorage)).toEqual([]);
    expect(writeMutedDotCategories("u1", ["discovery"], brokenStorage)).toEqual(["discovery"]);
  });

  it("groups consecutive discovery_featured runs while preserving standalone items and order", () => {
    const base = sampleNotifications();
    const disc1 = base[2] as Extract<NotificationItem, { kind: "discovery_featured" }>;
    const disc2: NotificationItem = {
      ...disc1,
      id: "n-discovery-2",
      readAt: "2026-12-19T12:10:00.000Z",
      payload: {
        ...disc1.payload,
        projectId: "p9",
        projectTitle: "星海序曲",
        pool: "hot",
        batchId: "b2",
      },
    };
    const disc3: NotificationItem = {
      ...disc1,
      id: "n-discovery-3",
      payload: {
        ...disc1.payload,
        pool: "verified",
        batchId: "b3",
      },
    };

    const entries = groupInboxEntries([disc1, disc2, base[0]!, disc3]);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      type: "discovery_group",
      unreadCount: 1,
      unreadIds: ["n-discovery"],
      distinctProjectTitles: ["黄昏图鉴", "星海序曲"],
      distinctPools: ["underexposed", "hot"],
    });
    expect(entries[1]).toMatchObject({ type: "single", key: "n-auto" });
    // Single standalone discovery item is not wrapped in a group
    expect(entries[2]).toMatchObject({ type: "single", key: "n-discovery-3" });
  });

  it("partitions read state, detects foldable long bodies, and updates unreadByKind optimistically", () => {
    const items = sampleNotifications().slice(0, 4);
    items[1] = { ...items[1]!, readAt: "2026-12-19T12:01:00.000Z" };

    const partitioned = partitionNotificationsByReadState(items);
    expect(partitioned.unread.map((i) => i.id)).toEqual(["n-auto", "n-discovery", "n-rec"]);
    expect(partitioned.read.map((i) => i.id)).toEqual(["n-reject"]);

    expect(shouldFoldNotificationBody("短说明")).toBe(false);
    expect(shouldFoldNotificationBody("第一行\n第二行")).toBe(true);
    expect(
      shouldFoldNotificationBody(
        "这是一段非常长的审核退回说明，详细解释了世界书条目中缺少触发关键词与开局引导，需要作者核对后重新提交并补充完整的使用指南、兼容提示与版本变更说明。",
      ),
    ).toBe(true);

    const byKind = { submission_approved: 1, discovery_featured: 1, project_recommended: 1 };
    const multiRead = applyOptimisticReadIds(
      items,
      3,
      byKind,
      new Set(["n-auto", "n-discovery"]),
      "all",
      "2026-12-19T12:20:00.000Z",
    );
    expect([...multiRead.read.ids]).toEqual(["n-auto", "n-discovery"]);
    const { read } = multiRead;
    expect(readAffectsCategory(read, "account")).toBe(false);
    expect(readAffectsCategory(read, "discovery")).toBe(true);
    expect(readAffectsCategory(read, "review")).toBe(true);
    expect(readAffectsCategory(read, "all")).toBe(true);
    expect(readAffectsCategory({ before: baseTime, readAt: baseTime }, "account")).toBe(true);
    expect(multiRead.unreadCount).toBe(1);
    expect(multiRead.unreadByKind).toEqual({ project_recommended: 1 });

    // Scoped mark-all-read for discovery leaves other categories untouched
    const scopedAll = applyOptimisticReadAll(items, "all", "2026-12-19T12:25:00.000Z", {
      unreadCount: 3,
      unreadByKind: byKind,
      kinds: getCategoryKinds("discovery"),
    });
    expect(scopedAll.unreadCount).toBe(2);
    expect(scopedAll.unreadByKind).toEqual({ submission_approved: 1, project_recommended: 1 });
    expect(scopedAll.items.find((i) => i.id === "n-discovery")?.readAt).toBe("2026-12-19T12:25:00.000Z");
    expect(scopedAll.items.find((i) => i.id === "n-auto")?.readAt).toBeNull();
  });
});
