import type {
  AuthorTokenEstimateContract,
  InstallInstance,
  InstallScan,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { describe, expect, it } from "vitest";
import { mergeInstallationScan } from "../web/src/features/installed/hostConnectionStatus";
import {
  computeInstanceShare,
  countInstalledFilters,
  type InstalledItem,
  isInstanceAllDisabled,
  matchesInstalledFilter,
  resolveEffectiveTokenEstimate,
  resolveInstalledOverviewStats,
  resolveInstalledTokenSummary,
  sortInstalledItems,
} from "../web/src/features/installed/installedStats";
import { createInstallationStateLookup } from "../web/src/features/installed/projectInstallState";
import {
  readTokenEstimateCache,
  resolveInstanceTokenEstimates,
  writeCachedTokenEstimates,
} from "../web/src/features/installed/tokenEstimateCache";
import { isInstallScan } from "../web/src/lib/install-bridge";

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
    authorTokenEstimate?: AuthorTokenEstimateContract | null;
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
    ...(overrides.authorTokenEstimate !== undefined ? { authorTokenEstimate: overrides.authorTokenEstimate } : {}),
  };
}

describe("project installation state", () => {
  const project = { id: "proj-a", publishedVersionId: "v1" };
  const clean = makeItem("a").instance;
  const changed = makeItem("b", { instance: { projectId: project.id, state: "localChanged" } }).instance;
  const unknown = makeItem("c", { instance: { projectId: project.id, state: "baselineUnknown" } }).instance;
  const failures = [{ location: "other", reason: "unavailable" }];

  it("keeps unrelated installations separate and checks the latest publication on each lookup", () => {
    const lookup = createInstallationStateLookup({
      instances: [clean, makeItem("other", { instance: { version: "old" } }).instance],
      failures: [],
    });
    expect(lookup(project)).toBe("upToDate");
    expect(lookup({ ...project, publishedVersionId: "v2" })).toBe("updateAvailable");
    expect(lookup({ ...project, id: "missing" })).toBe("notInstalled");
    expect(createInstallationStateLookup(null)(project)).toBe("notInstalled");
  });

  it("prioritizes updates over local edits and incomplete scans across copies", () => {
    const instances = [unknown, changed, { ...clean, version: "old" }];
    expect(createInstallationStateLookup({ instances, failures })(project)).toBe("updateAvailable");
    expect(createInstallationStateLookup({ instances: [unknown, changed], failures })(project)).toBe("localChanged");
  });

  it("reports incomplete scans only for matched installations and needsRepair when ambiguous items match projectId", () => {
    expect(createInstallationStateLookup({ instances: [unknown], failures: [] })(project)).toBe("comparisonUnknown");
    expect(createInstallationStateLookup({ instances: [clean], failures })(project)).toBe("scanIncomplete");
    expect(createInstallationStateLookup({ instances: [], failures })(project)).toBe("notInstalled");
    expect(
      createInstallationStateLookup({
        instances: [clean],
        failures: [],
        ambiguous: [{ location: "命定之诗", reason: "重复副本", guidance: "重新安装", projectId: project.id }],
      })(project),
    ).toBe("needsRepair");
    expect(
      createInstallationStateLookup({
        instances: [],
        failures: [],
        ambiguous: [{ location: "命定之诗", reason: "残留", guidance: "重新安装", projectId: project.id }],
      })(project),
    ).toBe("needsRepair");
    expect(
      createInstallationStateLookup({
        instances: [clean],
        failures: [],
        ambiguous: [{ location: "命定之诗", reason: "其他作品", guidance: "重新安装", projectId: "other-project" }],
      })(project),
    ).toBe("upToDate");
  });
});

describe("installed token stats helpers", () => {
  it("detects all-disabled installations only when no regex or start pack remains active", () => {
    const disabled = makeItem("a", {
      instance: { tokenEstimate: makeEstimate({ disabledCount: 3, disabledTokens: 400 }) },
    });
    const disabledWithEnabledRegex = makeItem("a-regex", {
      instance: {
        regexCount: 1,
        enabledRegexCount: 1,
        tokenEstimate: makeEstimate({ disabledCount: 3, disabledTokens: 400 }),
      },
    });
    const disabledWithDisabledRegex = makeItem("a-regex-off", {
      instance: {
        regexCount: 1,
        enabledRegexCount: 0,
        tokenEstimate: makeEstimate({ disabledCount: 3, disabledTokens: 400 }),
      },
    });
    const disabledWithStartPack = makeItem("a-start", {
      instance: {
        startCount: 1,
        tokenEstimate: makeEstimate({ disabledCount: 3, disabledTokens: 400 }),
      },
    });
    const active = makeItem("b", {
      instance: { tokenEstimate: makeEstimate({ constantCount: 1, constantTokens: 120, disabledCount: 2 }) },
    });
    const noEstimate = makeItem("c");
    expect(isInstanceAllDisabled(disabled.instance)).toBe(true);
    expect(isInstanceAllDisabled(disabledWithEnabledRegex.instance)).toBe(false);
    expect(isInstanceAllDisabled(disabledWithDisabledRegex.instance)).toBe(true);
    expect(isInstanceAllDisabled(disabledWithStartPack.instance)).toBe(false);
    expect(isInstanceAllDisabled(active.instance)).toBe(false);
    expect(isInstanceAllDisabled(noEstimate.instance)).toBe(false);
  });

  it("counts regex-only copies as disabled only when all their switches are known to be off", () => {
    const regex = { entryCount: 0, regexCount: 2 };
    const off = makeItem("off", { instance: { ...regex, enabledRegexCount: 0 } });
    const items = [
      off,
      makeItem("active", { instance: { ...regex, enabledRegexCount: 1 } }),
      makeItem("unknown", { instance: regex }),
      makeItem("with-start", { instance: { ...regex, enabledRegexCount: 0, startCount: 1 } }),
      makeItem("unmeasured-book", { instance: { regexCount: 2, enabledRegexCount: 0 } }),
      makeItem("empty", { instance: { entryCount: 0, enabledRegexCount: 0 } }),
    ];
    expect(isInstanceAllDisabled(off.instance)).toBe(true);
    expect(items.filter((item) => matchesInstalledFilter(item, "disabled"))).toEqual([off]);
    expect(countInstalledFilters(items).disabled).toBe(1);
  });

  it("preserves scope base/other token totals when mergeInstallationScan applies a partial update", () => {
    const baseEstimate = makeEstimate({ constantTokens: 900, constantCount: 5 });
    const instA = makeItem("a", {
      instance: {
        location: { worldbook: "命定之诗", character: null },
        tokenEstimate: makeEstimate({ constantTokens: 100, constantCount: 1 }),
      },
    }).instance;
    const instB = makeItem("b", {
      instance: {
        location: { worldbook: "扩展书", character: null },
        tokenEstimate: makeEstimate({ constantTokens: 200, constantCount: 2 }),
      },
    }).instance;
    const previous: InstallScan = {
      instances: [instA, instB],
      scope: {
        worldbooks: ["命定之诗", "扩展书"],
        character: "命定之诗.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      tokenSummary: {
        total: makeEstimate({ constantTokens: 1200, constantCount: 8 }),
        installed: makeEstimate({ constantTokens: 300, constantCount: 3 }),
        other: baseEstimate,
      },
    };
    // Simulate uninstalling instA from "命定之诗" with a subset scan of ["命定之诗"].
    const next: InstallScan = {
      instances: [],
      scope: {
        worldbooks: ["命定之诗"],
        character: "命定之诗.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      tokenSummary: {
        total: makeEstimate({ constantTokens: 600, constantCount: 3 }),
        installed: makeEstimate(),
        other: makeEstimate({ constantTokens: 600, constantCount: 3 }),
      },
    };
    const merged = mergeInstallationScan(previous, next);
    expect(merged.tokenSummary?.other.constantTokens).toBe(900);
    expect(merged.tokenSummary?.installed.constantTokens).toBe(200);
    expect(merged.tokenSummary?.total.constantTokens).toBe(1100);
  });

  it("computes instance share against active tokens with fallback to total tokens", () => {
    const a = makeItem("a", {
      instance: { tokenEstimate: makeEstimate({ constantTokens: 300, conditionalTokens: 100 }) },
    });
    expect(
      computeInstanceShare(resolveEffectiveTokenEstimate(a), {
        installedNormal: { min: 1000, max: 1000 },
        installedPeak: { min: 1000, max: 1000 },
      }),
    ).toEqual({ percent: 40, basis: "active" });

    const allOff = makeItem("off", {
      instance: { tokenEstimate: makeEstimate({ disabledTokens: 250, disabledCount: 1 }) },
    });
    expect(
      computeInstanceShare(resolveEffectiveTokenEstimate(allOff), {
        installedNormal: { min: 0, max: 0 },
        installedPeak: { min: 500, max: 500 },
      }),
    ).toEqual({ percent: 50, basis: "total" });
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
      "proj-update-light",
      "proj-clean-heavy",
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

  it("refreshes author and AI estimates independently and keeps cached entries tied to exact versions", () => {
    const store = new Map<string, string>();
    let setCalls = 0;
    const storage: Pick<Storage, "getItem" | "setItem"> = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        setCalls += 1;
        store.set(key, value);
      },
    };
    const v1Estimate: AuthorTokenEstimateContract = {
      schemaVersion: 1,
      constant: { min: 600, max: 900 },
      peak: { min: 1200, max: 1800 },
    };
    const v2Estimate: AuthorTokenEstimateContract = {
      schemaVersion: 1,
      constant: { min: 2400, max: 3000 },
      peak: { min: 4000, max: 5000 },
    };

    const { instance, project } = makeItem("a", {
      publishedVersionId: "v1",
      instance: { authorTokenEstimate: v1Estimate },
    });
    const resolve = (remote: Parameters<typeof resolveInstanceTokenEstimates>[1], copy = instance) =>
      resolveInstanceTokenEstimates(copy, remote, readTokenEstimateCache(storage));
    writeCachedTokenEstimates([instance], storage);
    writeCachedTokenEstimates([instance], storage);
    expect(setCalls).toBe(1);
    const estimates = {
      authorTokenEstimate: { ...v2Estimate, entries: { "uid:5": { constant: { min: 0, max: 0 } } } },
      aiTokenEstimate: { ...v1Estimate, entries: { "uid:3": { peak: { min: 120, max: 240 } } } },
    };
    const newer = { ...project!, ...estimates, publishedVersionId: "v2" };
    const uncached = { ...instance, version: "old", authorTokenEstimate: null };
    expect(resolve(newer, uncached)).toEqual({ authorTokenEstimate: null, aiTokenEstimate: null });
    expect(resolve(newer, { ...uncached, version: "v1" })).toEqual({
      authorTokenEstimate: v1Estimate,
      aiTokenEstimate: null,
    });
    expect(resolve(newer, { ...uncached, version: "1.0.0" })).toEqual({
      authorTokenEstimate: v2Estimate,
      aiTokenEstimate: null,
    });

    const refreshed = resolve({ ...project!, ...estimates });
    expect(refreshed).toEqual(estimates);
    writeCachedTokenEstimates([{ ...instance, ...refreshed }], storage);
    expect(resolve(null)).toEqual(estimates);
    expect(resolve({ ...newer, versionLabel: "1" })).toEqual(estimates);
    expect(
      resolve({ ...project!, tokenEntriesOmitted: true, authorTokenEstimate: v2Estimate, aiTokenEstimate: v1Estimate }),
    ).toEqual(estimates);
    expect(resolve({ ...project!, authorTokenEstimate: null })).toEqual({
      authorTokenEstimate: null,
      aiTokenEstimate: estimates.aiTokenEstimate,
    });
  });

  it("recalculates edited installs from matching entries and counts only enabled worldbook rows", () => {
    const row = {
      entryKey: "a",
      contentHash: "abc12345",
      enabled: true,
      staticTokens: 5,
      isPureDynamic: false,
      contentMatches: true,
    };
    const item = makeItem("edited", {
      instance: {
        state: "localChanged",
        regexCount: 1,
        aiTokenEstimate: {
          schemaVersion: 1,
          constant: { min: 700, max: 800 },
          entries: { a: { constant: { min: 40, max: 50 } }, b: { constant: { min: 60, max: 80 } } },
        },
        tokenEstimate: makeEstimate({ conditionalCount: 1, conditionalTokens: 5, disabledTokens: 5, disabledCount: 1 }),
        tokenEntries: [
          { ...row, enabled: false },
          { ...row, entryKey: "b", contentMatches: false },
        ],
      },
      authorTokenEstimate: {
        schemaVersion: 1,
        constant: { min: 600, max: 900 },
        entries: { a: { constant: { min: 300, max: 350 } }, b: { constant: { min: 300, max: 550 } } },
      },
    });
    expect(resolveEffectiveTokenEstimate(item)).toMatchObject({
      normal: { min: 5, max: 5 },
      peak: { min: 305, max: 355 },
      source: "author",
    });
    expect(resolveEffectiveTokenEstimate({ ...item, authorTokenEstimate: null })).toMatchObject({
      normal: { min: 5, max: 5 },
      peak: { min: 45, max: 55 },
      source: "ai",
    });
    delete item.instance.tokenEntries;
    expect(resolveEffectiveTokenEstimate(item)).toMatchObject({ source: "system", normal: { min: 5, max: 5 } });
    item.instance.worldbookUnchanged = true;
    expect(resolveEffectiveTokenEstimate(item)?.normal).toEqual({ min: 600, max: 900 });
    item.instance.state = "clean";
    item.instance.tokenEstimate = makeEstimate({ disabledCount: 2, disabledTokens: 10 });
    expect(resolveEffectiveTokenEstimate(item)?.normal).toEqual({ min: 0, max: 0 });
  });

  it("resolves partial annotations by field and does not give dynamic content a zero share", () => {
    const item = makeItem("partial", {
      instance: { entryCount: 1, tokenEstimate: makeEstimate({ conditionalTokens: 300, conditionalCount: 1 }) },
      authorTokenEstimate: { schemaVersion: 1, peak: { min: 900, max: 900 } },
    });
    const totals = { installedNormal: { min: 600, max: 600 }, installedPeak: { min: 900, max: 900 } };
    expect(computeInstanceShare(resolveEffectiveTokenEstimate(item), totals)).toEqual({ basis: "active", percent: 50 });
    item.instance.tokenEstimate = makeEstimate({ conditionalCount: 1, hasEjs: true, ejsEntryCount: 1 });
    expect(computeInstanceShare(resolveEffectiveTokenEstimate(item), totals)).toBeNull();
    delete item.instance.tokenEstimate;
    expect(resolveEffectiveTokenEstimate(item)?.normal).toBeUndefined();

    const row = {
      entryKey: "a",
      enabled: true,
      staticTokens: 0,
      isPureDynamic: true,
      contentMatches: true,
      contentHash: "abc",
    };
    item.instance.tokenEntries = [row];
    const entries = { a: { peak: { min: 900, max: 900 } } };
    item.authorTokenEstimate = { schemaVersion: 1, constant: { min: 0, max: 0 }, entries };
    expect(resolveEffectiveTokenEstimate(item)?.normalDynamic).toBe(true);
    const fromRows: InstalledItem = { ...item, authorTokenEstimate: { schemaVersion: 1, entries } };
    const mixed = resolveEffectiveTokenEstimate({
      ...fromRows,
      aiTokenEstimate: { schemaVersion: 1, constant: { min: 700, max: 800 }, peak: { min: 950, max: 1000 } },
    });
    expect(mixed).toMatchObject({
      normal: { min: 700, max: 800 },
      peak: { min: 900, max: 900 },
      normalDynamic: false,
      peakDynamic: false,
    });
    expect(
      resolveEffectiveTokenEstimate({
        ...fromRows,
        authorTokenEstimate: { schemaVersion: 1, entries: { a: { constant: { min: 100, max: 100 } } } },
        aiTokenEstimate: { schemaVersion: 1, peak: { min: 900, max: 900 } },
      }),
    ).toMatchObject({
      normal: { min: 100, max: 100 },
      peak: { min: 900, max: 900 },
    });

    item.instance.entryCount = 2;
    item.instance.tokenEntries.push({ ...row, entryKey: "b", staticTokens: 5, isPureDynamic: false });
    item.authorTokenEstimate = {
      schemaVersion: 1,
      constant: { min: 300, max: 300 },
      peak: { min: 900, max: 900 },
      entries: { b: { constant: { min: 80, max: 80 } } },
    };
    const complete = resolveEffectiveTokenEstimate(item);
    expect(complete).toMatchObject({ normalDynamic: false, peakDynamic: false });
    expect(computeInstanceShare(complete, totals)).toEqual({ basis: "active", percent: 50 });
  });

  it("uses each field's best matching source in effective stats, overview totals, and sorting", () => {
    const authorItem = makeItem("author", {
      instance: {
        tokenEstimate: makeEstimate({
          constantTokens: 120,
          conditionalTokens: 80,
          constantCount: 1,
          conditionalCount: 1,
        }),
      },
      authorTokenEstimate: {
        schemaVersion: 1,
        constant: { min: 1000, max: 1400 },
        peak: { min: 2000, max: 2600 },
      },
    });
    const systemItem = makeItem("system", {
      instance: {
        tokenEstimate: makeEstimate({
          constantTokens: 500,
          conditionalTokens: 300,
          constantCount: 2,
          conditionalCount: 1,
        }),
      },
    });
    const aiItem = makeItem("ai", {
      instance: {
        aiTokenEstimate: { schemaVersion: 1, constant: { min: 850, max: 950 }, peak: { min: 1800, max: 1900 } },
      },
    });
    const disabledAuthorItem = makeItem("disabled-author", {
      instance: {
        tokenEstimate: makeEstimate({ disabledTokens: 400, disabledCount: 2 }),
      },
      authorTokenEstimate: {
        schemaVersion: 1,
        constant: { min: 900, max: 900 },
        peak: { min: 1500, max: 1500 },
      },
    });

    const effectiveAuthor = resolveEffectiveTokenEstimate(authorItem);
    expect(effectiveAuthor?.source).toBe("author");
    expect(effectiveAuthor?.normal).toEqual({ min: 1000, max: 1400 });
    expect(effectiveAuthor?.peak).toEqual({ min: 2000, max: 2600 });

    const effectiveSystem = resolveEffectiveTokenEstimate(systemItem);
    expect(effectiveSystem?.source).toBe("system");
    expect(effectiveSystem?.normal).toEqual({ min: 800, max: 800 });
    const startOnly = makeItem("start", {
      instance: { entryCount: 0, startCount: 1, aiTokenEstimate: aiItem.instance.aiTokenEstimate },
    });
    expect(resolveEffectiveTokenEstimate(startOnly)).toBeNull();

    const scan: InstallScan = {
      instances: [authorItem.instance, systemItem.instance, disabledAuthorItem.instance, aiItem.instance],
      scope: {
        worldbooks: ["命定之诗"],
        character: null,
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: [],
      tokenSummary: {
        total: makeEstimate({
          constantTokens: 920,
          conditionalTokens: 480,
          disabledTokens: 400,
          constantCount: 4,
          conditionalCount: 3,
          disabledCount: 2,
        }),
        installed: makeEstimate({
          constantTokens: 620,
          conditionalTokens: 380,
          disabledTokens: 400,
          constantCount: 3,
          conditionalCount: 2,
          disabledCount: 2,
        }),
        other: makeEstimate({ constantTokens: 300, conditionalTokens: 100, constantCount: 1, conditionalCount: 1 }),
      },
    };
    const items = [systemItem, authorItem, disabledAuthorItem, aiItem];
    const overview = resolveInstalledOverviewStats(scan, items);
    expect(overview?.authorCount).toBe(2);
    expect(overview?.aiCount).toBe(1);
    expect(overview?.systemCount).toBe(1);
    // Disabled author item contributes 0 to active normal total, while still counting toward peak.
    expect(overview?.installedNormal).toEqual({ min: 2650, max: 3150 });
    expect(overview?.totalNormal).toEqual({ min: 3050, max: 3550 });
    expect(overview?.installedPeak).toEqual({ min: 6100, max: 6800 });
    expect(overview?.totalPeak).toEqual({ min: 6500, max: 7200 });

    expect(sortInstalledItems(items, "constant-desc").map((i) => i.instance.projectId)).toEqual([
      "proj-author",
      "proj-ai",
      "proj-system",
      "proj-disabled-author",
    ]);
    expect(sortInstalledItems(items, "total-desc").map((i) => i.instance.projectId)).toEqual([
      "proj-author",
      "proj-ai",
      "proj-disabled-author",
      "proj-system",
    ]);
  });

  it("validates all ambiguous repair kinds and optional warning fields in InstallScan", () => {
    const repairKinds = [
      "rebuild-index",
      "remove-book-entry",
      "remove-book-group",
      "remove-regex",
      "recover-record",
      "clear-pending",
      "prune-records",
      "remove-start-pack",
      "reset-start-container",
    ] as const;
    const scan: InstallScan = {
      instances: [],
      scope: {
        worldbooks: ["A"],
        character: "card.png",
        regex: "current-character-only",
        otherCharacters: "not-scanned",
      },
      failures: [],
      ambiguous: repairKinds.map((kind, idx) => ({
        location: `A / ${idx}`,
        reason: "测试原因",
        guidance: "测试指引",
        targetName: `测试项 ${idx}`,
        repair: {
          id: `${kind}:${idx}`,
          kind,
          label: "清理",
          summary: `执行 ${kind}`,
          warning: "需要备份提醒",
        },
      })),
    };
    expect(isInstallScan(scan)).toBe(true);
    const first = scan.ambiguous[0]!;
    expect(
      isInstallScan({
        ...scan,
        ambiguous: [{ ...first, repair: { ...first.repair!, kind: "unknown-kind" } }],
      }),
    ).toBe(false);
  });
});
