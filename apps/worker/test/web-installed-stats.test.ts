import type { InstallInstance, InstallScan, WorldbookTokenEstimateContract } from "@workshop/contracts";
import { describe, expect, it } from "vitest";
import {
  computeInstanceShare,
  countInstalledFilters,
  type InstalledItem,
  isInstanceAllDisabled,
  matchesInstalledFilter,
  resolveInstalledTokenSummary,
  sortInstalledItems,
} from "../web/src/features/installed/installedStats";

function makeEstimate(partial: Partial<WorldbookTokenEstimateContract> = {}): WorldbookTokenEstimateContract {
  return {
    schemaVersion: 1,
    constantTokens: 0,
    conditionalTokens: 0,
    disabledTokens: 0,
    constantCount: 0,
    conditionalCount: 0,
    disabledCount: 0,
    hasEjs: false,
    ejsEntryCount: 0,
    ...partial,
  };
}

function makeItem(
  id: string,
  overrides: {
    instance?: Partial<InstallInstance>;
    publishedVersionId?: string | null;
    versionLabel?: string | null;
    failed?: boolean;
  } = {},
): InstalledItem {
  const instance: InstallInstance = {
    instanceId: `inst-${id}`,
    projectId: `proj-${id}`,
    version: "v1",
    location: { worldbook: "命定之诗", character: null },
    source: "native",
    state: "clean",
    entryCount: 2,
    regexCount: 0,
    startCount: 0,
    ...overrides.instance,
  };
  return {
    instance,
    project:
      overrides.publishedVersionId === undefined
        ? null
        : ({
            id: instance.projectId,
            title: `项目 ${id}`,
            publishedVersionId: overrides.publishedVersionId,
            versionLabel: overrides.versionLabel ?? "1.0.0",
          } as InstalledItem["project"]),
    failed: overrides.failed ?? false,
  };
}

describe("installed token stats helpers", () => {
  it("detects all-disabled worldbook instances", () => {
    const disabled = makeItem("a", {
      instance: { tokenEstimate: makeEstimate({ disabledCount: 3, disabledTokens: 400 }) },
    });
    const active = makeItem("b", {
      instance: { tokenEstimate: makeEstimate({ constantCount: 1, constantTokens: 120, disabledCount: 2 }) },
    });
    const noEstimate = makeItem("c");
    expect(isInstanceAllDisabled(disabled.instance)).toBe(true);
    expect(isInstanceAllDisabled(active.instance)).toBe(false);
    expect(isInstanceAllDisabled(noEstimate.instance)).toBe(false);
  });

  it("computes instance share against active tokens with fallback to total tokens", () => {
    const a = makeItem("a", {
      instance: { tokenEstimate: makeEstimate({ constantTokens: 300, conditionalTokens: 100 }) },
    });
    const installedTotal = makeEstimate({ constantTokens: 600, conditionalTokens: 400 });
    expect(computeInstanceShare(a.instance, installedTotal)).toEqual({ percent: 40, basis: "active" });

    const allOff = makeItem("off", {
      instance: { tokenEstimate: makeEstimate({ disabledTokens: 250, disabledCount: 1 }) },
    });
    const installedAllOff = makeEstimate({ disabledTokens: 500, disabledCount: 2 });
    expect(computeInstanceShare(allOff.instance, installedAllOff)).toEqual({ percent: 50, basis: "total" });
  });

  it("falls back to aggregating per-instance estimates when scan.tokenSummary is absent", () => {
    const items = [
      makeItem("a", { instance: { tokenEstimate: makeEstimate({ constantTokens: 100, constantCount: 1 }) } }),
      makeItem("b", {
        instance: {
          tokenEstimate: makeEstimate({ conditionalTokens: 250, conditionalCount: 2, hasEjs: true, ejsEntryCount: 1 }),
        },
      }),
    ];
    const scan: InstallScan = {
      instances: items.map((item) => item.instance),
      scope: {
        worldbooks: ["命定之诗"],
        character: null,
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
    };
    const resolved = resolveInstalledTokenSummary(scan, items);
    expect(resolved?.installed.constantTokens).toBe(100);
    expect(resolved?.installed.conditionalTokens).toBe(250);
    expect(resolved?.installed.hasEjs).toBe(true);
    expect(resolved?.other.constantTokens).toBe(0);

    const legacyScan: InstallScan = { ...scan, instances: [makeItem("legacy").instance] };
    expect(resolveInstalledTokenSummary(legacyScan, [makeItem("legacy")])).toBeNull();
  });

  it("filters and sorts installed items consistently", () => {
    const items = [
      makeItem("clean-heavy", {
        instance: {
          entryCount: 10,
          tokenEstimate: makeEstimate({ constantTokens: 800, conditionalTokens: 200 }),
        },
        publishedVersionId: "v1",
      }),
      makeItem("update-light", {
        instance: {
          entryCount: 3,
          tokenEstimate: makeEstimate({ constantTokens: 100, conditionalTokens: 1500 }),
        },
        publishedVersionId: "v2",
      }),
      makeItem("legacy-disabled", {
        instance: {
          source: "legacy",
          state: "localChanged",
          entryCount: 5,
          tokenEstimate: makeEstimate({ disabledCount: 5, disabledTokens: 900 }),
        },
        publishedVersionId: "v1",
      }),
    ];

    expect(countInstalledFilters(items)).toEqual({
      all: 3,
      updates: 1,
      "local-changed": 1,
      legacy: 1,
      disabled: 1,
    });
    expect(items.filter((item) => matchesInstalledFilter(item, "disabled")).map((i) => i.instance.projectId)).toEqual([
      "proj-legacy-disabled",
    ]);

    expect(sortInstalledItems(items, "default").map((i) => i.instance.projectId)).toEqual([
      "proj-update-light",
      "proj-legacy-disabled",
      "proj-clean-heavy",
    ]);
    expect(sortInstalledItems(items, "constant-desc").map((i) => i.instance.projectId)).toEqual([
      "proj-clean-heavy",
      "proj-update-light",
      "proj-legacy-disabled",
    ]);
    expect(sortInstalledItems(items, "total-desc").map((i) => i.instance.projectId)).toEqual([
      "proj-update-light",
      "proj-clean-heavy",
      "proj-legacy-disabled",
    ]);
    expect(sortInstalledItems(items, "entries-desc").map((i) => i.instance.projectId)).toEqual([
      "proj-clean-heavy",
      "proj-legacy-disabled",
      "proj-update-light",
    ]);
  });
});
