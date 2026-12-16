import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, type AuthorSubmission, api, formatUserError, getSessionGeneration } from "../../../api";
import { metadataPayload, type ProjectForm } from "../projectMetadata";
import type { runLocalCheck } from "./checker";
import {
  type DraftCommand,
  type EditorRefresh,
  noteWrite,
  outcomeUnknown,
  type Recovery,
  readBack,
} from "./draftWrite";
import { mergedRegexUpload } from "./preview";
import type { useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { MetadataFeedback } from "./useMetadataFeedback";
import type { usePendingCover } from "./usePendingImage";

interface DraftSubmissionOptions {
  metadataFeedback: MetadataFeedback;
  entry: AuthorProject;
  form: ProjectForm;
  workingVersionId: string | null;
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
  rowVersion: number;
  setRowVersion: Dispatch<SetStateAction<number>>;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  workingVersionFrozen: boolean;
  dirty: boolean;
  metadataDirty: boolean;
  worldbookEstimateDirty: boolean;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
  onEntryDeleted: (versionId: string) => void;
  cover: ReturnType<typeof usePendingCover>;
  assets: ReturnType<typeof useDraftAssetSelection>;
  check: ReturnType<typeof runLocalCheck>;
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

function buildPendingUploadNotice(flags: {
  metadataDirty: boolean;
  coverPending: boolean;
  worldbookPending: boolean;
  regexPending: boolean;
  startPending: boolean;
}): string | null {
  const pendingUploads: string[] = [];
  if (flags.metadataDirty) pendingUploads.push("未保存的资料修改（请先点左侧「保存草稿资料」）");
  if (flags.coverPending) pendingUploads.push("待上传的封面");
  if (flags.worldbookPending) pendingUploads.push("待上传的世界书");
  if (flags.regexPending) pendingUploads.push("待上传的正则");
  if (flags.startPending) pendingUploads.push("待上传的开局设定");
  return pendingUploads.length > 0 ? `请先完成保存或上传后再提交审核：${pendingUploads.join("、")}。` : null;
}

function runDraftWrite(options: DraftSubmissionOptions, command: DraftCommand, success: string) {
  const { entry, rowVersion: before, setBusy, setRecovery, assets, onRefresh, onNotice, onError } = options;
  if (!options.workingVersionId || options.busy || options.workingVersionFrozen || assets.parsingAssets > 0) return;
  const versionId = options.workingVersionId;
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
      if (active()) setBusy(false);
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
      if (active()) setBusy(false);
    }
  }
  return send();
}

function useDraftUploadActions(options: DraftSubmissionOptions) {
  const { entry, workingVersionId, rowVersion, setRowVersion, busy, setBusy, workingVersionFrozen, dirty, cover } =
    options;
  const { assets, setWorkingVersionId, uploadCoverFile, onCoverUploaded, onRefresh, onNotice, onError } = options;
  const { worldbookEstimateDirty, onWorldbookEstimate, onEntryDeleted } = options;

  async function deleteSavedEntry(kind: "worldbook" | "regex" | "start", key: string): Promise<void> {
    if (!workingVersionId || busy || workingVersionFrozen || dirty) return;
    const generation = assets.assetGeneration.current;
    const session = getSessionGeneration();
    const isCurrent = () => generation === assets.assetGeneration.current && session === getSessionGeneration();
    setBusy(true);
    try {
      const result = await api.deleteProjectEntry(entry.project.id, workingVersionId, rowVersion, kind, key);
      if (!isCurrent()) return;
      if (result.authorTokenEstimate !== undefined) onWorldbookEstimate(result.authorTokenEstimate);
      setRowVersion(result.rowVersion);
      setWorkingVersionId(result.versionId);
      onEntryDeleted(result.versionId);
      assets.reset();
      const refreshGeneration = assets.assetGeneration.current;
      onNotice("条目已从当前草稿移除；提交审核通过后生效。");
      await onRefresh().catch((reason: unknown) => {
        if (refreshGeneration === assets.assetGeneration.current && session === getSessionGeneration()) {
          onError(`条目已移除，刷新失败：${formatUserError(reason)}`);
        }
      });
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  async function uploadWorldbook(): Promise<void> {
    if (!assets.worldbook || !workingVersionId || busy || workingVersionFrozen) return;
    if (worldbookEstimateDirty && !window.confirm("上传后将以已保存的估算和新文件为准。确定放弃未保存的估算？")) {
      return;
    }
    await runDraftWrite(options, { kind: "worldbook", file: assets.worldbook.file }, "世界书已上传到当前草稿版本。");
  }

  async function uploadRegex(): Promise<void> {
    const selected = assets.regexAssets;
    const file = mergedRegexUpload(selected);
    if (!file) return;
    await runDraftWrite(
      options,
      { kind: "regex", file },
      selected.length > 1 ? `已合并 ${selected.length} 个正则文件并上传。` : "正则已上传到当前草稿版本。",
    );
  }

  async function uploadStart(): Promise<void> {
    if (!assets.startAsset) return;
    await runDraftWrite(
      options,
      { kind: "start", file: assets.startAsset.file },
      "开局设定包已标准化并上传到当前草稿版本。",
    );
  }

  async function uploadCover(): Promise<void> {
    const pending = cover.pending;
    if (!pending || !workingVersionId || busy || workingVersionFrozen) return;
    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    setBusy(true);
    try {
      const result = await uploadCoverFile(entry.project.id, workingVersionId, rowVersion, pending.file, cover.crop);
      if (!isCurrent() || !cover.isCurrent()) return;
      setRowVersion((current) => Math.max(current, result.rowVersion));
      if (!result.coverCrop) throw new Error("封面构图未返回，请重试。");
      onCoverUploaded(pending.file, result.r2Key, result.coverCrop);
      cover.clear();
      onNotice("封面和构图已保存。");
    } catch (reason) {
      if (isCurrent()) onError(formatUserError(reason));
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
    workingVersionFrozen,
    dirty,
    metadataDirty,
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
    if (busy || dirty || !workingVersionId || workingVersionFrozen) {
      setConfirm(null);
      return;
    }
    setConfirm(null);
    await runDraftWrite(
      options,
      {
        kind: "submit",
        body: {
          gate: check?.gate,
          checkerVersion: check ? `${check.report.engine}/${check.report.policyVersion}` : undefined,
        },
      },
      "已提交审核。",
    );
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
    if (busy || assets.parsingAssets > 0 || !workingVersionId || workingVersionFrozen) return;
    const notice = buildPendingUploadNotice({
      metadataDirty,
      coverPending: Boolean(cover.pending),
      worldbookPending: Boolean(assets.worldbook && !assets.worldbookUploaded),
      regexPending: assets.regexAssets.length > 0 && !assets.regexUploaded,
      startPending: Boolean(assets.startAsset && !assets.startUploaded),
    });
    if (notice) {
      assets.setSubmitNotice(notice);
      return;
    }
    assets.setSubmitNotice(null);
    if (!check) setConfirm({ kind: "missing" });
    else if (check.gate === "block") setConfirm({ kind: "block" });
    else if (check.gate === "warn" || check.warnings.length > 0) setConfirm({ kind: "warn" });
    else setConfirm({ kind: "pass" });
  }

  return { ...uploads, createFirstVersion, sendSubmission, confirmWithdrawSubmission, submit };
}
