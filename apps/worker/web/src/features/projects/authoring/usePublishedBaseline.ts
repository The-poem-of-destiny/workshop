import {
  analyzeProjectCodeV2,
  type CheckerFile,
  type CheckerReport,
  evaluateServerBudgetUsage,
  LOCAL_CHECKER_LIMITS,
} from "@workshop/content";
import {
  type BaselineExemptionResult,
  CONTENT_CARRIER_KINDS,
  type ContentFileSnapshot,
  evaluateBaselineBlockingExemption,
  type IndexedProjectContent,
  indexProjectContent,
  inspectProjectMetadata,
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
import type { ProjectForm } from "../projectMetadata";
import type { LocalCheck } from "./checker";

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

function inspectFormMetadataGate(form: ProjectForm): "pass" | "warn" | "block" {
  return inspectProjectMetadata({
    title: form.title,
    summary: form.summary.trim() || null,
    changelog: form.changelog.trim() || null,
    description: form.description || null,
    requirements: form.requirements,
    variableUsage: form.variableUsage,
    versionLabel: form.versionLabel || null,
    tags: form.tags,
    coverPositionX: Number(form.coverPositionX),
    coverPositionY: Number(form.coverPositionY),
    coverZoom: Number(form.coverZoom),
  }).gate;
}

function applyMetadataGateToExemption(
  contentExemption: BaselineExemptionResult | null,
  metadataBlocked: boolean,
): BaselineExemptionResult | null {
  if (!contentExemption) return null;
  if (!metadataBlocked) return contentExemption;
  return {
    eligible: false,
    tier: null,
    reason: "metadata_blocked",
    matchedFingerprints: [],
    unmatchedFingerprints: [],
    matchedEntryKeys: [],
  };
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
  remoteCheckerEnabled: boolean;
  form: ProjectForm;
  check: LocalCheck | null;
  hasPendingContentFiles: boolean;
}): PublishedBaselineState {
  const {
    projectId,
    workingVersionId,
    readOnly,
    publishedBaseline,
    remoteCheckerEnabled,
    form,
    check,
    hasPendingContentFiles,
  } = input;

  const session = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const [reloadNonce, setReloadNonce] = useState(0);
  const evaluatorRef = useRef<ReturnType<typeof createBaselineContentEvaluator> | null>(null);
  if (!evaluatorRef.current) evaluatorRef.current = createBaselineContentEvaluator();

  const serverBudget = useMemo(
    () =>
      check
        ? evaluateServerBudgetUsage(check.budgetUsage, {
            totalBytes: check.totalBytes,
            remoteCheckerEnabled,
          })
        : null,
    [check, remoteCheckerEnabled],
  );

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
    entry: BaselineCacheEntry | null;
    error: string | null;
  } | null>(null);

  const shouldFetchBaseline = Boolean(
    needsExemptionCheck && !isUnforkedSameFiles && cacheKey && !baselineCache.has(cacheKey),
  );

  useEffect(() => {
    if (!shouldFetchBaseline || !publishedBaseline || !cacheKey) return;
    let cancelled = false;
    let yieldTimer: ReturnType<typeof setTimeout> | null = null;
    const expectedSession = session;
    const kindsToLoad = CONTENT_CARRIER_KINDS.filter((kind) => publishedBaseline.contentHashes[kind] !== null);
    void Promise.all(
      kindsToLoad.map(async (kind): Promise<ContentFileSnapshot | null> => {
        try {
          const raw = await api.authorAsset(projectId, publishedBaseline.versionId, kind);
          return { kind, text: JSON.stringify(raw), sha256: publishedBaseline.contentHashes[kind] };
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 404) return null;
          throw reason;
        }
      }),
    )
      .then((results) => {
        if (cancelled || getSessionGeneration() !== expectedSession) return;
        const files = results.filter((item): item is ContentFileSnapshot => item !== null);
        // Yield a macrotask before heavy synchronous baseline AST analysis so UI stays responsive.
        yieldTimer = setTimeout(() => {
          yieldTimer = null;
          if (cancelled || getSessionGeneration() !== expectedSession) return;
          try {
            const checkerFiles: CheckerFile[] = files.map((file) => ({
              fileName: `${file.kind}.json`,
              type: file.kind,
              text: file.text,
            }));
            const report = analyzeProjectCodeV2(checkerFiles, {
              variableUsage: publishedBaseline.variableUsage ?? null,
              enforceVariableUsage: true,
              limits: LOCAL_CHECKER_LIMITS,
            });
            const entry: BaselineCacheEntry = { files, report, cachedIndex: null };
            baselineCache.set(cacheKey, entry);
            setLoaded({ key: cacheKey, nonce: reloadNonce, entry, error: null });
          } catch (reason: unknown) {
            if (cancelled || getSessionGeneration() !== expectedSession) return;
            setLoaded({ key: cacheKey, nonce: reloadNonce, entry: null, error: formatUserError(reason) });
          }
        }, 0);
      })
      .catch((reason: unknown) => {
        if (cancelled || getSessionGeneration() !== expectedSession) return;
        setLoaded({ key: cacheKey, nonce: reloadNonce, entry: null, error: formatUserError(reason) });
      });
    return () => {
      cancelled = true;
      if (yieldTimer !== null) clearTimeout(yieldTimer);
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

  const contentExemption = useMemo((): BaselineExemptionResult | null => {
    if (!needsExemptionCheck || !publishedBaseline || !check) return null;
    if (!isUnforkedSameFiles && !cachedEntry) return null;
    return evaluatorRef.current!({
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
  }, [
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

  const metadataBlocked = useMemo(
    () => (contentExemption ? inspectFormMetadataGate(form) === "block" : false),
    [contentExemption, form],
  );

  const exemption = useMemo(
    () => applyMetadataGateToExemption(contentExemption, metadataBlocked),
    [contentExemption, metadataBlocked],
  );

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
