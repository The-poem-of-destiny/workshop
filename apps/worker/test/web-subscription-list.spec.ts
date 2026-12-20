import { describe, expect, it } from "vitest";
import {
  filterAndSortSubscriptions,
  type SubscriptionListItem,
  sortSubscriptions,
  summarizeSubscriptionTypes,
} from "../web/src/features/projects/subscriptionList";

function makeItem(overrides: Partial<SubscriptionListItem> & { id: string; title: string }): SubscriptionListItem {
  return {
    description: null,
    author: { name: "作者" },
    projectType: "角色",
    includedTypes: [],
    tags: [],
    updatedAt: "2026-12-01T00:00:00Z",
    publishedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

describe("Subscriptions sort and filter", () => {
  const firstSubscribed = makeItem({
    id: "sub-1",
    title: "第10章 港湾",
    author: { name: "阿青" },
    projectType: "世界与事件",
    tags: ["海港"],
    updatedAt: "2026-12-10T00:00:00Z",
    publishedAt: "2026-12-05T00:00:00Z",
  });
  const secondSubscribed = makeItem({
    id: "sub-2",
    title: "第2章 启程",
    author: { name: "林木" },
    projectType: "角色",
    tags: ["冒险者"],
    updatedAt: "2026-12-18T00:00:00Z",
    publishedAt: "2026-11-20T00:00:00Z",
  });
  const thirdSubscribed = makeItem({
    id: "sub-3",
    title: "界面美化包",
    author: { name: "阿青" },
    projectType: "美化与优化",
    tags: ["简洁"],
    updatedAt: "2026-12-10T00:00:00Z",
    publishedAt: null,
  });
  const items = [firstSubscribed, secondSubscribed, thirdSubscribed];

  it("sorts by latest update by default while keeping arrival order on ties and supports subscribed/published/title orders", () => {
    expect(sortSubscriptions(items, "updated").map((item) => item.id)).toEqual(["sub-2", "sub-1", "sub-3"]);
    expect(sortSubscriptions(items, "subscribed").map((item) => item.id)).toEqual(["sub-1", "sub-2", "sub-3"]);
    expect(sortSubscriptions(items, "published").map((item) => item.id)).toEqual(["sub-1", "sub-2", "sub-3"]);
    expect(sortSubscriptions(items, "title").map((item) => item.id)).toEqual(["sub-2", "sub-1", "sub-3"]);
  });

  it("combines search, project type, and unread-update filters before sorting", () => {
    const updatedIds = new Set(["sub-1", "sub-3"]);
    expect(
      filterAndSortSubscriptions(items, {
        search: "阿青",
        projectType: null,
        onlyUpdated: true,
        sort: "updated",
        updatedIds,
      }).map((item) => item.id),
    ).toEqual(["sub-1", "sub-3"]);

    expect(
      filterAndSortSubscriptions(items, {
        search: "",
        projectType: "美化与优化",
        onlyUpdated: true,
        sort: "updated",
        updatedIds,
      }).map((item) => item.id),
    ).toEqual(["sub-3"]);

    expect(
      filterAndSortSubscriptions(items, {
        search: "",
        projectType: "角色",
        onlyUpdated: true,
        sort: "updated",
        updatedIds,
      }),
    ).toEqual([]);
  });

  it("summarizes present project types in canonical taxonomy order", () => {
    expect(summarizeSubscriptionTypes([thirdSubscribed, firstSubscribed, secondSubscribed, secondSubscribed])).toEqual([
      { type: "角色", count: 2 },
      { type: "世界与事件", count: 1 },
      { type: "美化与优化", count: 1 },
    ]);
  });
});
