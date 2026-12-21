import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail, subscribeSessionChange } from "../../api";
import type { ProjectExternalLinksSummary } from "./projectExternalLinks";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

export type PreviewTab = PreviewKind | "links";
type Result = { data?: PreviewData; summary?: ProjectExternalLinksSummary; error?: string };

// A single detail view shares in-flight and completed reads across tabs, including the link scan.
function createPreviewReader(project: ProjectDetail, loggedIn: boolean, generation: number) {
  const cache = new Map<PreviewTab, Promise<Result>>();
  const { id, publishedVersionId, entries, description, requirements, discordThreadUrl } = project;
  async function load(tab: PreviewTab): Promise<Result> {
    if (tab !== "links") {
      if (!loggedIn || generation !== getSessionGeneration()) return {};
      if (!entries[tab]) return { data: { kind: tab, versionId: publishedVersionId ?? "", entries: [] } };
      const data = await api.projectPreview(id, tab);
      if (publishedVersionId && data.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { data };
    }
    const [{ buildProjectExternalLinksSummary }, content] = await Promise.all([
      import("./projectExternalLinks"),
      Promise.all([read("worldbook"), read("regex"), read("start")]),
    ]);
    const [book, regex, start] = content.map((result) => result.data);
    const versions = new Set(content.map((result) => result.data?.versionId).filter(Boolean));
    const error = versions.size > 1 ? VERSION_DRIFT_ERROR : content.find((result) => result.error)?.error;
    const summary = buildProjectExternalLinksSummary({
      description,
      requirements,
      discordThreadUrl,
      worldbookEntries: error ? undefined : book?.entries,
      regexEntries: error ? undefined : regex?.entries,
      startEntries: error ? undefined : start?.entries,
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

export function useProjectPreview(project: ProjectDetail, tab: PreviewTab, loggedIn: boolean, open: boolean) {
  const generation = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  // The detail component is keyed by project and publication. A new session must discard its reads.
  const read = useMemo(() => createPreviewReader(project, loggedIn, generation), [project, loggedIn, generation]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ read: typeof read; tab: PreviewTab; attempt: number; value: Result } | null>(
    null,
  );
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
    summary: visible?.summary,
    previewLoading: open && !visible,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}
