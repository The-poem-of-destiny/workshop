import type { ProjectVariablePreview } from "@workshop/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail, subscribeSessionChange } from "../../api";
import type { ProjectExternalLinksSummary } from "./project-external-links";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

export type PreviewTab = PreviewKind | "links" | "variables";
type Result = {
  variables?: ProjectVariablePreview;
  data?: PreviewData;
  summary?: ProjectExternalLinksSummary;
  error?: string;
};

// A single detail view shares in-flight and completed reads across tabs, including the link scan.
function createPreviewReader(project: ProjectDetail, generation: number) {
  const cache = new Map<PreviewTab, Promise<Result>>();
  const { id, publishedVersionId, entries, description, requirements, discordThreadUrl } = project;
  async function readEntries(kind: PreviewKind) {
    const { data, error } = await read(kind);
    if (error) throw new Error(error);
    return data?.entries;
  }
  async function load(tab: PreviewTab): Promise<Result> {
    if (generation !== getSessionGeneration()) return {};
    if (tab === "variables") {
      const variables = await api.projectVariablePreview(id);
      if (!publishedVersionId || variables.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { variables };
    }
    if (tab !== "links") {
      if (!entries[tab]) return { data: { kind: tab, versionId: publishedVersionId ?? "", entries: [] } };
      const data = await api.projectPreview(id, tab);
      if (!publishedVersionId || data.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { data };
    }
    const [{ buildProjectExternalLinksSummary }, content] = await Promise.all([
      import("./project-external-links"),
      Promise.all([readEntries("worldbook"), readEntries("regex"), readEntries("start")]).catch((reason: unknown) =>
        formatUserError(reason),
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
      .catch((reason): Result => ({ error: formatUserError(reason) }))
      .then((result) => {
        if (result.error) cache.delete(tab);
        return result;
      });
    cache.set(tab, pending);
    return pending;
  }
  return read;
}

export function useProjectPreview(project: ProjectDetail, tab: PreviewTab, open: boolean) {
  const generation = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  // The detail component is keyed by project and publication. A new session must discard its reads.
  const read = useMemo(() => createPreviewReader(project, generation), [project, generation]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    read: typeof read;
    tab: PreviewTab;
    attempt: number;
    value: Result;
  } | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void read(tab).then((value) => {
      if (active && generation === getSessionGeneration()) setResult({ read, tab, attempt, value });
    });
    return () => {
      active = false;
    };
  }, [open, tab, read, generation, attempt]);
  const visible =
    open && result?.read === read && result.tab === tab && result.attempt === attempt ? result.value : null;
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
