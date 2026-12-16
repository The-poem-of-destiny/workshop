import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, api } from "../../../api";
import { metadataPayload, type ProjectForm } from "../projectMetadata";
import { mergedRegexUpload } from "./preview";
import type { useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { usePendingCover } from "./usePendingImage";

export interface DraftFlushContext {
  entry: AuthorProject;
  form: ProjectForm;
  savedEstimateForm: ProjectForm["authorTokenEstimate"];
  metadataDirty: boolean;
  worldbookEstimateDirty: boolean;
  cover: ReturnType<typeof usePendingCover>;
  assets: ReturnType<typeof useDraftAssetSelection>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  onCoverUploaded: (file: File, key: string, crop: CoverCrop) => void;
  setRowVersion: Dispatch<SetStateAction<number>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
}

export interface DraftFlushResult {
  rowVersion: number;
  savedCover: boolean;
  savedMetadata: boolean;
  savedWorldbook: boolean;
  savedRegex: boolean;
  savedStart: boolean;
}

export function hasPendingDraftFiles(options: Pick<DraftFlushContext, "cover" | "assets">): boolean {
  const { cover, assets } = options;
  return (
    Boolean(cover.pending) ||
    Boolean(assets.worldbook && !assets.worldbookUploaded) ||
    Boolean(assets.regexAssets.length > 0 && !assets.regexUploaded) ||
    Boolean(assets.startAsset && !assets.startUploaded)
  );
}

export function hasPendingDraftChanges(
  options: Pick<DraftFlushContext, "cover" | "metadataDirty" | "assets">,
): boolean {
  return options.metadataDirty || hasPendingDraftFiles(options);
}

export async function flushPendingDraftAssets(
  options: DraftFlushContext,
  workingVersionId: string,
  initialRowVersion: number,
  selectionVer: number,
  isCurrent: () => boolean,
  progress: { mutated: boolean; rowVersion: number },
  flushOptions?: { patchMetadataWhenIdle?: boolean },
): Promise<DraftFlushResult | null> {
  const {
    entry,
    form,
    savedEstimateForm,
    metadataDirty,
    worldbookEstimateDirty,
    cover,
    assets,
    uploadCoverFile,
    onCoverUploaded,
    setRowVersion,
    setSavedForm,
    onWorldbookEstimate,
  } = options;
  let currentRowVersion = initialRowVersion;
  let effectiveForm = form;
  const hasAnyFile = hasPendingDraftFiles(options);
  let savedCover = false;
  let savedMetadata = false;
  let savedWorldbook = false;
  let savedRegex = false;
  let savedStart = false;

  if (cover.pending) {
    const pending = cover.pending;
    const coverResult = await uploadCoverFile(
      entry.project.id,
      workingVersionId,
      currentRowVersion,
      pending.file,
      cover.crop,
    );
    progress.mutated = true;
    if (!isCurrent()) return null;
    currentRowVersion = Math.max(currentRowVersion, coverResult.rowVersion);
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    if (!cover.isCurrent()) return null;
    if (!coverResult.coverCrop) throw new Error("封面构图未返回，请重试。");
    onCoverUploaded(pending.file, coverResult.r2Key, coverResult.coverCrop);
    cover.clear();
    savedCover = true;
    effectiveForm = {
      ...form,
      coverPositionX: String(coverResult.coverCrop.coverPositionX),
      coverPositionY: String(coverResult.coverCrop.coverPositionY),
      coverZoom: String(coverResult.coverCrop.coverZoom),
    };
  }

  if (metadataDirty || (flushOptions?.patchMetadataWhenIdle && !hasAnyFile)) {
    const patchForm =
      assets.worldbook && !assets.worldbookUploaded && worldbookEstimateDirty
        ? { ...effectiveForm, authorTokenEstimate: savedEstimateForm }
        : effectiveForm;
    const patchResult = await api.patchProject(entry.project.id, currentRowVersion, metadataPayload(patchForm));
    progress.mutated = true;
    if (!isCurrent()) return null;
    currentRowVersion = patchResult.rowVersion;
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    setSavedForm(JSON.stringify(patchForm));
    savedMetadata = true;
  }

  if (assets.worldbook && !assets.worldbookUploaded) {
    const wbResult = await api.uploadFile(
      entry.project.id,
      workingVersionId,
      currentRowVersion,
      "worldbook",
      assets.worldbook.file,
    );
    progress.mutated = true;
    if (!isCurrent()) return null;
    currentRowVersion = wbResult.rowVersion;
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    savedWorldbook = true;
    if (wbResult.authorTokenEstimate !== undefined) onWorldbookEstimate(wbResult.authorTokenEstimate);
    if (selectionVer === assets.selectionVersion.current) {
      assets.setWorldbookUploaded(true);
    }
  }

  if (assets.regexAssets.length > 0 && !assets.regexUploaded) {
    const merged = mergedRegexUpload(assets.regexAssets);
    if (merged) {
      const rxResult = await api.uploadFile(entry.project.id, workingVersionId, currentRowVersion, "regex", merged);
      progress.mutated = true;
      if (!isCurrent()) return null;
      currentRowVersion = rxResult.rowVersion;
      progress.rowVersion = currentRowVersion;
      setRowVersion(currentRowVersion);
      savedRegex = true;
      if (selectionVer === assets.selectionVersion.current) assets.setRegexUploaded(true);
    }
  }

  if (assets.startAsset && !assets.startUploaded) {
    const startResult = await api.uploadFile(
      entry.project.id,
      workingVersionId,
      currentRowVersion,
      "start",
      assets.startAsset.file,
    );
    progress.mutated = true;
    if (!isCurrent()) return null;
    currentRowVersion = startResult.rowVersion;
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    savedStart = true;
    if (selectionVer === assets.selectionVersion.current) assets.setStartUploaded(true);
  }

  return {
    rowVersion: currentRowVersion,
    savedCover,
    savedMetadata,
    savedWorldbook,
    savedRegex,
    savedStart,
  };
}
