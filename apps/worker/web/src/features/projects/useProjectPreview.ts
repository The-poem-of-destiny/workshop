import type { ProjectVariablePreview } from "@workshop/contracts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail, subscribeSessionChange } from "../../api";
import { interruptedTurnstile } from "../../lib/turnstile";
import {
  type BuildExternalLinksAsyncOptions,
  buildProjectExternalLinksSummaryAsync,
  type ProjectExternalLinksInput,
  type ProjectExternalLinksSummary,
} from "./project-external-links";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

export type PreviewTab = PreviewKind | "links" | "variables";
type PreloadablePreviewTab = Exclude<PreviewTab, "links">;

type Result = {
  variables?: ProjectVariablePreview;
  data?: PreviewData;
  summary?: ProjectExternalLinksSummary;
  error?: string;
  verificationInterrupted?: boolean;
};

type LinksSnapshot = {
  summary: ProjectExternalLinksSummary | null;
  scanning: boolean;
};

export interface PreviewLoaderDeps {
  projectPreview: (projectId: string, kind: PreviewKind, signal?: AbortSignal) => Promise<PreviewData>;
  projectVariablePreview: (projectId: string, signal?: AbortSignal) => Promise<ProjectVariablePreview>;
  getSessionGeneration: () => number;
  formatUserError: (reason: unknown) => string;
  scanExternalLinks?: (
    input: ProjectExternalLinksInput,
    options?: BuildExternalLinksAsyncOptions,
  ) => Promise<ProjectExternalLinksSummary>;
}

const DEFAULT_PREVIEW_DEPS: PreviewLoaderDeps = {
  projectPreview: (projectId, kind, signal) => api.projectPreview(projectId, kind, signal),
  projectVariablePreview: (projectId, signal) => api.projectVariablePreview(projectId, signal),
  getSessionGeneration,
  formatUserError,
  scanExternalLinks: buildProjectExternalLinksSummaryAsync,
};

const CONTENT_KINDS: readonly PreviewKind[] = ["worldbook", "regex", "start"];
const PRELOAD_TABS: readonly PreloadablePreviewTab[] = ["worldbook", "regex", "start", "variables"];

function isAbortError(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "AbortError";
}

export function previewPreloadOrder(
  entries: ProjectDetail["entries"],
  activeTab: PreviewTab,
  variableSummary?: ProjectDetail["variableSummary"],
): PreloadablePreviewTab[] {
  return PRELOAD_TABS.filter((tab) => {
    if (tab === activeTab) return false;
    if (tab === "variables") return variableSummary !== null && variableSummary?.total !== 0;
    return entries[tab] > 0;
  });
}

// A single detail view shares in-flight and completed reads across tabs, including the async link scan.
export function createPreviewReader(
  project: ProjectDetail,
  generation: number,
  deps: PreviewLoaderDeps = DEFAULT_PREVIEW_DEPS,
) {
  const cache = new Map<PreloadablePreviewTab, { pending: Promise<Result>; signal?: AbortSignal }>();
  const completedContent = new Map<PreviewKind, PreviewData>();
  const preloadFailed = new Set<PreloadablePreviewTab>();
  const { id, publishedVersionId, entries, description, requirements, discordThreadUrl, variableSummary } = project;
  const scanExternalLinks = deps.scanExternalLinks ?? buildProjectExternalLinksSummaryAsync;

  let linksSummary: ProjectExternalLinksSummary | null = null;
  let linksInFlight: { run: Promise<ProjectExternalLinksSummary>; signal?: AbortSignal } | null = null;
  const linksListeners = new Set<(snapshot: LinksSnapshot) => void>();

  function getLinksSnapshot(): LinksSnapshot {
    return {
      summary: linksSummary,
      scanning: linksInFlight !== null && !linksInFlight.signal?.aborted,
    };
  }

  function notifyLinksListeners(): void {
    const snapshot = getLinksSnapshot();
    for (const listener of linksListeners) listener(snapshot);
  }

  function getReadyContentEntries(): {
    worldbookEntries: PreviewData["entries"];
    regexEntries: PreviewData["entries"];
    startEntries: PreviewData["entries"];
  } | null {
    const byKind: Partial<Record<PreviewKind, PreviewData["entries"]>> = {};
    for (const kind of CONTENT_KINDS) {
      if (!entries[kind]) {
        byKind[kind] = [];
        continue;
      }
      const loaded = completedContent.get(kind);
      if (!loaded) return null;
      byKind[kind] = loaded.entries;
    }
    return {
      worldbookEntries: byKind.worldbook ?? [],
      regexEntries: byKind.regex ?? [],
      startEntries: byKind.start ?? [],
    };
  }

  async function scanLinksIfReady(signal?: AbortSignal): Promise<ProjectExternalLinksSummary | null> {
    while (!linksSummary) {
      if (signal?.aborted || generation !== deps.getSessionGeneration()) return null;
      const content = getReadyContentEntries();
      if (!content) return null;

      if (!linksInFlight || linksInFlight.signal?.aborted) {
        const entry: { run: Promise<ProjectExternalLinksSummary>; signal?: AbortSignal } = {
          signal,
          run: scanExternalLinks(
            {
              description,
              requirements,
              discordThreadUrl,
              worldbookEntries: content.worldbookEntries,
              regexEntries: content.regexEntries,
              startEntries: content.startEntries,
            },
            { signal },
          ),
        };
        linksInFlight = entry;
        notifyLinksListeners();
        const clearInFlight = () => {
          if (linksInFlight === entry) {
            linksInFlight = null;
            notifyLinksListeners();
          }
        };
        void entry.run.then(clearInFlight, clearInFlight);
      }

      const current = linksInFlight;
      try {
        const summary = await current.run;
        if (signal?.aborted || generation !== deps.getSessionGeneration()) return null;
        if (!linksSummary) {
          linksSummary = summary;
          notifyLinksListeners();
        }
        return linksSummary;
      } catch (reason) {
        if (isAbortError(reason)) {
          if (signal?.aborted || generation !== deps.getSessionGeneration()) return null;
          if (linksInFlight === current) {
            linksInFlight = null;
            notifyLinksListeners();
          }
          continue;
        }
        throw reason;
      }
    }
    return linksSummary;
  }

  async function loadPreloadable(tab: PreloadablePreviewTab, signal?: AbortSignal): Promise<Result> {
    if (generation !== deps.getSessionGeneration()) return {};
    if (tab === "variables") {
      const variables = await deps.projectVariablePreview(id, signal);
      signal?.throwIfAborted();
      if (!publishedVersionId || variables.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { variables };
    }
    if (!entries[tab]) {
      const data: PreviewData = { kind: tab, versionId: publishedVersionId ?? "", entries: [] };
      completedContent.set(tab, data);
      return { data };
    }
    const data = await deps.projectPreview(id, tab, signal);
    signal?.throwIfAborted();
    if (!publishedVersionId || data.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
    completedContent.set(tab, data);
    return { data };
  }

  function readPreloadable(tab: PreloadablePreviewTab, signal?: AbortSignal): Promise<Result> {
    const cached = cache.get(tab);
    if (cached && !cached.signal?.aborted) return cached.pending;
    const pending = loadPreloadable(tab, signal)
      .catch(
        (reason): Result => ({
          error: deps.formatUserError(reason),
          verificationInterrupted: interruptedTurnstile(reason),
        }),
      )
      .then((result) => {
        if (cache.get(tab)?.pending !== pending) return result;
        if (result.error) {
          cache.delete(tab);
        } else {
          cache.set(tab, { pending });
          preloadFailed.delete(tab);
        }
        return result;
      });
    cache.set(tab, { pending, signal });
    return pending;
  }

  async function readLinks(signal?: AbortSignal): Promise<Result> {
    if (generation !== deps.getSessionGeneration() || signal?.aborted) return {};
    if (linksSummary) return { summary: linksSummary };

    const contentErrors: string[] = [];
    await Promise.all(
      CONTENT_KINDS.map(async (kind) => {
        const res = await readPreloadable(kind, signal);
        if (res.error) contentErrors.push(res.error);
      }),
    );
    if (signal?.aborted || generation !== deps.getSessionGeneration()) return {};

    if (contentErrors.length > 0) {
      const error = contentErrors.includes(VERSION_DRIFT_ERROR) ? VERSION_DRIFT_ERROR : contentErrors[0];
      try {
        const summary = await scanExternalLinks(
          {
            description,
            requirements,
            discordThreadUrl,
          },
          { signal },
        );
        if (signal?.aborted || generation !== deps.getSessionGeneration()) return {};
        return { summary, error };
      } catch (reason) {
        if (isAbortError(reason)) return {};
        return { error };
      }
    }

    try {
      const summary = await scanLinksIfReady(signal);
      if (!summary) return {};
      return { summary };
    } catch (reason) {
      return { error: deps.formatUserError(reason) };
    }
  }

  function read(tab: PreviewTab, signal?: AbortSignal): Promise<Result> {
    if (tab === "links") return readLinks(signal);
    return readPreloadable(tab, signal);
  }

  async function preloadRemaining(
    activeTab: PreviewTab,
    shouldContinue: () => boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    let backgroundLinksScan: Promise<ProjectExternalLinksSummary | null> | null = null;
    const maybeStartLinksScan = () => {
      if (backgroundLinksScan || linksSummary) return;
      if (!shouldContinue() || signal?.aborted || generation !== deps.getSessionGeneration()) return;
      if (!getReadyContentEntries()) return;
      backgroundLinksScan = scanLinksIfReady(signal).catch(() => null);
    };

    maybeStartLinksScan();

    for (const nextTab of previewPreloadOrder(entries, activeTab, variableSummary)) {
      if (!shouldContinue() || signal?.aborted || generation !== deps.getSessionGeneration()) return;
      const cached = cache.get(nextTab);
      if ((cached && !cached.signal?.aborted) || preloadFailed.has(nextTab)) continue;
      const result = await readPreloadable(nextTab, signal);
      if (!shouldContinue() || signal?.aborted) return;
      if (result.error) {
        preloadFailed.add(nextTab);
        if (result.verificationInterrupted || result.error === VERSION_DRIFT_ERROR) return;
      } else if (nextTab !== "variables") {
        maybeStartLinksScan();
      }
    }

    maybeStartLinksScan();
    if (backgroundLinksScan) {
      await backgroundLinksScan;
    }
  }

  function subscribeLinks(listener: (snapshot: LinksSnapshot) => void): () => void {
    linksListeners.add(listener);
    return () => {
      linksListeners.delete(listener);
    };
  }

  return {
    read,
    preloadRemaining,
    getLinksSnapshot,
    subscribeLinks,
  };
}

export function useProjectPreview(project: ProjectDetail, tab: PreviewTab, open: boolean) {
  const generation = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  // The detail component is keyed by project and publication. A new session must discard its reads.
  const reader = useMemo(() => createPreviewReader(project, generation), [project, generation]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    reader: typeof reader;
    tab: PreviewTab;
    attempt: number;
    value: Result;
  } | null>(null);
  const [linksState, setLinksState] = useState<{
    reader: typeof reader;
    summary: ProjectExternalLinksSummary | null;
    scanning: boolean;
  }>({ reader, summary: null, scanning: false });

  // Ties the async external-links scan abort lifecycle to modal open state + project/version/session identity.
  const sessionAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!open) {
      sessionAbortRef.current?.abort();
      sessionAbortRef.current = null;
      return;
    }
    const controller = new AbortController();
    sessionAbortRef.current = controller;
    const initial = reader.getLinksSnapshot();
    setLinksState({ reader, summary: initial.summary, scanning: initial.scanning });
    const unsubscribe = reader.subscribeLinks((snapshot) => {
      if (controller.signal.aborted) return;
      setLinksState({ reader, summary: snapshot.summary, scanning: snapshot.scanning });
    });
    return () => {
      unsubscribe();
      controller.abort();
      if (sessionAbortRef.current === controller) sessionAbortRef.current = null;
    };
  }, [open, reader]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const signal = sessionAbortRef.current?.signal;
    const shouldContinue = () => active && !signal?.aborted && generation === getSessionGeneration();
    void (async () => {
      const value = await reader.read(tab, signal);
      if (!shouldContinue()) return;
      setResult({ reader, tab, attempt, value });
      if (value.error) return;
      await reader.preloadRemaining(tab, shouldContinue, signal);
    })();
    return () => {
      active = false;
    };
  }, [open, tab, reader, generation, attempt]);

  const visible =
    open && result?.reader === reader && result.tab === tab && result.attempt === attempt ? result.value : null;
  const linksSummary = open && linksState.reader === reader ? linksState.summary : null;
  const linksScanning = open && linksState.reader === reader ? linksState.scanning : false;
  const resolvedSummary = tab === "links" ? (visible?.summary ?? linksSummary ?? undefined) : visible?.summary;

  return {
    previewData: visible?.data,
    previewError: visible?.error,
    variables: visible?.variables,
    summary: resolvedSummary,
    linksSummary,
    linksScanning,
    previewLoading: open && !visible && !(tab === "links" && linksSummary),
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}
