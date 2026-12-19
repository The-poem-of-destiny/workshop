import { describe, expect, it } from "vitest";
import {
  type AuthorReviewTrackable,
  formatAuthorReviewToast,
  reconcileAuthorReviewOutcomes,
} from "../web/src/features/projects/authorReviewNotifications";

const NOW = Date.parse("2026-12-18T12:00:00Z");

function makeItem(
  projectId: string,
  title: string,
  submission: AuthorReviewTrackable["latestSubmission"],
): AuthorReviewTrackable {
  return {
    project: { id: projectId, title },
    latestSubmission: submission,
  };
}

describe("author review notifications", () => {
  it("silently baselines old resolved submissions on first visit without flooding", () => {
    const items = [
      makeItem("p1", "旧作一", {
        id: "s1",
        status: "approved",
        resolvedAt: "2026-11-01T00:00:00Z",
        reviewedAt: "2026-11-01T00:00:00Z",
        reason: null,
      }),
      makeItem("p2", "旧作二", {
        id: "s2",
        status: "rejected",
        resolvedAt: "2026-12-01T00:00:00Z",
        reviewedAt: "2026-12-01T00:00:00Z",
        reason: "缺少说明",
      }),
    ];

    const result = reconcileAuthorReviewOutcomes(items, null, NOW);
    expect(result.changed).toBe(true);
    expect(result.notifications).toEqual([]);
    expect(result.nextSeen).toEqual({ s1: "approved", s2: "rejected" });
  });

  it("caps initial-visit recent notifications to 3 newest while marking all resolved submissions seen", () => {
    const items = [
      makeItem("p1", "作品1", {
        id: "s1",
        status: "approved",
        resolvedAt: "2026-12-14T10:00:00Z",
        reviewedAt: null,
        reason: null,
      }),
      makeItem("p2", "作品2", {
        id: "s2",
        status: "rejected",
        resolvedAt: "2026-12-16T10:00:00Z",
        reviewedAt: null,
        reason: "格式问题",
      }),
      makeItem("p3", "作品3", {
        id: "s3",
        status: "approved",
        resolvedAt: "2026-12-17T10:00:00Z",
        reviewedAt: null,
        reason: null,
      }),
      makeItem("p4", "作品4", {
        id: "s4",
        status: "approved",
        resolvedAt: "2026-12-18T10:00:00Z",
        reviewedAt: null,
        reason: null,
      }),
      makeItem("p5", "审核中作品", {
        id: "s5",
        status: "pending",
        resolvedAt: null,
        reviewedAt: null,
        reason: null,
      }),
    ];

    const first = reconcileAuthorReviewOutcomes(items, null, NOW);
    expect(first.notifications.map((n) => n.submissionId)).toEqual(["s4", "s3", "s2"]);
    expect(first.nextSeen).toEqual({
      s1: "approved",
      s2: "rejected",
      s3: "approved",
      s4: "approved",
    });

    // Refreshing immediately after must not repeat any notification.
    const second = reconcileAuthorReviewOutcomes(items, first.nextSeen, NOW);
    expect(second.changed).toBe(false);
    expect(second.notifications).toEqual([]);
  });

  it("detects newly approved and rejected transitions on subsequent refreshes and prunes old keys", () => {
    const stored = { s1: "approved" as const, s_old: "rejected" as const };
    const items = [
      makeItem("p1", "已看过", {
        id: "s1",
        status: "approved",
        resolvedAt: "2026-12-10T00:00:00Z",
        reviewedAt: null,
        reason: null,
      }),
      makeItem("p2", "刚通过", {
        id: "s2",
        status: "approved",
        resolvedAt: "2026-12-18T11:50:00Z",
        reviewedAt: null,
        reason: null,
      }),
      makeItem("p3", "刚退回", {
        id: "s3",
        status: "rejected",
        resolvedAt: "2026-12-18T11:55:00Z",
        reviewedAt: null,
        reason: "请补充触发词说明",
      }),
      makeItem("p4", "已撤回", {
        id: "s4",
        status: "superseded",
        resolvedAt: "2026-12-18T11:59:00Z",
        reviewedAt: null,
        reason: null,
      }),
    ];

    const result = reconcileAuthorReviewOutcomes(items, stored, NOW);
    expect(result.changed).toBe(true);
    expect(result.notifications.map((n) => ({ id: n.submissionId, status: n.status }))).toEqual([
      { id: "s3", status: "rejected" },
      { id: "s2", status: "approved" },
    ]);
    expect(result.nextSeen).toEqual({
      s1: "approved",
      s2: "approved",
      s3: "rejected",
    });
  });

  it("formats approved and rejected notifications with appropriate tones, truncated reason, and view action", () => {
    const opened: string[] = [];
    const approvedToast = formatAuthorReviewToast(
      {
        projectId: "proj-a",
        projectTitle: "星海旅记",
        submissionId: "sub-a",
        status: "approved",
        reason: null,
        resolvedAt: "2026-12-18T11:00:00Z",
      },
      (id) => opened.push(id),
    );
    expect(approvedToast.tone).toBe("success");
    expect(approvedToast.message).toContain("星海旅记");
    expect(approvedToast.action?.label).toBe("查看");
    approvedToast.action?.onClick();
    expect(opened).toEqual(["proj-a"]);

    const longReason = "请修正条目格式并补充说明。".repeat(12);
    const rejectedToast = formatAuthorReviewToast(
      {
        projectId: "proj-b",
        projectTitle: "深渊纪元",
        submissionId: "sub-b",
        status: "rejected",
        reason: longReason,
        resolvedAt: "2026-12-18T11:30:00Z",
      },
      (id) => opened.push(id),
    );
    expect(rejectedToast.tone).toBe("warning");
    expect(rejectedToast.message).toContain("深渊纪元");
    expect(rejectedToast.description?.endsWith("…")).toBe(true);
    expect((rejectedToast.description ?? "").length).toBeLessThan(100);
  });
});
