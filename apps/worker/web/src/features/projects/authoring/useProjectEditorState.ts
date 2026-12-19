import { type ReactNode, useMemo, useRef, useState } from "react";
import type { AuthorCollection, AuthorProject, AuthorSubmission } from "../../../api";
import { useBeforeUnload } from "../../../hooks/useBeforeUnload";
import { findEditorMetadataIssue, type ProjectForm, projectForm } from "../projectMetadata";
import { useSavedEntries } from "./CurrentVersionEntries";
import { runLocalCheck } from "./checker";
import { hasPendingDraftFiles } from "./draftFlush";
import type { EditorRefresh, Recovery } from "./draftWrite";
import type { EditorTabId } from "./EditorWorkspaceChrome";
import {
  beforeLocateEditorField,
  collectPendingFileLabels,
  formatVersionBadge,
  hasAdvancedContent,
  resolveEditorCrop,
  resolveEditorDirtyState,
  resolveEditorLockContext,
  resolveEditorStatus,
  resolveEditorSubtitle,
  resolveReadOnlyReason,
  resolveTabBadge,
  useEditorIssueFocus,
} from "./editorState";
import type { VisibilityRecovery } from "./ProjectDangerZone";
import type { useCoverWrites } from "./useCoverWrites";
import { useDraftAssetSelection } from "./useDraftAssetSelection";
import { useDraftCoverAndHistory } from "./useDraftCoverAndHistory";
import { useDraftCoverRecovery } from "./useDraftCoverRecovery";
import { useDraftMetadataActions } from "./useDraftMetadataActions";
import { useDraftSubmissionActions } from "./useDraftSubmissionActions";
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
import { useVariableDeclarationPreview } from "./useVariableDeclarationPreview";

export interface ProjectEditorProps {
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  entry: AuthorProject;
  initialTab?: EditorTabId;
  badges?: ReactNode;
  collections?: AuthorCollection[];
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
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Transient authoring presentations do not own the editable draft or write receipts. */
function useEditorInteractions() {
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "warn" | "block" | "missing" | "pass" }>(null);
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
    pendingWithdraw,
    setPendingWithdraw,
    membershipDirty,
    setMembershipDirty,
    galleryPending,
    setGalleryPending,
  };
}

export function useProjectEditorState(props: ProjectEditorProps) {
  const {
    canAuthor = true,
    entry,
    initialTab = "profile",
    versionBusy = false,
    acknowledgedRowVersion = null,
    onRefresh,
    uploadCoverFile,
    onError,
    onNotice,
    onDirtyChange,
  } = props;
  const [activeTab, setActiveTab] = useState<EditorTabId>(initialTab);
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
  const assets = useDraftAssetSelection(readOnly || busy, onNotice, entry.project.id);
  const { reset: resetAssets, worldbook, regexAssets, startAsset, parsingAssets, assetGeneration } = assets;
  const hasPendingFiles = hasPendingDraftFiles({ cover, assets });
  const { openedCoverUrl, openedTokenEstimate } = useEditorWriteVersion(
    entry,
    workingVersionId,
    savedForm,
    hasPendingFiles,
    Boolean(recovery),
    acknowledgedRowVersion,
    setRowVersion,
  );
  const { coverUrl, submissions, submissionError, setHistoryNonce } = useDraftCoverAndHistory(
    entry.project.id,
    coverSource,
  );
  const withdrawn = entry.latestSubmission?.withdrawnAt ? entry.latestSubmission : null;
  const inventory = useSavedEntries(entry.project.id, workingVersionId, rowVersion, !readOnly);
  const check = useMemo(
    () => runLocalCheck(worldbook, regexAssets, startAsset, form.variableUsage),
    [worldbook, regexAssets, startAsset, form.variableUsage],
  );
  const { liveWorldbookEntries, liveTokenEstimate } = useWorldbookTokenPreview(
    worldbook?.text,
    inventory.rawAssets.worldbook,
    entry.tokenEstimate,
  );
  const metadataDirty = JSON.stringify(form) !== savedForm;
  const { savedFormObj, savedEstimateForm, previousEstimate } = useMemo(
    () => readSavedMetadata(savedForm),
    [savedForm],
  );
  const variablePreview = useVariableDeclarationPreview(
    entry,
    { workingVersionId, rowVersion, readOnly },
    assets,
    inventory,
    form.variableUsage,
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
  useInvalidateAssetsOnClose(assetGeneration);

  function selectTab(id: EditorTabId): void {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const issueFocus = useEditorIssueFocus(setActiveTab, selectTab);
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
  const anyBusy = busy || versionBusy;
  const metadataInvalid = Boolean(feedback.first);
  const draftVersionLabel = formatVersionBadge(form.versionLabel, workingVersionId ? "编辑中" : "未建版本");
  return {
    activeTab,
    setActiveTab,
    selectTab,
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
    submissionError,
    inventory,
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
    issueFocus,
    save,
    feedback,
    actions,
    readSavedCover,
    metadataInvalid,
    draftVersionLabel,
    ...editorChrome({
      anyBusy,
      recovery,
      readOnly,
      lock,
      feedback,
      metadataInvalid,
      dirtyTabs,
      activeTab,
      draftVersionLabel,
      inventory,
      form,
      workingVersionId,
      cover,
      parsingAssets,
    }),
  };
}

export type ProjectEditorState = ReturnType<typeof useProjectEditorState>;

function editorChrome({
  anyBusy,
  recovery,
  readOnly,
  lock,
  feedback,
  metadataInvalid,
  dirtyTabs,
  activeTab,
  draftVersionLabel,
  inventory,
  form,
  workingVersionId,
  cover,
  parsingAssets,
}: {
  anyBusy: boolean;
  recovery: Recovery | null;
  readOnly: boolean;
  lock: ReturnType<typeof resolveEditorLockContext>;
  feedback: ReturnType<typeof useDraftMetadataActions>["feedback"];
  metadataInvalid: boolean;
  dirtyTabs: ReturnType<typeof resolveEditorDirtyState>["dirtyTabs"];
  activeTab: EditorTabId;
  draftVersionLabel: string;
  inventory: ReturnType<typeof useSavedEntries>;
  form: ProjectForm;
  workingVersionId: string | null;
  cover: ReturnType<typeof usePendingCover>;
  parsingAssets: number;
}) {
  return {
    status: resolveEditorStatus({
      anyBusy,
      recovering: Boolean(recovery),
      readOnly,
      lock,
      metadataError: feedback.first,
      metadataInvalid,
      draftDirtyCount: dirtyTabs.draft.size,
      livePending: dirtyTabs.livePending,
    }),
    subtitle: resolveEditorSubtitle({ activeTab, lock, draftVersionLabel }),
    tabBadge: (id: EditorTabId) =>
      resolveTabBadge(id, inventory.loading, inventory.entries.length, hasAdvancedContent(form)),
    saveDisabled:
      anyBusy ||
      Boolean(recovery) ||
      !workingVersionId ||
      readOnly ||
      metadataInvalid ||
      cover.checking ||
      parsingAssets > 0,
  };
}
