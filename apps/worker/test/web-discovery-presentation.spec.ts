import { describe, expect, it } from "vitest";
import {
  hasEditorialPlacement,
  isLiveEditorial,
  nextEditorialExpiry,
  orderDiscoveryItems,
  visibleDiscoveryPool,
} from "../web/src/features/catalogue/discoveryPresentation";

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

const project = (
  id: string,
  pool: Candidate["pool"],
  recommendations: Recommendation[] = [],
  publishedVersionId = "v1",
) => ({
  id,
  pool,
  publishedVersionId,
  recommendations,
});

describe("Discovery editorial presentation", () => {
  it("requires an unexpired editorial endorsement and preserves mid-slot version updates", () => {
    const live = recommendation({ projectVersionId: "v1" });
    const midSlotUpdated = project("mid-slot", "recommended", [live], "v2");
    expect(hasEditorialPlacement(project("live", "recommended", [live]), now)).toBe(true);
    expect(hasEditorialPlacement(midSlotUpdated, now)).toBe(true);
    expect(hasEditorialPlacement(project("revoked", "recommended"), now)).toBe(false);
    expect(hasEditorialPlacement(project("new", "new", [live]), now)).toBe(false);
    expect(isLiveEditorial(live, now + 1)).toBe(false);
    expect(isLiveEditorial(recommendation({ expiresAt: null }), now)).toBe(false);
    expect(isLiveEditorial(recommendation({ expiresAt: "not-a-date" }), now)).toBe(false);
    expect(isLiveEditorial(recommendation({ tier: "creator" }), now)).toBe(false);
    expect(nextEditorialExpiry([midSlotUpdated], now)).toBe(now + 1);
    expect(nextEditorialExpiry([midSlotUpdated], now + 1)).toBe(Infinity);
  });

  it("uses the same pool on the carousel and cards until an editorial placement expires", () => {
    const editorial = project("editorial", "recommended", [recommendation()]);
    expect(visibleDiscoveryPool(editorial, now)).toBe("recommended");
    expect(visibleDiscoveryPool(editorial, now + 1)).toBeNull();
    expect(visibleDiscoveryPool(project("unconfirmed", "recommended"), now)).toBeNull();
    expect(visibleDiscoveryPool(project("other", "verified"), now)).toBe("verified");
  });

  it("shuffles without promotion for withdrawn or expired endorsements and retains random top-two placement for live mid-slot updates", () => {
    const withdrawn = project("withdrawn", "recommended");
    const midSlotEditorial = project(
      "mid-slot-editorial",
      "recommended",
      [recommendation({ projectVersionId: "v1" })],
      "v2",
    );
    const ordinaryA = project("a", "hot");
    const ordinaryB = project("b", "verified");
    const items = [withdrawn, midSlotEditorial, ordinaryA, ordinaryB];
    expect(orderDiscoveryItems(items, now + 1, () => 0).map((item) => item.id)).toEqual([
      "mid-slot-editorial",
      "a",
      "b",
      "withdrawn",
    ]);
    expect(orderDiscoveryItems(items, now + 1, () => 0.99).map((item) => item.id)).toEqual([
      "withdrawn",
      "mid-slot-editorial",
      "a",
      "b",
    ]);
    expect(orderDiscoveryItems(items, now, () => 0)[0]?.id).toBe("mid-slot-editorial");
    expect(orderDiscoveryItems(items, now, () => 0.99)[1]?.id).toBe("mid-slot-editorial");
    expect(items[0]?.id).toBe("withdrawn");
  });
});
