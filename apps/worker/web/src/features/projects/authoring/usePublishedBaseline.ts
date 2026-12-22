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
  inspectProjectMetadata,
  type ProjectEntryKind,
} from "@workshop/domain";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
        const entry: BaselineCacheEntry = { files, report };
        baselineCache.set(cacheKey, entry);
        setLoaded({ key: cacheKey, nonce: reloadNonce, entry, error: null });
      })
      .catch((reason: unknown) => {
        if (cancelled || getSessionGeneration() !== expectedSession) return;
        setLoaded({ key: cacheKey, nonce: reloadNonce, entry: null, error: formatUserError(reason) });
      });
    return () => {
      cancelled = true;
    };
  }, [shouldFetchBaseline, publishedBaseline, cacheKey, projectId, session, reloadNonce]);

  const cachedEntry = cacheKey ? (baselineCache.get(cacheKey) ?? null) : null;
  const activeError =
    loaded && loaded.key === cacheKey && loaded.nonce === reloadNonce && !cachedEntry ? loaded.error : null;
  const loading = Boolean(shouldFetchBaseline && !cachedEntry && !activeError);

  const exemption = useMemo((): BaselineExemptionResult | null => {
    if (!needsExemptionCheck || !publishedBaseline || !check) return null;
    const metadataGate = inspectFormMetadataGate(form);
    const currentFiles: ContentFileSnapshot[] = check.files.map((file) => ({
      kind: file.type as ProjectEntryKind,
      text: file.text,
    }));
    const currentWorldbookContext = {
      projectType: form.projectType || publishedBaseline.projectType,
      projectTitle: form.title,
    };
    const baselineWorldbookContext = {
      projectType: publishedBaseline.projectType,
      projectTitle: publishedBaseline.title,
    };

    const extractionComplete = serverBudget?.requiresManualReview ? false : undefined;

    if (isUnforkedSameFiles) {
      return evaluateBaselineBlockingExemption({
        hasBaseline: true,
        metadataGate,
        currentFiles,
        baselineFiles: currentFiles,
        currentWorldbookContext,
        baselineWorldbookContext,
        currentVariableUsage: form.variableUsage,
        baselineVariableUsage: publishedBaseline.variableUsage,
        currentReport: check.rawReport,
        baselineReport: check.rawReport,
        extractionComplete,
      });
    }

    if (!cachedEntry) return null;
    return evaluateBaselineBlockingExemption({
      hasBaseline: true,
      metadataGate,
      currentFiles,
      baselineFiles: cachedEntry.files,
      currentWorldbookContext,
      baselineWorldbookContext,
      currentVariableUsage: form.variableUsage,
      baselineVariableUsage: publishedBaseline.variableUsage,
      currentReport: check.rawReport,
      baselineReport: cachedEntry.report,
      extractionComplete,
    });
  }, [needsExemptionCheck, publishedBaseline, check, form, isUnforkedSameFiles, cachedEntry, serverBudget]);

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
