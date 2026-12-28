import { summarizeWorldbookTokens } from "@workshop/domain";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AuthorProject } from "../../../api";
import { useConfirm } from "../../../components/ui/confirm-dialog";
import type { ConfirmOptions } from "../../../components/ui/confirm-queue";
import {
  authorTokenEstimateToForm,
  type ProjectForm,
  parseAuthorTokenEstimateForm,
  projectForm,
} from "../projectMetadata";
import type { DraftFlushContext } from "./draftFlush";
import { confirmedDraftVersion } from "./draftWrite";
import { coverAssetUrl } from "./useCoverWrites";

// The editor remounts for a different project. Inside it, consent belongs to
// the exact If-Match version seen when the dialog opened, even on a clean form.
export function useRowConfirmation(rowVersion: number, entry: AuthorProject, onNotice: (message: string) => void) {
  // The list can render a new action (hide vs publish) before the lock catches up.
  const [target, setTarget] = useState<{ lock: number; seen: number } | null>(null);
  const open = target?.lock === rowVersion && entry.rowVersion <= target.seen;
  useEffect(() => {
    if (!target || open) return;
    setTarget(null);
    onNotice("项目已更新，请重新核对后再操作。");
  }, [target, open, onNotice]);
  const setOpen = (next: boolean) =>
    setTarget(next ? { lock: rowVersion, seen: Math.max(entry.rowVersion, rowVersion) } : null);
  return [open, setOpen] as const;
}

export type ConfirmDraftAction = (prompt: ConfirmOptions | (() => Promise<boolean>)) => Promise<boolean>;

// A queued prompt can outlive its editor or the draft it described. Check
// consent before starting a write, never invalidate a write already in flight.
export function useDraftConfirmation({
  accountIsCurrent,
  busy,
  rowVersion,
  workingVersionId,
  entry,
  assets,
  cover,
  form,
  readOnly,
}: Pick<DraftFlushContext, "accountIsCurrent" | "entry" | "assets" | "cover" | "form"> & {
  busy: boolean;
  rowVersion: number;
  workingVersionId: string | null;
  readOnly: boolean;
}) {
  const confirm = useConfirm();
  const occupied = useRef(false);
  const draft = useMemo(
    () => ({ busy, rowVersion, listed: entry.rowVersion, workingVersionId, form, readOnly, image: cover.pending }),
    [busy, rowVersion, entry.rowVersion, workingVersionId, form, readOnly, cover.pending],
  );
  const current = useRef(draft);
  useLayoutEffect(() => {
    current.current = draft;
  }, [draft]);

  const authorized = () =>
    !busy && draft === current.current && accountIsCurrent() && confirmedDraftVersion(entry.project.id) <= rowVersion;
  // Two click handlers can run before React commits busy. Reserve the editor
  // before opening a confirmation and keep it through the final request.
  async function begin(action: () => Promise<void>) {
    if (occupied.current || !authorized()) return;
    occupied.current = true;
    try {
      await action();
    } finally {
      occupied.current = false;
    }
  }

  const confirmDraft: ConfirmDraftAction = async (prompt) => {
    if (!authorized()) return false;
    const generation = assets.assetGeneration.current;
    const selection = assets.selectionVersion.current;
    const ok = await (typeof prompt === "function" ? prompt() : confirm(prompt));
    return (
      ok &&
      authorized() &&
      generation === assets.assetGeneration.current &&
      selection === assets.selectionVersion.current &&
      (!cover.pending || cover.isCurrent())
    );
  };
  return { begin, confirmDraft };
}

// Project identity and an explicit full reload remount the editor in MyProjects.
// A list refresh alone must not replace local input or advance its write lock.
export function useEditorProjectSync(input: {
  busy: boolean;
  entry: AuthorProject;
  workingVersionId: string | null;
  rowVersion: number;
  savedForm: string;
  draftDirty: boolean;
  verifyingCover: boolean;
  confirmedReplacement: string | null;
  resetAssets: () => void;
  discardSavedPreviews: () => void;
  clearCover: () => void;
  setCoverSource: Dispatch<SetStateAction<{ url: string | null; file?: File }>>;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
  setRowVersion: Dispatch<SetStateAction<number>>;
}) {
  const {
    busy,
    entry,
    workingVersionId,
    rowVersion,
    savedForm,
    draftDirty,
    resetAssets,
    discardSavedPreviews,
    clearCover,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
    setRowVersion,
  } = input;
  const openedCoverUrl = useRef(entry.project.coverUrl);
  const openedTokenEstimate = useRef(JSON.stringify(entry.tokenEstimate ?? null));
  const [coverConflict, setCoverConflict] = useState(false);
  const switching = entry.workingVersionId !== workingVersionId;
  const authorized = switching
    ? input.confirmedReplacement && input.confirmedReplacement === entry.workingVersionId
    : input.verifyingCover;
  const conflict = coverConflict || (entry.rowVersion > rowVersion && draftDirty && !authorized);

  useEffect(() => {
    if (busy || conflict || entry.rowVersion <= rowVersion) return;
    const snapshot = projectForm(entry);
    const saved = JSON.stringify(snapshot);
    const estimate = JSON.stringify(entry.tokenEstimate ?? null);
    // A review can freeze the same version after another editor replaced files
    // or metadata. Reload the entire clean baseline before allowing a new fork.
    const reviewed = !draftDirty && workingVersionId && entry.latestSubmission?.versionId === workingVersionId;
    if (switching || reviewed) {
      resetAssets();
      clearCover();
      openedCoverUrl.current = entry.project.coverUrl;
      openedTokenEstimate.current = estimate;
      setCoverSource({ url: entry.project.coverUrl });
      setForm(snapshot);
      setSavedForm(saved);
      setWorkingVersionId(entry.workingVersionId);
    } else if (
      draftDirty ||
      entry.project.coverUrl !== openedCoverUrl.current ||
      estimate !== openedTokenEstimate.current ||
      saved !== savedForm
    ) {
      // A local fork already adopted this version. A later cover read may
      // confirm a different row, but only explicit recovery can drop the pick.
      return;
    } else {
      discardSavedPreviews();
    }
    setRowVersion((current) => Math.max(current, entry.rowVersion));
  }, [
    busy,
    conflict,
    entry,
    switching,
    workingVersionId,
    rowVersion,
    savedForm,
    draftDirty,
    resetAssets,
    discardSavedPreviews,
    clearCover,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
    setRowVersion,
  ]);
  function applyRecoveredCover(fresh: AuthorProject, fields: Partial<ProjectForm>) {
    if (fresh.rowVersion > rowVersion) discardSavedPreviews();
    openedCoverUrl.current = fresh.project.coverUrl;
    setCoverSource({ url: fresh.project.coverUrl });
    clearCover();
    setForm((current) => ({ ...current, ...fields }));
    setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
    setRowVersion((current) => Math.max(current, fresh.rowVersion));
  }

  return { openedCoverUrl, conflict, rejectCover: () => setCoverConflict(true), applyRecoveredCover };
}

export function useInvalidateAssetsOnClose(assetGeneration: RefObject<number>) {
  useLayoutEffect(
    () => () => {
      assetGeneration.current += 1;
    },
    [assetGeneration],
  );
}

export function applyUploadedCover({
  file,
  key,
  crop,
  openedCoverUrl,
  setCoverSource,
  setForm,
  setSavedForm,
}: {
  file: File;
  key: string;
  crop: { coverPositionX: number; coverPositionY: number; coverZoom: number };
  openedCoverUrl: { current: string | null };
  setCoverSource: Dispatch<SetStateAction<{ url: string | null; file?: File }>>;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
}): void {
  const fields = {
    coverPositionX: String(crop.coverPositionX),
    coverPositionY: String(crop.coverPositionY),
    coverZoom: String(crop.coverZoom),
  };
  openedCoverUrl.current = coverAssetUrl(key);
  setCoverSource({ url: openedCoverUrl.current, file });
  setForm((current) => ({ ...current, ...fields }));
  setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
}

export function applyWorldbookEstimate(
  estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>,
  currentEstimate: ProjectForm["authorTokenEstimate"],
  setForm: Dispatch<SetStateAction<ProjectForm>>,
  setSavedForm: Dispatch<SetStateAction<string>>,
): void {
  const authorTokenEstimate = authorTokenEstimateToForm(estimate);
  setForm((current) =>
    current.authorTokenEstimate === currentEstimate ? { ...current, authorTokenEstimate } : current,
  );
  setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), authorTokenEstimate }));
}

export function readSavedMetadata(savedForm: string) {
  const savedFormObj = JSON.parse(savedForm) as ProjectForm;
  const savedEstimateForm = savedFormObj.authorTokenEstimate;
  return { savedFormObj, savedEstimateForm, previousEstimate: parseAuthorTokenEstimateForm(savedEstimateForm).value };
}

export function useWorldbookTokenPreview(
  pendingRaw: unknown,
  savedWorldbookRaw: unknown,
  verifiedWorldbookRaw: unknown,
  readOnlyEstimate: AuthorProject["tokenEstimate"],
) {
  const rawForEntries = pendingRaw !== undefined ? pendingRaw : savedWorldbookRaw;
  // Never label the last submitted estimate as the mutable draft's current file.
  const rawForEstimate = pendingRaw !== undefined ? pendingRaw : verifiedWorldbookRaw;

  const entriesAnalysis = useMemo(
    () => (rawForEntries ? summarizeWorldbookTokens(rawForEntries) : null),
    [rawForEntries],
  );
  const separateEstimateAnalysis = useMemo(
    () => (rawForEstimate && rawForEstimate !== rawForEntries ? summarizeWorldbookTokens(rawForEstimate) : null),
    [rawForEstimate, rawForEntries],
  );

  return {
    liveWorldbookEntries: entriesAnalysis?.entries ?? [],
    liveTokenEstimate: rawForEstimate
      ? ((rawForEstimate === rawForEntries ? entriesAnalysis : separateEstimateAnalysis)?.estimate ?? null)
      : (readOnlyEstimate ?? null),
  };
}
