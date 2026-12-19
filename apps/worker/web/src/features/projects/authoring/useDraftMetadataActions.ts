import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import type { AuthorProject } from "../../../api";
import { formatUserError, getSessionGeneration } from "../../../api";
import type { ProjectForm } from "../projectMetadata";
import {
  AmbiguousDraftUploadError,
  type DraftFlushOptions,
  type DraftFlushResult,
  enterAmbiguousUploadRecovery,
  flushPendingDraftAssets,
  hasPendingDraftFiles,
  hasRemainingDraftFilesAfter,
  markPartialKindSaved,
  mergeFlushResults,
  skipAfterKind,
} from "./draftFlush";
import { type EditorRefresh, noteWrite, outcomeUnknown, type Recovery } from "./draftWrite";
import type { EditableVersionTarget } from "./lazyVersionFork";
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
  saved,
  coverUrl,
  metadataDirty,
  savedEstimateForm,
  previousEstimate,
  worldbookEstimateDirty,
  onWorldbookEstimate,
  workingVersionId,
  busy,
  readOnly,
  ensureEditableVersion,
  setBusy,
  rowVersion,
  setRowVersion,
  setSavedForm,
  setRecovery,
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
  saved: ProjectForm;
  coverUrl: string | null;
  metadataDirty: boolean;
  savedEstimateForm: ProjectForm["authorTokenEstimate"];
  previousEstimate: AuthorProject["authorTokenEstimate"];
  worldbookEstimateDirty: boolean;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
  workingVersionId: string | null;
  busy: boolean;
  readOnly: boolean;
  ensureEditableVersion: () => Promise<EditableVersionTarget | null>;
  setBusy: (value: boolean) => void;
  rowVersion: number;
  setRowVersion: Dispatch<SetStateAction<number>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  setRecovery: (next: Recovery | null) => void;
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
    if (busy || !workingVersionId || readOnly || assets.parsingAssets > 0 || cover.checking) return;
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

    async function runFlush(
      versionId: string,
      startRowVersion: number,
      flushOptions: DraftFlushOptions,
      accumulated?: DraftFlushResult,
      forked = false,
    ): Promise<void> {
      const progress = { mutated: forked, rowVersion: startRowVersion };
      try {
        const result = await flushPendingDraftAssets(
          {
            entry,
            form,
            saved,
            coverUrl,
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
          versionId,
          startRowVersion,
          selectionVer,
          isCurrent,
          progress,
          flushOptions,
        );
        if (!result) {
          if (isCurrent() && progress.mutated) void onRefresh().catch(() => undefined);
          return;
        }
        if (!isCurrent()) return;
        assets.setSubmitNotice(null);
        const notice = saveSuccessNotice(mergeFlushResults(accumulated, result));
        onNotice(forked ? `已创建新版本，${notice}` : notice);
        await refreshSafely(onRefresh, isCurrent, onError);
      } catch (reason) {
        if (!isCurrent()) return;
        if (reason instanceof AmbiguousDraftUploadError) {
          const mergedPartial = mergeFlushResults(accumulated, reason.partial);
          enterAmbiguousUploadRecovery({
            err: reason,
            entry,
            workingVersionId: versionId,
            selectionVer,
            session,
            isCurrent,
            assets,
            setBusy,
            setRowVersion,
            setRecovery,
            onWorldbookEstimate,
            onRefresh,
            onError,
            onConfirmedContinue: async (nextRowVersion, confirmed, nextSavedForm) => {
              const afterKind = markPartialKindSaved(mergedPartial, reason.kind, nextRowVersion);
              if (!hasRemainingDraftFilesAfter(assets, reason.kind)) {
                if (confirmed) {
                  onNotice("服务器已保存相同内容，无需重新上传。");
                } else {
                  const notice = saveSuccessNotice(afterKind);
                  onNotice(forked ? `已创建新版本，${notice}` : notice);
                  await refreshSafely(onRefresh, isCurrent, onError);
                }
                return;
              }
              await runFlush(
                versionId,
                nextRowVersion,
                {
                  ...skipAfterKind(reason.kind),
                  savedOverride: nextSavedForm,
                  coverUrlOverride: reason.coverUrl,
                },
                afterKind,
                forked,
              );
            },
          });
          return;
        }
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
    }

    setBusy(true);
    try {
      let target: EditableVersionTarget | null;
      try {
        target = await ensureEditableVersion();
      } catch (reason) {
        if (!isCurrent()) return;
        if (!feedback.reject(reason)) onError(formatUserError(reason));
        if (outcomeUnknown(reason)) {
          noteWrite(entry.project.id, rowVersion);
          void onRefresh().catch(() => undefined);
        }
        return;
      }
      if (!target || !isCurrent()) return;
      if (target.forked && !metadataDirty && !hasPendingDraftFiles({ cover, assets })) {
        assets.setSubmitNotice(null);
        onNotice("已创建新版本草稿。");
        await refreshSafely(onRefresh, isCurrent, onError);
        return;
      }
      await runFlush(
        target.versionId,
        target.rowVersion,
        { patchMetadataWhenIdle: !target.forked },
        undefined,
        target.forked,
      );
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  return { save, feedback };
}
