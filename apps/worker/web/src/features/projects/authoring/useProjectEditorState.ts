import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  AuthorCollection,
  AuthorProject,
  AuthorSubmission,
  ReportRequiredError,
  UserFacingError,
} from "../../../api";
import { useBeforeUnload } from "../../../hooks/useBeforeUnload";
import { findEditorMetadataIssue, type ProjectForm, projectForm } from "../projectMetadata";
import { useSavedEntries } from "./CurrentVersionEntries";
import { hasPendingDraftFiles } from "./draftFlush";
import type { EditorRefresh, Recovery } from "./draftWrite";
import type { EditorTabId } from "./editorState";
import {
  collectPendingFileLabels,
  editorActions,
  formatVersionBadge,
  hasAdvancedContent,
  resolveEditorCrop,
  resolveEditorDirtyState,
  resolveEditorLockContext,
  resolveEditorStatus,
  resolveEditorSubtitle,
  resolveReadOnlyReason,
  resolveTabBadge,
} from "./editorState";
import type { VisibilityRecovery } from "./ProjectDangerZone";
import { evaluateSubmissionReadiness } from "./submissionReadiness";
import type { useCoverWrites } from "./useCoverWrites";
import { useDraftAssetSelection } from "./useDraftAssetSelection";
import { useDraftChecks } from "./useDraftChecks";
import { useDraftCoverAndHistory } from "./useDraftCoverAndHistory";
import { useDraftCoverRecovery } from "./useDraftCoverRecovery";
import { useDraftMetadataActions } from "./useDraftMetadataActions";
import { useDraftSubmissionActions } from "./useDraftSubmissionActions";
import { beforeLocateEditorField, useEditorNavigation } from "./useEditorNavigation";
import {
  applyRecoveredCover,
  applyUploadedCover,
  applyWorldbookEstimate,
  readSavedMetadata,
  useEditorProjectSync,
  useEditorWriteVersion,
  useInvalidateAssetsOnClose,
  useWorldbookTokenPreview,
} from "./useEditorSync";
import { useLazyVersionFork } from "./useLazyVersionFork";
import { usePendingCover } from "./usePendingImage";
import { usePublishedBaseline } from "./usePublishedBaseline";

export interface ProjectEditorProps {
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  entry: AuthorProject;
  initialTab?: EditorTabId;
  initialTabNonce?: number;
  badges?: ReactNode;
  collections?: AuthorCollection[];
  collectionsError?: UserFacingError | null;
  collectionsLoading?: boolean;
  onBack: () => void;
  onPreview?: (opener: HTMLElement) => void;
  onWithdrawAndEdit?: () => void;
  onWithdrawOnly?: () => void;
  visibilityRecovery: VisibilityRecovery;
  versionBusy?: boolean;
  acknowledgedRowVersion?: number | null;
  onNewVersion?: () => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  checkCover: boolean;
  onReloadMemberships: () => Promise<void>;
  onError: ReportRequiredError;
  onNotice: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Transient authoring presentations do not own the editable draft or write receipts. */
function useEditorInteractions() {
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [pendingWithdraw, setPendingWithdraw] = useState<AuthorSubmission | null>(null);
  const [membershipDirty, setMembershipDirty] = useState(false);
  const [galleryPending, setGalleryPending] = useState(false);
  return {
    visibilityOpen,
    setVisibilityOpen,
    dangerOpen,
    setDangerOpen,
    confirm,
    setConfirm,
    readinessOpen,
    setReadinessOpen,
    pendingWithdraw,
    setPendingWithdraw,
    membershipDirty,
    setMembershipDirty,
    galleryPending,
    setGalleryPending,
  };
}

function buildEditorPresentation(input: {
  activeTab: EditorTabId;
  lock: ReturnType<typeof resolveEditorLockContext>;
  readOnly: boolean;
  allowNewVersion: boolean;
  workingVersionId: string | null;
  form: ProjectForm;
  anyBusy: boolean;
  checkingFiles: boolean;
  recovering: boolean;
  metadataDirty: boolean;
  metadataInvalid: boolean;
  metadataError: string | null;
  metadataIssue: ReturnType<typeof findEditorMetadataIssue>;
  dirtyTabs: ReturnType<typeof resolveEditorDirtyState>["dirtyTabs"];
  inventory: ReturnType<typeof useSavedEntries>;
  assets: ReturnType<typeof useDraftAssetSelection>;
  coverPending: boolean;
  galleryPending: boolean;
  pendingFileLabels: readonly string[];
  check: ReturnType<typeof useDraftChecks>["check"];
  checkPending: boolean;
  remoteCheckerEnabled: boolean;
  baseline: ReturnType<typeof usePublishedBaseline>;
}) {
  const advancedFilled = hasAdvancedContent(input.form);
  const draftVersionLabel = formatVersionBadge(input.form.versionLabel, input.workingVersionId ? "编辑中" : "未建版本");
  const readiness =
    !input.readOnly && input.workingVersionId
      ? evaluateSubmissionReadiness({
          hasWorkingVersion: true,
          frozen: input.readOnly,
          checkingFiles: input.checkingFiles || input.checkPending,
          inventoryLoading: input.inventory.loading,
          inventoryError: input.inventory.error,
          inventoryProvenance: input.inventory.provenance,
          savedEntryCount: input.inventory.entries.length,
          pendingFileLabels: input.pendingFileLabels,
          fileError: Boolean(input.assets.worldbookError || input.assets.regexError || input.assets.startError),
          pendingCover: input.coverPending,
          pendingGallery: input.galleryPending,
          metadataDirty: input.metadataDirty,
          metadataInvalid: input.metadataInvalid,
          metadataError: input.metadataError,
          metadataIssue: input.metadataIssue,
          form: input.form,
          check: input.check,
          remoteCheckerEnabled: input.remoteCheckerEnabled,
          baselineLoading: input.baseline.loading,
          baselineError: input.baseline.error,
          baselineExemption: input.baseline.exemption,
        })
      : null;
  return {
    draftVersionLabel,
    readiness,
    topActions: editorActions({
      lock: input.lock,
      readOnly: input.readOnly,
      allowNewVersion: input.allowNewVersion,
      workingVersionId: input.workingVersionId,
      hasProjectType: Boolean(input.form.projectType),
      busy: input.anyBusy,
      checkingFiles: input.checkingFiles,
      checkPending: input.checkPending,
      metadataInvalid: input.metadataInvalid,
    }),
    status: resolveEditorStatus({
      anyBusy: input.anyBusy,
      recovering: input.recovering,
      readOnly: input.readOnly,
      lock: input.lock,
      metadataError: input.metadataError,
      metadataInvalid: input.metadataInvalid,
      draftDirtyCount: input.dirtyTabs.draft.size,
      livePending: input.dirtyTabs.livePending,
    }),
    subtitle: resolveEditorSubtitle({ activeTab: input.activeTab, lock: input.lock, draftVersionLabel }),
    tabBadge: (id: EditorTabId) => {
      if (id === "worldbook" || id === "regex" || id === "start") {
        if (input.inventory.loading) return "读取中";
        if (input.inventory.error) return "读取失败";
        const count = input.inventory.entries.filter((entry) => entry.kind === id).length;
        const pending = pendingEntryCount(input.assets, id);
        return pending !== null ? `${count}→${pending} 条` : count ? `${count} 条` : "未添加";
      }
      if (id === "classification") return input.form.tags.length ? `${input.form.tags.length} 标签` : "选填标签";
      if (id === "profile") return input.form.title.trim() ? "已填写" : "待填写";
      if (id === "requirements") return "选填";
      if (id === "release") return "选填";
      return resolveTabBadge(id, input.inventory.loading, advancedFilled, input.check);
    },
  };
}

function pendingEntryCount(
  assets: ReturnType<typeof useDraftAssetSelection>,
  kind: "worldbook" | "regex" | "start",
): number | null {
  switch (kind) {
    case "worldbook":
      return assets.worldbook && !assets.worldbookUploaded ? assets.worldbook.entries.length : null;
    case "regex":
      return assets.regexAssets.length && !assets.regexUploaded
        ? assets.regexAssets.reduce((total, item) => total + item.entries.length, 0)
        : null;
    case "start":
      return assets.startAsset && !assets.startUploaded ? assets.startAsset.entries.length : null;
  }
}

function useEditorChecksAndBaseline(
  entry: AuthorProject,
  ctx: { workingVersionId: string | null; rowVersion: number; readOnly: boolean; syncing?: boolean },
  assets: ReturnType<typeof useDraftAssetSelection>,
  inventory: ReturnType<typeof useSavedEntries>,
  form: ProjectForm,
) {
  const { check, variablePreview } = useDraftChecks(entry, ctx, assets, inventory, form.variableUsage);
  const checkPending = variablePreview?.status === "loading";
  const publishedBaseline = inventory.publishedBaseline ?? entry.publishedBaseline ?? null;
  const remoteCheckerEnabled =
    inventory.provenance === "confirmed" ? inventory.remoteCheckerEnabled : Boolean(entry.remoteCheckerEnabled);
  const hasPendingContentFiles = Boolean(
    (assets.worldbook && !assets.worldbookUploaded) ||
      (assets.regexAssets.length > 0 && !assets.regexUploaded) ||
      (assets.startAsset && !assets.startUploaded),
  );
  const baseline = usePublishedBaseline({
    projectId: entry.project.id,
    workingVersionId: ctx.workingVersionId,
    readOnly: ctx.readOnly,
    publishedBaseline,
    remoteCheckerEnabled,
    form,
    check: checkPending ? null : check,
    hasPendingContentFiles,
  });
  const refreshCheck = () => {
    inventory.refresh();
    baseline.retry();
  };
  return {
    check,
    variablePreview,
    checkPending,
    remoteCheckerEnabled,
    baseline,
    refreshCheck,
  };
}

function useCloseReadinessWhenLocked(locked: boolean, setReadinessOpen: (open: boolean) => void) {
  useEffect(() => {
    if (locked) setReadinessOpen(false);
  }, [locked, setReadinessOpen]);
}

export function useProjectEditorState(props: ProjectEditorProps) {
  const { canAuthor = true, entry, onRefresh, uploadCoverFile, onError, onNotice, onDirtyChange } = props;
  const navigation = useEditorNavigation(props.initialTab, props.initialTabNonce);
  const { activeTab, setActiveTab, issueFocus } = navigation;
  const [form, setForm] = useState<ProjectForm>(() => projectForm(entry.project, entry));
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(projectForm(entry.project, entry)));
  const [workingVersionId, setWorkingVersionId] = useState(entry.workingVersionId);
  const [coverSource, setCoverSource] = useState<{ url: string | null; file?: File }>({ url: entry.project.coverUrl });
  const [writing, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const busy = writing || Boolean(recovery);
  const interactions = useEditorInteractions();
  const [submittedVersionId, setSubmittedVersionId] = useState<string | null>(null);
  const cover = usePendingCover();
  const clearCover = cover.clear;
  const localDeletion = useRef<string | null>(null);
  const archived = Boolean(entry.project.archivedAt);
  const [rowVersion, setRowVersion] = useState(entry.rowVersion);
  const access = useLazyVersionFork({
    entry,
    workingVersionId,
    rowVersion,
    archived,
    canAuthor,
    submittedVersionId,
    localDeletion,
    setWorkingVersionId,
    setRowVersion,
  });
  const { readOnly, ensureEditableVersion } = access;
  const lock = resolveEditorLockContext(entry, workingVersionId, access, canAuthor);
  const { savedFormObj, savedEstimateForm, previousEstimate } = useMemo(
    () => readSavedMetadata(savedForm),
    [savedForm],
  );
  const assets = useDraftAssetSelection(readOnly || busy, onNotice, entry.project.id, savedFormObj);
  const { reset: resetAssets, worldbook, parsingAssets, assetGeneration } = assets;
  const hasPendingFiles = hasPendingDraftFiles({ cover, assets });
  const { openedCoverUrl, openedTokenEstimate } = useEditorWriteVersion(
    entry,
    workingVersionId,
    savedForm,
    hasPendingFiles,
    Boolean(recovery),
    props.acknowledgedRowVersion ?? null,
    setRowVersion,
  );
  const { coverUrl, submissions, submissionsLoading, submissionError, setHistoryNonce, retrySubmissions } =
    useDraftCoverAndHistory(entry.project.id, coverSource);
  const withdrawn = entry.latestSubmission?.withdrawnAt ? entry.latestSubmission : null;
  const inventory = useSavedEntries(entry.project.id, workingVersionId, rowVersion, !readOnly);
  const { liveWorldbookEntries, liveTokenEstimate } = useWorldbookTokenPreview(
    worldbook?.raw,
    inventory.rawAssets.worldbook,
    inventory.verifiedFiles?.worldbook,
    readOnly && workingVersionId === entry.workingVersionId ? entry.tokenEstimate : null,
  );
  const metadataDirty = JSON.stringify(form) !== savedForm;
  const { check, variablePreview, checkPending, remoteCheckerEnabled, baseline, refreshCheck } =
    useEditorChecksAndBaseline(
      entry,
      { workingVersionId, rowVersion, readOnly, syncing: writing },
      assets,
      inventory,
      form,
    );
  const metadataIssue = findEditorMetadataIssue(form, previousEstimate, liveWorldbookEntries);
  const pendingFileLabels = collectPendingFileLabels(assets);
  const { dirty, dirtyTabs } = resolveEditorDirtyState({
    form,
    saved: savedFormObj,
    metadataDirty,
    parsingAssets,
    coverChecking: cover.checking,
    coverPending: Boolean(cover.pending),
    galleryPending: interactions.galleryPending,
    pendingFileLabels,
    membershipDirty: interactions.membershipDirty,
  });

  useBeforeUnload(dirty || interactions.membershipDirty || busy, onDirtyChange);
  useEditorProjectSync({
    entry,
    workingVersionId,
    rowVersion,
    localDeletion,
    openedCoverUrl,
    openedTokenEstimate,
    resetAssets,
    clearCover,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  });
  useCloseReadinessWhenLocked(readOnly || !workingVersionId || Boolean(recovery), interactions.setReadinessOpen);
  useInvalidateAssetsOnClose(assetGeneration);

  const onCoverUploaded = (
    file: File,
    key: string,
    crop: { coverPositionX: number; coverPositionY: number; coverZoom: number },
  ) => applyUploadedCover({ file, key, crop, openedCoverUrl, setCoverSource, setForm, setSavedForm });
  const worldbookEstimateDirty =
    metadataDirty && JSON.stringify(form.authorTokenEstimate) !== JSON.stringify(savedEstimateForm);
  const sharedDraftWrite = {
    entry,
    form,
    saved: savedFormObj,
    coverUrl: openedCoverUrl.current,
    metadataDirty,
    savedEstimateForm,
    previousEstimate,
    worldbookEstimateDirty,
    onWorldbookEstimate: (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) =>
      applyWorldbookEstimate(estimate, form.authorTokenEstimate, setForm, setSavedForm),
    workingVersionId,
    busy,
    readOnly,
    ensureEditableVersion: () => ensureEditableVersion(savedFormObj),
    setBusy,
    rowVersion,
    setRowVersion,
    setSavedForm,
    setRecovery,
    cover,
    assets,
    uploadCoverFile,
    onCoverUploaded,
    onRefresh,
    onNotice,
    onError,
  };
  const { save, feedback } = useDraftMetadataActions({
    ...sharedDraftWrite,
    onBeforeLocate: (field) =>
      beforeLocateEditorField(field, activeTab, metadataIssue, setActiveTab, issueFocus.jumpToMetadataIssue),
  });
  const actions = useDraftSubmissionActions({
    ...sharedDraftWrite,
    metadataFeedback: feedback,
    setWorkingVersionId,
    dirty,
    galleryPending: interactions.galleryPending,
    onEntryDeleted: (versionId) => {
      localDeletion.current = versionId;
    },
    check,
    checkPending,
    setHistoryNonce,
    setSubmittedVersionId,
    setConfirm: interactions.setConfirm,
    pendingWithdraw: interactions.pendingWithdraw,
    setPendingWithdraw: interactions.setPendingWithdraw,
  });
  const readSavedCover = useDraftCoverRecovery({
    projectId: entry.project.id,
    workingVersionId,
    rowVersion,
    form,
    savedForm,
    busy,
    setBusy,
    pending: Boolean(cover.pending),
    currentGeneration: () => assetGeneration.current,
    apply: (fresh, fields) =>
      applyRecoveredCover(fresh, fields, {
        openedCoverUrl,
        clearCover,
        setCoverSource,
        setForm,
        setSavedForm,
        setRowVersion,
      }),
    onNotice,
    onError,
  });
  const anyBusy = busy || Boolean(props.versionBusy);
  const checkingFiles = parsingAssets > 0 || cover.checking;
  const metadataInvalid = Boolean(feedback.first);
  const presentation = buildEditorPresentation({
    activeTab,
    lock,
    readOnly,
    allowNewVersion: Boolean(props.onNewVersion),
    workingVersionId,
    form,
    anyBusy,
    checkingFiles,
    recovering: Boolean(recovery),
    metadataDirty,
    metadataInvalid,
    metadataError: feedback.first,
    metadataIssue,
    dirtyTabs,
    inventory,
    assets,
    coverPending: Boolean(cover.pending),
    galleryPending: interactions.galleryPending,
    pendingFileLabels,
    check,
    checkPending,
    remoteCheckerEnabled,
    baseline,
  });
  return {
    ...navigation,
    form,
    setForm,
    workingVersionId,
    writing,
    busy,
    anyBusy,
    setBusy,
    recovery,
    ...interactions,
    cover,
    coverUrl,
    crop: resolveEditorCrop(cover, form),
    archived,
    readOnly,
    readOnlyReason: resolveReadOnlyReason(lock),
    assets,
    parsingAssets,
    rowVersion,
    setRowVersion,
    submissions: withdrawn ? submissions.map((item) => (item.id === withdrawn.id ? withdrawn : item)) : submissions,
    submissionsLoading,
    submissionError,
    retrySubmissions,
    inventory,
    refreshCheck,
    check,
    liveWorldbookEntries,
    liveTokenEstimate,
    metadataDirty,
    previousEstimate,
    variablePreview,
    metadataIssue,
    pendingFileLabels,
    dirty,
    dirtyTabs,
    save,
    feedback,
    actions,
    readSavedCover,
    checkPending,
    metadataInvalid,
    checkingFiles,
    hasUnsavedDraftChanges: metadataDirty || hasPendingFiles,
    ...presentation,
  };
}
export type ProjectEditorState = ReturnType<typeof useProjectEditorState>;
