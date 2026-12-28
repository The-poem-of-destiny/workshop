import type { CoverCrop } from "@workshop/contracts";
import { CONTENT_CARRIER_LABELS, hasOwn, type ProjectEntryKind } from "@workshop/domain";
import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, api, formatUserError, getSessionGeneration, type ReportRequiredError } from "../../../api";
import { outcomeUnknown } from "../../../lib/api-errors";
import { authorTokenEstimateToForm, metadataPayload, type ProjectForm } from "../projectMetadata";
import {
  type DraftCommand,
  type DraftSource,
  type EditorRefresh,
  metadataBeforePatch,
  type Recovery,
  recoverDraftWrite,
  runCommand,
  sendDraftWrite,
} from "./draftWrite";
import type { EditableVersionTarget } from "./lazyVersionFork";
import { mergedRegexUpload } from "./preview";
import { coverAssetUrl, type useCoverWrites } from "./useCoverWrites";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { usePendingCover } from "./usePendingImage";

export interface DraftFlushContext extends DraftSource {
  accountIsCurrent: () => boolean;
  mayWrite: (before: number) => boolean;
  form: ProjectForm;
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

type Upload = Exclude<DraftCommand, { kind: "submit" }>;
type FlushGoal =
  | { kind: "save" }
  | { kind: "one"; command: Upload; success: string }
  | (Extract<DraftCommand, { kind: "submit" }> & { submitted: (versionId: string) => void });

function saveSuccessNotice({ metadataDirty, cover }: DraftFlushContext, files: Upload[]) {
  if (files.length) {
    if (metadataDirty && cover.pending) return "草稿资料、封面与内容文件已保存。";
    if (metadataDirty) return "草稿资料与内容文件已保存。";
    if (cover.pending) return "封面与内容文件已保存。";
    return files.map(({ kind }) => CONTENT_CARRIER_LABELS[kind]).join("、") + "已保存到当前草稿。";
  }
  if (cover.pending && metadataDirty) return "草稿资料与新封面已保存。";
  return cover.pending ? "封面和构图已保存。" : "草稿资料已保存。";
}

function unmatchedTokenNotice(receipt: { rowVersion: number; unmatchedTokenEntries?: number }): string {
  const count = receipt.unmatchedTokenEntries;
  return count ? `有 ${count} 条 Token 标注未匹配到唯一的世界书条目，未保存这些标注。` : "";
}

function readbackTokenNotice(
  previous: ProjectForm["authorTokenEstimate"],
  confirmed: Pick<AuthorProject, "authorTokenEstimate">,
): string {
  const keys = Object.keys(previous.entries);
  if (keys.length === 0) return "";
  if (confirmed.authorTokenEstimate === undefined) return "未能核对逐条 Token 标注，请查看当前草稿的逐条标注。";
  const entries = confirmed.authorTokenEstimate?.entries ?? {};
  return keys.some((key) => !hasOwn(entries, key)) ? "有些逐条 Token 标注未保留，请检查当前草稿的逐条标注。" : "";
}

export function hasPendingDraftChanges(
  options: Pick<DraftFlushContext, "cover" | "metadataDirty" | "assets">,
): boolean {
  return options.metadataDirty || Boolean(options.cover.pending) || options.assets.pendingKinds.length > 0;
}

export function pendingUpload({ pending }: DraftFlushContext["assets"], kind: ProjectEntryKind): Upload | null {
  const file = kind === "regex" ? mergedRegexUpload(pending.regex ?? []) : pending[kind]?.file;
  return file ? { kind, file } : null;
}

export type DraftFlushOperation = DraftFlushContext & {
  setBusy: (busy: boolean) => void;
  setRecovery: (next: Recovery | null) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
};

export type DraftFlushScope = ReturnType<typeof captureDraftFlushScope>;

export function captureDraftFlushScope({
  assets,
  accountIsCurrent,
  mayWrite,
}: Pick<DraftFlushContext, "assets" | "accountIsCurrent" | "mayWrite">) {
  const session = getSessionGeneration();
  const generation = assets.assetGeneration.current;
  const selectionVer = assets.selectionVersion.current;
  const isCurrent = () => accountIsCurrent() && generation === assets.assetGeneration.current;
  return {
    session,
    selectionVer,
    isCurrent,
    mayWrite: (before: number) => isCurrent() && selectionVer === assets.selectionVersion.current && mayWrite(before),
  };
}

// A receipt can resume only the remaining commands of this authorized operation.
export async function runRecoverableDraftFlush(
  operation: DraftFlushOperation & { metadataFeedback: { reject: (cause: unknown) => boolean } },
  scope: DraftFlushScope,
  target: EditableVersionTarget,
  goal: FlushGoal,
): Promise<void> {
  const { entry, assets, form, cover, onRefresh, onError, setRowVersion, setSavedForm } = operation;
  const { selectionVer, isCurrent } = scope;
  const { versionId } = target;
  const id = entry.project.id;
  const flush = goal.kind !== "one" && hasPendingDraftChanges(operation);
  const files =
    goal.kind === "one" ? [goal.command] : assets.pendingKinds.flatMap((kind) => pendingUpload(assets, kind) ?? []);
  const queue = goal.kind === "submit" ? [...files, goal] : files;
  let row = target.rowVersion;
  let tokenNotice = "";
  let saved = operation.saved;
  let coverUrl = operation.coverUrl;
  let effective = form;

  function advance(rowVersion: number) {
    row = rowVersion;
    setRowVersion((current) => Math.max(current, rowVersion));
  }

  function failed(error: unknown) {
    if (!isCurrent()) return;
    if (!operation.metadataFeedback.reject(error)) onError(formatUserError(error));
    if (outcomeUnknown(error) || target.forked || row > target.rowVersion) void onRefresh().catch(() => undefined);
  }

  async function saveCover() {
    const pending = cover.pending;
    if (!pending) return true;
    const receipt = await operation.uploadCoverFile(id, versionId, row, pending.file, cover.crop);
    if (!isCurrent()) return false;
    advance(receipt.rowVersion);
    if (!cover.isCurrent()) {
      if (goal.kind === "save") void onRefresh().catch(() => undefined);
      return false;
    }
    const crop = receipt.coverCrop;
    if (!crop) throw new Error("封面构图未返回，请重试。");
    operation.onCoverUploaded(pending.file, receipt.r2Key, crop);
    cover.clear();
    coverUrl = coverAssetUrl(receipt.r2Key);
    const fields = {
      coverPositionX: String(crop.coverPositionX),
      coverPositionY: String(crop.coverPositionY),
      coverZoom: String(crop.coverZoom),
    };
    effective = { ...form, ...fields };
    saved = { ...saved, ...fields };
    return true;
  }

  async function saveMetadata() {
    if (!operation.metadataDirty) return true;
    const patch =
      assets.pending.worldbook && operation.worldbookEstimateDirty
        ? { ...effective, authorTokenEstimate: operation.savedEstimateForm }
        : effective;
    const before = row;
    const previous = await metadataBeforePatch(entry, versionId, before);
    if (!scope.mayWrite(before)) return false;
    function apply(rowVersion: number) {
      advance(rowVersion);
      setSavedForm(JSON.stringify(patch));
      saved = patch;
    }
    try {
      const receipt = await sendDraftWrite(id, before, () => api.patchProject(id, before, metadataPayload(patch)));
      if (!isCurrent()) return false;
      apply(receipt.rowVersion);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      if (!outcomeUnknown(error)) throw error;
      recoverDraftWrite(operation, scope, {
        command: { kind: "metadata", previous },
        versionId,
        before,
        saved: patch,
        coverUrl,
        onConfirmed: async (draft) => {
          apply(draft.rowVersion);
          await onRefresh({ confirmed: draft });
          if (isCurrent()) operation.onNotice("已核对草稿资料，服务器已保存。其余修改和送审请确认后再继续。");
        },
      });
      return false;
    }
  }

  async function finish(verified: boolean) {
    const submit = goal.kind === "submit";
    if (verified) {
      operation.onNotice(
        (submit ? "已查到本版的送审记录，无需重复提交。" : "服务器已保存相同内容，无需重新上传。") + tokenNotice,
      );
      return;
    }
    const success = submit ? "已提交审核。" : goal.kind === "one" ? goal.success : saveSuccessNotice(operation, files);
    const written = (!submit && target.forked ? "已创建新版本，" : "") + success + tokenNotice;
    operation.onNotice(written);
    await onRefresh({ written, id, versionId, rowVersion: row, isCurrent });
  }

  async function runNext(index: number, verified = false): Promise<void> {
    const command = queue[index];
    if (!command) return finish(verified);
    const moreFiles = index + 1 < files.length;
    try {
      await runCommand(operation, scope, {
        command,
        versionId,
        before: row,
        saved,
        coverUrl,
        continuation:
          goal.kind === "submit" && command.kind !== "submit"
            ? moreFiles
              ? "确认已上传后会继续上传剩余文件并送审。"
              : "确认已上传后会继续送审。"
            : moreFiles
              ? "确认已上传后会继续上传剩余文件。"
              : "",
        accept: async (receipt, recovered) => {
          // A verified submission may refer to a newer row. Only a full read can adopt that lock.
          if (command.kind !== "submit" || !recovered) advance(receipt.rowVersion);
          if (command.kind === "submit") {
            command.submitted(versionId);
          } else {
            const { kind } = command;
            const acknowledged = assets.acknowledge(kind, selectionVer);
            if (kind === "worldbook") {
              tokenNotice = recovered
                ? readbackTokenNotice(saved.authorTokenEstimate, recovered)
                : unmatchedTokenNotice(receipt);
              if (acknowledged) {
                if (receipt.authorTokenEstimate !== undefined)
                  operation.onWorldbookEstimate(receipt.authorTokenEstimate);
                assets.setSubmitNotice(tokenNotice || null);
              }
              if (receipt.authorTokenEstimate !== undefined)
                saved = { ...saved, authorTokenEstimate: authorTokenEstimateToForm(receipt.authorTokenEstimate) };
            }
          }
          if (recovered) await onRefresh({ confirmed: recovered });
          if (isCurrent()) await runNext(index + 1, !!recovered);
        },
      });
    } catch (error) {
      if (goal.kind !== "one" && command.kind !== "submit") return failed(error);
      if (!isCurrent()) return;
      onError(formatUserError(error) + tokenNotice);
      if (flush || target.forked) void onRefresh().catch(() => undefined);
    }
  }

  if (flush) {
    try {
      if (!scope.mayWrite(row) || (cover.pending && !(await saveCover()))) return;
      if (!isCurrent() || !(await saveMetadata()) || !isCurrent()) return;
    } catch (error) {
      return failed(error);
    }
  }
  return runNext(0);
}
