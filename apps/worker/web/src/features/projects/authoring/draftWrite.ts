import { ApiError, type AuthorProject, api, getSessionGeneration } from "../../../api";
import { type ProjectForm, projectForm } from "../projectMetadata";

export type EditorRefresh =
  | "publication"
  | { deleted: string; publication: boolean }
  | { confirmed: AuthorProject }
  | { membership: string; collectionIds: string[] }
  | { written: string; id: string; versionId: string; rowVersion: number };
export type DraftCommand =
  | { kind: "submit"; body: Parameters<typeof api.submitProject>[3] }
  | { kind: "worldbook" | "regex" | "start"; file: File };
export type Recovery = {
  submit: boolean;
  message: string;
  verify: () => Promise<void>;
  retry?: (() => Promise<void>) | undefined;
};

export function outcomeUnknown(reason: unknown) {
  return !(reason instanceof ApiError && reason.status >= 400 && reason.status < 500 && reason.status !== 408);
}

// Only a marker survives leaving the editor; never retain the user's file or form.
// An old read does not prove a request has finished.
const checking = new Map<string, { session: number; before: number }>();
export function noteWrite(id: string, before: number) {
  const session = getSessionGeneration();
  const marker = { session, before };
  checking.set(id, marker);
  return () => {
    if (checking.get(id) === marker) checking.delete(id);
  };
}

export function needsDraftRead(item: AuthorProject) {
  const pending = checking.get(item.project.id);
  return pending?.session === getSessionGeneration() && item.rowVersion <= pending.before;
}

export async function readDraft(id: string) {
  return (await api.myProjects()).items.find((it) => it.project.id === id);
}

// Submitting freezes a version permanently (even after withdrawal), so the
// project-scoped history for its exact ID is stronger evidence than a title,
// a newer working pointer or a timestamp from this browser.
async function historicalSubmission(original: AuthorProject, versionId: string, label: string) {
  const { items } = await api.authorSubmissions(original.project.id);
  const record = items.find((item) => item.versionId === versionId);
  if (
    !record ||
    record.id === original.latestSubmission?.id ||
    !(Date.parse(record.submittedAt) >= Date.parse(original.project.updatedAt))
  )
    return "changed" as const;
  const outcome = record.withdrawnAt
    ? "，随后已撤回"
    : record.status === "superseded"
      ? "，随后被新版取代"
      : record.status === "approved"
        ? "，已通过审核"
        : record.status === "rejected"
          ? "，已退回"
          : "";
  return {
    history:
      (label ? "版本「" + label + "」" : "刚才的版本") +
      "已送审" +
      outcome +
      "。项目已有新版。请返回「我的项目」刷新后查看，无需重复送审。",
  };
}

export async function readBack(
  command: DraftCommand,
  original: AuthorProject,
  versionId: string,
  before: number,
  saved: ProjectForm,
  coverUrl: string | null,
  active: () => boolean,
): Promise<AuthorProject | { history: string } | "unchanged" | "changed"> {
  const id = original.project.id;
  const draft = await readDraft(id);
  if (!active() || !draft || draft.rowVersion < before) return "changed";
  if (draft.workingVersionId !== versionId) {
    if (command.kind === "submit" && draft.workingVersionId && draft.rowVersion > before)
      return historicalSubmission(original, versionId, saved.versionLabel);
    return "changed";
  }
  if (draft.rowVersion === before) return "unchanged";
  if (command.kind === "submit") return draft.latestSubmission?.versionId === versionId ? draft : "changed";
  if (
    draft.rowVersion !== before + 1 ||
    draft.latestSubmission?.versionId === versionId ||
    draft.project.coverUrl !== coverUrl
  )
    return "changed";
  const form = projectForm(draft.project, draft);
  if (command.kind === "worldbook") form.authorTokenEstimate = saved.authorTokenEstimate;
  if (JSON.stringify(form) !== JSON.stringify(saved)) return "changed";
  // Compare the content the Worker actually stores (including name and start-pack
  // normalization), not file names, lengths, entry counts or the increment alone.
  const [raw, stored, { normalizeUploadedProjectContent }] = await Promise.all([
    command.file.text(),
    api.authorAsset(id, versionId, command.kind),
    import("@workshop/domain/upload-normalize"),
  ]);
  const expected = normalizeUploadedProjectContent(JSON.parse(raw), command.kind, {
    projectId: id,
    projectType: saved.projectType,
    projectTitle: saved.title,
  });
  if (!active() || JSON.stringify(stored) !== JSON.stringify(expected)) return "changed";
  const latest = await readDraft(id);
  return latest?.rowVersion === draft.rowVersion && latest.workingVersionId === versionId ? draft : "changed";
}
