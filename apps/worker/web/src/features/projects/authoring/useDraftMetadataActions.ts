import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import type { AuthorProject } from "../../../api";
import { formatUserError, getSessionGeneration } from "../../../api";
import type { ProjectForm } from "../projectMetadata";
import { type DraftFlushResult, flushPendingDraftAssets } from "./draftFlush";
import { type EditorRefresh, noteWrite, outcomeUnknown } from "./draftWrite";
import type { useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import { type BeforeLocateResult, type MetadataField, useMetadataFeedback } from "./useMetadataFeedback";
import type { usePendingCover } from "./usePendingImage";

function saveSuccessNotice(result: DraftFlushResult): string {
  const savedFiles = [
    result.savedWorldbook ? "世界书" : null,
    result.savedRegex ? "正则" : null,
    result.savedStart ? "开局设定" : null,
  ].filter(Boolean);
  if (result.savedMetadata && result.savedCover && savedFiles.length > 0) return "草稿资料、封面与内容文件已保存。";
  if (result.savedMetadata && savedFiles.length > 0) return "草稿资料与内容文件已保存。";
  if (result.savedCover && savedFiles.length > 0) return "封面与内容文件已保存。";
  if (savedFiles.length > 0) return `${savedFiles.join("、")}已保存到当前草稿。`;
  if (result.savedCover && result.savedMetadata) return "草稿资料与新封面已保存。";
  return result.savedCover ? "封面和构图已保存。" : "草稿资料已保存。";
}

async function refreshSafely(
  onRefresh: (scope?: EditorRefresh) => Promise<void>,
  isCurrent: () => boolean,
  onError: (message: string) => void,
): Promise<void> {
  try {
    await onRefresh();
  } catch (refreshReason) {
    if (isCurrent()) onError(`草稿已保存，但刷新列表失败：${formatUserError(refreshReason)}`);
  }
}

export function useDraftMetadataActions({
  entry,
  form,
  metadataDirty,
  savedEstimateForm,
  previousEstimate,
  worldbookEstimateDirty,
  onWorldbookEstimate,
  workingVersionId,
  busy,
  workingVersionFrozen,
  setBusy,
  rowVersion,
  setRowVersion,
  setSavedForm,
  cover,
  assets,
  uploadCoverFile,
  onCoverUploaded,
  onBeforeLocate,
  onRefresh,
  onNotice,
  onError,
}: {
  entry: AuthorProject;
  form: ProjectForm;
  metadataDirty: boolean;
  savedEstimateForm: ProjectForm["authorTokenEstimate"];
  previousEstimate: AuthorProject["authorTokenEstimate"];
  worldbookEstimateDirty: boolean;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
  workingVersionId: string | null;
  busy: boolean;
  workingVersionFrozen: boolean;
  setBusy: (value: boolean) => void;
  rowVersion: number;
  setRowVersion: Dispatch<SetStateAction<number>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  cover: ReturnType<typeof usePendingCover>;
  assets: ReturnType<typeof useDraftAssetSelection>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  onCoverUploaded: (file: File, key: string, crop: CoverCrop) => void;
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
    if (busy || !workingVersionId || workingVersionFrozen || assets.parsingAssets > 0 || cover.checking) return;
    if (!form.projectType) {
      onError("请选择主要分类后再保存。");
      return;
    }
    if (feedback.first) return feedback.locate();
    if (
      assets.worldbook &&
      !assets.worldbookUploaded &&
      worldbookEstimateDirty &&
      !window.confirm("保存新世界书后将以已保存的估算和新文件为准。确定继续并保存？")
    ) {
      return;
    }
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const selectionVer = assets.selectionVersion.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    const progress = { mutated: false, rowVersion };

    setBusy(true);
    try {
      const result = await flushPendingDraftAssets(
        {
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
        },
        workingVersionId,
        rowVersion,
        selectionVer,
        isCurrent,
        progress,
        { patchMetadataWhenIdle: true },
      );
      if (!result) {
        if (isCurrent() && progress.mutated) void onRefresh().catch(() => undefined);
        return;
      }
      if (!isCurrent()) return;
      assets.setSubmitNotice(null);
      onNotice(saveSuccessNotice(result));
      await refreshSafely(onRefresh, isCurrent, onError);
    } catch (reason) {
      if (isCurrent()) {
        if (!feedback.reject(reason)) onError(formatUserError(reason));
        if (outcomeUnknown(reason)) {
          noteWrite(entry.project.id, progress.rowVersion);
          void onRefresh().catch(() => undefined);
        } else if (progress.mutated) {
          void onRefresh().catch(() => {
            noteWrite(entry.project.id, Math.max(0, progress.rowVersion - 1));
          });
        }
      }
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  return { save, feedback };
}
