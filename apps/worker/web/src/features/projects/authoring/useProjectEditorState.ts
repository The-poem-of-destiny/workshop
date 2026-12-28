import type { CoverCrop } from "@workshop/contracts";
import { CONTENT_CARRIER_LABELS } from "@workshop/domain";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type AuthorCollection,
  type AuthorProject,
  api,
  type ReportRequiredError,
  type UserFacingError,
} from "../../../api";
import { useDirtyRevision, useReportDirtyState } from "../../../hooks/useReportDirtyState";
import {
  findEditorMetadataIssue,
  inspectTokenEstimate,
  type ProjectForm,
  projectForm,
  requirementStatus,
} from "../projectMetadata";
import { hasPendingDraftChanges } from "./draftFlush";
import { confirmedDraftVersion, type EditorRefresh, type Recovery, subscribeDraftWrites } from "./draftWrite";
import type { EditorTabId } from "./editorState";
import {
  editorActions,
  formatVersionBadge,
  hasAdvancedContent,
  resolveEditorCrop,
  resolveEditorDirtyState,
  resolveEditorLockContext,
  resolveEditorStatus,
  resolveEditorSubtitle,
  resolveReadOnlyReason,
  resolveRefreshReason,
  resolveTabBadge,
} from "./editorState";
import { useEditorVersion } from "./lazyVersionFork";
import type { VisibilityRecovery } from "./ProjectDangerZone";
import { evaluateSubmissionReadiness, submissionCheck } from "./submissionReadiness";
import { type useCoverWrites, useEditorCoverWrite } from "./useCoverWrites";
import { useDraftAssetSelection } from "./useDraftAssetSelection";
import { useDraftChecks } from "./useDraftChecks";
import { useDraftCoverRecovery } from "./useDraftCoverRecovery";
import { type RecordWithdrawal, useDraftSubmissionActions } from "./useDraftSubmissionActions";
import { beforeLocateEditorField, useEditorNavigation } from "./useEditorNavigation";
import {
  applyUploadedCover,
  applyWorldbookEstimate,
  readSavedMetadata,
  useDraftConfirmation,
  useEditorProjectSync,
  useInvalidateAssetsOnClose,
  useRowConfirmation,
  useWorldbookTokenPreview,
} from "./useEditorSync";
import { useMetadataFeedback } from "./useMetadataFeedback";
import { usePendingCover } from "./usePendingImage";
import { usePublishedBaseline } from "./usePublishedBaseline";
import { type SavedEntries, useSavedEntries } from "./useSavedEntries";
import { useSavedImage } from "./useSavedImage";
import { useSubmissionHistory } from "./useSubmissionHistory";

export interface ProjectEditorProps {
  accountIsCurrent: () => boolean;
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  entry: AuthorProject;
  projectMissing: boolean;
  editorRequest: { tab: EditorTabId } | null;
  badges?: ReactNode;
  collections?: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  refreshing?: boolean;
  onBack: () => void;
  onPreview?: (opener: HTMLElement) => void;
  onWithdrawn: RecordWithdrawal;
  visibilityRecovery: VisibilityRecovery;
  confirmNewVersion?: () => Promise<boolean>;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  checkCover: boolean;
  onReloadMemberships: () => Promise<void>;
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}

/** Transient authoring presentations do not own the editable draft or write receipts. */
function useEditorInteractions(rowVersion: number, { entry, onNotice }: ProjectEditorProps) {
  const [visibilityOpen, setVisibilityOpen] = useRowConfirmation(rowVersion, entry, onNotice);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [confirm, setConfirm] = useRowConfirmation(rowVersion, entry, onNotice);
  const [readinessOpen, setReadinessOpen] = useState(false);
  return {
    visibilityOpen,
    setVisibilityOpen,
    dangerOpen,
    setDangerOpen,
    confirm,
    setConfirm,
    readinessOpen,
    setReadinessOpen,
  };
}

function useEditorChecksAndBaseline(
  entry: AuthorProject,
  ctx: { workingVersionId: string | null; rowVersion: number; readOnly: boolean; syncing?: boolean },
  assets: ReturnType<typeof useDraftAssetSelection>,
  inventory: SavedEntries,
  form: ProjectForm,
) {
  const { check, variablePreview } = useDraftChecks(entry, ctx, assets, inventory, form.variableUsage);
  const checkPending = variablePreview?.status === "loading";
  const publishedBaseline = inventory.publishedBaseline ?? entry.publishedBaseline ?? null;
  const remoteCheckerEnabled =
    inventory.provenance === "confirmed" ? inventory.remoteCheckerEnabled : Boolean(entry.remoteCheckerEnabled);
  const currentCheck = useMemo(
    () => submissionCheck(checkPending ? null : check, remoteCheckerEnabled),
    [checkPending, check, remoteCheckerEnabled],
  );
  const baseline = usePublishedBaseline({
    projectId: entry.project.id,
    workingVersionId: ctx.workingVersionId,
    readOnly: ctx.readOnly,
    publishedBaseline,
    ...currentCheck,
    form,
    hasPendingContentFiles: assets.pendingKinds.length > 0,
    pendingRegex: assets.pending.regex,
  });
  const refreshCheck = () => {
    inventory.refresh();
    baseline.retry();
  };
  return {
    check,
    variablePreview,
    checkPending,
    evidence: {
      inventoryLoading: inventory.loading,
      inventoryError: inventory.error,
      inventoryProvenance: inventory.provenance,
      savedEntryCount: inventory.entries.length,
      ...currentCheck,
      fileError: assets.fileError,
      baselineLoading: baseline.loading,
      baselineError: baseline.error,
      baselineExemption: baseline.exemption,
    },
    refreshCheck,
  };
}

function useCloseReadinessWhenLocked(locked: boolean, setReadinessOpen: (open: boolean) => void) {
  useEffect(() => {
    if (locked) setReadinessOpen(false);
  }, [locked, setReadinessOpen]);
}

function useEditorWrites(entry: AuthorProject, canAuthor: boolean) {
  const [form, setForm] = useState<ProjectForm>(() => projectForm(entry));
  // User edits invalidate a suspended queue. Updating the saved estimate
  // or cover crop from our own receipt must not invalidate the next file.
  const edits = useRef(0);
  const editForm = useCallback((update: Parameters<typeof setForm>[0]) => {
    edits.current++;
    setForm(update);
  }, []);
  const original = edits.current;
  const latest = useRef({ canAuthor, row: entry.rowVersion });
  useLayoutEffect(() => {
    latest.current = { canAuthor: canAuthor, row: entry.rowVersion };
  }, [canAuthor, entry.rowVersion]);

  const [writing, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [rowVersion, setRowVersion] = useState(entry.rowVersion);
  const pending = writing || Boolean(recovery);
  // Reopening can read the old version before a previous editor's request
  // commits. Its receipt cannot replace this form or give it a newer lock.
  const staleWrite = useSyncExternalStore(
    subscribeDraftWrites,
    () => confirmedDraftVersion(entry.project.id) > Math.max(rowVersion, entry.rowVersion),
  );
  return {
    form,
    setForm,
    editForm,
    editRevision: original,
    mayWrite: (before: number) =>
      original === edits.current &&
      latest.current.canAuthor &&
      latest.current.row <= before &&
      confirmedDraftVersion(entry.project.id) <= before,
    writing,
    setBusy,
    recovery,
    setRecovery,
    rowVersion,
    setRowVersion,
    pending,
    staleWrite,
  };
}

function useEditorDirtyState(
  writes: ReturnType<typeof useEditorWrites>,
  cover: ReturnType<typeof usePendingCover>,
  assets: ReturnType<typeof useDraftAssetSelection>,
  saved: ProjectForm,
  metadataDirty: boolean,
  onDirtyChange: ProjectEditorProps["onDirtyChange"],
) {
  const [membershipRevision, setMembershipDirty] = useDirtyRevision();
  const [galleryRevision, setGalleryPending] = useDirtyRevision();
  const membershipDirty = !!membershipRevision;
  const galleryPending = !!galleryRevision;
  const pendingFileLabels = assets.pendingKinds.map((kind) => CONTENT_CARRIER_LABELS[kind]);
  const { dirty, dirtyTabs } = resolveEditorDirtyState({
    form: writes.form,
    saved,
    metadataDirty,
    parsingAssets: assets.parsingAssets,
    coverChecking: cover.checking,
    coverPending: Boolean(cover.pending),
    galleryPending,
    pendingFileLabels,
    membershipDirty,
  });

  useReportDirtyState(dirty || membershipDirty || writes.pending, onDirtyChange, [
    writes.editRevision,
    cover.pending,
    cover.checkingVersion,
    cover.crop,
    assets.pending.worldbook,
    assets.pending.regex,
    assets.pending.start,
    assets.parsingAssets,
    writes.writing,
    writes.recovery,
    membershipRevision,
    galleryRevision,
  ]);
  return {
    dirty,
    dirtyTabs,
    pendingFileLabels,
    membershipDirty,
    setMembershipDirty,
    galleryPending,
    setGalleryPending,
  };
}

export function useProjectEditorState(props: ProjectEditorProps) {
  const { canAuthor = true, entry, onRefresh, onError, onNotice, onDirtyChange } = props;
  const navigation = useEditorNavigation(props.editorRequest);
  const { activeTab, setActiveTab, issueFocus } = navigation;
  const history = useSubmissionHistory(entry, onRefresh, props.refreshing);
  const refreshReason = resolveRefreshReason(props.projectMissing, history.reviewOutdated);
  const writes = useEditorWrites(entry, canAuthor && !refreshReason);
  const { form, setForm, writing, recovery, rowVersion, setRowVersion, pending, staleWrite } = writes;
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(form));
  const [coverSource, setCoverSource] = useState<{ url: string | null; file?: File }>({ url: entry.project.coverUrl });
  const interactions = useEditorInteractions(rowVersion, props);
  const cover = usePendingCover();
  const { verifyingCover, confirmCover, uploadCoverFile } = useEditorCoverWrite(props);
  const access = useEditorVersion(entry, rowVersion, setRowVersion, canAuthor);
  const { workingVersionId, setWorkingVersionId, setSubmittedVersionId, archived, ensureEditableVersion } = access;
  const readOnly = access.readOnly || !!refreshReason;
  const lock = resolveEditorLockContext(entry, workingVersionId, access, canAuthor);
  const assets = useDraftAssetSelection(readOnly || pending || staleWrite, onNotice, entry.project.id);
  const { reset: resetAssets, parsingAssets, assetGeneration } = assets;
  const coverUrl = useSavedImage(coverSource, api.authorCover);
  const inventory = useSavedEntries(entry.project.id, workingVersionId, rowVersion, !readOnly);
  const { liveWorldbookEntries, liveTokenEstimate } = useWorldbookTokenPreview(
    assets.pending.worldbook?.raw,
    inventory.rawAssets.worldbook,
    inventory.verifiedFiles?.worldbook,
    readOnly && workingVersionId === entry.workingVersionId ? entry.tokenEstimate : null,
  );
  const metadataDirty = JSON.stringify(form) !== savedForm;
  const hasUnsavedDraftChanges = hasPendingDraftChanges({ metadataDirty, cover, assets });
  const offerFork = access.lazyForkEligible && !readOnly && !hasUnsavedDraftChanges;
  const { savedFormObj, savedEstimateForm, previousEstimate } = useMemo(
    () => readSavedMetadata(savedForm),
    [savedForm],
  );
  const { check, variablePreview, checkPending, evidence, refreshCheck } = useEditorChecksAndBaseline(
    entry,
    { workingVersionId, rowVersion, readOnly, syncing: writing },
    assets,
    inventory,
    form,
  );
  const relations = requirementStatus(form.requirements);
  const estimate = inspectTokenEstimate(form.authorTokenEstimate, previousEstimate, liveWorldbookEntries);
  const metadataIssue = findEditorMetadataIssue(form, relations, estimate.issue);
  const changes = useEditorDirtyState(writes, cover, assets, savedFormObj, metadataDirty, onDirtyChange);
  const { dirty, dirtyTabs, pendingFileLabels, galleryPending } = changes;
  const { openedCoverUrl, conflict, rejectCover, applyRecoveredCover } = useEditorProjectSync({
    busy: pending || staleWrite || verifyingCover,
    entry,
    workingVersionId,
    rowVersion,
    savedForm,
    draftDirty: hasUnsavedDraftChanges || cover.checking || parsingAssets > 0,
    verifyingCover,
    confirmedReplacement: access.confirmedReplacement,
    setRowVersion,
    resetAssets,
    discardSavedPreviews: assets.discardSavedPreviews,
    clearCover: cover.clear,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  });
  const outdated = staleWrite || conflict;
  const blocked = pending || outdated || !!refreshReason;
  const writeDisabled = blocked || verifyingCover;
  useCloseReadinessWhenLocked(readOnly || !workingVersionId || Boolean(recovery), interactions.setReadinessOpen);
  useInvalidateAssetsOnClose(assetGeneration);

  const onCoverUploaded = (file: File, key: string, crop: CoverCrop) =>
    applyUploadedCover({ file, key, crop, openedCoverUrl, setCoverSource, setForm, setSavedForm });
  const worldbookEstimateDirty =
    metadataDirty && JSON.stringify(form.authorTokenEstimate) !== JSON.stringify(savedEstimateForm);
  const draftWrite = {
    ...writes,
    accountIsCurrent: props.accountIsCurrent,
    entry,
    saved: savedFormObj,
    verifiedFiles: inventory.verifiedFiles,
    coverUrl: openedCoverUrl.current,
    metadataDirty,
    savedEstimateForm,
    worldbookEstimateDirty,
    onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) =>
      applyWorldbookEstimate(estimate, form.authorTokenEstimate, setForm, setSavedForm),
    workingVersionId,
    busy: writeDisabled,
    readOnly,
    setSavedForm,
    cover,
    assets,
    uploadCoverFile,
    onCoverUploaded,
    onRefresh,
    onNotice,
    onError,
  };
  const { begin, confirmDraft } = useDraftConfirmation({ ...draftWrite, busy: blocked });
  const feedback = useMetadataFeedback(form, `${entry.project.id}:${workingVersionId}`, relations, estimate, (field) =>
    beforeLocateEditorField(field, activeTab, metadataIssue, setActiveTab, issueFocus.jumpToMetadataIssue),
  );
  const checkingFiles = parsingAssets > 0 || cover.checking;
  const metadataInvalid = Boolean(feedback.first);
  const advancedFilled = hasAdvancedContent(form, estimate.value !== null);
  const draftVersionLabel = formatVersionBadge(form.versionLabel, workingVersionId ? "编辑中" : "未建版本");
  const readiness =
    !readOnly && workingVersionId
      ? evaluateSubmissionReadiness({
          checkingFiles: checkingFiles || checkPending,
          ...evidence,
          pendingFileLabels,
          pendingCover: Boolean(cover.pending),
          pendingGallery: galleryPending,
          metadataDirty,
          metadataInvalid,
          metadataError: feedback.first,
          parseError: estimate.parseError,
          metadataIssue,
          form,
        })
      : null;
  const actions = useDraftSubmissionActions({
    ...draftWrite,
    begin,
    confirmDraft,
    ensureEditableVersion,
    offerFork,
    metadataFeedback: feedback,
    dirty,
    onEntryDeleted: access.acceptVersion,
    intent: readiness?.intent ?? null,
    checkPending,
    submissions: history.submissions,
    refreshSubmissions: history.retrySubmissions,
    setSubmittedVersionId,
    setConfirm: interactions.setConfirm,
    onWithdrawn: props.onWithdrawn,
  });
  const coverBlocked = blocked || actions.bannerBusy;
  const readSavedCover = useDraftCoverRecovery({
    ...draftWrite,
    confirmDraft,
    projectId: entry.project.id,
    savedForm,
    busy: coverBlocked || cover.checking,
    pending: Boolean(cover.pending),
    openedCoverUrl: openedCoverUrl.current,
    pendingContent: assets.pendingKinds.length > 0 || parsingAssets > 0 || galleryPending,
    onConflict: rejectCover,
    currentGeneration: () => assetGeneration.current,
    apply: (fresh, fields) => {
      // A cover read can also observe a review or a first publication. Refresh
      // the project (including the danger zone) in the same update as the lock.
      void onRefresh({ confirmed: fresh });
      confirmCover();
      applyRecoveredCover(fresh, fields);
    },
  });
  const writeState = { begin, inFlight: writing || actions.bannerBusy, disabled: writeDisabled || actions.bannerBusy };
  return {
    ...navigation,
    form,
    setForm: writes.editForm,
    workingVersionId,
    writing,
    writeState,
    setBusy: writes.setBusy,
    recovery,
    ...interactions,
    ...changes,
    cover,
    coverBlocked,
    coverUrl,
    crop: resolveEditorCrop(cover, form),
    archived,
    readOnly,
    refreshReason,
    readOnlyReason: refreshReason ? `${refreshReason.title}，请先刷新项目。` : resolveReadOnlyReason(lock),
    assets,
    parsingAssets,
    rowVersion,
    setRowVersion,
    ...history,
    inventory,
    refreshCheck,
    check,
    liveWorldbookEntries,
    liveTokenEstimate,
    metadataDirty,
    variablePreview,
    metadataIssue,
    feedback,
    actions,
    readSavedCover,
    checkPending,
    metadataInvalid,
    checkingFiles,
    hasUnsavedDraftChanges,
    draftVersionLabel,
    readiness,
    topActions: editorActions({
      lock,
      readOnly,
      allowNewVersion: Boolean(props.confirmNewVersion),
      offerFork,
      workingVersionId,
      hasProjectType: Boolean(form.projectType),
      busy: writeState.disabled,
      checkingFiles,
      checkPending,
      metadataInvalid,
    }),
    status: resolveEditorStatus({
      anyBusy: writeState.inFlight,
      recovering: Boolean(recovery),
      verifyingCover,
      outdated: outdated && !writeState.inFlight,
      readOnly,
      lock,
      metadataError: feedback.first,
      metadataInvalid,
      draftDirtyCount: dirtyTabs.draft.size,
      livePending: dirtyTabs.livePending,
    }),
    subtitle: resolveEditorSubtitle({ activeTab, lock, draftVersionLabel }),
    tabBadge: (id: EditorTabId) =>
      resolveTabBadge(id, inventory.loading, inventory.entries.length, advancedFilled, check),
  };
}
export type ProjectEditorState = ReturnType<typeof useProjectEditorState>;
