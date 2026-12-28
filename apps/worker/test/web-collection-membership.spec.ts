import { COLLECTION_LIMITS } from "@workshop/domain";
import { expect, it } from "vitest";
import { collectionMembership } from "../web/src/features/collections/collectionMembership";

it("preserves fresh memberships and local removals while discarding a deleted selection after a conflict", () => {
  const edits = new Map([
    ["gone", true],
    ["remove", false],
    ["already-added", true],
  ]);
  const server = ["concurrent", "remove", "already-added"];
  const result = collectionMembership(
    "project",
    server,
    server.map((id) => ({ id, projectIds: ["project"] })),
    edits,
  );
  expect([...result.selected]).toEqual(["concurrent", "already-added"]);
  expect(result.removed).toBe(true);
  expect(result.canApply).toBe(true);
  expect(result.remaining).toEqual(new Map([["remove", false]]));
});

it("blocks a pending addition when a collection fills, while allowing existing members to leave", () => {
  const ids = Array.from({ length: COLLECTION_LIMITS.maxProjectsPerCollection }, (_, i) => String(i));
  const collections = [{ id: "full", projectIds: ids }];
  const addition = collectionMembership("other", [], collections, new Map([["full", true]]));
  expect(addition.canApply).toBe(false);
  expect(addition.selected.has("full")).toBe(true);
  const removal = collectionMembership("0", ["full"], collections, new Map([["full", false]]));
  expect(removal.canApply).toBe(true);
  expect(removal.selected.size).toBe(0);
});
