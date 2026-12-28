import type { ProjectVariablePreview } from "@workshop/contracts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, formatUserError, getSessionGeneration, type ProjectDetail } from "../../api";
import { buildExternalLinksSummaryInWorker, isCheckerAbortError } from "../../lib/checkerWorkerClient";
import type { ProjectExternalLinksSummary } from "../../lib/checkerWorkerProtocol";
import { PREVIEW_KINDS } from "./projectKinds";
import { type PreviewData, type PreviewKind, VERSION_DRIFT_ERROR } from "./worldbookPreview";

export type PreviewTab = PreviewKind | "links" | "variables";
type PreloadablePreviewTab = Exclude<PreviewTab, "links">;

type Result = {
  variables?: ProjectVariablePreview;
  data?: PreviewData;
  summary?: ProjectExternalLinksSummary;
  error?: string;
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
  scanExternalLinks?: typeof buildExternalLinksSummaryInWorker;
}

const DEFAULT_PREVIEW_DEPS: PreviewLoaderDeps = {
  projectPreview: api.projectPreview,
  projectVariablePreview: api.projectVariablePreview,
  getSessionGeneration,
  formatUserError,
};

const PRELOAD_TABS: readonly PreloadablePreviewTab[] = [...PREVIEW_KINDS, "variables"];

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
  type Slot = { ready: Result } | { reading: Promise<Result>; signal?: AbortSignal } | "blocked";
  const slots = new Map<PreloadablePreviewTab, Slot>();
  const { id, publishedVersionId, entries, description, requirements, discordThreadUrl, variableSummary } = project;
  const metadata = { description, requirements, discordThreadUrl };
  const scan = deps.scanExternalLinks ?? buildExternalLinksSummaryInWorker;
  const live = (signal?: AbortSignal) => !signal?.aborted && generation === deps.getSessionGeneration();
  const linksListeners = new Set<(snapshot: LinksSnapshot) => void>();
  const idle: LinksSnapshot = { summary: null, scanning: false };
  const scanning: LinksSnapshot = { summary: null, scanning: true };
  let summary: LinksSnapshot | undefined;
  let flight: { run: Promise<ProjectExternalLinksSummary>; signal?: AbortSignal } | undefined;
  const getLinksSnapshot = () => summary ?? (flight && !flight.signal?.aborted ? scanning : idle);
  function notifyLinksListeners() {
    for (const listener of linksListeners) listener(getLinksSnapshot());
  }

  function lookup(tab: PreloadablePreviewTab) {
    const slot = slots.get(tab);
    return slot && slot !== "blocked" && "reading" in slot && slot.signal?.aborted ? undefined : slot;
  }

  async function load(tab: PreloadablePreviewTab, signal?: AbortSignal): Promise<Result> {
    if (tab !== "variables" && !entries[tab]) {
      return { data: { kind: tab, versionId: publishedVersionId ?? "", entries: [] } };
    }
    const result =
      tab === "variables"
        ? { variables: await deps.projectVariablePreview(id, signal) }
        : { data: await deps.projectPreview(id, tab, signal) };
    if (!publishedVersionId || (result.variables ?? result.data).versionId !== publishedVersionId)
      throw new Error(VERSION_DRIFT_ERROR);
    return result;
  }

  // Only explicit reads retry a failed preload. A reopened dialog can take
  // over a cancelled challenge, but keeps any completed, version-checked data.
  function readTab(tab: PreloadablePreviewTab, signal?: AbortSignal, preload = false): Promise<Result> {
    const slot = lookup(tab);
    if (slot && slot !== "blocked") return "ready" in slot ? Promise.resolve(slot.ready) : slot.reading;
    const reading = load(tab, signal).then(
      (result) => {
        if (slots.get(tab) === pending) slots.set(tab, { ready: result });
        return result;
      },
      (reason) => {
        if (slots.get(tab) === pending) {
          if (!signal?.aborted && (preload || slot === "blocked")) slots.set(tab, "blocked");
          else slots.delete(tab);
        }
        return { error: deps.formatUserError(reason) };
      },
    );
    const pending: Slot = { reading, signal };
    slots.set(tab, pending);
    return reading;
  }

  function content(kind: PreviewKind) {
    if (!entries[kind]) return [];
    const slot = slots.get(kind);
    return slot && slot !== "blocked" && "ready" in slot ? slot.ready.data?.entries : undefined;
  }

  function scanIfReady(signal?: AbortSignal) {
    if (summary) return Promise.resolve(summary.summary);
    if (flight && !flight.signal?.aborted) return flight.run;
    const worldbookEntries = content("worldbook"),
      regexEntries = content("regex"),
      startEntries = content("start");
    if (!worldbookEntries || !regexEntries || !startEntries) return;
    const run = scan({ ...metadata, worldbookEntries, regexEntries, startEntries }, signal);
    flight = { run, signal };
    notifyLinksListeners();
    function settle(value?: ProjectExternalLinksSummary) {
      if (flight?.run !== run) return;
      flight = undefined;
      if (value && live(signal)) summary = { summary: value, scanning: false };
      notifyLinksListeners();
    }
    void run.then(settle, () => settle());
    return run;
  }

  async function read(tab: PreviewTab, signal?: AbortSignal): Promise<Result> {
    if (!live(signal)) return {};
    if (tab !== "links") return readTab(tab, signal);
    if (summary) return { summary: summary.summary! };
    const errors: string[] = [];
    await Promise.all(
      PREVIEW_KINDS.map(async (kind) => {
        const result = await readTab(kind, signal);
        if (result.error) errors.push(result.error);
      }),
    );
    if (!live(signal)) return {};
    const error = errors.includes(VERSION_DRIFT_ERROR) ? VERSION_DRIFT_ERROR : errors[0];
    try {
      // A partial metadata scan can be displayed, never cached as a full badge.
      const value = await (error ? scan(metadata, signal) : scanIfReady(signal));
      return value && live(signal) ? { summary: value, error } : {};
    } catch (reason) {
      if (!live(signal) || isCheckerAbortError(reason)) return {};
      return { error: error ?? deps.formatUserError(reason) };
    }
  }

  async function preloadRemaining(activeTab: PreviewTab, shouldContinue: () => boolean, signal?: AbortSignal) {
    let background: Promise<unknown> | undefined;
    const maybeScan = () => {
      if (!summary && !background && shouldContinue() && live(signal))
        background = scanIfReady(signal)?.catch(() => null);
    };
    maybeScan();
    for (const tab of previewPreloadOrder(entries, activeTab, variableSummary)) {
      if (!shouldContinue() || !live(signal)) return;
      if (lookup(tab)) continue;
      const result = await readTab(tab, signal, true);
      if (result.error === VERSION_DRIFT_ERROR) return;
      if (!result.error && tab !== "variables") maybeScan();
    }
    maybeScan();
    await background;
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
  // The preview is keyed by publication and viewer. Never reopen it on a session change.
  const [generation] = useState(getSessionGeneration);
  const reader = useMemo(() => createPreviewReader(project, generation), [project, generation]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    reader: typeof reader;
    tab: PreviewTab;
    attempt: number;
    value: Result;
  } | null>(null);
  const links = useSyncExternalStore(reader.subscribeLinks, reader.getLinksSnapshot);
  const sessionAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    sessionAbortRef.current = controller;
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const signal = sessionAbortRef.current?.signal;
    void (async () => {
      const value = await reader.read(tab, signal);
      if (!active || signal?.aborted || generation !== getSessionGeneration()) return;
      setResult({ reader, tab, attempt, value });
      if (value.error) return;
      await reader.preloadRemaining(tab, () => active, signal);
    })();
    return () => {
      active = false;
    };
  }, [open, tab, reader, generation, attempt]);

  const visible =
    open && result?.reader === reader && result.tab === tab && result.attempt === attempt ? result.value : null;
  const linksSummary = open ? links.summary : null;
  const linksScanning = open && links.scanning;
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
