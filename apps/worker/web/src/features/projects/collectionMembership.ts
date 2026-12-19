import type { AuthorCollection } from "@workshop/contracts";
import { COLLECTION_LIMITS } from "@workshop/domain";

// Replay only outstanding edits on top of the latest server snapshot.
export function collectionMembership(
  projectId: string,
  initialIds: readonly string[],
  collections: readonly Pick<AuthorCollection, "id" | "projectIds">[],
  edits: ReadonlyMap<string, boolean>,
) {
  const selected = new Set(initialIds);
  const unavailable = new Set<string>();
  const remaining = new Map<string, boolean>();
  const availableIds = new Set(collections.map((item) => item.id));
  for (const { id, projectIds } of collections) {
    if (projectIds.length >= COLLECTION_LIMITS.maxProjectsPerCollection && !projectIds.includes(projectId))
      unavailable.add(id);
    const checked = edits.get(id);
    if (checked === undefined || checked === selected.has(id)) continue;
    remaining.set(id, checked);
    if (checked) selected.add(id);
    else selected.delete(id);
  }
  const removed = [...edits].some(([id, checked]) => checked && !availableIds.has(id));
  const changed = remaining.size > 0;
  return {
    selected,
    unavailable,
    remaining,
    removed,
    changed,
    canApply: changed && ![...selected].some((id) => unavailable.has(id)),
  };
}
