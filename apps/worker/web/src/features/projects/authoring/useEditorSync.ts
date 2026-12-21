import {
  estimateWorldbookTokens,
  extractWorldbookEntryTokenSummaries,
  type WorldbookEntryTokenSummary,
} from "@workshop/domain";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useMemo, useRef } from "react";
import type { AuthorProject } from "../../../api";
import {
  authorTokenEstimateToForm,
  type ProjectForm,
  parseAuthorTokenEstimateForm,
  projectForm,
} from "../projectMetadata";
import { coverAssetUrl } from "./useCoverWrites";

export function useEditorProjectSync(input: {
  entry: AuthorProject;
  workingVersionId: string | null;
  rowVersion: number;
  localDeletion: { current: string | null };
  openedCoverUrl: { current: string | null };
  openedTokenEstimate: { current: string };
  resetAssets: () => void;
  clearCover: () => void;
  setCoverSource: Dispatch<SetStateAction<{ url: string | null; file?: File }>>;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    entry,
    workingVersionId,
    rowVersion,
    localDeletion,
    openedCoverUrl,
    openedTokenEstimate,
    resetAssets,
    clearCover,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  } = input;
  const resetIdentity = useRef<{ projectId: string; versionId: string | null } | null>(null);
  useEffect(() => {
    if (
      resetIdentity.current?.projectId === entry.project.id &&
      resetIdentity.current.versionId === entry.workingVersionId
    ) {
      return;
    }
    const localReceipt = Boolean(localDeletion.current && localDeletion.current === workingVersionId);
    if (localReceipt && entry.rowVersion < rowVersion && entry.workingVersionId !== workingVersionId) return;
    resetIdentity.current = { projectId: entry.project.id, versionId: entry.workingVersionId };
    localDeletion.current = null;
    if (localReceipt && workingVersionId === entry.workingVersionId && entry.rowVersion <= rowVersion) return;
    resetAssets();
    clearCover();
    openedCoverUrl.current = entry.project.coverUrl;
    openedTokenEstimate.current = JSON.stringify(entry.tokenEstimate ?? null);
    setCoverSource({ url: entry.project.coverUrl });
    setForm(projectForm(entry.project, entry));
    setSavedForm(JSON.stringify(projectForm(entry.project, entry)));
    setWorkingVersionId(entry.workingVersionId);
  }, [
    entry,
    clearCover,
    resetAssets,
    workingVersionId,
    rowVersion,
    openedCoverUrl,
    openedTokenEstimate,
    localDeletion,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  ]);
}

export function useInvalidateAssetsOnClose(assetGeneration: RefObject<number>) {
  useEffect(
    () => () => {
      assetGeneration.current += 1;
    },
    [assetGeneration],
  );
}

export function applyRecoveredCover(
  fresh: AuthorProject,
  fields: Partial<ProjectForm>,
  state: {
    openedCoverUrl: { current: string | null };
    clearCover: () => void;
    setCoverSource: Dispatch<SetStateAction<{ url: string | null; file?: File }>>;
    setForm: Dispatch<SetStateAction<ProjectForm>>;
    setSavedForm: Dispatch<SetStateAction<string>>;
    setRowVersion: Dispatch<SetStateAction<number>>;
  },
): void {
  state.openedCoverUrl.current = fresh.project.coverUrl;
  state.setCoverSource({ url: fresh.project.coverUrl });
  state.clearCover();
  state.setForm((current) => ({ ...current, ...fields }));
  state.setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
  state.setRowVersion((current) => Math.max(current, fresh.rowVersion));
}

export function applyUploadedCover({
  file,
  key,
  crop,
  openedCoverUrl,
  setCoverSource,
  setForm,
  setSavedForm,
}: {
  file: File;
  key: string;
  crop: { coverPositionX: number; coverPositionY: number; coverZoom: number };
  openedCoverUrl: { current: string | null };
  setCoverSource: Dispatch<SetStateAction<{ url: string | null; file?: File }>>;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
}): void {
  const fields = {
    coverPositionX: String(crop.coverPositionX),
    coverPositionY: String(crop.coverPositionY),
    coverZoom: String(crop.coverZoom),
  };
  openedCoverUrl.current = coverAssetUrl(key);
  setCoverSource({ url: openedCoverUrl.current, file });
  setForm((current) => ({ ...current, ...fields }));
  setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
}

export function applyWorldbookEstimate(
  estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>,
  currentEstimate: ProjectForm["authorTokenEstimate"],
  setForm: Dispatch<SetStateAction<ProjectForm>>,
  setSavedForm: Dispatch<SetStateAction<string>>,
): void {
  const authorTokenEstimate = authorTokenEstimateToForm(estimate);
  setForm((current) =>
    current.authorTokenEstimate === currentEstimate ? { ...current, authorTokenEstimate } : current,
  );
  setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), authorTokenEstimate }));
}

export function readSavedMetadata(savedForm: string) {
  const savedFormObj = JSON.parse(savedForm) as ProjectForm;
  const savedEstimateForm = savedFormObj.authorTokenEstimate;
  return { savedFormObj, savedEstimateForm, previousEstimate: parseAuthorTokenEstimateForm(savedEstimateForm).value };
}

export function useWorldbookTokenPreview(
  pendingText: string | undefined,
  savedWorldbookRaw: unknown,
  verifiedWorldbookRaw: unknown,
  readOnlyEstimate: AuthorProject["tokenEstimate"],
) {
  const pendingWorldbook = useMemo((): unknown => {
    try {
      return pendingText ? JSON.parse(pendingText) : undefined;
    } catch {
      return undefined;
    }
  }, [pendingText]);
  const rawForEntries = pendingText ? pendingWorldbook : savedWorldbookRaw;
  const liveWorldbookEntries = useMemo<WorldbookEntryTokenSummary[]>(
    () => (rawForEntries ? extractWorldbookEntryTokenSummaries(rawForEntries) : []),
    [rawForEntries],
  );
  // Never label the last submitted estimate as the mutable draft's current file.
  const rawForEstimate = pendingText ? pendingWorldbook : verifiedWorldbookRaw;
  const liveTokenEstimate = useMemo(
    () => (rawForEstimate ? estimateWorldbookTokens(rawForEstimate) : (readOnlyEstimate ?? null)),
    [rawForEstimate, readOnlyEstimate],
  );
  return { liveWorldbookEntries, liveTokenEstimate };
}

export function useEditorWriteVersion(
  entry: AuthorProject,
  workingVersionId: string | null,
  savedForm: string,
  hasPendingFiles: boolean,
  hasRecovery: boolean,
  acknowledgedRowVersion: number | null,
  setRowVersion: Dispatch<SetStateAction<number>>,
) {
  const rowVersionProjectId = useRef(entry.project.id);
  const openedCoverUrl = useRef(entry.project.coverUrl);
  const openedTokenEstimate = useRef(JSON.stringify(entry.tokenEstimate ?? null));
  useEffect(() => {
    if (rowVersionProjectId.current !== entry.project.id) {
      rowVersionProjectId.current = entry.project.id;
      openedTokenEstimate.current = JSON.stringify(entry.tokenEstimate ?? null);
      setRowVersion(entry.rowVersion);
      return;
    }
    if (hasRecovery) return;
    if (acknowledgedRowVersion !== null) {
      setRowVersion((current) => Math.max(current, acknowledgedRowVersion));
    }
    if (
      entry.workingVersionId !== workingVersionId ||
      (!hasPendingFiles &&
        entry.project.coverUrl === openedCoverUrl.current &&
        JSON.stringify(entry.tokenEstimate ?? null) === openedTokenEstimate.current &&
        JSON.stringify(projectForm(entry.project, entry)) === savedForm)
    ) {
      setRowVersion((current) => Math.max(current, entry.rowVersion));
    }
  }, [entry, workingVersionId, savedForm, hasPendingFiles, hasRecovery, acknowledgedRowVersion, setRowVersion]);
  return { openedCoverUrl, openedTokenEstimate };
}
