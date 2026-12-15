import type { CoverCrop } from "@workshop/contracts";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, type AuthorSubmission, api, formatUserError, getSessionGeneration } from "../../../api";
import { metadataPayload, type ProjectForm } from "../projectMetadata";
import type { runLocalCheck } from "./checker";
import { mergedRegexUpload } from "./preview";
import type { useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { usePendingCover } from "./usePendingImage";

interface DraftSubmissionOptions {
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
  onCoverUploaded: (file: File, key: string, crop: CoverCrop, saved: boolean) => void;
  setHistoryNonce: Dispatch<SetStateAction<number>>;
  setSubmittedVersionId: Dispatch<SetStateAction<string | null>>;
  setConfirm: Dispatch<SetStateAction<null | { kind: "warn" | "block" | "missing" | "pass" }>>;
  pendingWithdraw: AuthorSubmission | null;
  setPendingWithdraw: Dispatch<SetStateAction<AuthorSubmission | null>>;
  onRefresh: () => Promise<void>;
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
      const estimate = result.authorTokenEstimate;
      // If an older Worker omits the estimate, do not pair stale metadata with the successor's write lock.
      if (kind !== "worldbook" || estimate !== undefined) {
        if (estimate !== undefined) onWorldbookEstimate(estimate);
        setRowVersion(result.rowVersion);
        setWorkingVersionId(result.versionId);
        onEntryDeleted(result.versionId);
        assets.reset();
      }
      const refreshGeneration = assets.assetGeneration.current;
      onNotice(
        estimate === undefined && kind === "worldbook"
          ? "条目已移除。请刷新项目后继续编辑。"
          : "条目已从当前草稿移除；提交审核通过后生效。",
      );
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
      // Older Workers accept the file alone. Keep the crop dirty until a metadata save confirms it.
      onCoverUploaded(pending.file, result.r2Key, result.coverCrop ?? cover.crop, !!result.coverCrop);
      cover.clear();
      onNotice(result.coverCrop ? "封面和构图已保存。" : "封面已上传。请点「保存草稿资料」保存构图。");
    } catch (reason) {
      if (isCurrent()) onError(formatUserError(reason));
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  return { deleteSavedEntry, uploadWorldbook, uploadRegex, uploadStart, uploadCover };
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
    if (busy || dirty || !workingVersionId || workingVersionFrozen) {
      setConfirm(null);
      return;
    }
    setConfirm(null);
    setBusy(true);
    try {
      const result = await api.submitProject(entry.project.id, workingVersionId, rowVersion, {
        gate: check?.gate,
        checkerVersion: check ? `${check.report.engine}/${check.report.policyVersion}` : undefined,
      });
      setRowVersion(result.rowVersion);
      setSubmittedVersionId(workingVersionId);
      void api.reportProjectChange(entry.project.id, workingVersionId).catch(() => undefined);
      onNotice("已提交审核。");
      setHistoryNonce((value) => value + 1);
      await onRefresh();
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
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
