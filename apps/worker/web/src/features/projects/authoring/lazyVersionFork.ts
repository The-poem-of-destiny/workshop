import { type Dispatch, type SetStateAction, useState } from "react";
import { type AuthorProject, api, withErrorPrefix } from "../../../api";
import { outcomeUnknown } from "../../../lib/api-errors";
import { metadataPayload, projectForm } from "../projectMetadata";
import type { DraftFlushOperation, DraftFlushScope } from "./draftFlush";
import { recoverDraftWrite, sendDraftWrite } from "./draftWrite";

interface EditorVersionAccessInput {
  workingVersionId: string | null;
  publishedVersionId: string | null;
  visibility: string;
  archived: boolean;
  canAuthor: boolean;
  latestSubmission: { versionId: string; status: string } | null;
  submittedVersionId: string | null;
}

interface EditorVersionAccess {
  workingVersionFrozen: boolean;
  underReview: boolean;
  hiddenPublished: boolean;
  /** True when editing in-place is unlocked and the first write lazily forks a new draft version. */
  lazyForkEligible: boolean;
  /** True when the editor form must remain strictly read-only. */
  readOnly: boolean;
}

export function resolveEditorVersionAccess(input: EditorVersionAccessInput): EditorVersionAccess {
  const {
    workingVersionId,
    publishedVersionId,
    visibility,
    archived,
    canAuthor,
    latestSubmission,
    submittedVersionId,
  } = input;
  const hiddenPublished = Boolean(publishedVersionId && visibility !== "public");
  const published = Boolean(workingVersionId && publishedVersionId === workingVersionId);
  const submission = latestSubmission?.versionId === workingVersionId ? latestSubmission : null;
  const justSubmitted = Boolean(workingVersionId && submittedVersionId === workingVersionId);
  const workingVersionFrozen = Boolean(published || submission || justSubmitted);
  // The local receipt only bridges the gap until this version's server state is known.
  const underReview = submission
    ? submission.status === "pending" || submission.status === "checking"
    : justSubmitted && !published;
  const lazyForkEligible = Boolean(
    workingVersionId && workingVersionFrozen && canAuthor && !archived && !hiddenPublished && !underReview,
  );
  const readOnly = !canAuthor || archived || hiddenPublished || (workingVersionFrozen && !lazyForkEligible);
  return { workingVersionFrozen, underReview, hiddenPublished, lazyForkEligible, readOnly };
}

export interface EditableVersionTarget {
  versionId: string;
  rowVersion: number;
  forked: boolean;
}

export type VersionOrigin = "manual" | { withdrawnAtRow: number };
export const withdrawalNotice = "已撤回审核并创建新版本，可直接继续修改。";

export function useEditorVersion(
  entry: AuthorProject,
  rowVersion: number,
  setRowVersion: Dispatch<SetStateAction<number>>,
  canAuthor: boolean,
) {
  const [workingVersionId, setWorkingVersionId] = useState(entry.workingVersionId);
  const [submittedVersionId, setSubmittedVersionId] = useState<string | null>(null);
  const archived = Boolean(entry.project.archivedAt);
  const projectId = entry.project.id;
  const [confirmedReplacement, setConfirmedReplacement] = useState<string | null>(null);
  const access = resolveEditorVersionAccess({
    workingVersionId,
    publishedVersionId: entry.project.publishedVersionId ?? null,
    visibility: entry.project.visibility,
    archived,
    canAuthor,
    latestSubmission: entry.latestSubmission,
    submittedVersionId,
  });

  function acceptVersion(versionId: string, next: number) {
    setWorkingVersionId(versionId);
    setRowVersion((current) => Math.max(current, next));
  }

  async function ensureEditableVersion(
    operation: DraftFlushOperation,
    scope: DraftFlushScope,
    origin?: VersionOrigin,
  ): Promise<EditableVersionTarget | null> {
    const afterWithdrawal = typeof origin === "object";
    if (!origin && access.readOnly) return null;
    if (origin === "manual" && (!access.underReview || !canAuthor || archived || access.hiddenPublished)) return null;
    if (!origin && workingVersionId && !access.workingVersionFrozen)
      return { versionId: workingVersionId, rowVersion, forked: false };
    const before = afterWithdrawal ? origin.withdrawnAtRow : rowVersion;
    if (!scope.mayWrite(before)) return null;
    const saved = afterWithdrawal ? projectForm(entry) : workingVersionId ? operation.saved : operation.form;
    function apply(versionId: string, next: number) {
      // Banner actions only adopt the successor after a matching list read.
      if (afterWithdrawal) return;
      if (origin === "manual") setConfirmedReplacement(versionId);
      else acceptVersion(versionId, next);
      if (!workingVersionId) operation.setSavedForm(JSON.stringify(saved));
    }
    try {
      const version = await sendDraftWrite(projectId, before, async () => {
        const receipt = await api.createVersion(projectId, before, metadataPayload(saved));
        if (!receipt.versionId || receipt.versionId === workingVersionId) throw new Error();
        return receipt;
      });
      if (!scope.isCurrent()) return null;
      apply(version.versionId, version.rowVersion);
      return { ...version, forked: true };
    } catch (error) {
      if (!scope.isCurrent()) return null;
      if (!outcomeUnknown(error)) {
        if (!afterWithdrawal) throw error;
        operation.onError(withErrorPrefix("审核已撤回，新版本未能创建。", error));
        await operation.onRefresh();
        return null;
      }
      const verify = recoverDraftWrite(operation, scope, {
        command: { kind: "version" },
        versionId: workingVersionId,
        before,
        saved,
        coverUrl: operation.coverUrl,
        onConfirmed: async (draft) => {
          if (!draft.workingVersionId) return;
          apply(draft.workingVersionId, draft.rowVersion);
          await operation.onRefresh({ confirmed: draft });
          if (scope.isCurrent())
            operation.onNotice(
              afterWithdrawal
                ? withdrawalNotice
                : origin === "manual"
                  ? "已核对到新版本，可继续修改资料与上传文件。"
                  : "已核对到新版本，已保留本页修改。请确认后继续操作。",
            );
        },
      });
      if (afterWithdrawal) await verify();
      return null;
    }
  }
  return {
    ...access,
    archived,
    workingVersionId,
    setWorkingVersionId,
    setSubmittedVersionId,
    ensureEditableVersion,
    acceptVersion,
    confirmedReplacement,
  };
}
