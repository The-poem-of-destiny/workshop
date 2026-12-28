import { type Dispatch, type SetStateAction, useState } from "react";
import { type AuthorSubmission, api, formatUserError, getSessionGeneration } from "../../../api";
import { projectState } from "../projectList";
import { resolvedReview, verifyProjectWrite } from "../projectRefresh";
import {
  captureDraftFlushScope,
  type DraftFlushOperation,
  type DraftFlushScope,
  hasPendingDraftChanges,
  pendingUpload,
  runRecoverableDraftFlush,
} from "./draftFlush";
import { type DraftCommand, readDraft, sendDraftWrite } from "./draftWrite";
import type { EditorWriteState } from "./editorState";
import {
  type EditableVersionTarget,
  type useEditorVersion,
  type VersionOrigin,
  withdrawalNotice,
} from "./lazyVersionFork";
import { regexUploadBlockReason } from "./regexSelection";
import type { ConfirmDraftAction } from "./useEditorSync";
import type { MetadataFeedback } from "./useMetadataFeedback";

export type WithdrawalAction = "history" | "only" | "reuse" | "create";
export type RecordWithdrawal = (projectId: string, receipt: Awaited<ReturnType<typeof api.withdrawSubmission>>) => void;

interface DraftSubmissionOptions extends DraftFlushOperation {
  confirmDraft: ConfirmDraftAction;
  begin: EditorWriteState["begin"];
  metadataFeedback: MetadataFeedback;
  workingVersionId: string | null;
  rowVersion: number;
  busy: boolean;
  readOnly: boolean;
  offerFork: boolean;
  ensureEditableVersion: ReturnType<typeof useEditorVersion>["ensureEditableVersion"];
  dirty: boolean;
  onEntryDeleted: (versionId: string, rowVersion: number) => void;
  intent: Extract<DraftCommand, { kind: "submit" }> | null;
  checkPending?: boolean;
  submissions: readonly AuthorSubmission[];
  refreshSubmissions: () => void;
  setSubmittedVersionId: Dispatch<SetStateAction<string | null>>;
  setConfirm: (open: boolean) => void;
  onWithdrawn: RecordWithdrawal;
}

// Reserve the editor before confirmation (begin), then keep it busy through the final authorized write.
async function withEditableTarget(
  options: DraftSubmissionOptions,
  scope: DraftFlushScope,
  run: (target: EditableVersionTarget) => Promise<void>,
  origin?: VersionOrigin,
) {
  options.setBusy(true);
  try {
    const target = await options.ensureEditableVersion(options, scope, origin).catch((reason: unknown) => {
      if (scope.isCurrent() && !options.metadataFeedback.reject(reason)) options.onError(formatUserError(reason));
    });
    if (target && scope.isCurrent()) await run(target);
  } finally {
    if (scope.session === getSessionGeneration()) options.setBusy(false);
  }
}

function useDraftUploadActions(options: DraftSubmissionOptions) {
  const { entry, workingVersionId, setRowVersion, busy, setBusy, readOnly, ensureEditableVersion, dirty, cover } =
    options;
  const { assets, uploadCoverFile, onCoverUploaded, onRefresh, onNotice, onError } = options;
  const { worldbookEstimateDirty, onWorldbookEstimate, onEntryDeleted } = options;
  const [savingAsset, setSavingAsset] = useState<"worldbook" | "regex" | "start" | null>(null);

  async function deleteSavedEntry(kind: "worldbook" | "regex" | "start", key: string): Promise<void> {
    if (!workingVersionId || busy || readOnly || dirty) return;
    const scope = captureDraftFlushScope(options);
    const { session, isCurrent } = scope;
    setBusy(true);
    let forked = false;
    try {
      const target = await ensureEditableVersion(options, scope);
      if (!target || !isCurrent()) return;
      forked = target.forked;
      const result = await sendDraftWrite(entry.project.id, target.rowVersion, () =>
        api.deleteProjectEntry(entry.project.id, target.versionId, target.rowVersion, kind, key),
      );
      if (!isCurrent()) return;
      if (result.authorTokenEstimate !== undefined) onWorldbookEstimate(result.authorTokenEstimate);
      onEntryDeleted(result.versionId, result.rowVersion);
      assets.reset();
      const refreshGeneration = assets.assetGeneration.current;
      onNotice(
        forked ? "已创建新版本草稿并移除条目；提交审核通过后生效。" : "条目已从当前草稿移除；提交审核通过后生效。",
      );
      await onRefresh().catch((reason: unknown) => {
        if (refreshGeneration === assets.assetGeneration.current && session === getSessionGeneration()) {
          onError(`条目已移除，刷新失败：${formatUserError(reason)}`);
        }
      });
    } catch (reason) {
      if (forked && isCurrent()) void onRefresh().catch(() => undefined);
      throw reason;
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  async function upload(kind: "worldbook" | "regex" | "start") {
    const regex = assets.pending.regex;
    if (kind === "regex") {
      const error = regexUploadBlockReason({ regexError: assets.slots.regex.error, hasPendingRegex: !!regex });
      if (error) return onError(error);
    }
    const command = pendingUpload(assets, kind);
    if (!command) return;
    if (kind === "worldbook" && worldbookEstimateDirty) {
      const ok = await options.confirmDraft({
        title: "放弃未保存的估算并上传世界书？",
        description: "保存新世界书后将以已保存的估算和新文件为准。",
        confirmLabel: "继续上传",
        tone: "danger",
        dedupeKey: "draft-upload-worldbook-estimate",
      });
      if (!ok) return;
    }
    const success =
      kind === "worldbook"
        ? "世界书已保存到当前草稿版本。"
        : kind === "start"
          ? "开局设定包已标准化并保存到当前草稿版本。"
          : regex && regex.length > 1
            ? `已合并 ${regex.length} 个正则文件并保存到当前草稿版本。`
            : "正则已保存到当前草稿版本。";
    if (!workingVersionId || busy || readOnly || assets.parsingAssets > 0) return;
    const scope = captureDraftFlushScope(options);
    setSavingAsset(kind);
    try {
      await withEditableTarget(options, scope, (target) =>
        runRecoverableDraftFlush(options, scope, target, { kind: "one", command, success }),
      );
    } finally {
      if (scope.session === getSessionGeneration()) setSavingAsset(null);
    }
  }

  async function uploadCover(): Promise<void> {
    const pending = cover.pending;
    if (!pending || !workingVersionId || busy || readOnly) return;
    const scope = captureDraftFlushScope(options);
    const { session, isCurrent } = scope;
    setBusy(true);
    let forked = false;
    try {
      const target = await ensureEditableVersion(options, scope);
      if (!target || !isCurrent() || !cover.isCurrent()) return;
      forked = target.forked;
      const result = await uploadCoverFile(
        entry.project.id,
        target.versionId,
        target.rowVersion,
        pending.file,
        cover.crop,
      );
      if (!isCurrent() || !cover.isCurrent()) return;
      setRowVersion((current) => Math.max(current, result.rowVersion));
      if (!result.coverCrop) throw new Error("封面构图未返回，请重试。");
      onCoverUploaded(pending.file, result.r2Key, result.coverCrop);
      cover.clear();
      onNotice(forked ? "已创建新版本，封面和构图已保存。" : "封面和构图已保存。");
      await onRefresh().catch(() => undefined);
    } catch (reason) {
      if (isCurrent()) {
        onError(formatUserError(reason));
        if (forked) void onRefresh().catch(() => undefined);
      }
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  return {
    savingAsset,
    deleteSavedEntry: (...args: Parameters<typeof deleteSavedEntry>) => options.begin(() => deleteSavedEntry(...args)),
    upload: (kind: Parameters<typeof upload>[0]) => options.begin(() => upload(kind)),
    uploadCover: () => options.begin(uploadCover),
  };
}

export function useDraftSubmissionActions(options: DraftSubmissionOptions) {
  const uploads = useDraftUploadActions(options);
  const {
    entry,
    form,
    workingVersionId,
    rowVersion,
    setRowVersion,
    busy,
    setBusy,
    readOnly,
    ensureEditableVersion,
    worldbookEstimateDirty,
    cover,
    assets,
    intent,
    checkPending,
    refreshSubmissions,
    setConfirm,
    onWithdrawn,
    onRefresh,
    onNotice,
    onError,
  } = options;

  // A manual fork changes both the editable version and the review banner.
  // Do not unlock either from the old row if the follow-up read fails.
  async function openCreatedVersion(
    version: Awaited<ReturnType<typeof api.createVersion>>,
    notice: string,
    isCurrent: () => boolean,
  ) {
    const fresh = await readDraft(entry.project.id).catch(() => undefined);
    if (!isCurrent()) return;
    const status = verifyProjectWrite(fresh ? [fresh] : [], { id: entry.project.id, ...version });
    if (fresh && status === "confirmed") {
      options.setRecovery(null);
      await onRefresh({ confirmed: fresh });
      if (isCurrent()) onNotice(notice);
      return;
    }
    options.setRecovery({
      message:
        status === "superseded"
          ? "新版本已创建，项目又有更新。请返回「我的项目」重新打开核对。"
          : "新版本已创建，暂时无法读取该草稿。请核对新版本，无需重新创建。",
      verifyLabel: "核对新版本",
      resumeOnly: true,
      verify: async () => {
        if (!isCurrent()) return;
        setBusy(true);
        try {
          await openCreatedVersion(version, notice, isCurrent);
        } finally {
          if (isCurrent()) setBusy(false);
        }
      },
    });
  }

  async function createVersion(confirmNewVersion?: () => Promise<boolean>): Promise<void> {
    if (busy) return;
    const scope = captureDraftFlushScope(options);
    const { isCurrent } = scope;
    if (workingVersionId && readOnly) {
      if (!confirmNewVersion || !(await options.confirmDraft(confirmNewVersion)) || !isCurrent()) return;
    } else {
      if (readOnly || !form.projectType || (workingVersionId && !options.offerFork)) return;
      if (assets.parsingAssets > 0 || cover.checking) return;
      if (options.metadataFeedback.first) return options.metadataFeedback.locate();
    }
    const notice = workingVersionId ? "已创建新版本，现在可以修改资料与上传文件。" : "已创建新版本，现在可以上传文件。";
    await withEditableTarget(
      options,
      scope,
      (target) => openCreatedVersion(target, notice, isCurrent),
      readOnly ? "manual" : undefined,
    );
  }

  async function save() {
    if (busy || !workingVersionId || readOnly || assets.parsingAssets > 0 || cover.checking) return;
    if (!hasPendingDraftChanges(options)) return;
    if (!form.projectType) return onError("请选择主要分类后再保存。");
    if (options.metadataFeedback.first) return options.metadataFeedback.locate();
    if (assets.pending.regex) {
      const error = regexUploadBlockReason({ regexError: assets.slots.regex.error, hasPendingRegex: true });
      if (error) return onError(error);
    }
    await saveDraft(null);
  }

  async function sendSubmission() {
    if (busy || !intent) return setConfirm(false);
    await saveDraft(intent);
  }

  async function saveDraft(submission: DraftSubmissionOptions["intent"]) {
    const scope = captureDraftFlushScope(options);
    if (assets.pending.worldbook && worldbookEstimateDirty) {
      const ok = await options.confirmDraft({
        title: submission ? "继续提交审核？" : "继续保存草稿？",
        description: "保存新世界书后将以已保存的估算和新文件为准。",
        confirmLabel: submission ? "继续并提交" : "继续并保存",
        dedupeKey: submission ? "draft-submit-worldbook-estimate" : "draft-save-worldbook-estimate",
      });
      if (!ok || !scope.isCurrent()) return;
    }
    if (submission) setConfirm(false);
    function submitted(versionId: string) {
      options.setSubmittedVersionId(versionId);
      refreshSubmissions();
    }
    await withEditableTarget(options, scope, (target) =>
      runRecoverableDraftFlush(options, scope, target, submission ? { ...submission, submitted } : { kind: "save" }),
    );
  }

  // The banner operates on saved data. Keep its controls disabled without
  // reporting a clean draft as dirty while a successor version is opening.
  const [bannerBusy, setBannerBusy] = useState(false);
  const [pendingWithdraw, setPendingWithdraw] = useState<{
    action: WithdrawalAction;
    submission: AuthorSubmission;
    rowVersion: number;
    workingVersionId: string | null;
    session: number;
  } | null>(null);

  function withdrawalExpired(submission: AuthorSubmission) {
    const first = options.submissions[0];
    const latest = entry.latestSubmission;
    const replaced = latest?.id !== submission.id || (first && first.id !== submission.id);
    if (!replaced && !resolvedReview(submission, latest) && !resolvedReview(submission, first)) return false;
    setPendingWithdraw(null);
    onNotice(replaced ? "提交记录已更新，请重新核对后再操作。" : "这次提交已处理，无需撤回。");
    return true;
  }

  function requestWithdrawal(intent: "edit" | "only" | "history", submission = entry.latestSubmission) {
    if (busy || bannerBusy || !submission || withdrawalExpired(submission)) return;
    const action = intent === "edit" ? (projectState(entry).draft ? "reuse" : "create") : intent;
    setPendingWithdraw({ action, submission, rowVersion, workingVersionId, session: getSessionGeneration() });
  }

  async function confirmWithdrawSubmission(): Promise<void> {
    if (!pendingWithdraw || busy || bannerBusy) return;
    const { action, submission } = pendingWithdraw;
    if (withdrawalExpired(submission)) return;
    const scope = captureDraftFlushScope(options);
    const { session, isCurrent } = scope;
    const id = entry.project.id;
    if (
      !isCurrent() ||
      pendingWithdraw.session !== session ||
      pendingWithdraw.rowVersion !== rowVersion ||
      pendingWithdraw.workingVersionId !== workingVersionId ||
      (action !== "history" && (entry.rowVersion !== rowVersion || entry.workingVersionId !== workingVersionId))
    ) {
      setPendingWithdraw(null);
      onNotice("项目状态已变化，请重新核对后再操作。");
      return;
    }
    const setWithdrawing = action === "history" ? setBusy : setBannerBusy;
    setWithdrawing(true);
    try {
      const result = await sendDraftWrite(id, rowVersion, async () => {
        const receipt = await api.withdrawSubmission(id, submission.id, rowVersion);
        if (receipt.submissionId !== submission.id || receipt.status !== "superseded" || !receipt.withdrawnAt)
          throw new Error();
        return receipt;
      });
      if (!isCurrent()) return;
      setRowVersion(result.rowVersion);
      setPendingWithdraw(null);
      onWithdrawn(id, result);
      if (action === "history") {
        refreshSubmissions();
        await onRefresh();
        if (isCurrent()) onNotice("提交已撤回，线上公开版本不受影响。");
        return;
      }
      if (action === "create") {
        const target = await ensureEditableVersion(options, scope, { withdrawnAtRow: result.rowVersion });
        if (target && isCurrent()) await openCreatedVersion(target, withdrawalNotice, isCurrent);
        return;
      }
      onNotice(action === "reuse" ? "已撤回上次提交，可继续编辑现有草稿。" : "本次提交已撤回，线上公开版本不受影响。");
      await onRefresh();
    } finally {
      if (session === getSessionGeneration()) setWithdrawing(false);
    }
  }

  function submit(): void {
    if (busy || assets.parsingAssets > 0 || cover.checking || checkPending || !workingVersionId || readOnly) return;
    assets.setSubmitNotice(null);
    setConfirm(true);
  }

  return {
    ...uploads,
    createVersion: (confirm?: () => Promise<boolean>) => options.begin(() => createVersion(confirm)),
    save: () => options.begin(save),
    sendSubmission: () => options.begin(sendSubmission),
    submit,
    requestWithdrawal,
    bannerBusy,
    pendingWithdraw,
    cancelWithdrawal: () => setPendingWithdraw(null),
    confirmWithdrawSubmission: () => options.begin(confirmWithdrawSubmission),
  };
}
