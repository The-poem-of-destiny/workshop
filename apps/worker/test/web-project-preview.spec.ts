import type { ProjectDetail, ProjectPreview, ProjectPreviewKind, ProjectVariablePreview } from "@workshop/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  buildProjectExternalLinksSummary,
  buildProjectExternalLinksSummaryAsync,
  type ProjectExternalLinksSummary,
} from "../web/src/features/projects/project-external-links";
import {
  createPreviewReader,
  type PreviewLoaderDeps,
  previewPreloadOrder,
} from "../web/src/features/projects/useProjectPreview";
import { VERSION_DRIFT_ERROR } from "../web/src/features/projects/worldbookPreview";

const NON_EMPTY_VARIABLE_SUMMARY: NonNullable<ProjectDetail["variableSummary"]> = {
  total: 2,
  writeCount: 1,
  readCount: 1,
  highestRisk: "none",
};

function makeProject(
  entries: ProjectDetail["entries"],
  variableSummary: ProjectDetail["variableSummary"] = NON_EMPTY_VARIABLE_SUMMARY,
  overrides: Partial<ProjectDetail> = {},
): ProjectDetail {
  return {
    id: "proj-1",
    title: "测试作品",
    summary: null,
    changelog: null,
    description: "包含说明 https://example.com/guide",
    author: { id: "u1", name: "作者", avatarUrl: null },
    projectType: "系统核心",
    includedTypes: [],
    tags: [],
    entries,
    schemaVersion: "4.3",
    discordThreadUrl: null,
    versionLabel: "1.0.0",
    counts: { downloads: 0, likes: 0, subscriptions: 0, recommendations: 0 },
    editorialRecommended: false,
    coverUrl: null,
    gallery: [],
    visibility: "public",
    publishedAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    publishedVersionId: "ver-1",
    collections: [],
    requirements: null,
    variableSummary,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("buildProjectExternalLinksSummaryAsync", () => {
  it("yields across multiple batches and produces merged results identical to single-pass scanning", async () => {
    const input = {
      description: "说明见 https://docs.example.org/guide",
      requirements: { notes: "更多 https://docs.example.org/guide 与 https://wiki.example.net/faq" },
      discordThreadUrl: "https://discord.com/channels/123456789012345678/987654321098765432",
      worldbookEntries: [
        { content: '<img src="https://files.catbox.moe/hero-1.png">' },
        { content: "重复链接 https://docs.example.org/guide" },
        { content: '<img src="https://files.catbox.moe/hero-2.png">' },
        { content: '<script src="https://cdn.script.test/boot.js"></script>' },
        { content: '<img src="https://wsrv.nl/?url=files.catbox.moe/thumb.webp">' },
      ],
      regexEntries: [
        { content: '<a href="https://alpha.example.org/page">link</a>' },
        { content: '<img src="https://files.catbox.moe/hero-1.png">' },
        { content: "<script>fetch('https://api.script.test/ping')</script>" },
      ],
      startEntries: [
        { content: "开局参考 https://beta.example.org/intro" },
        { content: '<img src="https://i.ibb.co/abc123/cover.png">' },
      ],
    };

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    try {
      const asyncSummary = await buildProjectExternalLinksSummaryAsync(input, {
        timeSliceMs: 0,
        batchSize: 2,
      });
      const syncSummary = buildProjectExternalLinksSummary(input);

      // 5 worldbook (3 chunks) + 3 regex (2 chunks) + 2 start (1 chunk) => yields across multiple turns.
      expect(setTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(asyncSummary).toEqual(syncSummary);
      expect(asyncSummary.totalLinks).toBe(11);
      expect(asyncSummary.hasScriptLinks).toBe(true);
      expect(asyncSummary.highestRisk).toBe("high");

      // Cross-batch merging keeps all sources for the same URL.
      const docsLink = asyncSummary.hostGroups
        .find((group) => group.hostname === "docs.example.org")
        ?.links.find((link) => link.url === "https://docs.example.org/guide");
      expect(docsLink?.sources).toEqual(["description", "requirements", "worldbook"]);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("honors AbortSignal immediately before and during time-sliced scanning", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      buildProjectExternalLinksSummaryAsync(
        { description: "https://example.com/a" },
        { signal: preAborted.signal, timeSliceMs: 0, batchSize: 1 },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });

    const midController = new AbortController();
    const entries = Array.from({ length: 12 }, (_, idx) => ({
      content: `https://chunk-${idx}.example.test/page`,
    }));

    const originalSetTimeout = globalThis.setTimeout;
    let yieldCount = 0;
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      yieldCount += 1;
      if (yieldCount === 2) {
        midController.abort();
      }
      return originalSetTimeout(fn, ms, ...args);
    }) as typeof globalThis.setTimeout);

    try {
      await expect(
        buildProjectExternalLinksSummaryAsync(
          { worldbookEntries: entries },
          { signal: midController.signal, timeSliceMs: 0, batchSize: 1 },
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
      // Stopped at chunk 2 instead of scanning all 12 chunks.
      expect(yieldCount).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("classifies high/medium/none risk accurately and sorts host groups and links risk-first", async () => {
    // High risk: script/network links sorted ahead of untrusted and trusted hosts
    const highSummary = await buildProjectExternalLinksSummaryAsync({
      description: "说明 https://b-untrusted.example.org/doc",
      discordThreadUrl: "https://discord.com/channels/123456789012345678/987654321098765432",
      worldbookEntries: [
        { content: '<img src="https://files.catbox.moe/safe.png">' },
        { content: "<script>window.open('https://z-script.example.test/open')</script>" },
        {
          content:
            '<a href="https://mixed.example.test/a-info">info</a><script src="https://mixed.example.test/z-loader.js"></script>',
        },
        { content: "未信任 https://a-untrusted.example.org/info" },
      ],
    });

    expect(highSummary.highestRisk).toBe("high");
    expect(highSummary.hasScriptLinks).toBe(true);
    expect(highSummary.hostCount).toBe(6);
    expect(highSummary.untrustedCount).toBe(5);
    expect(highSummary.hostGroups.map((group) => group.hostname)).toEqual([
      "mixed.example.test",
      "z-script.example.test",
      "a-untrusted.example.org",
      "b-untrusted.example.org",
      "discord.com",
      "files.catbox.moe",
    ]);
    // Within mixed.example.test, script link sorts before plain navigation link despite alphabetical order.
    const mixedGroup = highSummary.hostGroups[0];
    expect(mixedGroup?.hasScriptLinks).toBe(true);
    expect(mixedGroup?.links.map((link) => link.url)).toEqual([
      "https://mixed.example.test/z-loader.js",
      "https://mixed.example.test/a-info",
    ]);
    expect(mixedGroup?.links[0]?.hasScriptLinks).toBe(true);
    expect(mixedGroup?.links[1]?.hasScriptLinks).toBe(false);

    // Medium risk: untrusted prose link + trusted media, no script links
    const mediumSummary = await buildProjectExternalLinksSummaryAsync({
      description: "https://docs.example.org/readme",
      worldbookEntries: [{ content: '<img src="https://files.catbox.moe/safe.png">' }],
    });
    expect(mediumSummary.highestRisk).toBe("medium");
    expect(mediumSummary.hasScriptLinks).toBe(false);
    expect(mediumSummary.untrustedCount).toBe(1);
    expect(mediumSummary.hostGroups.map((group) => group.hostname)).toEqual(["docs.example.org", "files.catbox.moe"]);

    // None risk: only trusted media & validated Discord thread
    const safeSummary = await buildProjectExternalLinksSummaryAsync({
      discordThreadUrl: "https://discord.com/channels/123456789012345678/987654321098765432",
      worldbookEntries: [{ content: '<img src="https://files.catbox.moe/safe.png">' }],
    });
    expect(safeSummary.highestRisk).toBe("none");
    expect(safeSummary.hasScriptLinks).toBe(false);
    expect(safeSummary.untrustedCount).toBe(0);
    expect(safeSummary.hostGroups.every((group) => group.trustedOnly)).toBe(true);
  });

  it("treats server-validated discordThreadUrl as authoritative even when repeated in description or requirements", async () => {
    const threadUrl = "https://discord.com/channels/123456789012345678/987654321098765432";
    const summary = await buildProjectExternalLinksSummaryAsync({
      description: `讨论请前往 ${threadUrl}`,
      requirements: { notes: `更新记录也在 ${threadUrl}` },
      discordThreadUrl: threadUrl,
    });

    expect(summary.totalLinks).toBe(1);
    expect(summary.untrustedCount).toBe(0);
    expect(summary.highestRisk).toBe("none");
    expect(summary.hostGroups).toHaveLength(1);
    expect(summary.hostGroups[0]?.hostname).toBe("discord.com");
    expect(summary.hostGroups[0]?.trustedOnly).toBe(true);
    expect(summary.hostGroups[0]?.links[0]).toMatchObject({
      url: threadUrl,
      trusted: true,
      hasScriptLinks: false,
    });
    expect(summary.hostGroups[0]?.links[0]?.sources).toEqual(["description", "requirements", "discordThreadUrl"]);

    // Non-thread or non-Discord URLs passed as discordThreadUrl must NOT become trusted.
    const invalidSummary = await buildProjectExternalLinksSummaryAsync({
      description: "https://evil.example.test/channels/123456789012345678/987654321098765432",
      discordThreadUrl: "https://evil.example.test/channels/123456789012345678/987654321098765432",
    });
    expect(invalidSummary.untrustedCount).toBe(1);
    expect(invalidSummary.highestRisk).toBe("medium");
  });
});

describe("project preview sequential preloading and async external links scan", () => {
  it("computes sequential preload order skipping active tab, empty kinds, absent variables, and links", () => {
    expect(previewPreloadOrder({ worldbook: 5, regex: 3, start: 2 }, "worldbook", NON_EMPTY_VARIABLE_SUMMARY)).toEqual([
      "regex",
      "start",
      "variables",
    ]);
    expect(previewPreloadOrder({ worldbook: 5, regex: 3, start: 2 }, "worldbook", null)).toEqual(["regex", "start"]);
    expect(
      previewPreloadOrder({ worldbook: 5, regex: 3, start: 2 }, "worldbook", {
        total: 0,
        writeCount: 0,
        readCount: 0,
        highestRisk: "none",
      }),
    ).toEqual(["regex", "start"]);
    // Undefined variableSummary (legacy backend) preserves variables preloading
    expect(previewPreloadOrder({ worldbook: 0, regex: 3, start: 0 }, "regex", undefined)).toEqual(["variables"]);
    expect(previewPreloadOrder({ worldbook: 0, regex: 3, start: 0 }, "regex", null)).toEqual([]);
    expect(previewPreloadOrder({ worldbook: 5, regex: 0, start: 2 }, "variables", NON_EMPTY_VARIABLE_SUMMARY)).toEqual([
      "worldbook",
      "start",
    ]);
    expect(previewPreloadOrder({ worldbook: 5, regex: 3, start: 2 }, "links", NON_EMPTY_VARIABLE_SUMMARY)).toEqual([
      "worldbook",
      "regex",
      "start",
      "variables",
    ]);
  });

  it("skips preloading variables when variableSummary is null while still loading variables on explicit tab selection", async () => {
    const project = makeProject({ worldbook: 3, regex: 0, start: 0 }, null);
    const started: string[] = [];

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        return { versionId: "ver-1", kind, entries: [] };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");
    await reader.preloadRemaining("worldbook", () => true);

    // Must not fire /preview/variables when project has no declared variable usage
    expect(started).toEqual(["worldbook"]);
    // External links summary was automatically computed without clicking the links tab
    expect(reader.getLinksSnapshot().summary?.totalLinks).toBe(1);

    // Explicit click on the variables tab still reads normally
    const explicitVars = await reader.read("variables");
    expect(explicitVars.variables).toEqual({ versionId: "ver-1", variableUsage: null });
    expect(started).toEqual(["worldbook", "variables"]);
  });

  it("loads the active tab first, sequentially preloads remaining tabs, and automatically runs async external links scan", async () => {
    const project = makeProject({ worldbook: 3, regex: 2, start: 1 });
    const started: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let scanCalls = 0;
    const gates = {
      worldbook: deferred<ProjectPreview>(),
      regex: deferred<ProjectPreview>(),
      start: deferred<ProjectPreview>(),
      variables: deferred<ProjectVariablePreview>(),
    };

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind: ProjectPreviewKind) => {
        started.push(kind);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          return await gates[kind].promise;
        } finally {
          inFlight -= 1;
        }
      },
      projectVariablePreview: async () => {
        started.push("variables");
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          return await gates.variables.promise;
        } finally {
          inFlight -= 1;
        }
      },
      scanExternalLinks: async (input, options) => {
        scanCalls += 1;
        return buildProjectExternalLinksSummaryAsync(input, options);
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    const seenSummaries: Array<ProjectExternalLinksSummary | null> = [];
    const unsubscribe = reader.subscribeLinks((snapshot) => {
      seenSummaries.push(snapshot.summary);
    });

    // Active tab loads first
    const activePromise = reader.read("worldbook");
    expect(started).toEqual(["worldbook"]);
    gates.worldbook.resolve({ versionId: "ver-1", kind: "worldbook", entries: [] });
    const activeResult = await activePromise;
    expect(activeResult.data?.kind).toBe("worldbook");

    // Start sequential preload for remaining tabs
    const preloadPromise = reader.preloadRemaining("worldbook", () => true);
    await flushMicrotasks();
    // Only regex should have started so far (strictly sequential, not parallel)
    expect(started).toEqual(["worldbook", "regex"]);
    expect(scanCalls).toBe(0);

    gates.regex.resolve({ versionId: "ver-1", kind: "regex", entries: [] });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start"]);
    expect(scanCalls).toBe(0);

    gates.start.resolve({
      versionId: "ver-1",
      kind: "start",
      entries: [{ key: "s1", name: "开局", content: "<script>fetch('https://api.example.test/data')</script>" }],
    });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);
    // Async scan kicked off as soon as worldbook/regex/start finished
    expect(scanCalls).toBe(1);

    gates.variables.resolve({ versionId: "ver-1", variableUsage: null });
    await preloadPromise;
    unsubscribe();

    expect(maxInFlight).toBe(1);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);
    expect(reader.getLinksSnapshot().summary?.highestRisk).toBe("high");
    expect(reader.getLinksSnapshot().summary?.totalLinks).toBe(2);
    expect(seenSummaries.some((summary) => summary?.highestRisk === "high")).toBe(true);

    // Subsequent reads of preloaded tabs & links hit cache with zero extra requests or scans
    expect((await reader.read("regex")).data?.kind).toBe("regex");
    expect((await reader.read("start")).data?.kind).toBe("start");
    expect((await reader.read("variables")).variables?.versionId).toBe("ver-1");
    const linksResult = await reader.read("links");
    expect(linksResult.summary?.highestRisk).toBe("high");
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);
    expect(scanCalls).toBe(1);
  });

  it("automatically scans metadata links for 0-entry projects without needing to click the links tab", async () => {
    const project = makeProject({ worldbook: 0, regex: 0, start: 0 }, null, {
      description: "仅在简介中包含链接 https://docs.example.org/zero-entries",
      discordThreadUrl: "https://discord.com/channels/123456789012345678/987654321098765432",
    });
    const started: string[] = [];

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        return { versionId: "ver-1", kind, entries: [] };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");
    await reader.preloadRemaining("worldbook", () => true);

    expect(started).toEqual([]);
    const snapshot = reader.getLinksSnapshot();
    expect(snapshot.scanning).toBe(false);
    expect(snapshot.summary?.totalLinks).toBe(2);
    expect(snapshot.summary?.untrustedCount).toBe(1);
    expect(snapshot.summary?.highestRisk).toBe("medium");
  });

  it("deduplicates concurrent background scan and early clicks on the links tab", async () => {
    const project = makeProject({ worldbook: 1, regex: 0, start: 0 }, null);
    const scanGate = deferred<ProjectExternalLinksSummary>();
    let scanCalls = 0;

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => ({ versionId: "ver-1", kind, entries: [] }),
      projectVariablePreview: async () => ({ versionId: "ver-1", variableUsage: null }),
      scanExternalLinks: async () => {
        scanCalls += 1;
        return scanGate.promise;
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");

    const controller = new AbortController();
    const preloadPromise = reader.preloadRemaining("worldbook", () => true, controller.signal);
    const explicitLinksPromise = reader.read("links", controller.signal);

    await flushMicrotasks();
    expect(scanCalls).toBe(1);
    expect(reader.getLinksSnapshot().scanning).toBe(true);

    const summary = buildProjectExternalLinksSummary({ description: project.description });
    scanGate.resolve(summary);

    const [, linksResult] = await Promise.all([preloadPromise, explicitLinksPromise]);
    expect(scanCalls).toBe(1);
    expect(linksResult.summary).toEqual(summary);
    expect(reader.getLinksSnapshot()).toEqual({ summary, scanning: false });
  });

  it("cancels in-flight preload and async links scan cleanly when aborted and recovers on reopen", async () => {
    const project = makeProject({ worldbook: 1, regex: 0, start: 0 }, null);
    let scanCalls = 0;
    let firstAborted = false;

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => ({ versionId: "ver-1", kind, entries: [] }),
      projectVariablePreview: async () => ({ versionId: "ver-1", variableUsage: null }),
      scanExternalLinks: async (input, options) => {
        scanCalls += 1;
        if (scanCalls === 1) {
          return new Promise<ProjectExternalLinksSummary>((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              firstAborted = true;
              const err = new Error("aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        }
        return buildProjectExternalLinksSummaryAsync(input, options);
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");

    const firstController = new AbortController();
    const firstPreload = reader.preloadRemaining(
      "worldbook",
      () => !firstController.signal.aborted,
      firstController.signal,
    );
    await flushMicrotasks();
    expect(reader.getLinksSnapshot().scanning).toBe(true);

    // Close modal -> abort in-flight scan
    firstController.abort();
    await firstPreload;
    expect(firstAborted).toBe(true);
    expect(reader.getLinksSnapshot()).toEqual({ summary: null, scanning: false });

    // Reopen modal on the same reader -> starts fresh scan and completes cleanly
    const secondController = new AbortController();
    await reader.preloadRemaining("worldbook", () => !secondController.signal.aborted, secondController.signal);
    expect(scanCalls).toBe(2);
    expect(reader.getLinksSnapshot().summary?.totalLinks).toBe(1);
  });

  it("recovers cleanly on rapid close/reopen before an aborted scan settles for both read('links') and preloadRemaining", async () => {
    const project = makeProject({ worldbook: 1, regex: 0, start: 0 }, null);
    const expectedSummary = buildProjectExternalLinksSummary({ description: project.description });

    // Subcase A: rapid close/reopen while user opens the links tab before run1 settles
    {
      const run1Gate = deferred<ProjectExternalLinksSummary>();
      const run2Gate = deferred<ProjectExternalLinksSummary>();
      let scanCalls = 0;

      const deps: PreviewLoaderDeps = {
        projectPreview: async (_id, kind) => ({ versionId: "ver-1", kind, entries: [] }),
        projectVariablePreview: async () => ({ versionId: "ver-1", variableUsage: null }),
        scanExternalLinks: async () => {
          scanCalls += 1;
          return scanCalls === 1 ? run1Gate.promise : run2Gate.promise;
        },
        getSessionGeneration: () => 1,
        formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
      };

      const reader = createPreviewReader(project, 1, deps);
      await reader.read("worldbook");

      const c1 = new AbortController();
      const firstPreload = reader.preloadRemaining("worldbook", () => !c1.signal.aborted, c1.signal);
      await flushMicrotasks();
      expect(scanCalls).toBe(1);
      expect(reader.getLinksSnapshot().scanning).toBe(true);

      // Abort c1 WITHOUT settling run1 yet (simulating pending dynamic import / async turn)
      c1.abort();
      expect(reader.getLinksSnapshot().scanning).toBe(false);

      // Immediately reopen with live c2 and open links tab
      const c2 = new AbortController();
      const reopenLinksPromise = reader.read("links", c2.signal);
      await flushMicrotasks();
      expect(scanCalls).toBe(2);
      expect(reader.getLinksSnapshot().scanning).toBe(true);

      // Now settle doomed run1 with AbortError -> must NOT disturb live run2
      const abortErr = new Error("aborted");
      abortErr.name = "AbortError";
      run1Gate.reject(abortErr);
      await firstPreload;
      expect(reader.getLinksSnapshot().scanning).toBe(true);

      // Resolve live run2 -> returns full summary (never blank {}) and populates linksSummary
      run2Gate.resolve(expectedSummary);
      const result = await reopenLinksPromise;
      expect(result.error).toBeUndefined();
      expect(result.summary).toEqual(expectedSummary);
      expect(reader.getLinksSnapshot()).toEqual({ summary: expectedSummary, scanning: false });
    }

    // Subcase B: rapid close/reopen during preloadRemaining before run1 settles
    {
      const run1Gate = deferred<ProjectExternalLinksSummary>();
      const run2Gate = deferred<ProjectExternalLinksSummary>();
      let scanCalls = 0;

      const deps: PreviewLoaderDeps = {
        projectPreview: async (_id, kind) => ({ versionId: "ver-1", kind, entries: [] }),
        projectVariablePreview: async () => ({ versionId: "ver-1", variableUsage: null }),
        scanExternalLinks: async () => {
          scanCalls += 1;
          return scanCalls === 1 ? run1Gate.promise : run2Gate.promise;
        },
        getSessionGeneration: () => 1,
        formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
      };

      const reader = createPreviewReader(project, 1, deps);
      await reader.read("worldbook");

      const c1 = new AbortController();
      const firstPreload = reader.preloadRemaining("worldbook", () => !c1.signal.aborted, c1.signal);
      await flushMicrotasks();
      expect(scanCalls).toBe(1);

      c1.abort();

      // Immediately reopen and run preloadRemaining with live c2 before run1 settles
      const c2 = new AbortController();
      const secondPreload = reader.preloadRemaining("worldbook", () => !c2.signal.aborted, c2.signal);
      await flushMicrotasks();
      expect(scanCalls).toBe(2);

      const abortErr = new Error("aborted");
      abortErr.name = "AbortError";
      run1Gate.reject(abortErr);
      await firstPreload;

      run2Gate.resolve(expectedSummary);
      await secondPreload;
      expect(reader.getLinksSnapshot()).toEqual({ summary: expectedSummary, scanning: false });
    }

    // Subcase C: live caller c2 shares an in-flight scan whose originating signal c1 later aborts
    {
      const run1Gate = deferred<ProjectExternalLinksSummary>();
      const run2Gate = deferred<ProjectExternalLinksSummary>();
      let scanCalls = 0;

      const deps: PreviewLoaderDeps = {
        projectPreview: async (_id, kind) => ({ versionId: "ver-1", kind, entries: [] }),
        projectVariablePreview: async () => ({ versionId: "ver-1", variableUsage: null }),
        scanExternalLinks: async () => {
          scanCalls += 1;
          return scanCalls === 1 ? run1Gate.promise : run2Gate.promise;
        },
        getSessionGeneration: () => 1,
        formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
      };

      const reader = createPreviewReader(project, 1, deps);
      await reader.read("worldbook");

      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = reader.preloadRemaining("worldbook", () => !c1.signal.aborted, c1.signal);
      const p2 = reader.read("links", c2.signal);
      await flushMicrotasks();
      expect(scanCalls).toBe(1);

      // c1 aborts and run1 rejects while c2 is still live -> c2 automatically retries with a fresh scan
      c1.abort();
      const abortErr = new Error("aborted");
      abortErr.name = "AbortError";
      run1Gate.reject(abortErr);
      await p1;
      await flushMicrotasks();
      expect(scanCalls).toBe(2);

      run2Gate.resolve(expectedSummary);
      const res2 = await p2;
      expect(res2.summary).toEqual(expectedSummary);
      expect(reader.getLinksSnapshot()).toEqual({ summary: expectedSummary, scanning: false });
    }

    // Subcase D: run1 resolves right after c1 aborts while live c2 is awaiting it -> populates linksSummary
    {
      const run1Gate = deferred<ProjectExternalLinksSummary>();
      let scanCalls = 0;

      const deps: PreviewLoaderDeps = {
        projectPreview: async (_id, kind) => ({ versionId: "ver-1", kind, entries: [] }),
        projectVariablePreview: async () => ({ versionId: "ver-1", variableUsage: null }),
        scanExternalLinks: async () => {
          scanCalls += 1;
          return run1Gate.promise;
        },
        getSessionGeneration: () => 1,
        formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
      };

      const reader = createPreviewReader(project, 1, deps);
      await reader.read("worldbook");

      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = reader.preloadRemaining("worldbook", () => !c1.signal.aborted, c1.signal);
      const p2 = reader.read("links", c2.signal);
      await flushMicrotasks();
      expect(scanCalls).toBe(1);

      c1.abort();
      run1Gate.resolve(expectedSummary);
      await p1;
      const res2 = await p2;
      expect(scanCalls).toBe(1);
      expect(res2.summary).toEqual(expectedSummary);
      expect(reader.getLinksSnapshot()).toEqual({ summary: expectedSummary, scanning: false });
    }
  });

  it("stops sequential preloading immediately when cancelled (e.g., modal closed or session changed)", async () => {
    const project = makeProject({ worldbook: 2, regex: 2, start: 2 });
    const started: string[] = [];
    const regexGate = deferred<ProjectPreview>();
    let open = true;

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        if (kind === "regex") return regexGate.promise;
        return { versionId: "ver-1", kind, entries: [] };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");

    const preloadPromise = reader.preloadRemaining("worldbook", () => open);
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex"]);

    // Close modal while regex is in flight
    open = false;
    regexGate.resolve({ versionId: "ver-1", kind: "regex", entries: [] });
    await preloadPromise;

    // Must NOT start "start" or "variables" after close
    expect(started).toEqual(["worldbook", "regex"]);
    expect(reader.getLinksSnapshot().summary).toBeNull();
  });

  it("does not produce a false-zero background links summary when a content tab fails during preload, and retries cleanly on links tab", async () => {
    const project = makeProject({ worldbook: 2, regex: 2, start: 1 });
    let regexAttempts = 0;
    const started: string[] = [];

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        if (kind === "regex") {
          regexAttempts += 1;
          if (regexAttempts <= 2) throw new Error("temporary failure");
        }
        return {
          versionId: "ver-1",
          kind,
          entries: kind === "regex" ? [{ key: "r1", name: "正则", content: "https://regex.example.test/hook" }] : [],
        };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    const active = await reader.read("worldbook");
    expect(active.error).toBeUndefined();

    // Background preload: regex fails, start and variables still succeed
    await reader.preloadRemaining("worldbook", () => true);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);
    // Must NOT claim 0/partial links on the tab badge while regex failed
    expect(reader.getLinksSnapshot().summary).toBeNull();

    // Switching to another cached tab does not re-spam background preload for failed regex
    await reader.preloadRemaining("start", () => true);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    // Clicking links tab while regex still fails returns error + metadata-only fallback, without setting tab badge summary
    const failedLinks = await reader.read("links");
    expect(failedLinks.error).toBe("temporary failure");
    expect(failedLinks.summary?.totalLinks).toBe(1);
    expect(reader.getLinksSnapshot().summary).toBeNull();

    // Retrying links tab once regex recovers completes full scan and updates tab badge summary
    const recoveredLinks = await reader.read("links");
    expect(recoveredLinks.error).toBeUndefined();
    expect(recoveredLinks.summary?.totalLinks).toBe(2);
    expect(reader.getLinksSnapshot().summary?.totalLinks).toBe(2);
    expect(regexAttempts).toBe(3);
  });

  it("halts sequential preloading on version drift error", async () => {
    const project = makeProject({ worldbook: 2, regex: 2, start: 2 });
    const started: string[] = [];

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        return { versionId: kind === "regex" ? "ver-2" : "ver-1", kind, entries: [] };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");
    await reader.preloadRemaining("worldbook", () => true);

    expect(started).toEqual(["worldbook", "regex"]);
    expect(reader.getLinksSnapshot().summary).toBeNull();
    // Confirm explicit read surfaces version drift
    expect((await reader.read("regex")).error).toBe(VERSION_DRIFT_ERROR);
  });
});
