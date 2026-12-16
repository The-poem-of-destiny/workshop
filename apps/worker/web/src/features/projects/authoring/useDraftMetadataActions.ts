import type { CoverCrop } from "@workshop/contracts";
import type { MutableRefObject } from "react";
import type { AuthorProject } from "../../../api";
import { api, formatUserError, getSessionGeneration } from "../../../api";
import { metadataPayload, type ProjectForm } from "../projectMetadata";
import type { EditorRefresh } from "./draftWrite";
import type { useCoverWrites } from "./useCoverWrites";
import { type BeforeLocateResult, type MetadataField, useMetadataFeedback } from "./useMetadataFeedback";
import type { usePendingCover } from "./usePendingImage";

function saveSuccessNotice(uploadedCover: boolean, metadataDirty: boolean): string {
  if (uploadedCover && metadataDirty) return "草稿资料与新封面已保存。";
  return uploadedCover ? "封面和构图已保存。" : "草稿资料已保存。";
}

async function refreshSafely(
  onRefresh: (scope?: EditorRefresh) => Promise<void>,
  isCurrent: () => boolean,
  onError: (message: string) => void,
): Promise<void> {
  try {
    await onRefresh();
  } catch (refreshReason) {
    if (isCurrent()) onError(`资料已保存，但刷新列表失败：${formatUserError(refreshReason)}`);
  }
}

export function useDraftMetadataActions({
  entry,
  form,
  metadataDirty,
  previousEstimate,
  workingVersionId,
  busy,
  workingVersionFrozen,
  setBusy,
  rowVersion,
  setRowVersion,
  setSavedForm,
  cover,
  uploadCoverFile,
  onCoverUploaded,
  assetGeneration,
  onBeforeLocate,
  onRefresh,
  onNotice,
  onError,
}: {
  entry: AuthorProject;
  form: ProjectForm;
  metadataDirty: boolean;
  previousEstimate: AuthorProject["authorTokenEstimate"];
  workingVersionId: string | null;
  busy: boolean;
  workingVersionFrozen: boolean;
  setBusy: (value: boolean) => void;
  rowVersion: number;
  setRowVersion: (value: number) => void;
  setSavedForm: (value: string) => void;
  cover: ReturnType<typeof usePendingCover>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  onCoverUploaded: (file: File, key: string, crop: CoverCrop) => void;
  assetGeneration: MutableRefObject<number>;
  onBeforeLocate?: (field: MetadataField | null) => BeforeLocateResult;
  onRefresh: (scope?: EditorRefresh) => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const feedback = useMetadataFeedback(
    form,
    `${entry.project.id}:${workingVersionId}`,
    previousEstimate,
    onBeforeLocate,
  );
  async function save(): Promise<void> {
    if (busy || !workingVersionId || workingVersionFrozen) return;
    if (!form.projectType) {
      onError("请选择主要分类后再保存。");
      return;
    }
    if (feedback.first) return feedback.locate();
    const session = getSessionGeneration();
    const generation = assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assetGeneration.current;

    let uploadedCover = false;
    setBusy(true);
    try {
      let currentRowVersion = rowVersion;
      let effectiveForm = form;

      if (cover.pending) {
        const pending = cover.pending;
        const coverResult = await uploadCoverFile(
          entry.project.id,
          workingVersionId,
          currentRowVersion,
          pending.file,
          cover.crop,
        );
        if (!isCurrent() || !cover.isCurrent()) return;
        currentRowVersion = Math.max(currentRowVersion, coverResult.rowVersion);
        setRowVersion(currentRowVersion);
        if (!coverResult.coverCrop) throw new Error("封面构图未返回，请重试。");
        onCoverUploaded(pending.file, coverResult.r2Key, coverResult.coverCrop);
        cover.clear();
        uploadedCover = true;
        effectiveForm = {
          ...form,
          coverPositionX: String(coverResult.coverCrop.coverPositionX),
          coverPositionY: String(coverResult.coverCrop.coverPositionY),
          coverZoom: String(coverResult.coverCrop.coverZoom),
        };
      }

      if (metadataDirty || !uploadedCover) {
        const result = await api.patchProject(entry.project.id, currentRowVersion, metadataPayload(effectiveForm));
        if (!isCurrent()) return;
        currentRowVersion = result.rowVersion;
        setRowVersion(currentRowVersion);
        setSavedForm(JSON.stringify(effectiveForm));
      }

      onNotice(saveSuccessNotice(uploadedCover, metadataDirty));
      await refreshSafely(onRefresh, isCurrent, onError);
    } catch (reason) {
      if (isCurrent()) {
        if (!feedback.reject(reason)) onError(formatUserError(reason));
        if (uploadedCover) void onRefresh().catch(() => undefined);
      }
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  return { save, feedback };
}
