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

it("suppresses duplicate binding without silently dropping a binding request when the character disappears", () => {
  const requested = subscriptionBatch(emptyBatch, { type: "bind", checked: true });
  const other = subscriptionBatch(requested, { type: "target", name: " other " });
  expect(subscriptionTarget(other, books, "Alice").options).toEqual({
    targetWorldbook: "other",
    bindWorldbook: true,
    createWorldbook: false,
  });
  const extra = subscriptionBatch(other, { type: "target", name: "extra" });
  expect(subscriptionTarget(extra, books, "Alice").options.bindWorldbook).toBe(false);
  expect(subscriptionTarget(extra, books, null).missingCharacter).toBe(true);
  const reopened = subscriptionBatch(extra, { type: "open", visible: [], books });
  expect(subscriptionTarget(reopened, books, null).missingCharacter).toBe(false);
});
