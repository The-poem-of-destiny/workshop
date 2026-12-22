import type { ExternalLinksSummary, ProjectExternalLinksPreview, ProjectVariablePreview } from "@workshop/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail, subscribeSessionChange } from "../../api";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

export type PreviewTab = PreviewKind | "links" | "variables";

type Result = {
  variables?: ProjectVariablePreview;
  data?: PreviewData;
  summary?: ExternalLinksSummary;
  error?: string;
};

export interface PreviewLoaderDeps {
  projectPreview: (projectId: string, kind: PreviewKind) => Promise<PreviewData>;
  projectVariablePreview: (projectId: string) => Promise<ProjectVariablePreview>;
  projectExternalLinksPreview: (projectId: string) => Promise<ProjectExternalLinksPreview>;
  getSessionGeneration: () => number;
  formatUserError: (reason: unknown) => string;
}

const DEFAULT_PREVIEW_DEPS: PreviewLoaderDeps = {
  projectPreview: (projectId, kind) => api.projectPreview(projectId, kind),
  projectVariablePreview: (projectId) => api.projectVariablePreview(projectId),
  projectExternalLinksPreview: (projectId) => api.projectExternalLinksPreview(projectId),
  getSessionGeneration,
  formatUserError,
};

const PRELOAD_TABS: readonly PreviewTab[] = ["worldbook", "regex", "start", "links", "variables"];

export function previewPreloadOrder(
  entries: ProjectDetail["entries"],
  activeTab: PreviewTab,
  variableSummary?: ProjectDetail["variableSummary"],
  externalLinksSummary?: ProjectDetail["externalLinksSummary"],
): PreviewTab[] {
  return PRELOAD_TABS.filter((tab) => {
    if (tab === activeTab) return false;
    if (tab === "variables") return variableSummary !== null && variableSummary?.total !== 0;
    if (tab === "links") return externalLinksSummary != null && externalLinksSummary.totalLinks > 0;
    return entries[tab] > 0;
  });
}

// A single detail view shares in-flight and completed reads across tabs.
export function createPreviewReader(
  project: ProjectDetail,
  generation: number,
  deps: PreviewLoaderDeps = DEFAULT_PREVIEW_DEPS,
) {
  const cache = new Map<PreviewTab, Promise<Result>>();
  const preloadFailed = new Set<PreviewTab>();
  const {
    id,
    publishedVersionId,
    entries,
    description,
    requirements,
    discordThreadUrl,
    variableSummary,
    externalLinksSummary,
  } = project;
  async function readEntries(kind: PreviewKind) {
    const { data, error } = await read(kind);
    if (error) throw new Error(error);
    return data?.entries;
  }
  async function load(tab: PreviewTab): Promise<Result> {
    if (generation !== deps.getSessionGeneration()) return {};
    if (tab === "variables") {
      const variables = await deps.projectVariablePreview(id);
      if (!publishedVersionId || variables.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { variables };
    }
    if (tab !== "links") {
      if (!entries[tab]) return { data: { kind: tab, versionId: publishedVersionId ?? "", entries: [] } };
      const data = await deps.projectPreview(id, tab);
      if (!publishedVersionId || data.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { data };
    }
    const precomputed = await deps.projectExternalLinksPreview(id);
    if (!publishedVersionId || precomputed.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
    if (precomputed.summary !== null) {
      return { summary: precomputed.summary };
    }
    // Legacy fallback for historical versions without a precomputed D1 summary.
    const [{ buildProjectExternalLinksSummary }, content] = await Promise.all([
      import("./project-external-links"),
      Promise.all([readEntries("worldbook"), readEntries("regex"), readEntries("start")]).catch((reason: unknown) =>
        deps.formatUserError(reason),
      ),
    ]);
    const error = typeof content === "string" ? content : undefined;
    const [worldbookEntries, regexEntries, startEntries] = Array.isArray(content) ? content : [];
    const summary = buildProjectExternalLinksSummary({
      description,
      requirements,
      discordThreadUrl,
      worldbookEntries,
      regexEntries,
      startEntries,
    });
    return { summary, error };
  }
  function read(tab: PreviewTab): Promise<Result> {
    const cached = cache.get(tab);
    if (cached) return cached;
    const pending = load(tab)
      .catch((reason): Result => ({ error: deps.formatUserError(reason) }))
      .then((result) => {
        if (result.error) {
          cache.delete(tab);
        } else {
          preloadFailed.delete(tab);
        }
        return result;
      });
    cache.set(tab, pending);
    return pending;
  }
  async function preloadRemaining(activeTab: PreviewTab, shouldContinue: () => boolean): Promise<void> {
    for (const nextTab of previewPreloadOrder(entries, activeTab, variableSummary, externalLinksSummary)) {
      if (!shouldContinue() || generation !== deps.getSessionGeneration()) return;
      if (cache.has(nextTab) || preloadFailed.has(nextTab)) continue;
      const result = await read(nextTab);
      if (result.error) {
        preloadFailed.add(nextTab);
        if (result.error === VERSION_DRIFT_ERROR) return;
      }
    }
  }
  return { read, preloadRemaining };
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
  useEffect(() => {
    if (!open) return;
    let active = true;
    const shouldContinue = () => active && generation === getSessionGeneration();
    void (async () => {
      const value = await reader.read(tab);
      if (!shouldContinue()) return;
      setResult({ reader, tab, attempt, value });
      if (value.error) return;
      await reader.preloadRemaining(tab, shouldContinue);
    })();
    return () => {
      active = false;
    };
  }, [open, tab, reader, generation, attempt]);
  const visible =
    open && result?.reader === reader && result.tab === tab && result.attempt === attempt ? result.value : null;
  return {
    previewData: visible?.data,
    previewError: visible?.error,
    variables: visible?.variables,
    summary: visible?.summary,
    previewLoading: open && !visible,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}
