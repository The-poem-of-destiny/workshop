import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, type AuthorSubmission, api, formatUserError, getSessionGeneration } from "../../../api";
import { metadataPayload, type ProjectForm } from "../projectMetadata";
import type { LocalCheck } from "./checker";
import {
  AmbiguousDraftUploadError,
  type DraftFlushOptions,
  enterAmbiguousUploadRecovery,
  flushPendingDraftAssets,
  hasPendingDraftChanges,
  hasRemainingDraftFilesAfter,
  skipAfterKind,
} from "./draftFlush";
import {
  type DraftCommand,
  type EditorRefresh,
  noteWrite,
  outcomeUnknown,
  type Recovery,
  readBack,
} from "./draftWrite";
import type { EditableVersionTarget } from "./lazyVersionFork";
import { mergedRegexUpload } from "./preview";
import type { useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { MetadataFeedback } from "./useMetadataFeedback";
import type { usePendingCover } from "./usePendingImage";

interface DraftSubmissionOptions {
  metadataFeedback: MetadataFeedback;
  entry: AuthorProject;
  form: ProjectForm;
  savedEstimateForm: ProjectForm["authorTokenEstimate"];
  previousEstimate: AuthorProject["authorTokenEstimate"];
  workingVersionId: string | null;
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
  rowVersion: number;
  setRowVersion: Dispatch<SetStateAction<number>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  readOnly: boolean;
  ensureEditableVersion: () => Promise<EditableVersionTarget | null>;
  dirty: boolean;
  metadataDirty: boolean;
  galleryPending: boolean;
  worldbookEstimateDirty: boolean;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
  onEntryDeleted: (versionId: string) => void;
  cover: ReturnType<typeof usePendingCover>;
  assets: ReturnType<typeof useDraftAssetSelection>;
  check: LocalCheck | null;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  onCoverUploaded: (file: File, key: string, crop: CoverCrop) => void;
  setHistoryNonce: Dispatch<SetStateAction<number>>;
  setSubmittedVersionId: Dispatch<SetStateAction<string | null>>;
  setConfirm: Dispatch<SetStateAction<null | { kind: "warn" | "block" | "missing" | "pass" }>>;
  pendingWithdraw: AuthorSubmission | null;
  setPendingWithdraw: Dispatch<SetStateAction<AuthorSubmission | null>>;
  saved: ProjectForm;
  coverUrl: string | null;
  setRecovery: (next: Recovery | null) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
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
  let running = false;
  function apply(rowVersion: number, estimate: AuthorProject["authorTokenEstimate"]) {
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
      } else if (command.kind === "regex") assets.setRegexUploaded(true);
      else assets.setStartUploaded(true);
    }
    assets.setSubmitNotice(null);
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
        apply(result.rowVersion, result.authorTokenEstimate);
        await onRefresh({ confirmed: result });
        if (active())
          onNotice(submit ? "已查到本版的送审记录，无需重复提交。" : "服务器已保存相同内容，无需重新上传。");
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
      apply(result.rowVersion, "authorTokenEstimate" in result ? result.authorTokenEstimate : undefined);
      if (submit) void api.reportProjectChange(id, versionId).catch(() => undefined);
      onNotice(success);
      await onRefresh({ written: success, id, versionId, rowVersion: result.rowVersion });
    } catch (reason) {
      if (!active()) return;
      if (!retry && !outcomeUnknown(reason)) {
        clearMarker();
        onError(formatUserError(reason));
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

  async function runAssetUpload(command: Exclude<DraftCommand, { kind: "submit" }>, success: string): Promise<void> {
    if (!workingVersionId || busy || readOnly || assets.parsingAssets > 0) return;
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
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
    if (
      worldbookEstimateDirty &&
      !window.confirm("保存新世界书后将以已保存的估算和新文件为准。确定放弃未保存的估算？")
    ) {
      return;
    }
    await runAssetUpload({ kind: "worldbook", file: assets.worldbook.file }, "世界书已保存到当前草稿版本。");
  }

  async function uploadRegex(): Promise<void> {
    const selected = assets.regexAssets;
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
      if (forked) await onRefresh().catch(() => undefined);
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

  return { pendingUpload, deleteSavedEntry, uploadWorldbook, uploadRegex, uploadStart, uploadCover };
}

async function flushAndSubmit(
  options: DraftSubmissionOptions,
  workingVersionId: string,
  initialRowVersion: number,
  forkedBeforeFlush: boolean,
  submitCommand: DraftCommand,
): Promise<void> {
  const { entry, assets, setBusy, setRowVersion, setRecovery, onWorldbookEstimate, onRefresh, onError } = options;
  const session = getSessionGeneration();
  const generation = assets.assetGeneration.current;
  const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
  const selectionVer = assets.selectionVersion.current;

  async function runFlushAndSubmit(startRowVersion: number, flushOptions?: DraftFlushOptions): Promise<boolean> {
    const progress = { mutated: forkedBeforeFlush, rowVersion: startRowVersion };
    try {
      const result = await flushPendingDraftAssets(
        options,
        workingVersionId,
        startRowVersion,
        selectionVer,
        isCurrent,
        progress,
        flushOptions,
      );
      if (result === null || !isCurrent()) return false;
      await runDraftWrite(options, submitCommand, "已提交审核。", {
        versionId: workingVersionId,
        before: result.rowVersion,
        skipBusyCheck: true,
        flushedBeforeSubmit: true,
        forkedBeforeWrite: forkedBeforeFlush,
      });
      return true;
    } catch (reason) {
      if (!isCurrent()) return false;
      if (reason instanceof AmbiguousDraftUploadError) {
        enterAmbiguousUploadRecovery({
          err: reason,
          entry,
          workingVersionId,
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
          onConfirmedContinue: async (nextRowVersion, _confirmed, nextSavedForm) => {
            if (!hasRemainingDraftFilesAfter(assets, reason.kind)) {
              await runDraftWrite(options, submitCommand, "已提交审核。", {
                versionId: workingVersionId,
                before: nextRowVersion,
                skipBusyCheck: true,
                flushedBeforeSubmit: true,
                forkedBeforeWrite: forkedBeforeFlush,
              });
              return;
            }
            await runFlushAndSubmit(nextRowVersion, {
              ...skipAfterKind(reason.kind),
              savedOverride: nextSavedForm,
              coverUrlOverride: reason.coverUrl,
            });
          },
        });
        return false;
      }
      if (!options.metadataFeedback.reject(reason)) onError(formatUserError(reason));
      if (outcomeUnknown(reason)) {
        noteWrite(entry.project.id, progress.rowVersion);
        void onRefresh().catch(() => undefined);
      } else if (progress.mutated) {
        void onRefresh().catch(() => {
          noteWrite(entry.project.id, Math.max(0, progress.rowVersion - 1));
        });
      }
      return false;
    }
  }

  setBusy(true);
  let submitted = false;
  try {
    submitted = await runFlushAndSubmit(initialRowVersion);
  } finally {
    if (!submitted && session === getSessionGeneration()) setBusy(false);
  }
}

export function useDraftSubmissionActions(options: DraftSubmissionOptions) {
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
    if (busy || !workingVersionId || readOnly || galleryPending || assets.parsingAssets > 0 || cover.checking) {
      setConfirm(null);
      return;
    }
    if (!form.projectType) {
      setConfirm(null);
      onError("请选择主要分类后再提交审核。");
      return;
    }
    if (options.metadataFeedback.first) {
      setConfirm(null);
      options.metadataFeedback.locate();
      return;
    }
    if (
      assets.worldbook &&
      !assets.worldbookUploaded &&
      worldbookEstimateDirty &&
      !window.confirm("保存新世界书后将以已保存的估算和新文件为准。确定继续并提交审核？")
    ) {
      return;
    }

    const needsFlush = hasPendingDraftChanges(options);
    setConfirm(null);
    const submitCommand: DraftCommand = {
      kind: "submit",
      body: {
        gate: check?.gate,
        checkerVersion: check ? `${check.report.engine}/${check.report.policyVersion}` : undefined,
      },
    };
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    setBusy(true);
    let handedOff = false;
    try {
      const target = await ensureEditableVersion();
      if (!target || !isCurrent()) return;
      handedOff = true;
      if (needsFlush) {
        await flushAndSubmit(options, target.versionId, target.rowVersion, target.forked, submitCommand);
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
    if (busy || assets.parsingAssets > 0 || cover.checking || !workingVersionId || readOnly) return;
    assets.setSubmitNotice(null);
    if (!check) setConfirm({ kind: "missing" });
    else if (check.gate === "block") setConfirm({ kind: "block" });
    else if (check.gate === "warn" || check.warnings.length > 0) setConfirm({ kind: "warn" });
    else setConfirm({ kind: "pass" });
  }

  return { ...uploads, createFirstVersion, sendSubmission, confirmWithdrawSubmission, submit };
}
