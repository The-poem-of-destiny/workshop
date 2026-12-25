import { type Dispatch, type SetStateAction, useState } from "react";
import { type AuthorProject, type AuthorSubmission, api, formatUserError, getSessionGeneration } from "../../../api";
import { useConfirm } from "../../../components/ui/confirm-dialog";
import { metadataPayload } from "../projectMetadata";
import type { LocalCheck } from "./checker";
import {
  captureDraftFlushScope,
  type DraftFlushOperation,
  hasPendingDraftChanges,
  readbackTokenNotice,
  runRecoverableDraftFlush,
  unmatchedTokenNotice,
} from "./draftFlush";
import { type DraftCommand, noteWrite, outcomeUnknown, readBack } from "./draftWrite";
import type { EditableVersionTarget } from "./lazyVersionFork";
import { mergedRegexUpload } from "./preview";
import { draftFileErrorBlockReason, regexUploadBlockReason } from "./regexSelection";
import type { MetadataFeedback } from "./useMetadataFeedback";

interface DraftSubmissionOptions extends DraftFlushOperation {
  metadataFeedback: MetadataFeedback;
  previousEstimate: AuthorProject["authorTokenEstimate"];
  workingVersionId: string | null;
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
  rowVersion: number;
  busy: boolean;
  readOnly: boolean;
  ensureEditableVersion: () => Promise<EditableVersionTarget | null>;
  dirty: boolean;
  galleryPending: boolean;
  onEntryDeleted: (versionId: string) => void;
  check: LocalCheck | null;
  checkPending?: boolean;
  setHistoryNonce: Dispatch<SetStateAction<number>>;
  setSubmittedVersionId: Dispatch<SetStateAction<string | null>>;
  setConfirm: Dispatch<SetStateAction<boolean>>;
  pendingWithdraw: AuthorSubmission | null;
  setPendingWithdraw: Dispatch<SetStateAction<AuthorSubmission | null>>;
  onNotice: (message: string) => void;
}

function runDraftWrite(
  options: DraftSubmissionOptions,
  command: DraftCommand,
  success: string,
  writeOpts?: {
    versionId?: string;
    before?: number;
    skipBusyCheck?: boolean;
    flushedBeforeSubmit?: boolean;
    forkedBeforeWrite?: boolean;
    tokenNotice?: string;
  },
) {
  const { entry, setBusy, setRecovery, assets, onRefresh, onNotice, onError } = options;
  const before = writeOpts?.before ?? options.rowVersion;
  const resolvedVersionId = writeOpts?.versionId ?? options.workingVersionId;
  if (
    !resolvedVersionId ||
    (!writeOpts?.skipBusyCheck && options.busy) ||
    options.readOnly ||
    assets.parsingAssets > 0
  ) {
    return;
  }
  const versionId: string = resolvedVersionId;
  const id = entry.project.id;
  const session = getSessionGeneration(),
    generation = assets.assetGeneration.current,
    selection = assets.selectionVersion.current;
  const active = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
  const clearMarker = noteWrite(id, before);
  const submit = command.kind === "submit";
  const carriedNotice = writeOpts?.tokenNotice ?? "";
  let running = false;
  function apply(rowVersion: number, estimate: AuthorProject["authorTokenEstimate"], tokenNotice: string) {
    clearMarker();
    setRecovery(null);
    options.setRowVersion((n) => Math.max(n, rowVersion));
    if (submit) {
      options.setSubmittedVersionId(versionId);
      options.setHistoryNonce((n) => n + 1);
    } else if (selection === assets.selectionVersion.current) {
      if (command.kind === "worldbook") {
        assets.setWorldbookUploaded(true);
        if (estimate !== undefined) options.onWorldbookEstimate(estimate);
        assets.setSubmitNotice(tokenNotice || null);
      } else if (command.kind === "regex") assets.setRegexUploaded(true);
      else assets.setStartUploaded(true);
    }
  }

  async function verify() {
    if (running || !active()) return;
    running = true;
    setBusy(true);
    try {
      const result = await readBack(command, entry, versionId, before, options.saved, options.coverUrl, active);
      if (!active()) return;
      if (result === "unchanged") {
        setRecovery({
          submit,
          message: "仍读到原版本，上次请求可能还在处理。可再次核对，或按原版本重试。",
          verify,
          retry: () => send(true),
        });
      } else if (result === "changed") {
        setRecovery({
          submit,
          message: "服务器上的草稿与本次操作不符，未覆盖任何资料。请复制未保存的文字，再返回列表重新打开项目核对。",
          verify,
        });
      } else if ("history" in result) {
        // Never adopt the newer version or its write lock in this editor.
        setRecovery({ submit, message: result.history, verify });
      } else {
        const tokenNotice = readbackTokenNotice(command.kind, options.saved.authorTokenEstimate, result);
        apply(result.rowVersion, result.authorTokenEstimate, tokenNotice);
        await onRefresh({ confirmed: result });
        if (active())
          onNotice(
            (submit ? "已查到本版的送审记录，无需重复提交。" : "服务器已保存相同内容，无需重新上传。") +
              carriedNotice +
              tokenNotice,
          );
      }
    } catch {
      if (active())
        setRecovery({ submit, message: "暂时读不到服务器上的草稿。请稍后重新核对，不会重复写入。", verify });
    } finally {
      running = false;
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  async function send(retry = false) {
    if (running || !active()) return;
    running = true;
    setBusy(true);
    try {
      const result =
        command.kind === "submit"
          ? await api.submitProject(id, versionId, before, command.body)
          : await api.uploadFile(id, versionId, before, command.kind, command.file);
      if (!active()) return;
      if (!result || result.rowVersion !== before + 1) throw new Error();
      const tokenNotice = unmatchedTokenNotice(result);
      apply(result.rowVersion, "authorTokenEstimate" in result ? result.authorTokenEstimate : undefined, tokenNotice);
      if (submit) void api.reportProjectChange(id, versionId).catch(() => undefined);
      const notice = success + carriedNotice + tokenNotice;
      onNotice(notice);
      await onRefresh({ written: notice, id, versionId, rowVersion: result.rowVersion });
    } catch (reason) {
      if (!active()) return;
      if (!retry && !outcomeUnknown(reason)) {
        clearMarker();
        onError(formatUserError(reason) + carriedNotice);
        if (writeOpts?.flushedBeforeSubmit || writeOpts?.forkedBeforeWrite) {
          void onRefresh().catch(() => {
            noteWrite(id, Math.max(0, before - 1));
          });
        }
      } else {
        onError("");
        setRecovery({
          submit,
          message: retry
            ? "重试后仍需核对服务器记录，请勿重复操作。"
            : submit
              ? "未收到送审结果。请先核对，避免重复提交。"
              : "未收到上传结果。请先核对，避免重复上传。",
          verify,
        });
      }
    } finally {
      running = false;
      if (session === getSessionGeneration()) setBusy(false);
    }
  }
  return send();
}
function useDraftUploadActions(options: DraftSubmissionOptions) {
  const {
    entry,
    workingVersionId,
    rowVersion,
    setRowVersion,
    busy,
    setBusy,
    readOnly,
    ensureEditableVersion,
    dirty,
    cover,
  } = options;
  const { assets, setWorkingVersionId, uploadCoverFile, onCoverUploaded, onRefresh, onNotice, onError } = options;
  const { worldbookEstimateDirty, onWorldbookEstimate, onEntryDeleted } = options;
  const confirm = useConfirm();
  const [savingAsset, setSavingAsset] = useState<"worldbook" | "regex" | "start" | null>(null);

  async function runAssetUpload(command: Exclude<DraftCommand, { kind: "submit" }>, success: string): Promise<void> {
    if (!workingVersionId || busy || readOnly || assets.parsingAssets > 0) return;
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    setSavingAsset(command.kind);
    setBusy(true);
    let handedOff = false;
    try {
      const target = await ensureEditableVersion();
      if (!target || !isCurrent()) return;
      handedOff = true;
      await runDraftWrite(options, command, target.forked ? `已创建新版本，${success}` : success, {
        versionId: target.versionId,
        before: target.rowVersion,
        skipBusyCheck: true,
        forkedBeforeWrite: target.forked,
      });
    } catch (reason) {
      if (!isCurrent()) return;
      if (!options.metadataFeedback.reject(reason)) onError(formatUserError(reason));
      if (outcomeUnknown(reason)) {
        noteWrite(entry.project.id, rowVersion);
        void onRefresh().catch(() => undefined);
      }
    } finally {
      if (session === getSessionGeneration()) setSavingAsset(null);
      if (!handedOff && session === getSessionGeneration()) setBusy(false);
    }
  }

  async function deleteSavedEntry(kind: "worldbook" | "regex" | "start", key: string): Promise<void> {
    if (!workingVersionId || busy || readOnly || dirty) return;
    const generation = assets.assetGeneration.current;
    const session = getSessionGeneration();
    const isCurrent = () => generation === assets.assetGeneration.current && session === getSessionGeneration();
    setBusy(true);
    let forked = false;
    try {
      const target = await ensureEditableVersion();
      if (!target || !isCurrent()) return;
      forked = target.forked;
      const result = await api.deleteProjectEntry(entry.project.id, target.versionId, target.rowVersion, kind, key);
      if (!isCurrent()) return;
      if (result.authorTokenEstimate !== undefined) onWorldbookEstimate(result.authorTokenEstimate);
      setRowVersion(result.rowVersion);
      setWorkingVersionId(result.versionId);
      onEntryDeleted(result.versionId);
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

  async function uploadWorldbook(): Promise<void> {
    if (!assets.worldbook || !workingVersionId || busy || readOnly) return;
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    if (worldbookEstimateDirty) {
      const ok = await confirm({
        title: "放弃未保存的估算并上传世界书？",
        description: "保存新世界书后将以已保存的估算和新文件为准。",
        confirmLabel: "继续上传",
        tone: "danger",
        dedupeKey: "draft-upload-worldbook-estimate",
      });
      if (!ok || session !== getSessionGeneration() || generation !== assets.assetGeneration.current) return;
    }
    await runAssetUpload({ kind: "worldbook", file: assets.worldbook.file }, "世界书已保存到当前草稿版本。");
  }

  async function uploadRegex(): Promise<void> {
    const selected = assets.regexAssets;
    const regexBlock = regexUploadBlockReason({
      regexError: assets.regexError,
      hasPendingRegex: selected.length > 0,
    });
    if (regexBlock) {
      onError(regexBlock);
      return;
    }
    const file = mergedRegexUpload(selected);
    if (!file) return;
    await runAssetUpload(
      { kind: "regex", file },
      selected.length > 1 ? `已合并 ${selected.length} 个正则文件并保存到当前草稿版本。` : "正则已保存到当前草稿版本。",
    );
  }

  async function uploadStart(): Promise<void> {
    if (!assets.startAsset) return;
    await runAssetUpload({ kind: "start", file: assets.startAsset.file }, "开局设定包已标准化并保存到当前草稿版本。");
  }

  async function uploadCover(): Promise<void> {
    const pending = cover.pending;
    if (!pending || !workingVersionId || busy || readOnly) return;
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    setBusy(true);
    let forked = false;
    try {
      const target = await ensureEditableVersion();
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

  const pendingUpload =
    assets.worldbook && !assets.worldbookUploaded
      ? { label: "世界书", run: uploadWorldbook }
      : assets.regexAssets.length && !assets.regexUploaded
        ? { label: "正则", run: uploadRegex }
        : assets.startAsset && !assets.startUploaded
          ? { label: "开局设定", run: uploadStart }
          : null;

  return { savingAsset, pendingUpload, deleteSavedEntry, uploadWorldbook, uploadRegex, uploadStart, uploadCover };
}

async function flushAndSubmit(
  options: DraftSubmissionOptions,
  target: EditableVersionTarget,
  submitCommand: DraftCommand,
): Promise<void> {
  const scope = captureDraftFlushScope(options.assets);
  options.setBusy(true);
  let submitted = false;
  try {
    submitted = await runRecoverableDraftFlush(options, scope, target, {
      reject: options.metadataFeedback.reject,
      onComplete: async (result) => {
        await runDraftWrite(options, submitCommand, "已提交审核。", {
          versionId: target.versionId,
          before: result.rowVersion,
          skipBusyCheck: true,
          flushedBeforeSubmit: true,
          forkedBeforeWrite: target.forked,
          ...(result.tokenNotice ? { tokenNotice: result.tokenNotice } : {}),
        });
      },
    });
  } finally {
    if (!submitted && scope.session === getSessionGeneration()) options.setBusy(false);
  }
}

export function useDraftSubmissionActions(options: DraftSubmissionOptions) {
  const confirm = useConfirm();
  const uploads = useDraftUploadActions(options);
  const {
    entry,
    form,
    workingVersionId,
    setWorkingVersionId,
    rowVersion,
    setRowVersion,
    busy,
    setBusy,
    readOnly,
    ensureEditableVersion,
    galleryPending,
    worldbookEstimateDirty,
    cover,
    assets,
    check,
    checkPending,
    setHistoryNonce,
    setConfirm,
    pendingWithdraw,
    setPendingWithdraw,
    onRefresh,
    onNotice,
    onError,
  } = options;

  async function createFirstVersion(): Promise<void> {
    if (busy || !form.projectType) return;
    if (options.metadataFeedback.first) return options.metadataFeedback.locate();
    setBusy(true);
    try {
      const result = await api.createVersion(entry.project.id, rowVersion, metadataPayload(form));
      setWorkingVersionId(result.versionId);
      setRowVersion(result.rowVersion);
      assets.reset();
      await onRefresh();
      onNotice("已创建新版本，现在可以上传文件。");
    } catch (reason) {
      if (!options.metadataFeedback.reject(reason)) onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function sendSubmission(): Promise<void> {
    if (
      busy ||
      !workingVersionId ||
      readOnly ||
      galleryPending ||
      assets.parsingAssets > 0 ||
      cover.checking ||
      checkPending
    ) {
      setConfirm(false);
      return;
    }
    if (!form.projectType) {
      setConfirm(false);
      onError("请选择主要分类后再提交审核。");
      return;
    }
    if (options.metadataFeedback.first) {
      setConfirm(false);
      options.metadataFeedback.locate();
      return;
    }
    const fileBlock = draftFileErrorBlockReason({
      worldbookError: assets.worldbookError,
      regexError: assets.regexError,
      startError: assets.startError,
      hasPendingRegex: assets.regexAssets.length > 0,
    });
    if (fileBlock) {
      setConfirm(false);
      onError(fileBlock);
      return;
    }
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    if (assets.worldbook && !assets.worldbookUploaded && worldbookEstimateDirty) {
      const ok = await confirm({
        title: "继续提交审核？",
        description: "保存新世界书后将以已保存的估算和新文件为准。",
        confirmLabel: "继续并提交",
        dedupeKey: "draft-submit-worldbook-estimate",
      });
      if (!ok || !isCurrent()) return;
    }

    const needsFlush = hasPendingDraftChanges(options);
    setConfirm(false);
    const submitCommand: DraftCommand = {
      kind: "submit",
      body: {
        gate: check?.gate,
        checkerVersion: check ? `${check.report.engine}/${check.report.policyVersion}` : undefined,
      },
    };
    setBusy(true);
    let handedOff = false;
    try {
      const target = await ensureEditableVersion();
      if (!target || !isCurrent()) return;
      handedOff = true;
      if (needsFlush) {
        await flushAndSubmit(options, target, submitCommand);
        return;
      }
      await runDraftWrite(options, submitCommand, "已提交审核。", {
        versionId: target.versionId,
        before: target.rowVersion,
        skipBusyCheck: true,
        flushedBeforeSubmit: false,
        forkedBeforeWrite: target.forked,
      });
    } catch (reason) {
      if (!isCurrent()) return;
      if (!options.metadataFeedback.reject(reason)) onError(formatUserError(reason));
      if (outcomeUnknown(reason)) {
        noteWrite(entry.project.id, rowVersion);
        void onRefresh().catch(() => undefined);
      }
    } finally {
      if (!handedOff && session === getSessionGeneration()) setBusy(false);
    }
  }

  async function confirmWithdrawSubmission(): Promise<void> {
    if (!pendingWithdraw || busy) return;
    const submission = pendingWithdraw;
    setBusy(true);
    try {
      const result = await api.withdrawSubmission(entry.project.id, submission.id, rowVersion);
      setRowVersion(result.rowVersion);
      setPendingWithdraw(null);
      setHistoryNonce((value) => value + 1);
      await onRefresh();
      onNotice("提交已撤回，线上公开版本不受影响。");
    } finally {
      setBusy(false);
    }
  }

  function submit(): void {
    if (busy || assets.parsingAssets > 0 || cover.checking || checkPending || !workingVersionId || readOnly) return;
    assets.setSubmitNotice(null);
    setConfirm(true);
  }

  return { ...uploads, createFirstVersion, sendSubmission, confirmWithdrawSubmission, submit };
}
