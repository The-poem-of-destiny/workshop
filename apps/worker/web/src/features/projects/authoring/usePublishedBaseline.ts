import type { CheckerFile, CheckerReport, ServerBudgetEvaluation } from "@workshop/content";
import {
  areContentFilesIdentical,
  type BaselineExemptionResult,
  CONTENT_CARRIER_KINDS,
  type ContentFileSnapshot,
  evaluateBaselineBlockingExemption,
  type IndexedProjectContent,
  indexProjectContent,
  type ProjectEntryKind,
  type ProjectType,
  type VariableUsage,
  type WorldbookFormatContext,
} from "@workshop/domain";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ApiError,
  api,
  formatUserError,
  getSessionGeneration,
  type PublishedBaseline,
  subscribeSessionChange,
} from "../../../api";
import { analyzeProjectCodeInWorker, isCheckerAbortError } from "../../../lib/checkerWorkerClient";
import type { ProjectForm } from "../projectMetadata";
import type { LocalCheck } from "./checker";
import { mergedRegexText, type RegexAsset } from "./preview";

interface BaselineCacheEntry {
  files: ContentFileSnapshot[];
  report: CheckerReport;
  cachedIndex: { key: string; index: IndexedProjectContent | null } | null;
}

const baselineCache = new Map<string, BaselineCacheEntry>();
subscribeSessionChange(() => baselineCache.clear());

export interface PublishedBaselineState {
  loading: boolean;
  error: string | null;
  exemption: BaselineExemptionResult | null;
  retry: () => void;
}

function getCachedBaselineIndex(
  entry: BaselineCacheEntry,
  currentWorldbookContext: WorldbookFormatContext,
  baselineWorldbookContext: WorldbookFormatContext,
): IndexedProjectContent | null {
  const key = `${currentWorldbookContext.projectType ?? ""}\0${currentWorldbookContext.projectTitle ?? ""}\0${baselineWorldbookContext.projectType ?? ""}\0${baselineWorldbookContext.projectTitle ?? ""}`;
  if (entry.cachedIndex?.key === key) return entry.cachedIndex.index;
  const index = indexProjectContent(entry.files, {
    normalizeWorldbookTo: currentWorldbookContext,
    normalizeWorldbookFrom: baselineWorldbookContext,
  });
  entry.cachedIndex = { key, index };
  return index;
}

function snapshotsMatch(a: readonly ContentFileSnapshot[], b: readonly CheckerFile[]): boolean {
  return a.length === b.length && a.every((file, i) => file.kind === b[i]!.type && file.text === b[i]!.text);
}

function createBaselineContentEvaluator() {
  let current: { files: ContentFileSnapshot[]; index: IndexedProjectContent | null; hasIndex: boolean } | null = null;

  return (input: {
    currentFiles: readonly CheckerFile[];
    currentWorldbookContext: WorldbookFormatContext;
    baselineWorldbookContext: WorldbookFormatContext;
    currentVariableUsage: VariableUsage;
    baselineVariableUsage: VariableUsage | null;
    currentReport: CheckerReport;
    extractionComplete: boolean | undefined;
    isUnforkedSameFiles: boolean;
    baselineCacheEntry: BaselineCacheEntry | null;
  }): BaselineExemptionResult => {
    if (!current || !snapshotsMatch(current.files, input.currentFiles)) {
      current = {
        files: input.currentFiles.map((file) => ({ kind: file.type as ProjectEntryKind, text: file.text })),
        index: null,
        hasIndex: false,
      };
    }

    if (input.isUnforkedSameFiles) {
      return evaluateBaselineBlockingExemption({
        hasBaseline: true,
        metadataGate: "pass",
        currentFiles: current.files,
        baselineFiles: current.files,
        currentWorldbookContext: input.currentWorldbookContext,
        baselineWorldbookContext: input.baselineWorldbookContext,
        currentVariableUsage: input.currentVariableUsage,
        baselineVariableUsage: input.baselineVariableUsage,
        currentReport: input.currentReport,
        baselineReport: input.currentReport,
        extractionComplete: input.extractionComplete,
      });
    }

    const baselineEntry = input.baselineCacheEntry!;
    if (!current.hasIndex) {
      current.index = indexProjectContent(current.files);
      current.hasIndex = true;
    }

    return evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate: "pass",
      currentFiles: current.files,
      baselineFiles: baselineEntry.files,
      currentWorldbookContext: input.currentWorldbookContext,
      baselineWorldbookContext: input.baselineWorldbookContext,
      currentVariableUsage: input.currentVariableUsage,
      baselineVariableUsage: input.baselineVariableUsage,
      currentReport: input.currentReport,
      baselineReport: baselineEntry.report,
      currentIndex: current.index,
      baselineIndex: getCachedBaselineIndex(
        baselineEntry,
        input.currentWorldbookContext,
        input.baselineWorldbookContext,
      ),
      extractionComplete: input.extractionComplete,
    });
  };
}

export function usePublishedBaseline(input: {
  projectId: string;
  workingVersionId: string | null;
  readOnly: boolean;
  publishedBaseline: PublishedBaseline | null;
  serverBudget: ServerBudgetEvaluation | null;
  form: ProjectForm;
  check: LocalCheck | null;
  hasPendingContentFiles: boolean;
  pendingRegex: readonly RegexAsset[] | null;
}): PublishedBaselineState {
  const {
    projectId,
    workingVersionId,
    readOnly,
    publishedBaseline,
    serverBudget,
    form,
    check,
    hasPendingContentFiles,
    pendingRegex,
  } = input;

  const session = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const [reloadNonce, setReloadNonce] = useState(0);
  const evaluatorRef = useRef<ReturnType<typeof createBaselineContentEvaluator> | null>(null);
  if (!evaluatorRef.current) evaluatorRef.current = createBaselineContentEvaluator();

  const needsExemptionCheck = Boolean(
    !readOnly && publishedBaseline && check && (check.gate === "block" || serverBudget?.requiresManualReview),
  );

  // If the working revision has not forked away from the published version and no new content file
  // is staged locally, the current checked files ARE the baseline files (zero network fetches).
  const isUnforkedSameFiles = Boolean(
    needsExemptionCheck &&
      publishedBaseline &&
      workingVersionId === publishedBaseline.versionId &&
      !hasPendingContentFiles,
  );

  const cacheKey = publishedBaseline ? `${session}:${projectId}:${publishedBaseline.versionId}` : null;
  const [loaded, setLoaded] = useState<{
    key: string;
    nonce: number;
    error: string | null;
  } | null>(null);

  const shouldFetchBaseline = Boolean(
    needsExemptionCheck && !isUnforkedSameFiles && cacheKey && !baselineCache.has(cacheKey),
  );

  useEffect(() => {
    if (!shouldFetchBaseline || !publishedBaseline || !cacheKey) return;
    const controller = new AbortController();
    const expectedSession = session;
    const isStale = () => controller.signal.aborted || getSessionGeneration() !== expectedSession;
    const kindsToLoad = CONTENT_CARRIER_KINDS.filter((kind) => publishedBaseline.contentHashes[kind] !== null);
    void (async () => {
      try {
        const results = await Promise.all(
          kindsToLoad.map(async (kind): Promise<ContentFileSnapshot | null> => {
            try {
              const raw = await api.authorAsset(projectId, publishedBaseline.versionId, kind);
              return { kind, text: JSON.stringify(raw), sha256: publishedBaseline.contentHashes[kind] };
            } catch (reason) {
              if (reason instanceof ApiError && reason.status === 404) return null;
              throw reason;
            }
          }),
        );
        if (isStale()) return;
        const files = results.filter((item): item is ContentFileSnapshot => item !== null);
        const checkerFiles: CheckerFile[] = files.map((file) => ({
          fileName: `${file.kind}.json`,
          type: file.kind,
          text: file.text,
        }));
        const report = await analyzeProjectCodeInWorker(
          checkerFiles,
          {
            variableUsage: publishedBaseline.variableUsage ?? null,
            enforceVariableUsage: true,
          },
          controller.signal,
        );
        if (isStale()) return;
        const entry: BaselineCacheEntry = { files, report, cachedIndex: null };
        baselineCache.set(cacheKey, entry);
        setLoaded({ key: cacheKey, nonce: reloadNonce, error: null });
      } catch (reason: unknown) {
        if (isStale() || isCheckerAbortError(reason)) return;
        setLoaded({ key: cacheKey, nonce: reloadNonce, error: formatUserError(reason) });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [shouldFetchBaseline, publishedBaseline, cacheKey, projectId, session, reloadNonce]);

  const cachedEntry = cacheKey ? (baselineCache.get(cacheKey) ?? null) : null;
  const activeError =
    loaded && loaded.key === cacheKey && loaded.nonce === reloadNonce && !cachedEntry ? loaded.error : null;
  const loading = Boolean(shouldFetchBaseline && !cachedEntry && !activeError);

  const currentProjectType: ProjectType | undefined = (form.projectType || publishedBaseline?.projectType) as
    | ProjectType
    | undefined;
  const currentTitle = form.title;
  const currentVariableUsage = form.variableUsage;
  const extractionComplete = serverBudget?.requiresManualReview ? false : undefined;

  const exemption = useMemo((): BaselineExemptionResult | null => {
    if (!needsExemptionCheck || !publishedBaseline || !check) return null;
    if (!isUnforkedSameFiles && !cachedEntry) return null;
    const result = evaluatorRef.current!({
      currentFiles: check.files,
      currentWorldbookContext: {
        projectType: currentProjectType ?? publishedBaseline.projectType,
        projectTitle: currentTitle,
      },
      baselineWorldbookContext: {
        projectType: publishedBaseline.projectType,
        projectTitle: publishedBaseline.title,
      },
      currentVariableUsage,
      baselineVariableUsage: publishedBaseline.variableUsage,
      currentReport: check.rawReport,
      extractionComplete,
      isUnforkedSameFiles,
      baselineCacheEntry: cachedEntry,
    });
    // Findings refer to individual files, but the server checks one ordered regex array.
    // Only retain a prediction if the entire upload also matches the published content.
    if (result.eligible && pendingRegex && pendingRegex.length > 1) {
      const files = check.files
        .filter((file) => file.type !== "regex")
        .map((file) => ({ kind: file.type as ProjectEntryKind, text: file.text }));
      files.push({ kind: "regex", text: mergedRegexText(pendingRegex) });
      if (!cachedEntry || !areContentFilesIdentical({ currentFiles: files, baselineFiles: cachedEntry.files }))
        return null;
    }
    return result;
  }, [
    pendingRegex,
    needsExemptionCheck,
    publishedBaseline,
    check,
    isUnforkedSameFiles,
    cachedEntry,
    currentProjectType,
    currentTitle,
    currentVariableUsage,
    extractionComplete,
  ]);

  return {
    loading,
    error: needsExemptionCheck ? activeError : null,
    exemption,
    retry: () => {
      if (cacheKey) baselineCache.delete(cacheKey);
      setReloadNonce((n) => n + 1);
    },
  };
}
