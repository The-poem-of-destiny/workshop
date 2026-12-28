import type { DiscoveryResponse } from "../../api";

type DiscoveryProject = DiscoveryResponse["items"][number];
type Recommendation = DiscoveryProject["recommendations"][number];
type EditorialCandidate = Pick<DiscoveryProject, "pool" | "recommendations">;

function editorialExpiry(recommendation: Recommendation): number {
  return recommendation.tier === "editorial" && recommendation.expiresAt
    ? Date.parse(recommendation.expiresAt)
    : Number.NaN;
}

export function isLiveEditorial(recommendation: Recommendation, now: number): boolean {
  return editorialExpiry(recommendation) > now;
}

export function hasEditorialPlacement(item: EditorialCandidate, now: number): boolean {
  // Pool membership and snapshot-version recommendation binding come from readRecommendationBatch;
  // mid-slot version updates retain editorial presentation until the next batch.
  return (
    item.pool === "recommended" && item.recommendations.some((recommendation) => isLiveEditorial(recommendation, now))
  );
}

export function visibleDiscoveryPool(item: EditorialCandidate, now: number): EditorialCandidate["pool"] | null {
  return item.pool === "recommended" && !hasEditorialPlacement(item, now) ? null : item.pool;
}

export function nextEditorialExpiry(items: ReadonlyArray<EditorialCandidate>, now: number): number {
  let next = Number.POSITIVE_INFINITY;
  for (const item of items) {
    for (const recommendation of item.recommendations) {
      const expiry = editorialExpiry(recommendation);
      if (expiry > now && expiry < next) next = expiry;
    }
  }
  return next;
}

export function orderDiscoveryItems<T extends EditorialCandidate>(items: T[], now: number, random = Math.random): T[] {
  function shuffle(list: T[]): T[] {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j]!, list[i]!];
    }
    return list;
  }
  if (items.length <= 1) return [...items];
  const recommended = items.filter((item) => hasEditorialPlacement(item, now));
  if (!recommended.length) return shuffle([...items]);

  const featured = recommended[Math.floor(random() * recommended.length)]!;
  const rest = shuffle(items.filter((item) => item !== featured));
  const featuredSlot = Math.floor(random() * 2);
  rest.splice(featuredSlot, 0, featured);
  return rest;
}

// Keep the initial draw stable across refreshes, but always render the latest metadata.
export function refreshDiscoveryOrder<T extends { id: string }>(
  initialIds: readonly string[],
  items: readonly T[],
): T[] {
  const remaining = new Map(items.map((item) => [item.id, item]));
  const ordered: T[] = [];
  for (const id of initialIds) {
    const item = remaining.get(id);
    if (item) {
      ordered.push(item);
      remaining.delete(id);
    }
  }
  return [...ordered, ...remaining.values()];
}
