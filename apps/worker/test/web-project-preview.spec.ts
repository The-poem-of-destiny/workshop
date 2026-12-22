import type {
  ExternalLinksSummary,
  ProjectDetail,
  ProjectExternalLinksPreview,
  ProjectPreview,
  ProjectPreviewKind,
  ProjectVariablePreview,
} from "@workshop/contracts";
import { describe, expect, it } from "vitest";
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

const NON_EMPTY_LINKS_OVERVIEW: NonNullable<ProjectDetail["externalLinksSummary"]> = {
  totalLinks: 2,
  hostCount: 2,
  untrustedCount: 1,
  hasScriptLinks: false,
  highestRisk: "medium",
};

const EMPTY_LINKS_OVERVIEW: NonNullable<ProjectDetail["externalLinksSummary"]> = {
  totalLinks: 0,
  hostCount: 0,
  untrustedCount: 0,
  hasScriptLinks: false,
  highestRisk: "none",
};

const PRECOMPUTED_LINKS_SUMMARY: ExternalLinksSummary = {
  schemaVersion: 1,
  totalLinks: 2,
  hostCount: 2,
  untrustedCount: 1,
  hasScriptLinks: false,
  highestRisk: "medium",
  hostGroups: [
    {
      hostname: "example.com",
      trustedOnly: false,
      hasScriptLinks: false,
      links: [{ url: "https://example.com/guide", sources: ["description"], trusted: false }],
    },
    {
      hostname: "files.catbox.moe",
      trustedOnly: true,
      hasScriptLinks: false,
      links: [{ url: "https://files.catbox.moe/art.png", sources: ["worldbook"], trusted: true }],
    },
  ],
};

function makeProject(
  entries: ProjectDetail["entries"],
  variableSummary: ProjectDetail["variableSummary"] = NON_EMPTY_VARIABLE_SUMMARY,
  externalLinksSummary: ProjectDetail["externalLinksSummary"] = EMPTY_LINKS_OVERVIEW,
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
    externalLinksSummary,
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

describe("project preview sequential preloading", () => {
  it("computes sequential preload order skipping active tab, empty kinds, absent variables, and zero/null external links", () => {
    expect(
      previewPreloadOrder(
        { worldbook: 5, regex: 3, start: 2 },
        "worldbook",
        NON_EMPTY_VARIABLE_SUMMARY,
        NON_EMPTY_LINKS_OVERVIEW,
      ),
    ).toEqual(["regex", "start", "links", "variables"]);
    expect(
      previewPreloadOrder(
        { worldbook: 5, regex: 3, start: 2 },
        "worldbook",
        NON_EMPTY_VARIABLE_SUMMARY,
        EMPTY_LINKS_OVERVIEW,
      ),
    ).toEqual(["regex", "start", "variables"]);
    expect(previewPreloadOrder({ worldbook: 5, regex: 3, start: 2 }, "worldbook", null, null)).toEqual([
      "regex",
      "start",
    ]);
    expect(
      previewPreloadOrder(
        { worldbook: 5, regex: 3, start: 2 },
        "worldbook",
        { total: 0, writeCount: 0, readCount: 0, highestRisk: "none" },
        undefined,
      ),
    ).toEqual(["regex", "start"]);
    // Undefined variableSummary (legacy backend) preserves variables preloading, while undefined links skips preload
    expect(previewPreloadOrder({ worldbook: 0, regex: 3, start: 0 }, "regex", undefined, undefined)).toEqual([
      "variables",
    ]);
    expect(previewPreloadOrder({ worldbook: 0, regex: 3, start: 0 }, "regex", null, null)).toEqual([]);
    expect(
      previewPreloadOrder(
        { worldbook: 5, regex: 0, start: 2 },
        "variables",
        NON_EMPTY_VARIABLE_SUMMARY,
        NON_EMPTY_LINKS_OVERVIEW,
      ),
    ).toEqual(["worldbook", "start", "links"]);
    expect(
      previewPreloadOrder(
        { worldbook: 5, regex: 3, start: 2 },
        "links",
        NON_EMPTY_VARIABLE_SUMMARY,
        NON_EMPTY_LINKS_OVERVIEW,
      ),
    ).toEqual(["worldbook", "regex", "start", "variables"]);
  });

  it("reads precomputed external links directly from D1 without downloading worldbook/regex/start assets", async () => {
    const project = makeProject({ worldbook: 3, regex: 2, start: 1 }, null, NON_EMPTY_LINKS_OVERVIEW);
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
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        return { versionId: "ver-1", summary: PRECOMPUTED_LINKS_SUMMARY };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    const result = await reader.read("links");
    expect(result.error).toBeUndefined();
    expect(result.summary).toEqual(PRECOMPUTED_LINKS_SUMMARY);
    // Zero R2 entry downloads triggered!
    expect(started).toEqual(["external-links"]);
  });

  it("falls back to client-side scanning only when /preview/external-links returns summary: null (pre-0006 legacy row)", async () => {
    const project = makeProject({ worldbook: 1, regex: 0, start: 0 }, null, null);
    const started: string[] = [];

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        return {
          versionId: "ver-1",
          kind,
          entries: [
            {
              key: "uid:1",
              name: "Entry",
              content: '<img src="https://files.catbox.moe/legacy.png">',
            },
          ],
        };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        return { versionId: "ver-1", summary: null };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    const result = await reader.read("links");
    expect(result.error).toBeUndefined();
    expect(result.summary?.totalLinks).toBe(2);
    expect(result.summary?.highestRisk).toBe("medium");
    expect(started).toEqual(["external-links", "worldbook"]);
  });

  it("skips preloading variables and links when absent while still loading them on explicit tab selection", async () => {
    const project = makeProject({ worldbook: 3, regex: 0, start: 0 }, null, EMPTY_LINKS_OVERVIEW);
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
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        return {
          versionId: "ver-1",
          summary: {
            schemaVersion: 1,
            totalLinks: 0,
            hostCount: 0,
            untrustedCount: 0,
            hasScriptLinks: false,
            highestRisk: "none",
            hostGroups: [],
          },
        };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");
    await reader.preloadRemaining("worldbook", () => true);

    // Must not fire /preview/variables or /preview/external-links during background preload
    expect(started).toEqual(["worldbook"]);

    // Explicit click on variables and links still reads normally
    const explicitVars = await reader.read("variables");
    expect(explicitVars.variables).toEqual({ versionId: "ver-1", variableUsage: null });
    const explicitLinks = await reader.read("links");
    expect(explicitLinks.summary?.totalLinks).toBe(0);
    expect(started).toEqual(["worldbook", "variables", "external-links"]);
  });

  it("loads the active tab first and sequentially preloads remaining non-empty tabs including precomputed links", async () => {
    const project = makeProject(
      { worldbook: 3, regex: 2, start: 1 },
      NON_EMPTY_VARIABLE_SUMMARY,
      NON_EMPTY_LINKS_OVERVIEW,
    );
    const started: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const gates = {
      worldbook: deferred<ProjectPreview>(),
      regex: deferred<ProjectPreview>(),
      start: deferred<ProjectPreview>(),
      links: deferred<ProjectExternalLinksPreview>(),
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
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          return await gates.links.promise;
        } finally {
          inFlight -= 1;
        }
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);

    const activePromise = reader.read("worldbook");
    expect(started).toEqual(["worldbook"]);
    gates.worldbook.resolve({ versionId: "ver-1", kind: "worldbook", entries: [] });
    const activeResult = await activePromise;
    expect(activeResult.data?.kind).toBe("worldbook");

    const preloadPromise = reader.preloadRemaining("worldbook", () => true);
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex"]);

    gates.regex.resolve({ versionId: "ver-1", kind: "regex", entries: [] });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start"]);

    gates.start.resolve({ versionId: "ver-1", kind: "start", entries: [] });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start", "external-links"]);

    gates.links.resolve({ versionId: "ver-1", summary: PRECOMPUTED_LINKS_SUMMARY });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start", "external-links", "variables"]);

    gates.variables.resolve({ versionId: "ver-1", variableUsage: null });
    await preloadPromise;

    expect(maxInFlight).toBe(1);
    expect(started).toEqual(["worldbook", "regex", "start", "external-links", "variables"]);

    // Subsequent reads of preloaded tabs hit cache with zero extra requests
    expect((await reader.read("regex")).data?.kind).toBe("regex");
    expect((await reader.read("start")).data?.kind).toBe("start");
    expect((await reader.read("links")).summary).toEqual(PRECOMPUTED_LINKS_SUMMARY);
    expect((await reader.read("variables")).variables?.versionId).toBe("ver-1");
    expect(started).toEqual(["worldbook", "regex", "start", "external-links", "variables"]);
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
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        return { versionId: "ver-1", summary: PRECOMPUTED_LINKS_SUMMARY };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");

    const preloadPromise = reader.preloadRemaining("worldbook", () => open);
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex"]);

    open = false;
    regexGate.resolve({ versionId: "ver-1", kind: "regex", entries: [] });
    await preloadPromise;

    expect(started).toEqual(["worldbook", "regex"]);
  });

  it("isolates inactive preload errors from the active tab and retries cleanly when the user selects that tab", async () => {
    const project = makeProject({ worldbook: 2, regex: 2, start: 1 });
    let regexAttempts = 0;
    const started: string[] = [];

    const deps: PreviewLoaderDeps = {
      projectPreview: async (_id, kind) => {
        started.push(kind);
        if (kind === "regex") {
          regexAttempts += 1;
          if (regexAttempts === 1) throw new Error("temporary failure");
        }
        return { versionId: "ver-1", kind, entries: [] };
      },
      projectVariablePreview: async () => {
        started.push("variables");
        return { versionId: "ver-1", variableUsage: null };
      },
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        return { versionId: "ver-1", summary: PRECOMPUTED_LINKS_SUMMARY };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    const active = await reader.read("worldbook");
    expect(active.error).toBeUndefined();

    await reader.preloadRemaining("worldbook", () => true);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    expect((await reader.read("worldbook")).error).toBeUndefined();

    await reader.preloadRemaining("start", () => true);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    const retried = await reader.read("regex");
    expect(retried.error).toBeUndefined();
    expect(retried.data?.kind).toBe("regex");
    expect(regexAttempts).toBe(2);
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
      projectExternalLinksPreview: async () => {
        started.push("external-links");
        return { versionId: "ver-1", summary: PRECOMPUTED_LINKS_SUMMARY };
      },
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");
    await reader.preloadRemaining("worldbook", () => true);

    expect(started).toEqual(["worldbook", "regex"]);
    expect((await reader.read("regex")).error).toBe(VERSION_DRIFT_ERROR);
  });
});
