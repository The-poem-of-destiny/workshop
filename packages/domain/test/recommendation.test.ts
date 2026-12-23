import { describe, expect, it } from "vitest";
import { type RecommendationCandidate, selectRecommendations } from "../src/recommendation.js";

const now = Date.parse("2026-11-02T00:00:00Z");
const options = {
  now,
  random: () => 0.42,
  limit: 8,
  authorCap: 2,
  temperature: 0.5,
  budget: { recommended: 4, verified: 3, hot: 3, new: 2, underexposed: 3 },
};
function candidate(id: number): RecommendationCandidate {
  return {
    projectId: `p${id}`,
    projectVersionId: `v${id}`,
    authorId: `a${Math.floor(id / 3)}`,
    projectType: "worldbook",
    publishedAt: "2026-10-31T00:00:00Z",
    updatedAt: "2026-10-31T00:00:00Z",
    downloads: 0,
    likesDelta: -10,
    previousDownloads: null,
    estimatedOpportunity: null,
    endorsements: [],
  };
}

describe("bounded recommendation selection", () => {
  it("redistributes exhausted pools while retaining project uniqueness and author limits", () => {
    const candidates = Array.from({ length: 15 }, (_, id) => candidate(id));
    const selected = selectRecommendations([...candidates, candidates[0]!], options);
    expect(selected).toHaveLength(8);
    expect(new Set(selected.map((item) => item.projectId)).size).toBe(8);
    const authorCounts: Record<string, number> = {};
    for (const item of selected) {
      const author = candidates.find((entry) => entry.projectId === item.projectId)!.authorId;
      authorCounts[author] = (authorCounts[author] ?? 0) + 1;
    }
    expect(Object.values(authorCounts).every((count) => count <= 2)).toBe(true);
    expect(selected.map((item) => item.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(selected.every((item) => item.pool === "new")).toBe(true);
  });

  it("does not turn missing opportunity into measured zero or credit invalid endorsements", () => {
    const item = candidate(0);
    item.endorsements = [
      { userId: item.authorId, projectVersionId: item.projectVersionId, updatedAt: "2026-11-01T00:00:00Z" },
      { userId: "other", projectVersionId: "old", updatedAt: "2026-11-01T00:00:00Z" },
      { userId: "expired", projectVersionId: item.projectVersionId, updatedAt: "2025-01-01T00:00:00Z" },
    ];
    const first = selectRecommendations([item], options)[0]!;
    expect(first.contributions.exposurePressure).toBeNull();
    expect(first.contributions.endorsements).toBe(0);
    const endorsement = {
      userId: "reader",
      projectVersionId: item.projectVersionId,
      updatedAt: "2026-11-01T00:00:00Z",
    };
    const singleScore = selectRecommendations([{ ...item, endorsements: [endorsement] }], options)[0]!.contributions
      .endorsements;
    const duplicateScore = selectRecommendations(
      [{ ...item, endorsements: [endorsement, endorsement, endorsement] }],
      options,
    )[0]!.contributions.endorsements;
    expect(singleScore).toBeGreaterThan(0);
    expect(duplicateScore).toBe(singleScore);
  });

  it("assigns active editorial endorsements to recommended pool, weights roles, and pins #1", () => {
    const editorial = {
      ...candidate(0),
      publishedAt: "2026-11-01T00:00:00Z",
      endorsements: [
        {
          userId: "rev-1",
          projectVersionId: "v0",
          updatedAt: "2026-11-01T00:00:00Z",
          curatorRole: "reviewer" as const,
          expiresAt: "2026-11-16T00:00:00Z",
        },
      ],
    };
    const expiredEditorial = {
      ...candidate(3),
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [
        {
          userId: "rev-2",
          projectVersionId: "v3",
          updatedAt: "2026-10-20T00:00:00Z",
          curatorRole: "reviewer" as const,
          expiresAt: "2026-11-01T00:00:00Z",
        },
      ],
    };
    const creatorRec = {
      ...candidate(6),
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [
        {
          userId: "fc-1",
          projectVersionId: "v6",
          updatedAt: "2026-10-20T00:00:00Z",
          curatorRole: "member" as const,
          isFeaturedCreator: true,
        },
      ],
    };
    const playerRec = {
      ...candidate(9),
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [
        {
          userId: "m-1",
          projectVersionId: "v9",
          updatedAt: "2026-10-20T00:00:00Z",
          curatorRole: "member" as const,
        },
      ],
    };
    const results = selectRecommendations([playerRec, creatorRec, expiredEditorial, editorial], {
      ...options,
      limit: 4,
      budget: { recommended: 1, verified: 10, hot: 10, new: 10, underexposed: 10 },
    });
    expect(results[0]!.projectId).toBe("p0");
    expect(results[0]!.pool).toBe("recommended");
    expect(results.map((item) => item.rank)).toEqual([1, 2, 3, 4]);
    const expiredResult = results.find((item) => item.projectId === "p3")!;
    const creatorResult = results.find((item) => item.projectId === "p6")!;
    const playerResult = results.find((item) => item.projectId === "p9")!;
    expect(expiredResult.pool).toBe("underexposed");
    expect(expiredResult.contributions.endorsements).toBeGreaterThan(creatorResult.contributions.endorsements);
    expect(creatorResult.contributions.endorsements).toBeGreaterThan(playerResult.contributions.endorsements);
  });

  it("assigns verified pool from cumulative counts even when recent 7-day traffic is quiet, while keeping hot trend-based", () => {
    const classic = {
      ...candidate(0),
      publishedAt: "2026-06-01T00:00:00Z",
      totalDownloads: 1500,
      totalLikes: 25,
      downloads: 0,
      likesDelta: 0,
      previousDownloads: 0,
    };
    const trending = {
      ...candidate(3),
      publishedAt: "2026-08-01T00:00:00Z",
      totalDownloads: 80,
      totalLikes: 4,
      downloads: 40,
      likesDelta: 2,
      previousDownloads: 5,
    };
    const niche = {
      ...candidate(6),
      publishedAt: "2026-08-01T00:00:00Z",
      totalDownloads: 15,
      totalLikes: 1,
      downloads: 0,
      likesDelta: 0,
      previousDownloads: 0,
    };
    const results = selectRecommendations([classic, trending, niche], {
      ...options,
      limit: 3,
      budget: { recommended: 1, verified: 1, hot: 1, new: 1, underexposed: 1 },
    });
    expect(results.find((item) => item.projectId === "p0")?.pool).toBe("verified");
    expect(results.find((item) => item.projectId === "p3")?.pool).toBe("hot");
    expect(results.find((item) => item.projectId === "p6")?.pool).toBe("underexposed");
  });

  it("uses known opportunity to bound category scarcity and reduce repeat allocation", () => {
    const common = { ...candidate(0), projectType: "common", estimatedOpportunity: 1000 };
    const scarce = { ...candidate(3), projectType: "scarce", estimatedOpportunity: 0 };
    const results = selectRecommendations([common, scarce], { ...options, limit: 2 });
    const commonResult = results.find((item) => item.projectId === common.projectId)!;
    const scarceResult = results.find((item) => item.projectId === scarce.projectId)!;
    expect(scarceResult.contributions.categoryScarcity).toBe(0.05);
    expect(commonResult.contributions.categoryScarcity).toBe(0);
    expect(commonResult.contributions.exposurePressure).toBeGreaterThan(scarceResult.contributions.exposurePressure!);
    expect(scarceResult.score).toBeGreaterThan(commonResult.score);
    const unknown = selectRecommendations([common, { ...scarce, estimatedOpportunity: null }], {
      ...options,
      limit: 2,
    });
    expect(unknown.every((item) => item.contributions.categoryScarcity === 0)).toBe(true);
  });

  it("reserves exploration probability for a category with few eligible candidates", () => {
    const candidates = Array.from({ length: 100 }, (_, id) => ({ ...candidate(id), authorId: `a${id}` }));
    candidates.push({ ...candidate(100), authorId: "rare", projectType: "rare" });
    const selected = selectRecommendations(candidates, { ...options, limit: 1, random: () => 0.97 });
    expect(selected[0]!.projectId).toBe("p100");
  });

  it("preserves the capped reward for valid content updates", () => {
    const item = {
      ...candidate(0),
      contentChange: { changedEntries: 10, totalEntries: 10, reportedAt: "2026-11-02T00:00:00Z" },
    };
    expect(selectRecommendations([item], options)[0]!.contributions.contentChange).toBeCloseTo(0.03);
  });

  it("rejects contradictory snapshots and invalid sampling rather than biasing selection", () => {
    expect(() =>
      selectRecommendations([candidate(0), { ...candidate(0), projectVersionId: "other" }], options),
    ).toThrow("conflicting");
    expect(() => selectRecommendations([candidate(0)], { ...options, random: () => 1 })).toThrow("random");
    expect(() => selectRecommendations([candidate(0)], { ...options, temperature: Number.NaN })).toThrow("temperature");
    expect(() =>
      selectRecommendations([candidate(0)], {
        ...options,
        temperature: { recommended: 0.45, verified: 0.45, hot: 0.45, new: 0.05, underexposed: 0.7 },
      }),
    ).toThrow("temperature");
    expect(() => selectRecommendations([candidate(0)], { ...options, newWindowDays: 0 })).toThrow("new window");
    expect(() => selectRecommendations([candidate(0)], { ...options, slotAvgOpportunity: 0 })).toThrow("slot average");
  });

  it("links new-pool cutoff and freshness decay to newWindowDays", () => {
    const eightDaysOld = {
      ...candidate(0),
      publishedAt: "2026-10-25T00:00:00Z", // 8 days before 2026-11-02
    };
    const defaultResult = selectRecommendations([eightDaysOld], { ...options, limit: 1 })[0]!;
    expect(defaultResult.pool).toBe("underexposed");

    const fourteenDayResult = selectRecommendations([eightDaysOld], { ...options, limit: 1, newWindowDays: 14 })[0]!;
    expect(fourteenDayResult.pool).toBe("new");
    expect(defaultResult.contributions.freshness).toBeGreaterThan(0);
    expect(fourteenDayResult.contributions.freshness).toBeGreaterThan(defaultResult.contributions.freshness);
    expect(fourteenDayResult.contributions.freshness).toBeLessThan(1);
  });

  it("smooths previous-version endorsements into strength without inheriting editorial pool eligibility or double-counting editors", () => {
    const reviewerEndorsement = (userId: string, projectVersionId: string) => ({
      userId,
      projectVersionId,
      updatedAt: "2026-11-01T00:00:00Z",
      curatorRole: "reviewer" as const,
      expiresAt: "2026-11-20T00:00:00Z",
    });

    // 1. Prior active editorial rec on v1 does NOT grant recommended-pool eligibility on v2,
    //    carries discounted positive credit, and ignores older v0 endorsements.
    const prevOnlyBase = {
      ...candidate(0),
      projectVersionId: "v2",
      previousPublishedVersionId: "v1",
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [reviewerEndorsement("rev-1", "v1")],
    };
    const prevWithAncientV0 = {
      ...prevOnlyBase,
      endorsements: [
        ...prevOnlyBase.endorsements,
        {
          userId: "ancient-user",
          projectVersionId: "v0",
          updatedAt: "2026-11-01T00:00:00Z",
          curatorRole: "member" as const,
        },
      ],
    };
    const currSameEditorial = {
      ...prevOnlyBase,
      endorsements: [reviewerEndorsement("rev-1", "v2")],
    };
    const prevOnlyRes = selectRecommendations([prevOnlyBase], { ...options, limit: 1 })[0]!;
    const prevWithAncientRes = selectRecommendations([prevWithAncientV0], { ...options, limit: 1 })[0]!;
    const currEditorialRes = selectRecommendations([currSameEditorial], { ...options, limit: 1 })[0]!;
    expect(prevOnlyRes.pool).toBe("underexposed");
    expect(prevOnlyRes.contributions.endorsements).toBeGreaterThan(0);
    expect(prevWithAncientRes.contributions.endorsements).toBe(prevOnlyRes.contributions.endorsements);
    expect(currEditorialRes.pool).toBe("recommended");
    expect(prevOnlyRes.contributions.endorsements).toBeLessThan(currEditorialRes.contributions.endorsements);

    // 2. When previous version has stronger endorsement than current version, history smoothing
    //    lifts endorsement credit strictly above current-only and previous-only baselines.
    const currOnly = {
      ...candidate(1),
      projectVersionId: "v2-blend",
      previousPublishedVersionId: "v1-blend",
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [{ userId: "m-curr", projectVersionId: "v2-blend", updatedAt: "2026-11-01T00:00:00Z" }],
    };
    const blended = {
      ...currOnly,
      endorsements: [
        {
          userId: "rev-prev",
          projectVersionId: "v1-blend",
          updatedAt: "2026-11-01T00:00:00Z",
          curatorRole: "reviewer" as const,
        },
        ...currOnly.endorsements,
      ],
    };
    const currOnlyScore = selectRecommendations([currOnly], { ...options, limit: 1 })[0]!.contributions.endorsements;
    const blendedScore = selectRecommendations([blended], { ...options, limit: 1 })[0]!.contributions.endorsements;
    expect(blendedScore).toBeGreaterThan(currOnlyScore);
    expect(blendedScore).toBeGreaterThan(prevOnlyRes.contributions.endorsements);

    // 3. Stronger current version is never dragged down by a weaker previous version.
    const currStronger = {
      ...candidate(3),
      projectVersionId: "v2-b",
      previousPublishedVersionId: "v1-b",
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [
        { userId: "m-prev", projectVersionId: "v1-b", updatedAt: "2026-11-01T00:00:00Z" },
        { userId: "m-curr-1", projectVersionId: "v2-b", updatedAt: "2026-11-01T00:00:00Z" },
        { userId: "m-curr-2", projectVersionId: "v2-b", updatedAt: "2026-11-01T00:00:00Z" },
      ],
    };
    const noPrev = {
      ...currStronger,
      projectId: "p6",
      projectVersionId: "v2-c",
      previousPublishedVersionId: null,
      endorsements: [
        { userId: "m-curr-1", projectVersionId: "v2-c", updatedAt: "2026-11-01T00:00:00Z" },
        { userId: "m-curr-2", projectVersionId: "v2-c", updatedAt: "2026-11-01T00:00:00Z" },
      ],
    };
    const compareResults = selectRecommendations([currStronger, noPrev], { ...options, limit: 2 });
    const currStrongerRes = compareResults.find((item) => item.projectId === "p3")!;
    const noPrevRes = compareResults.find((item) => item.projectId === "p6")!;
    expect(currStrongerRes.contributions.endorsements).toBe(noPrevRes.contributions.endorsements);

    // 4. Recommended pool: same editor endorsing both v1 and v2 is deduplicated, while a distinct
    //    prior-version curator still adds endorsement credit.
    const currEditorOnly = {
      ...candidate(8),
      projectVersionId: "v2-ed0",
      previousPublishedVersionId: "v1-ed0",
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [reviewerEndorsement("rev-same", "v2-ed0")],
    };
    const sameEditorBothVersions = {
      ...candidate(9),
      projectVersionId: "v2-ed",
      previousPublishedVersionId: "v1-ed",
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [reviewerEndorsement("rev-same", "v1-ed"), reviewerEndorsement("rev-same", "v2-ed")],
    };
    const withDistinctPriorPlayer = {
      ...candidate(12),
      projectVersionId: "v2-ed2",
      previousPublishedVersionId: "v1-ed2",
      publishedAt: "2026-08-01T00:00:00Z",
      endorsements: [
        reviewerEndorsement("rev-same", "v1-ed2"),
        reviewerEndorsement("rev-same", "v2-ed2"),
        { userId: "player-prev", projectVersionId: "v1-ed2", updatedAt: "2026-11-01T00:00:00Z" },
      ],
    };
    const edResults = selectRecommendations([currEditorOnly, sameEditorBothVersions, withDistinctPriorPlayer], {
      ...options,
      limit: 3,
    });
    const currEditorOnlyRes = edResults.find((item) => item.projectId === "p8")!;
    const sameEditorRes = edResults.find((item) => item.projectId === "p9")!;
    const withPrevPlayerRes = edResults.find((item) => item.projectId === "p12")!;
    expect(sameEditorRes.pool).toBe("recommended");
    expect(sameEditorRes.contributions.endorsements).toBe(currEditorOnlyRes.contributions.endorsements);
    expect(withPrevPlayerRes.contributions.endorsements).toBeGreaterThan(sameEditorRes.contributions.endorsements);
  });

  it("applies flat low-download base and uncapped normalized exposure cooldown past 3 slots", () => {
    const slotAvg = 1000;
    const baseUnderexposed = {
      ...candidate(0),
      publishedAt: "2026-08-01T00:00:00Z",
      totalDownloads: 0,
      estimatedOpportunity: 0,
    };
    const lowDownload = { ...baseUnderexposed, projectId: "p1", projectVersionId: "v1", totalDownloads: 30 };
    const midDownload = { ...baseUnderexposed, projectId: "p2", projectVersionId: "v2", totalDownloads: 200 };
    const oneSlot = { ...baseUnderexposed, projectId: "p3", projectVersionId: "v3", estimatedOpportunity: 1000 };
    const threeSlots = { ...baseUnderexposed, projectId: "p4", projectVersionId: "v4", estimatedOpportunity: 3000 };
    const sixSlots = { ...baseUnderexposed, projectId: "p5", projectVersionId: "v5", estimatedOpportunity: 6000 };

    const results = selectRecommendations([baseUnderexposed, lowDownload, midDownload, oneSlot, threeSlots, sixSlots], {
      ...options,
      authorCap: 6,
      limit: 6,
      slotAvgOpportunity: slotAvg,
    });
    const byId = new Map(results.map((item) => [item.projectId, item]));
    // Low-download protection keeps very low-download items on a flat base, while mid-download items decay.
    expect(byId.get("p0")!.score).toBe(byId.get("p1")!.score);
    expect(byId.get("p2")!.score).toBeLessThan(byId.get("p1")!.score);
    // Calibration anchors: 0 slots -> 0, 1 slot -> 0.5, 3 slots -> 1.0, >3 slots keeps growing uncapped.
    expect(byId.get("p0")!.contributions.exposurePressure).toBe(0);
    expect(byId.get("p3")!.contributions.exposurePressure).toBeCloseTo(0.5);
    expect(byId.get("p4")!.contributions.exposurePressure).toBeCloseTo(1.0);
    expect(byId.get("p5")!.contributions.exposurePressure!).toBeGreaterThan(1.0);
    // Exposure penalty remains strictly monotonic past 3 slots rather than saturating.
    expect(byId.get("p3")!.score).toBeLessThan(byId.get("p0")!.score);
    expect(byId.get("p4")!.score).toBeLessThan(byId.get("p3")!.score);
    expect(byId.get("p5")!.score).toBeLessThan(byId.get("p4")!.score);
  });

  it("ranks hot pool candidates using site-wide positive 7-day download rank and supports per-pool temperature", () => {
    // Same trend ratio: 20 / (0 + 10) = 2.0 vs 200 / (90 + 10) = 2.0, both enter hot pool.
    const smallHot = {
      ...candidate(0),
      publishedAt: "2026-08-01T00:00:00Z",
      downloads: 20,
      previousDownloads: 0,
      totalDownloads: 20,
    };
    const bigHot = {
      ...candidate(3),
      publishedAt: "2026-08-01T00:00:00Z",
      downloads: 200,
      previousDownloads: 90,
      totalDownloads: 290,
    };
    const zeroPeer = { ...candidate(6), publishedAt: "2026-08-01T00:00:00Z", downloads: 0, previousDownloads: 0 };

    const results = selectRecommendations([smallHot, bigHot, zeroPeer], {
      ...options,
      limit: 3,
      temperature: { recommended: 0.45, verified: 0.45, hot: 0.1, new: 0.7, underexposed: 2.0 },
    });
    const smallRes = results.find((item) => item.projectId === "p0")!;
    const bigRes = results.find((item) => item.projectId === "p3")!;
    expect(smallRes.pool).toBe("hot");
    expect(bigRes.pool).toBe("hot");
    // Same trend ratio, higher recent 7-day volume scores higher (zeroPeer excluded from positive rank).
    expect(bigRes.score).toBeGreaterThan(smallRes.score);

    // Per-pool temperature: sharp temperature on hot picks bigHot at random=0.70, whereas flat temperature picks smallHot.
    const sharpPick = selectRecommendations([bigHot, smallHot], {
      ...options,
      limit: 1,
      random: () => 0.7,
      temperature: { recommended: 0.45, verified: 0.45, hot: 0.1, new: 0.7, underexposed: 0.7 },
    })[0]!;
    const flatPick = selectRecommendations([bigHot, smallHot], {
      ...options,
      limit: 1,
      random: () => 0.7,
      temperature: { recommended: 0.45, verified: 0.45, hot: 4.0, new: 0.7, underexposed: 0.7 },
    })[0]!;
    expect(sharpPick.projectId).toBe("p3");
    expect(flatPick.projectId).toBe("p0");
  });
});
