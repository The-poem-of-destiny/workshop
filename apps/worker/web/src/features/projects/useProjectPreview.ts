import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail, subscribeSessionChange } from "../../api";
import type { ProjectExternalLinksSummary } from "./projectExternalLinks";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

type RemotePreviewTab = PreviewKind | "links";
type Result = { data?: PreviewData; summary?: ProjectExternalLinksSummary; error?: string };

// A single detail view shares in-flight and completed reads across tabs, including the link scan.
function createPreviewReader(project: ProjectDetail, loggedIn: boolean, generation: number) {
  const cache = new Map<RemotePreviewTab, Promise<Result>>();
  const { id, publishedVersionId, entries, description, requirements, discordThreadUrl } = project;
  async function readEntries(kind: PreviewKind) {
    const { data, error } = await read(kind);
    if (error) throw new Error(error);
    return data?.entries;
  }
  async function load(tab: RemotePreviewTab): Promise<Result> {
    if (tab !== "links") {
      if (!loggedIn || generation !== getSessionGeneration()) return {};
      if (!entries[tab]) return { data: { kind: tab, versionId: publishedVersionId ?? "", entries: [] } };
      const data = await api.projectPreview(id, tab);
      if (!publishedVersionId || data.versionId !== publishedVersionId) throw new Error(VERSION_DRIFT_ERROR);
      return { data };
    }
    const [{ buildProjectExternalLinksSummary }, content] = await Promise.all([
      import("./projectExternalLinks"),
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
  function read(tab: RemotePreviewTab): Promise<Result> {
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

export function useProjectPreview(
  project: ProjectDetail,
  tab: RemotePreviewTab | null,
  loggedIn: boolean,
  open: boolean,
) {
  const generation = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  // The detail component is keyed by project and publication. A new session must discard its reads.
  const read = useMemo(() => createPreviewReader(project, loggedIn, generation), [project, loggedIn, generation]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    read: typeof read;
    tab: RemotePreviewTab;
    attempt: number;
    value: Result;
  } | null>(null);
  useEffect(() => {
    if (!open || !tab) return;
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
    previewLoading: !!tab && open && !visible,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}
