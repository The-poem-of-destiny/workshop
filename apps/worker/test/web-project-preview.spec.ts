import type { ProjectDetail, ProjectPreview, ProjectPreviewKind, ProjectVariablePreview } from "@workshop/contracts";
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

function makeProject(
  entries: ProjectDetail["entries"],
  variableSummary: ProjectDetail["variableSummary"] = NON_EMPTY_VARIABLE_SUMMARY,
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

    // Explicit click on the variables tab still reads normally
    const explicitVars = await reader.read("variables");
    expect(explicitVars.variables).toEqual({ versionId: "ver-1", variableUsage: null });
    expect(started).toEqual(["worldbook", "variables"]);
  });

  it("loads the active tab first and sequentially preloads remaining non-empty tabs one by one without scanning links", async () => {
    const project = makeProject({ worldbook: 3, regex: 2, start: 1 });
    const started: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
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
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);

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

    gates.regex.resolve({ versionId: "ver-1", kind: "regex", entries: [] });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start"]);

    gates.start.resolve({ versionId: "ver-1", kind: "start", entries: [] });
    await flushMicrotasks();
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    gates.variables.resolve({ versionId: "ver-1", variableUsage: null });
    await preloadPromise;

    expect(maxInFlight).toBe(1);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    // Subsequent reads of preloaded tabs hit cache with zero extra requests
    expect((await reader.read("regex")).data?.kind).toBe("regex");
    expect((await reader.read("start")).data?.kind).toBe("start");
    expect((await reader.read("variables")).variables?.versionId).toBe("ver-1");
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    // Links was never preloaded; reading it now reuses cached entries without re-fetching
    const linksResult = await reader.read("links");
    expect(linksResult.summary).toBeDefined();
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);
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
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    const active = await reader.read("worldbook");
    expect(active.error).toBeUndefined();

    // Background preload: regex fails, start and variables still succeed
    await reader.preloadRemaining("worldbook", () => true);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    // Active tab remains cached and healthy
    expect((await reader.read("worldbook")).error).toBeUndefined();

    // Switching to another cached tab does not re-spam background preload for failed regex
    await reader.preloadRemaining("start", () => true);
    expect(started).toEqual(["worldbook", "regex", "start", "variables"]);

    // Explicitly opening the failed regex tab retries cleanly and succeeds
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
      getSessionGeneration: () => 1,
      formatUserError: (reason) => (reason instanceof Error ? reason.message : String(reason)),
    };

    const reader = createPreviewReader(project, 1, deps);
    await reader.read("worldbook");
    await reader.preloadRemaining("worldbook", () => true);

    expect(started).toEqual(["worldbook", "regex"]);
    // Confirm explicit read surfaces version drift
    expect((await reader.read("regex")).error).toBe(VERSION_DRIFT_ERROR);
  });
});
