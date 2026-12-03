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
    item.endorsements = [endorsement, endorsement, endorsement];
    const singleScore = selectRecommendations([item], options)[0]!.contributions.endorsements;
    const expectedStrength = Math.exp(-1 / 45);
    const expectedScore =
      0.18 *
      (0.55 * 1 + 0.45 * Math.min(1, Math.log1p(expectedStrength) / Math.log1p(10))) *
      (expectedStrength / (expectedStrength + 1.2));
    expect(singleScore).toBeCloseTo(expectedScore);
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
  });
});
