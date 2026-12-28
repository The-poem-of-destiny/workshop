import type { Dispatch, SetStateAction } from "react";
import { type AuthorProject, api, formatUserError, getSessionGeneration } from "../../../api";
import { type ProjectForm, projectForm } from "../projectMetadata";
import type { ConfirmDraftAction } from "./useEditorSync";

function coverAndRest(form: ProjectForm) {
  const { coverPositionX, coverPositionY, coverZoom, ...rest } = form;
  return { fields: { coverPositionX, coverPositionY, coverZoom }, rest };
}

export function useDraftCoverRecovery({
  confirmDraft,
  projectId,
  workingVersionId,
  rowVersion,
  form,
  savedForm,
  busy,
  setBusy,
  pending,
  openedCoverUrl,
  pendingContent,
  onConflict,
  currentGeneration,
  apply,
  onNotice,
  onError,
}: {
  confirmDraft: ConfirmDraftAction;
  projectId: string;
  workingVersionId: string | null;
  rowVersion: number;
  form: ProjectForm;
  savedForm: string;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  pending: boolean;
  openedCoverUrl: string | null;
  pendingContent: boolean;
  onConflict: () => void;
  currentGeneration: () => number;
  apply: (fresh: AuthorProject, fields: ReturnType<typeof coverAndRest>["fields"]) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  return async function readSavedCover() {
    if (busy || !workingVersionId) return;
    const previous = coverAndRest(JSON.parse(savedForm) as ProjectForm);
    const local = coverAndRest(form);
    const hasUnsavedFraming = JSON.stringify(previous.fields) !== JSON.stringify(local.fields);
    const session = getSessionGeneration();
    const generation = currentGeneration();
    const active = () => session === getSessionGeneration() && generation === currentGeneration();
    if (pending || hasUnsavedFraming) {
      const ok = await confirmDraft({
        title: "读取已保存的封面？",
        description: "读取已保存的封面将放弃此处未保存的选图或构图，其他资料会保留。",
        confirmLabel: "继续读取",
        tone: "danger",
        dedupeKey: "draft-cover-recovery",
      });
      if (!ok || !active()) return;
    }
    setBusy(true);
    try {
      const { items } = await api.myProjects();
      if (!active()) return;
      const fresh = items.find((item) => item.project.id === projectId);
      const next = fresh && coverAndRest(projectForm(fresh));
      // A read may advance a write lock only together with the metadata it
      // represents. Never let an old editor overwrite other changed fields.
      if (
        !fresh ||
        !next ||
        fresh.workingVersionId !== workingVersionId ||
        fresh.rowVersion < rowVersion ||
        JSON.stringify(previous.rest) !== JSON.stringify(next.rest)
      ) {
        if (fresh && fresh.rowVersion > rowVersion) onConflict();
        onError("服务器上的其他资料或草稿已有变化。未保存的内容仍在此页，请先复制需要保留的文字，再重新打开项目核对。");
        return;
      }
      // A row change alone may be another window's worldbook upload. Matching
      // the previous cover also cannot prove which operation changed the row.
      const protectingDraft = pendingContent || JSON.stringify(previous.rest) !== JSON.stringify(local.rest);
      const coverChanged =
        fresh.project.coverUrl !== openedCoverUrl || JSON.stringify(previous.fields) !== JSON.stringify(next.fields);
      if (protectingDraft && fresh.rowVersion > rowVersion && (fresh.rowVersion !== rowVersion + 1 || !coverChanged)) {
        onConflict();
        onError("无法确认只有封面发生了变化。本页修改仍在，请先复制需要保留的文字，再重新打开项目核对。");
        return;
      }
      apply(fresh, next.fields);
      onNotice("已读取服务器当前保存的封面，其他未保存的资料未改动。");
    } catch (reason) {
      if (active()) onError(formatUserError(reason));
    } finally {
      if (active()) setBusy(false);
    }
  };
}
