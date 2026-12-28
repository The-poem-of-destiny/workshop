import { markWorldbookNames, normalizeUploadedProjectContent, type ProjectEntryKind } from "@workshop/domain";
import { ApiError, type AuthorProject, api, getSessionGeneration } from "../../../api";
import { outcomeUnknown } from "../../../lib/api-errors";
import { metadataPayload, type ProjectForm, projectForm } from "../projectMetadata";
import type { SavedRawAssets } from "./useSavedEntries";

export type EditorRefresh =
  | "publication"
  | { deleted: string; publication: boolean }
  | { confirmed: AuthorProject }
  | { membership: string; collectionIds: string[] }
  | { written: string; id: string; versionId: string; rowVersion: number; isCurrent: () => boolean };
export type DraftCommand =
  | { kind: "submit"; body: Parameters<typeof api.submitProject>[3] }
  | { kind: "worldbook" | "regex" | "start"; file: File };
type DraftWrite = DraftCommand | { kind: "version" } | { kind: "metadata"; previous: ProjectForm | null };
export type DraftSource = {
  entry: AuthorProject;
  saved: ProjectForm;
  verifiedFiles: SavedRawAssets | null;
};
export type Recovery = {
  verifyLabel: string;
  retryLabel?: string;
  resumeOnly: boolean;
  message: string;
  verify: () => Promise<void>;
  retry?: (() => Promise<void>) | undefined;
};

// A receipt can arrive before the list catches up. Keep only its version
// floor across editors, never the author's files or form.
const checking = new Map<string, { session: number; minimum: number; pending: number }>();
const listeners = new Set<() => void>();
export function subscribeDraftWrites(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function announce() {
  for (const listener of listeners) listener();
}

// Advancing the row rules out every outstanding If-Match on the old row.
// A rejection on the same row accounts for that dispatch alone.
function advance(id: string, confirmed: number) {
  const current = checking.get(id);
  if (!current || current.session !== getSessionGeneration() || confirmed <= current.minimum) return;
  current.minimum = confirmed;
  current.pending = 0;
  announce();
}

export function noteWrite(id: string, before: number) {
  const session = getSessionGeneration();
  let marker = checking.get(id);
  if (marker?.session !== session || marker.minimum < before) {
    marker = { session, minimum: before, pending: 0 };
    checking.set(id, marker);
  }
  if (marker.minimum === before) marker.pending++;
  return (confirmed = before) => {
    if (session !== getSessionGeneration()) return;
    if (confirmed > before) advance(id, confirmed);
    else if (marker.minimum === before) marker.pending--;
  };
}

// Register before dispatch so closing the editor cannot hide an in-flight
// write. A rejection is definitive, even if the editor has since closed.
export async function sendDraftWrite<T extends { rowVersion: number }>(
  id: string,
  before: number,
  send: () => Promise<T>,
): Promise<T> {
  const settle = noteWrite(id, before);
  try {
    const receipt = await send();
    if (!receipt || receipt.rowVersion !== before + 1) throw new Error();
    settle(receipt.rowVersion);
    return receipt;
  } catch (error) {
    if (!outcomeUnknown(error)) settle();
    throw error;
  }
}

export function confirmedDraftVersion(id: string) {
  const marker = checking.get(id);
  return marker?.session === getSessionGeneration() ? marker.minimum : 0;
}

export function needsDraftRead(item: { project: { id: string }; rowVersion: number }) {
  const marker = checking.get(item.project.id);
  if (marker?.session !== getSessionGeneration()) return false;
  return item.rowVersion < marker.minimum || (marker.pending > 0 && item.rowVersion === marker.minimum);
}

export function reconcileDraftWrites(items: readonly AuthorProject[]) {
  if (!checking.size) return;
  for (const item of items) {
    if (!needsDraftRead(item)) checking.delete(item.project.id);
  }
}

export async function readDraft(id: string) {
  return (await api.myProjects()).items.find((it) => it.project.id === id);
}

// Submitting freezes a version permanently (even after withdrawal), so the
// project-scoped history for its exact ID is stronger evidence than a title,
// a newer working pointer or a timestamp from this browser.
async function historicalSubmission(original: AuthorProject, versionId: string) {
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
    history: `刚才的版本已送审${outcome}。项目已有新版。请返回「我的项目」刷新后查看，无需重复送审。`,
  };
}

// A successful write can leave whitespace in the editor that the Worker
// trimmed. Compare the values represented by a read, not the two input strings.
function savedMetadata(form: ProjectForm) {
  return JSON.stringify(
    metadataPayload({
      ...form,
      title: form.title.trim(),
      versionLabel: form.versionLabel.trim(),
      schemaVersion: form.schemaVersion.trim(),
      discordThreadUrl: form.discordThreadUrl.trim(),
    }),
  );
}

// Only a server snapshot at the PATCH's exact revision can prove a change.
// The editor may retain unsorted selections or untrimmed fields after a save.
export async function metadataBeforePatch(entry: AuthorProject, versionId: string, before: number) {
  const prior = entry.rowVersion === before ? entry : await readDraft(entry.project.id).catch(() => undefined);
  return prior?.workingVersionId === versionId && prior.rowVersion === before ? projectForm(prior) : null;
}

// A matching file that was already present cannot explain a newer row. The
// earlier metadata step can itself rename the book before its PUT starts.
function changedUpload(source: DraftSource, kind: ProjectEntryKind, saved: ProjectForm, expected: string) {
  if (!source.verifiedFiles) return false;
  const previous = source.verifiedFiles[kind];
  if (previous === undefined) return source.entry.project.entries[kind] === 0;
  if (JSON.stringify(previous) === expected) return false;
  if (kind !== "worldbook" || (source.saved.title === saved.title && source.saved.projectType === saved.projectType))
    return true;
  const renamed = structuredClone(previous);
  markWorldbookNames(
    renamed,
    { projectTitle: saved.title, projectType: saved.projectType },
    { projectTitle: source.saved.title, projectType: source.saved.projectType },
  );
  return JSON.stringify(renamed) !== expected;
}

// Replacing the book can also clear entry annotations. Those estimates
// alone don't establish which writer advanced the revision.
function metadataDifference(previous: ProjectForm | null, saved: ProjectForm, expected: string) {
  if (!previous || savedMetadata(previous) === expected) return "unproven";
  if (
    Object.keys(previous.authorTokenEstimate.entries).length &&
    savedMetadata({ ...previous, authorTokenEstimate: saved.authorTokenEstimate }) === expected
  )
    return "estimates";
  return "metadata";
}

async function confirmStoredFile(
  draft: AuthorProject,
  versionId: string,
  kind: ProjectEntryKind,
  expected: string | undefined,
  active: () => boolean,
): Promise<AuthorProject | "changed"> {
  const stored = await api.authorAsset(draft.project.id, versionId, kind).catch((error: unknown) => {
    if (expected === undefined && error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  });
  if (!active() || JSON.stringify(stored) !== expected) return "changed";
  const latest = await readDraft(draft.project.id);
  return latest?.rowVersion === draft.rowVersion && latest.workingVersionId === versionId ? draft : "changed";
}

async function readBack(
  command: DraftWrite,
  source: DraftSource,
  versionId: string | null,
  before: number,
  saved: ProjectForm,
  coverUrl: string | null,
  active: () => boolean,
): Promise<AuthorProject | { history: string } | "unchanged" | "changed"> {
  const original = source.entry;
  const id = original.project.id;
  const draft = await readDraft(id);
  if (!active() || !draft || draft.rowVersion < before) return "changed";
  if (command.kind === "version" || command.kind === "metadata") {
    const next = draft.workingVersionId;
    if (draft.rowVersion === before && next === versionId) return "unchanged";
    // A version fork copies the saved form, not pending edits. A PATCH stays on
    // the same draft. Neither receipt grants permission to finish later steps.
    if (
      draft.rowVersion !== before + 1 ||
      !next ||
      (command.kind === "version" ? next === versionId : next !== versionId) ||
      draft.latestSubmission?.versionId === next ||
      draft.project.publishedVersionId === next ||
      draft.project.publishedVersionId !== original.project.publishedVersionId ||
      draft.project.archivedAt ||
      draft.project.visibility !== original.project.visibility ||
      draft.project.coverUrl !== coverUrl
    )
      return "changed";
    const expected = savedMetadata(saved);
    if (savedMetadata(projectForm(draft)) !== expected) return "changed";
    if (command.kind === "version") return draft;
    const difference = metadataDifference(command.previous, saved, expected);
    if (difference === "unproven") return "changed";
    if (difference === "estimates") {
      if (!source.verifiedFiles) return "changed";
      return confirmStoredFile(draft, next, "worldbook", JSON.stringify(source.verifiedFiles.worldbook), active);
    }
    return draft;
  }
  if (!versionId) return "changed";
  if (draft.workingVersionId !== versionId) {
    if (command.kind === "submit" && draft.workingVersionId && draft.rowVersion > before)
      return historicalSubmission(original, versionId);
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
  const form = projectForm(draft);
  if (command.kind === "worldbook") form.authorTokenEstimate = saved.authorTokenEstimate;
  if (savedMetadata(form) !== savedMetadata(saved)) return "changed";
  // Compare the content the Worker actually stores (including name and start-pack
  // normalization), not file names, lengths, entry counts or the increment alone.
  const raw = await command.file.text();
  const expected = normalizeUploadedProjectContent(JSON.parse(raw), command.kind, {
    projectId: id,
    projectType: saved.projectType,
    projectTitle: saved.title,
  });
  const content = JSON.stringify(expected);
  if (!active() || !changedUpload(source, command.kind, saved, content)) return "changed";
  return confirmStoredFile(draft, versionId, command.kind, content, active);
}

const receiptLabels = {
  submit: ["送审结果", "重试送审", "未收到送审结果。请先核对，避免重复提交。"],
  upload: ["上传结果", "重试上传", "未收到上传结果。请先核对，避免重复上传。"],
  version: ["新版本", "继续操作", "未收到建稿结果。请先核对，避免重复创建。"],
  metadata: ["保存结果", "继续编辑", "未收到资料保存结果。请先核对，避免重复保存。"],
} as const;

type DraftOperation = DraftSource & {
  setRecovery: (next: Recovery | null) => void;
  setBusy: (busy: boolean) => void;
  onError: (message: string) => void;
};
type WriteScope = { session: number; isCurrent: () => boolean; mayWrite: (before: number) => boolean };
type Evidence = { before: number; saved: ProjectForm; coverUrl: string | null };
type CommandStep = Evidence & {
  command: DraftCommand;
  versionId: string;
  continuation?: string;
  accept: (
    receipt: Pick<AuthorProject, "rowVersion" | "authorTokenEstimate"> & { unmatchedTokenEntries?: number },
    readback?: AuthorProject,
  ) => Promise<void>;
};
type StopStep = Evidence & {
  command: Exclude<DraftWrite, DraftCommand>;
  versionId: string | null;
  onConfirmed: (draft: AuthorProject) => Promise<void>;
};

// A retry re-enters this exact step, including its original If-Match and
// authorization. The recovery UI does not carry a second transport path.
export async function runCommand(context: DraftOperation, scope: WriteScope, step: CommandStep) {
  const { versionId, before, command } = step;
  const id = context.entry.project.id;
  if (!scope.mayWrite(before)) {
    if (scope.isCurrent()) {
      context.setRecovery(null);
      context.onError("草稿或当前权限已变化，未继续操作。请核对后再保存或送审。");
    }
    return;
  }
  const receipt = await sendDraftWrite(id, before, async () =>
    command.kind === "submit"
      ? api.submitProject(id, versionId, before, command.body)
      : api.uploadFile(id, versionId, before, command.kind, command.file),
  ).catch((error: unknown) => {
    if (!scope.isCurrent()) return;
    if (!outcomeUnknown(error)) throw error;
    recoverDraftWrite(context, scope, step);
  });
  if (!receipt || !scope.isCurrent()) return;
  context.setRecovery(null);
  await step.accept(receipt);
}

export function recoverDraftWrite(context: DraftOperation, scope: WriteScope, request: CommandStep | StopStep) {
  const { entry, setRecovery, setBusy, onError } = context;
  const { session, isCurrent } = scope;
  const { command, versionId, before, saved, coverUrl } = request;
  const repeatable = "accept" in request;
  const kind =
    command.kind === "worldbook" || command.kind === "regex" || command.kind === "start" ? "upload" : command.kind;
  const [subject, retryLabel, message] = receiptLabels[kind];
  let running = false;
  const verify = () => run(false);
  const prompt = (message: string, unchanged = false) =>
    setRecovery({
      verifyLabel: "核对" + subject,
      resumeOnly: !repeatable,
      retryLabel,
      message: message + (repeatable ? (request.continuation ?? "") : ""),
      verify,
      retry: unchanged ? () => run(true) : undefined,
    });

  async function run(repeat: boolean) {
    if (running || !isCurrent()) return;
    running = true;
    setBusy(true);
    try {
      if (repeat) {
        // Version and metadata writes only unlock editing. Any further action
        // needs a new click and remains conditional on the original rowVersion.
        if (!repeatable) {
          setRecovery(null);
          return;
        }
        try {
          await runCommand(context, scope, request);
        } catch {
          if (isCurrent()) prompt("重试后仍需核对服务器记录，请勿重复操作。");
        }
        return;
      }
      let result: Awaited<ReturnType<typeof readBack>>;
      try {
        result = await readBack(command, context, versionId, before, saved, coverUrl, isCurrent);
      } catch {
        if (isCurrent()) prompt("暂时读不到服务器上的草稿。请稍后重新核对，不会重复写入。");
        return;
      }
      if (!isCurrent()) return;
      if (result === "unchanged") {
        prompt(
          "仍读到原版本，上次请求可能还在处理。可再次核对，或按原版本" + (repeatable ? "重试。" : retryLabel + "。"),
          true,
        );
      } else if (result === "changed") {
        prompt("服务器上的草稿与本次操作不符，未覆盖任何资料。请复制未保存的文字，再返回列表重新打开项目核对。");
      } else if ("history" in result) {
        prompt(result.history);
      } else {
        advance(entry.project.id, result.rowVersion);
        setRecovery(null);
        if (repeatable) await request.accept(result, result);
        else await request.onConfirmed(result);
      }
    } finally {
      running = false;
      if (session === getSessionGeneration()) setBusy(false);
    }
  }
  onError("");
  prompt(message);
  return verify;
}
