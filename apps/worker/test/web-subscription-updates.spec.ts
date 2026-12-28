import { describe, expect, it } from "vitest";
import {
  finishSubscriptionRead,
  reconcileSeenSubscriptionVersions,
  subscriptionFingerprint,
} from "../web/src/features/subscriptions/subscriptionUpdates";

describe("subscription update tracking", () => {
  it("baselines existing subscriptions silently on first visit without false positives", () => {
    const items = [
      { id: "p1", publishedVersionId: "v1", updatedAt: "2026-12-16T01:00:00Z" },
      { id: "p2", publishedVersionId: null, updatedAt: "2026-12-16T02:00:00Z" },
    ];
    const result = reconcileSeenSubscriptionVersions(items, null);
    expect(result.changed).toBe(true);
    expect(result.updatedIds.size).toBe(0);
    expect(result.nextSeen).toEqual({
      p1: "v1",
      p2: "2026-12-16T02:00:00Z",
    });
  });

  it("flags only subscribed projects whose published version changed", () => {
    const stored = {
      p1: "v1",
      p2: "v2",
      p_removed: "v9",
    };
    const items = [
      { id: "p1", publishedVersionId: "v1", updatedAt: "2026-12-16T01:00:00Z" },
      { id: "p2", publishedVersionId: "v3", updatedAt: "2026-12-16T03:00:00Z" },
      { id: "p3", publishedVersionId: "v1", updatedAt: "2026-12-16T04:00:00Z" },
    ];
    const result = reconcileSeenSubscriptionVersions(items, stored);
    expect(result.changed).toBe(true);
    expect([...result.updatedIds]).toEqual(["p2"]);
    // p2 retains its previous seen version until explicitly opened/marked read;
    // p3 (newly subscribed) is baselined; p_removed is pruned.
    expect(result.nextSeen).toEqual({
      p1: "v1",
      p2: "v2",
      p3: "v1",
    });
  });

  it("reports unchanged when stored state already matches current subscriptions", () => {
    const items = [{ id: "p1", publishedVersionId: "v1", updatedAt: "2026-12-16T01:00:00Z" }];
    const result = reconcileSeenSubscriptionVersions(items, { p1: "v1" });
    expect(result.changed).toBe(false);
    expect(result.updatedIds.size).toBe(0);
  });

  it("prefers publishedVersionId over updatedAt for fingerprinting", () => {
    expect(subscriptionFingerprint({ publishedVersionId: "ver-42", updatedAt: "2026-12-16T00:00:00Z" })).toBe("ver-42");
    expect(subscriptionFingerprint({ publishedVersionId: null, updatedAt: "2026-12-16T00:00:00Z" })).toBe(
      "2026-12-16T00:00:00Z",
    );
  });
});

it("keeps both additions unranked if the list can contain a previous subscription under the same ID", () => {
  const first = { id: "a" };
  const second = { id: "b" };
  const both = new Set([first.id, second.id]);
  const newer = { id: "a", title: "current" };
  const edits = {
    removed: new Set(["a"]),
    added: new Map([
      ["b", second],
      ["a", newer],
    ]),
  };
  const snapshot = [second, first];
  expect(finishSubscriptionRead(snapshot, edits, both)).toEqual({ items: [newer, second], unranked: both });
  edits.removed.clear();
  expect(finishSubscriptionRead(snapshot, edits, both)).toEqual({ items: snapshot, unranked: new Set() });
  expect(finishSubscriptionRead([first], edits, both).unranked).toEqual(new Set(["b"]));
  expect(finishSubscriptionRead([], edits, both)).toEqual({ items: [newer, second], unranked: both });
});
