import { describe, expect, it } from "vitest";
import {
  hasEditorialPlacement,
  isLiveEditorial,
  nextEditorialExpiry,
  orderDiscoveryItems,
} from "../web/src/features/projects/discoveryPresentation";

const now = Date.parse("2026-12-19T00:00:00Z");
type Candidate = Parameters<typeof hasEditorialPlacement>[0];
type Recommendation = Candidate["recommendations"][number];

function recommendation(overrides: Partial<Recommendation> = {}): Recommendation {
  return {
    id: "recommendation",
    curator: { id: "reviewer", name: "Reviewer", avatarUrl: null },
    comment: "A good work",
    projectVersionId: "v1",
    tier: "editorial",
    expiresAt: new Date(now + 1).toISOString(),
    ...overrides,
  };
}

const project = (id: string, pool: Candidate["pool"], recommendations: Recommendation[] = []) => ({
  id,
  pool,
  publishedVersionId: "v1",
  recommendations,
});

describe("Discovery editorial presentation", () => {
  it("requires an unexpired endorsement for the current version, not just the saved pool", () => {
    const live = recommendation();
    expect(hasEditorialPlacement(project("live", "recommended", [live]), now)).toBe(true);
    expect(hasEditorialPlacement(project("revoked", "recommended"), now)).toBe(false);
    expect(
      hasEditorialPlacement(project("old", "recommended", [recommendation({ projectVersionId: "old" })]), now),
    ).toBe(false);
    expect(hasEditorialPlacement(project("new", "new", [live]), now)).toBe(false);
    expect(isLiveEditorial(live, now + 1)).toBe(false);
    expect(isLiveEditorial(recommendation({ expiresAt: null }), now)).toBe(false);
    expect(isLiveEditorial(recommendation({ expiresAt: "not-a-date" }), now)).toBe(false);
    expect(isLiveEditorial(recommendation({ tier: "creator" }), now)).toBe(false);
    expect(nextEditorialExpiry([project("live", "recommended", [live])], now)).toBe(now + 1);
    expect(nextEditorialExpiry([project("live", "recommended", [live])], now + 1)).toBe(Infinity);
  });

  it("shuffles without promotion for withdrawn or expired endorsements and retains random top-two placement for live ones", () => {
    const withdrawn = project("withdrawn", "recommended");
    const formerlyEditorial = project("expired", "recommended", [recommendation()]);
    const ordinaryA = project("a", "hot");
    const ordinaryB = project("b", "verified");
    const items = [withdrawn, formerlyEditorial, ordinaryA, ordinaryB];
    expect(orderDiscoveryItems(items, now + 1, () => 0).map((item) => item.id)).toEqual([
      "expired",
      "a",
      "b",
      "withdrawn",
    ]);
    expect(orderDiscoveryItems(items, now + 1, () => 0.99).map((item) => item.id)).toEqual([
      "withdrawn",
      "expired",
      "a",
      "b",
    ]);
    expect(orderDiscoveryItems(items, now, () => 0)[0]?.id).toBe("expired");
    expect(orderDiscoveryItems(items, now, () => 0.99)[1]?.id).toBe("expired");
    expect(items[0]?.id).toBe("withdrawn");
  });
});
