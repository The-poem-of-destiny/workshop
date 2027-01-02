import type { CoverCrop } from "@workshop/contracts";
import { hasOwn } from "@workshop/domain";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, api, formatUserError, getSessionGeneration } from "../../../api";
import { authorTokenEstimateToForm, metadataPayload, type ProjectForm } from "../projectMetadata";
import {
  type DraftCommand,
  type EditorRefresh,
  noteWrite,
  outcomeUnknown,
  type Recovery,
  readBack,
} from "./draftWrite";
import { mergedRegexUpload, worldbookUpload } from "./preview";
import { coverAssetUrl, type useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { usePendingCover } from "./usePendingImage";

export type DraftAssetKind = "worldbook" | "regex" | "start";

export interface DraftFlushContext {
  entry: AuthorProject;
  form: ProjectForm;
  saved: ProjectForm;
  coverUrl: string | null;
  savedEstimateForm: ProjectForm["authorTokenEstimate"];
  metadataDirty: boolean;
  worldbookEstimateDirty: boolean;
  cover: ReturnType<typeof usePendingCover>;
  assets: ReturnType<typeof useDraftAssetSelection>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  onCoverUploaded: (file: File, key: string, crop: CoverCrop) => void;
  setRowVersion: Dispatch<SetStateAction<number>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
}

export interface DraftFlushResult {
  rowVersion: number;
  savedCover: boolean;
  savedMetadata: boolean;
  savedWorldbook: boolean;
  savedRegex: boolean;
  savedStart: boolean;
  tokenNotice?: string;
}

export function unmatchedTokenNotice(receipt: { rowVersion: number; unmatchedTokenEntries?: number }): string {
  const count = receipt.unmatchedTokenEntries;
  return count ? `有 ${count} 条 Token 标注未匹配到唯一的世界书条目，未保存这些标注。` : "";
}

export function readbackTokenNotice(
  kind: DraftCommand["kind"],
  previous: ProjectForm["authorTokenEstimate"],
  confirmed: Pick<AuthorProject, "authorTokenEstimate">,
): string {
  const keys = Object.keys(previous.entries);
  if (kind !== "worldbook" || keys.length === 0) return "";
  if (confirmed.authorTokenEstimate === undefined) return "未能核对逐条 Token 标注，请查看当前草稿的逐条标注。";
  const entries = confirmed.authorTokenEstimate?.entries ?? {};
  return keys.some((key) => !hasOwn(entries, key)) ? "有些逐条 Token 标注未保留，请检查当前草稿的逐条标注。" : "";
}

interface DraftFlushOptions {
  patchMetadataWhenIdle?: boolean;
  skipCover?: boolean;
  skipMetadata?: boolean;
  skipWorldbook?: boolean;
  skipRegex?: boolean;
  skipStart?: boolean;
  savedOverride?: ProjectForm;
  coverUrlOverride?: string | null;
}

class AmbiguousDraftUploadError extends Error {
  readonly kind: DraftAssetKind;
  readonly file: File;
  readonly before: number;
  readonly savedForm: ProjectForm;
  readonly coverUrl: string | null;
  readonly partial: DraftFlushResult;

  constructor(params: {
    kind: DraftAssetKind;
    file: File;
    before: number;
    savedForm: ProjectForm;
    coverUrl: string | null;
    partial: DraftFlushResult;
  }) {
    super("未收到上传结果。请先核对，避免重复上传。");
    this.name = "AmbiguousDraftUploadError";
    this.kind = params.kind;
    this.file = params.file;
    this.before = params.before;
    this.savedForm = params.savedForm;
    this.coverUrl = params.coverUrl;
    this.partial = params.partial;
  }
}

export function hasPendingDraftFiles(options: Pick<DraftFlushContext, "cover" | "assets">): boolean {
  const { cover, assets } = options;
  return (
    Boolean(cover.pending) ||
    Boolean(assets.worldbook && !assets.worldbookUploaded) ||
    Boolean(assets.regexAssets.length > 0 && !assets.regexUploaded) ||
    Boolean(assets.startAsset && !assets.startUploaded)
  );
}

export function hasPendingDraftChanges(
  options: Pick<DraftFlushContext, "cover" | "metadataDirty" | "assets">,
): boolean {
  return options.metadataDirty || hasPendingDraftFiles(options);
}

function hasRemainingDraftFilesAfter(
  assets: Pick<
    ReturnType<typeof useDraftAssetSelection>,
    "regexAssets" | "regexUploaded" | "startAsset" | "startUploaded"
  >,
  afterKind: DraftAssetKind,
): boolean {
  if (afterKind === "worldbook") {
    return (
      Boolean(assets.regexAssets.length > 0 && !assets.regexUploaded) ||
      Boolean(assets.startAsset && !assets.startUploaded)
    );
  }
  if (afterKind === "regex") {
    return Boolean(assets.startAsset && !assets.startUploaded);
  }
  return false;
}

function skipAfterKind(afterKind: DraftAssetKind): DraftFlushOptions {
  return {
    skipCover: true,
    skipMetadata: true,
    skipWorldbook: true,
    skipRegex: afterKind === "regex" || afterKind === "start",
    skipStart: afterKind === "start",
  };
}

function mergeFlushResults(base: DraftFlushResult | undefined, next: DraftFlushResult): DraftFlushResult {
  if (!base) return next;
  const tokenNotice = next.tokenNotice || base.tokenNotice;
  return {
    rowVersion: Math.max(base.rowVersion, next.rowVersion),
    savedCover: base.savedCover || next.savedCover,
    savedMetadata: base.savedMetadata || next.savedMetadata,
    savedWorldbook: base.savedWorldbook || next.savedWorldbook,
    savedRegex: base.savedRegex || next.savedRegex,
    savedStart: base.savedStart || next.savedStart,
    ...(tokenNotice ? { tokenNotice } : {}),
  };
}

function markPartialKindSaved(partial: DraftFlushResult, kind: DraftAssetKind, rowVersion: number): DraftFlushResult {
  return {
    ...partial,
    rowVersion: Math.max(partial.rowVersion, rowVersion),
    savedWorldbook: partial.savedWorldbook || kind === "worldbook",
    savedRegex: partial.savedRegex || kind === "regex",
    savedStart: partial.savedStart || kind === "start",
  };
}

async function uploadDraftAsset(
  projectId: string,
  workingVersionId: string,
  before: number,
  kind: DraftAssetKind,
  file: File,
  savedForm: ProjectForm,
  coverUrl: string | null,
  partial: DraftFlushResult,
  isCurrent: () => boolean,
) {
  let result: Awaited<ReturnType<typeof api.uploadFile>>;
  try {
    result = await api.uploadFile(projectId, workingVersionId, before, kind, file);
  } catch (reason) {
    if (outcomeUnknown(reason)) {
      throw new AmbiguousDraftUploadError({ kind, file, before, savedForm, coverUrl, partial });
    }
    throw reason;
  }
  if (!isCurrent()) return null;
  if (!result || result.rowVersion !== before + 1) {
    throw new AmbiguousDraftUploadError({ kind, file, before, savedForm, coverUrl, partial });
  }
  return result;
}

function pendingAssetQueue(
  metadata: ProjectForm,
  assets: ReturnType<typeof useDraftAssetSelection>,
  flushOptions?: DraftFlushOptions,
): Array<{ kind: DraftAssetKind; file: File }> {
  const queue: Array<{ kind: DraftAssetKind; file: File }> = [];
  if (!flushOptions?.skipWorldbook && assets.worldbook && !assets.worldbookUploaded) {
    queue.push({ kind: "worldbook", file: worldbookUpload(assets.worldbook, metadata) });
  }
  if (!flushOptions?.skipRegex && assets.regexAssets.length > 0 && !assets.regexUploaded) {
    const merged = mergedRegexUpload(assets.regexAssets);
    if (merged) queue.push({ kind: "regex", file: merged });
  }
  if (!flushOptions?.skipStart && assets.startAsset && !assets.startUploaded) {
    queue.push({ kind: "start", file: assets.startAsset.file });
  }
  return queue;
}

async function flushPendingDraftAssets(
  options: DraftFlushContext,
  workingVersionId: string,
  initialRowVersion: number,
  selectionVer: number,
  isCurrent: () => boolean,
  progress: { mutated: boolean; rowVersion: number },
  flushOptions?: DraftFlushOptions,
): Promise<DraftFlushResult | null> {
  const {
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
  } = options;
  let currentRowVersion = initialRowVersion;
  let effectiveForm = form;
  let currentSavedForm = flushOptions?.savedOverride ?? saved;
  let currentCoverUrl = flushOptions?.coverUrlOverride !== undefined ? flushOptions.coverUrlOverride : coverUrl;
  const hasAnyFile = hasPendingDraftFiles(options);
  let savedCover = false;
  let savedMetadata = false;
  let savedWorldbook = false;
  let savedRegex = false;
  let savedStart = false;
  let tokenNotice = "";

  const snapshotPartial = (rowVersion: number): DraftFlushResult => ({
    rowVersion,
    savedCover,
    savedMetadata,
    savedWorldbook,
    savedRegex,
    savedStart,
    ...(tokenNotice ? { tokenNotice } : {}),
  });

  if (!flushOptions?.skipCover && cover.pending) {
    const pending = cover.pending;
    const coverResult = await uploadCoverFile(
      entry.project.id,
      workingVersionId,
      currentRowVersion,
      pending.file,
      cover.crop,
    );
    progress.mutated = true;
    if (!isCurrent()) return null;
    currentRowVersion = Math.max(currentRowVersion, coverResult.rowVersion);
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    if (!cover.isCurrent()) return null;
    if (!coverResult.coverCrop) throw new Error("封面构图未返回，请重试。");
    onCoverUploaded(pending.file, coverResult.r2Key, coverResult.coverCrop);
    cover.clear();
    savedCover = true;
    currentCoverUrl = coverAssetUrl(coverResult.r2Key);
    const cropFields = {
      coverPositionX: String(coverResult.coverCrop.coverPositionX),
      coverPositionY: String(coverResult.coverCrop.coverPositionY),
      coverZoom: String(coverResult.coverCrop.coverZoom),
    };
    effectiveForm = { ...form, ...cropFields };
    currentSavedForm = { ...currentSavedForm, ...cropFields };
  }

  if (!flushOptions?.skipMetadata && (metadataDirty || (flushOptions?.patchMetadataWhenIdle && !hasAnyFile))) {
    const patchForm =
      !flushOptions?.skipWorldbook && assets.worldbook && !assets.worldbookUploaded && worldbookEstimateDirty
        ? { ...effectiveForm, authorTokenEstimate: savedEstimateForm }
        : effectiveForm;
    const patchResult = await api.patchProject(entry.project.id, currentRowVersion, metadataPayload(patchForm));
    progress.mutated = true;
    if (!isCurrent()) return null;
    currentRowVersion = patchResult.rowVersion;
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    setSavedForm(JSON.stringify(patchForm));
    currentSavedForm = patchForm;
    savedMetadata = true;
  }

  for (const item of pendingAssetQueue(currentSavedForm, assets, flushOptions)) {
    const before = currentRowVersion;
    const uploadResult = await uploadDraftAsset(
      entry.project.id,
      workingVersionId,
      before,
      item.kind,
      item.file,
      currentSavedForm,
      currentCoverUrl,
      snapshotPartial(before),
      isCurrent,
    );
    if (!uploadResult) return null;
    progress.mutated = true;
    currentRowVersion = uploadResult.rowVersion;
    progress.rowVersion = currentRowVersion;
    setRowVersion(currentRowVersion);
    if (item.kind === "worldbook") {
      savedWorldbook = true;
      tokenNotice = unmatchedTokenNotice(uploadResult);
      assets.setSubmitNotice(tokenNotice || null);
      if (uploadResult.authorTokenEstimate !== undefined) {
        onWorldbookEstimate(uploadResult.authorTokenEstimate);
        currentSavedForm = {
          ...currentSavedForm,
          authorTokenEstimate: authorTokenEstimateToForm(uploadResult.authorTokenEstimate),
        };
      }
      if (selectionVer === assets.selectionVersion.current) assets.setWorldbookUploaded(true);
    } else if (item.kind === "regex") {
      savedRegex = true;
      if (selectionVer === assets.selectionVersion.current) assets.setRegexUploaded(true);
    } else {
      savedStart = true;
      if (selectionVer === assets.selectionVersion.current) assets.setStartUploaded(true);
    }
  }

  return snapshotPartial(currentRowVersion);
}

function enterAmbiguousUploadRecovery(params: {
  err: AmbiguousDraftUploadError;
  entry: AuthorProject;
  workingVersionId: string;
  selectionVer: number;
  session: number;
  isCurrent: () => boolean;
  assets: ReturnType<typeof useDraftAssetSelection>;
  setBusy: (value: boolean) => void;
  setRowVersion: Dispatch<SetStateAction<number>>;
  setRecovery: (next: Recovery | null) => void;
  onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) => void;
  onRefresh: (scope?: EditorRefresh) => Promise<void>;
  onError: (message: string) => void;
  onConfirmedContinue: (
    nextRowVersion: number,
    confirmed: AuthorProject | undefined,
    nextSavedForm: ProjectForm,
    tokenNotice: string,
  ) => Promise<void>;
}): void {
  const {
    err,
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
    onConfirmedContinue,
  } = params;
  const clearMarker = noteWrite(entry.project.id, err.before);
  onError("");
  let running = false;

  function markUploaded(estimate: AuthorProject["authorTokenEstimate"], tokenNotice: string) {
    if (selectionVer !== assets.selectionVersion.current) return;
    if (err.kind === "worldbook") {
      assets.setWorldbookUploaded(true);
      if (estimate !== undefined) onWorldbookEstimate(estimate);
      assets.setSubmitNotice(tokenNotice || null);
    } else if (err.kind === "regex") {
      assets.setRegexUploaded(true);
    } else {
      assets.setStartUploaded(true);
    }
  }

  async function retry() {
    if (running || !isCurrent()) return;
    running = true;
    setBusy(true);
    try {
      let result: Awaited<ReturnType<typeof api.uploadFile>>;
      try {
        result = await api.uploadFile(entry.project.id, workingVersionId, err.before, err.kind, err.file);
        if (!isCurrent()) return;
        if (!result || result.rowVersion !== err.before + 1) throw new Error();
      } catch {
        if (isCurrent()) {
          onError("");
          setRecovery({ submit: false, message: "重试后仍需核对服务器记录，请勿重复操作。", verify });
        }
        return;
      }
      clearMarker();
      setRecovery(null);
      setRowVersion((n) => Math.max(n, result.rowVersion));
      const tokenNotice =
        unmatchedTokenNotice(result) || readbackTokenNotice(err.kind, err.savedForm.authorTokenEstimate, result);
      markUploaded(result.authorTokenEstimate, tokenNotice);
      const nextSavedForm =
        err.kind === "worldbook" && result.authorTokenEstimate !== undefined
          ? { ...err.savedForm, authorTokenEstimate: authorTokenEstimateToForm(result.authorTokenEstimate) }
          : err.savedForm;
      await onConfirmedContinue(result.rowVersion, undefined, nextSavedForm, tokenNotice);
    } finally {
      running = false;
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  async function verify() {
    if (running || !isCurrent()) return;
    running = true;
    setBusy(true);
    try {
      let result: Awaited<ReturnType<typeof readBack>>;
      try {
        result = await readBack(
          { kind: err.kind, file: err.file },
          entry,
          workingVersionId,
          err.before,
          err.savedForm,
          err.coverUrl,
          isCurrent,
        );
      } catch {
        if (isCurrent()) {
          setRecovery({ submit: false, message: "暂时读不到服务器上的草稿。请稍后重新核对，不会重复写入。", verify });
        }
        return;
      }
      if (!isCurrent()) return;
      if (result === "unchanged") {
        setRecovery({
          submit: false,
          message: "仍读到原版本，上次请求可能还在处理。可再次核对，或按原版本重试。",
          verify,
          retry,
        });
      } else if (result === "changed") {
        setRecovery({
          submit: false,
          message: "服务器上的草稿与本次操作不符，未覆盖任何资料。请复制未保存的文字，再返回列表重新打开项目核对。",
          verify,
        });
      } else if ("history" in result) {
        setRecovery({ submit: false, message: result.history, verify });
      } else {
        clearMarker();
        setRecovery(null);
        setRowVersion((n) => Math.max(n, result.rowVersion));
        const tokenNotice = readbackTokenNotice(err.kind, err.savedForm.authorTokenEstimate, result);
        markUploaded(result.authorTokenEstimate, tokenNotice);
        const nextSavedForm =
          err.kind === "worldbook" && result.authorTokenEstimate !== undefined
            ? { ...err.savedForm, authorTokenEstimate: authorTokenEstimateToForm(result.authorTokenEstimate) }
            : err.savedForm;
        await onRefresh({ confirmed: result }).catch(() => undefined);
        if (!isCurrent()) return;
        await onConfirmedContinue(result.rowVersion, result, nextSavedForm, tokenNotice);
      }
    } finally {
      running = false;
      if (session === getSessionGeneration()) setBusy(false);
    }
  }

  setRecovery({
    submit: false,
    message: "未收到上传结果。请先核对，避免重复上传。",
    verify,
  });
}

export type DraftFlushOperation = DraftFlushContext & {
  setBusy: (busy: boolean) => void;
  setRecovery: (next: Recovery | null) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onError: (message: string) => void;
};

export function captureDraftFlushScope(assets: DraftFlushContext["assets"]) {
  const session = getSessionGeneration();
  const generation = assets.assetGeneration.current;
  return {
    session,
    selectionVer: assets.selectionVersion.current,
    isCurrent: () => session === getSessionGeneration() && generation === assets.assetGeneration.current,
  };
}

/**
 * Shared ordered write/recovery path for Save Draft and Save Before Submit.
 * The caller decides UI and the next command only after the confirmed partial or full flush.
 */
export async function runRecoverableDraftFlush(
  operation: DraftFlushOperation,
  scope: ReturnType<typeof captureDraftFlushScope>,
  target: { versionId: string; rowVersion: number; forked: boolean },
  {
    flushOptions,
    reject,
    onComplete,
    onNoResult,
  }: {
    flushOptions?: DraftFlushOptions;
    reject: (cause: unknown) => boolean;
    onComplete: (result: DraftFlushResult, finalReadback: AuthorProject | undefined) => Promise<void>;
    onNoResult?: () => void;
  },
): Promise<boolean> {
  const { entry, assets, onRefresh, onError } = operation;
  const { selectionVer, isCurrent } = scope;

  async function flush(
    rowVersion: number,
    options: DraftFlushOptions | undefined,
    partial?: DraftFlushResult,
  ): Promise<boolean> {
    const progress = { mutated: target.forked, rowVersion };
    try {
      const saved = await flushPendingDraftAssets(
        operation,
        target.versionId,
        rowVersion,
        selectionVer,
        isCurrent,
        progress,
        options,
      );
      if (!saved) {
        if (isCurrent() && progress.mutated) onNoResult?.();
        return false;
      }
      if (!isCurrent()) return false;
      await onComplete(mergeFlushResults(partial, saved), undefined);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      if (error instanceof AmbiguousDraftUploadError) {
        const saved = mergeFlushResults(partial, error.partial);
        enterAmbiguousUploadRecovery({
          ...operation,
          ...scope,
          err: error,
          workingVersionId: target.versionId,
          onConfirmedContinue: async (confirmedRowVersion, readback, savedForm, tokenNotice) => {
            const afterKind = markPartialKindSaved(saved, error.kind, confirmedRowVersion);
            if (tokenNotice) afterKind.tokenNotice = tokenNotice;
            if (!hasRemainingDraftFilesAfter(assets, error.kind)) {
              await onComplete(afterKind, readback);
              return;
            }
            await flush(
              confirmedRowVersion,
              { ...skipAfterKind(error.kind), savedOverride: savedForm, coverUrlOverride: error.coverUrl },
              afterKind,
            );
          },
        });
      } else {
        if (!reject(error)) onError(formatUserError(error));
        if (outcomeUnknown(error)) {
          noteWrite(entry.project.id, progress.rowVersion);
          void onRefresh().catch(() => undefined);
        } else if (progress.mutated) {
          void onRefresh().catch(() => {
            noteWrite(entry.project.id, Math.max(0, progress.rowVersion - 1));
          });
        }
      }
      return false;
    }
  }

  return flush(target.rowVersion, flushOptions);
}
