import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, type AuthorSubmission, api, formatUserError, getSessionGeneration } from "../../../api";
import { hasMetadataLengthError, metadataPayload, type ProjectForm, tokenEstimateError } from "../projectMetadata";
import type { LocalCheck } from "./checker";
import { mergedRegexUpload } from "./preview";
import type { useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { usePendingCover } from "./usePendingImage";

interface DraftSubmissionOptions {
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
  workingVersionFrozen: boolean;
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
  onRefresh: (scope?: "silent") => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

function useDraftUploadActions(options: DraftSubmissionOptions) {
  const { entry, workingVersionId, rowVersion, setRowVersion, busy, setBusy, workingVersionFrozen, dirty, cover } =
    options;
  const { assets, setWorkingVersionId, uploadCoverFile, onCoverUploaded, onRefresh, onNotice, onError } = options;
  const { worldbookEstimateDirty, onWorldbookEstimate, onEntryDeleted } = options;

  async function runBusy(work: () => Promise<void>): Promise<void> {
    setBusy(true);
    try {
      await work();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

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
    const file = assets.worldbook.file;
    const version = assets.selectionVersion.current;
    await runBusy(async () => {
      const result = await api.uploadFile(entry.project.id, workingVersionId, rowVersion, "worldbook", file);
      setRowVersion(result.rowVersion);
      if (version === assets.selectionVersion.current) {
        assets.setWorldbookUploaded(true);
        if (result.authorTokenEstimate !== undefined) onWorldbookEstimate(result.authorTokenEstimate);
      }
      assets.setSubmitNotice(null);
      onNotice("世界书已上传到当前草稿版本。");
      await onRefresh();
    });
  }

  async function uploadRegex(): Promise<void> {
    if (assets.regexAssets.length === 0 || !workingVersionId || busy || workingVersionFrozen) return;
    const selected = assets.regexAssets;
    const version = assets.selectionVersion.current;
    const file = mergedRegexUpload(selected);
    if (!file) return;
    await runBusy(async () => {
      const result = await api.uploadFile(entry.project.id, workingVersionId, rowVersion, "regex", file);
      setRowVersion(result.rowVersion);
      if (version === assets.selectionVersion.current) assets.setRegexUploaded(true);
      assets.setSubmitNotice(null);
      onNotice(selected.length > 1 ? `已合并 ${selected.length} 个正则文件并上传。` : "正则已上传到当前草稿版本。");
      await onRefresh();
    });
  }

  async function uploadStart(): Promise<void> {
    if (!assets.startAsset || !workingVersionId || busy || workingVersionFrozen) return;
    const file = assets.startAsset.file;
    const version = assets.selectionVersion.current;
    await runBusy(async () => {
      const result = await api.uploadFile(entry.project.id, workingVersionId, rowVersion, "start", file);
      setRowVersion(result.rowVersion);
      if (version === assets.selectionVersion.current) assets.setStartUploaded(true);
      assets.setSubmitNotice(null);
      onNotice("开局设定包已标准化并上传到当前草稿版本。");
      await onRefresh();
    });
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

  return { deleteSavedEntry, uploadWorldbook, uploadRegex, uploadStart, uploadCover };
}

async function flushPendingDraftAssets(
  options: DraftSubmissionOptions,
  workingVersionId: string,
  initialRowVersion: number,
  selectionVer: number,
  isCurrent: () => boolean,
  mutated: { current: boolean },
): Promise<number | null> {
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

  if (cover.pending) {
    const pending = cover.pending;
    const coverResult = await uploadCoverFile(
      entry.project.id,
      workingVersionId,
      currentRowVersion,
      pending.file,
      cover.crop,
    );
    mutated.current = true;
    if (!isCurrent() || !cover.isCurrent()) return null;
    currentRowVersion = Math.max(currentRowVersion, coverResult.rowVersion);
    setRowVersion(currentRowVersion);
    if (!coverResult.coverCrop) throw new Error("封面构图未返回，请重试。");
    onCoverUploaded(pending.file, coverResult.r2Key, coverResult.coverCrop);
    cover.clear();
    effectiveForm = {
      ...form,
      coverPositionX: String(coverResult.coverCrop.coverPositionX),
      coverPositionY: String(coverResult.coverCrop.coverPositionY),
      coverZoom: String(coverResult.coverCrop.coverZoom),
    };
  }

  if (metadataDirty) {
    const patchForm =
      assets.worldbook && !assets.worldbookUploaded && worldbookEstimateDirty
        ? { ...effectiveForm, authorTokenEstimate: savedEstimateForm }
        : effectiveForm;
    const patchResult = await api.patchProject(entry.project.id, currentRowVersion, metadataPayload(patchForm));
    mutated.current = true;
    if (!isCurrent()) return null;
    currentRowVersion = patchResult.rowVersion;
    setRowVersion(currentRowVersion);
    setSavedForm(JSON.stringify(patchForm));
  }

  if (assets.worldbook && !assets.worldbookUploaded) {
    const wbResult = await api.uploadFile(
      entry.project.id,
      workingVersionId,
      currentRowVersion,
      "worldbook",
      assets.worldbook.file,
    );
    mutated.current = true;
    if (!isCurrent()) return null;
    currentRowVersion = wbResult.rowVersion;
    setRowVersion(currentRowVersion);
    if (selectionVer === assets.selectionVersion.current) {
      assets.setWorldbookUploaded(true);
      if (wbResult.authorTokenEstimate !== undefined) onWorldbookEstimate(wbResult.authorTokenEstimate);
    }
  }

  if (assets.regexAssets.length > 0 && !assets.regexUploaded) {
    const merged = mergedRegexUpload(assets.regexAssets);
    if (merged) {
      const rxResult = await api.uploadFile(entry.project.id, workingVersionId, currentRowVersion, "regex", merged);
      mutated.current = true;
      if (!isCurrent()) return null;
      currentRowVersion = rxResult.rowVersion;
      setRowVersion(currentRowVersion);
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
    mutated.current = true;
    if (!isCurrent()) return null;
    currentRowVersion = startResult.rowVersion;
    setRowVersion(currentRowVersion);
    if (selectionVer === assets.selectionVersion.current) assets.setStartUploaded(true);
  }

  return currentRowVersion;
}

export function useDraftSubmissionActions(options: DraftSubmissionOptions) {
  const uploads = useDraftUploadActions(options);
  const {
    entry,
    form,
    previousEstimate,
    workingVersionId,
    setWorkingVersionId,
    rowVersion,
    setRowVersion,
    busy,
    setBusy,
    workingVersionFrozen,
    galleryPending,
    worldbookEstimateDirty,
    cover,
    assets,
    check,
    setHistoryNonce,
    setSubmittedVersionId,
    setConfirm,
    pendingWithdraw,
    setPendingWithdraw,
    onRefresh,
    onNotice,
    onError,
  } = options;

  async function createFirstVersion(): Promise<void> {
    if (busy || !form.projectType) return;
    setBusy(true);
    try {
      const result = await api.createVersion(entry.project.id, rowVersion, metadataPayload(form));
      setWorkingVersionId(result.versionId);
      setRowVersion(result.rowVersion);
      assets.reset();
      await onRefresh();
      onNotice("已创建新版本，现在可以上传文件。");
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function sendSubmission(): Promise<void> {
    if (
      busy ||
      !workingVersionId ||
      workingVersionFrozen ||
      galleryPending ||
      assets.parsingAssets > 0 ||
      cover.checking
    ) {
      setConfirm(null);
      return;
    }
    if (!form.projectType) {
      setConfirm(null);
      onError("请选择主要分类后再提交审核。");
      return;
    }
    if (hasMetadataLengthError(form, previousEstimate)) {
      setConfirm(null);
      onError(
        tokenEstimateError(form.authorTokenEstimate, previousEstimate) ??
          "卡片简介或更新日志超出字数限制，请精简后再提交。",
      );
      return;
    }
    if (
      assets.worldbook &&
      !assets.worldbookUploaded &&
      worldbookEstimateDirty &&
      !window.confirm("上传新世界书后将以已保存的估算和新文件为准。确定继续并提交审核？")
    ) {
      return;
    }

    const session = getSessionGeneration();
    const generation = assets.assetGeneration.current;
    const isCurrent = () => session === getSessionGeneration() && generation === assets.assetGeneration.current;
    const selectionVer = assets.selectionVersion.current;

    const mutated = { current: false };
    setConfirm(null);
    setBusy(true);
    try {
      const nextRowVersion = await flushPendingDraftAssets(
        options,
        workingVersionId,
        rowVersion,
        selectionVer,
        isCurrent,
        mutated,
      );
      if (nextRowVersion === null) return;
      const result = await api.submitProject(entry.project.id, workingVersionId, nextRowVersion, {
        gate: check?.gate,
        checkerVersion: check ? `${check.report.engine}/${check.report.policyVersion}` : undefined,
      });
      if (!isCurrent()) return;
      setRowVersion(result.rowVersion);
      setSubmittedVersionId(workingVersionId);
      assets.setSubmitNotice(null);
      void api.reportProjectChange(entry.project.id, workingVersionId).catch(() => undefined);
      onNotice("已提交审核。");
      setHistoryNonce((value) => value + 1);
      try {
        await onRefresh();
      } catch (refreshReason) {
        if (isCurrent()) onError(`已提交审核，但刷新状态失败：${formatUserError(refreshReason)}`);
      }
    } catch (reason) {
      if (isCurrent()) {
        onError(formatUserError(reason));
        if (mutated.current) void onRefresh("silent").catch(() => undefined);
      }
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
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
    if (busy || assets.parsingAssets > 0 || cover.checking || !workingVersionId || workingVersionFrozen) return;
    assets.setSubmitNotice(null);
    if (!check) setConfirm({ kind: "missing" });
    else if (check.gate === "block") setConfirm({ kind: "block" });
    else if (check.gate === "warn" || check.warnings.length > 0) setConfirm({ kind: "warn" });
    else setConfirm({ kind: "pass" });
  }

  return { ...uploads, createFirstVersion, sendSubmission, confirmWithdrawSubmission, submit };
}
