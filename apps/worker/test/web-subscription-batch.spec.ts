import { expect, it } from "vitest";
import {
  emptyBatch,
  selectedSubscriptions,
  subscriptionBatch,
  subscriptionTarget,
} from "../web/src/features/projects/subscriptionBatch";

const books = { primary: "main", additional: new Set(["extra"]), available: ["other", "main", "extra"] };

it("starts with search matches, expands to all subscriptions and drops removed rows in list order", () => {
  const first = { id: "1" },
    match = { id: "2" },
    last = { id: "3" };
  const subscribed = [first, match, last];
  const opened = subscriptionBatch(emptyBatch, { type: "open", visible: [match], books });
  expect(selectedSubscriptions(subscribed, opened.selectedIds)).toEqual([match]);
  const all = subscriptionBatch(opened, { type: "selectAll", subscribed });
  expect(selectedSubscriptions([last, { id: "new" }, first], all.selectedIds)).toEqual([last, first]);
});

it("only reports existing bindings and leaves the character unchanged for every target", () => {
  for (const name of ["main", "extra", "other"]) {
    const state = subscriptionBatch(emptyBatch, { type: "target", name: " " + name + " " });
    const target = subscriptionTarget(state, books, "Alice");
    expect(target.alreadyBound).toBe(name !== "other");
    expect(target.options).toEqual({ targetWorldbook: name, bindWorldbook: false, createWorldbook: false });
    expect(subscriptionTarget(state, books, null).alreadyBound).toBe(false);
  }
});
