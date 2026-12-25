import type { AuthorProject } from "../../../api";
import { formatUserError, getSessionGeneration } from "../../../api";
import { useConfirm } from "../../../components/ui/confirm-dialog";
import {
  captureDraftFlushScope,
  type DraftFlushOperation,
  type DraftFlushResult,
  hasPendingDraftFiles,
  runRecoverableDraftFlush,
} from "./draftFlush";
import { type EditorRefresh, noteWrite, outcomeUnknown } from "./draftWrite";
import type { EditableVersionTarget } from "./lazyVersionFork";
import { regexUploadBlockReason } from "./regexSelection";
import { type BeforeLocateResult, type MetadataField, useMetadataFeedback } from "./useMetadataFeedback";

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

export function useDraftMetadataActions(
  options: DraftFlushOperation & {
    previousEstimate: AuthorProject["authorTokenEstimate"];
    workingVersionId: string | null;
    busy: boolean;
    readOnly: boolean;
    ensureEditableVersion: () => Promise<EditableVersionTarget | null>;
    rowVersion: number;
    onBeforeLocate?: (field: MetadataField | null) => BeforeLocateResult;
    onNotice: (message: string) => void;
  },
) {
  const {
    entry,
    form,
    metadataDirty,
    previousEstimate,
    worldbookEstimateDirty,
    workingVersionId,
    busy,
    readOnly,
    ensureEditableVersion,
    setBusy,
    rowVersion,
    cover,
    assets,
    onBeforeLocate,
    onRefresh,
    onNotice,
    onError,
  } = options;
  const confirm = useConfirm();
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
    if (assets.regexAssets.length > 0 && !assets.regexUploaded) {
      const regexBlock = regexUploadBlockReason({ regexError: assets.regexError, hasPendingRegex: true });
      if (regexBlock) {
        onError(regexBlock);
        return;
      }
    }
    const scope = captureDraftFlushScope(assets);
    const { session, isCurrent } = scope;
    if (assets.worldbook && !assets.worldbookUploaded && worldbookEstimateDirty) {
      const ok = await confirm({
        title: "继续保存草稿？",
        description: "保存新世界书后将以已保存的估算和新文件为准。",
        confirmLabel: "继续并保存",
        dedupeKey: "draft-save-worldbook-estimate",
      });
      if (!ok || !isCurrent()) return;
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
      await runRecoverableDraftFlush(options, scope, target, {
        flushOptions: { patchMetadataWhenIdle: !target.forked },
        reject: feedback.reject,
        onNoResult: () => void onRefresh().catch(() => undefined),
        onComplete: async (result, finalReadback) => {
          if (finalReadback) {
            onNotice("服务器已保存相同内容，无需重新上传。" + (result.tokenNotice ?? ""));
            return;
          }
          const notice = saveSuccessNotice(result) + (result.tokenNotice ?? "");
          onNotice(target.forked ? `已创建新版本，${notice}` : notice);
          await refreshSafely(onRefresh, isCurrent, onError);
        },
      });
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  return { save, feedback };
}
