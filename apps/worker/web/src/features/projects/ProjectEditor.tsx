import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import type { WorldbookEntryTokenSummary, WorldbookTokenEstimate } from "@workshop/domain";
import { type Dispatch, type ReactNode, type SetStateAction, useMemo, useRef, useState } from "react";
import type { AuthorCollection, AuthorProject, AuthorSubmission } from "../../api";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { useSavedEntries } from "./authoring/CurrentVersionEntries";
import { type LocalCheck, runLocalCheck } from "./authoring/checker";
import { hasPendingDraftFiles } from "./authoring/draftFlush";
import type { EditorRefresh, Recovery } from "./authoring/draftWrite";
import {
  EDITOR_PRIMARY_BTN_CLASS,
  EditorSidebar,
  type EditorTabId,
  EditorTopBar,
  useSyncStickyTopBarHeight,
} from "./authoring/EditorWorkspaceChrome";
import {
  beforeLocateEditorField,
  collectDirtyTabs,
  collectPendingFileLabels,
  formatVersionBadge,
  hasAdvancedContent,
  isHiddenPublishedProject,
  resolveEditorCrop,
  resolveEditorLockContext,
  resolveEditorStatus,
  resolveEditorSubtitle,
  resolvePublicStatusLabel,
  resolveReadOnlyReason,
  resolveTabBadge,
  useEditorIssueFocus,
  useUnsavedProtection,
} from "./authoring/editorState";
import { ProjectAdvancedTab } from "./authoring/ProjectAdvancedTab";
import type { VisibilityRecovery } from "./authoring/ProjectDangerZone";
import { ProjectManageTab } from "./authoring/ProjectManageTab";
import { ProjectProfileTab } from "./authoring/ProjectProfileTab";
import { ProjectReleaseTab } from "./authoring/ProjectReleaseTab";
import { ProjectSubmissionReview } from "./authoring/ProjectSubmissionReview";
import { ProjectVisualsSection } from "./authoring/ProjectVisualsSection";
import { ProjectStatusBanner } from "./authoring/StatusBanner";
import { replacementWarning } from "./authoring/status";
import type { useCoverWrites } from "./authoring/useCoverWrites";
import { useDraftAssetSelection } from "./authoring/useDraftAssetSelection";
import { useDraftCoverAndHistory } from "./authoring/useDraftCoverAndHistory";
import { useDraftCoverRecovery } from "./authoring/useDraftCoverRecovery";
import { useDraftMetadataActions } from "./authoring/useDraftMetadataActions";
import { useDraftSubmissionActions } from "./authoring/useDraftSubmissionActions";
import {
  applyRecoveredCover,
  applyUploadedCover,
  applyWorldbookEstimate,
  readSavedMetadata,
  useEditorProjectSync,
  useEditorWriteVersion,
  useInvalidateAssetsOnClose,
  useWorldbookTokenPreview,
} from "./authoring/useEditorSync";
import type { MetadataFeedback } from "./authoring/useMetadataFeedback";
import { usePendingCover } from "./authoring/usePendingImage";
import { useVariableDeclarationPreview } from "./authoring/useVariableDeclarationPreview";
import type { VariableDeclarationPreview } from "./authoring/variableDeclarationPreview";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import {
  findEditorMetadataIssue,
  type ProjectForm,
  projectForm,
  type RequirementIssue,
  type TokenEstimateIssue,
} from "./projectMetadata";
import "../../styles/workspaces.css";

interface ProjectEditorProps {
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

function useProjectEditorState(props: ProjectEditorProps) {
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
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "warn" | "block" | "missing" | "pass" }>(null);
  const [pendingWithdraw, setPendingWithdraw] = useState<AuthorSubmission | null>(null);
  const [membershipDirty, setMembershipDirty] = useState(false);
  const [galleryPending, setGalleryPending] = useState(false);
  const [submittedVersionId, setSubmittedVersionId] = useState<string | null>(null);
  const cover = usePendingCover();
  const clearCover = cover.clear;
  const localDeletion = useRef<string | null>(null);
  const workingVersionFrozen = Boolean(
    (workingVersionId && entry.project.publishedVersionId === workingVersionId) ||
      (entry.latestSubmission && entry.latestSubmission.versionId === workingVersionId) ||
      (workingVersionId && submittedVersionId === workingVersionId),
  );
  const lock = resolveEditorLockContext(entry, workingVersionId, workingVersionFrozen, canAuthor);
  const archived = lock.archived;
  const readOnly = workingVersionFrozen || archived || lock.hiddenPublished || !canAuthor;
  const readOnlyReason = resolveReadOnlyReason(lock);
  const assets = useDraftAssetSelection(readOnly || busy, onNotice, entry.project.id);
  const { reset: resetAssets, worldbook, regexAssets, startAsset, parsingAssets, assetGeneration } = assets;
  const hasPendingFiles = hasPendingDraftFiles({ cover, assets });
  const { rowVersion, setRowVersion, openedCoverUrl, openedTokenEstimate } = useEditorWriteVersion(
    entry,
    workingVersionId,
    savedForm,
    hasPendingFiles,
    Boolean(recovery),
    acknowledgedRowVersion,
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
  const dirty =
    metadataDirty ||
    parsingAssets > 0 ||
    cover.checking ||
    Boolean(cover.pending) ||
    galleryPending ||
    pendingFileLabels.length > 0;
  const dirtyTabs = useMemo(
    () =>
      collectDirtyTabs({
        form,
        saved: savedFormObj,
        coverPending: Boolean(cover.pending),
        galleryPending,
        filesPending: pendingFileLabels.length > 0,
        membershipDirty,
      }),
    [form, savedFormObj, cover.pending, galleryPending, pendingFileLabels.length, membershipDirty],
  );

  useUnsavedProtection(dirty || membershipDirty || busy, onDirtyChange);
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
    workingVersionFrozen,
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
    galleryPending,
    onEntryDeleted: (versionId) => {
      localDeletion.current = versionId;
    },
    check,
    setHistoryNonce,
    setSubmittedVersionId,
    setConfirm,
    pendingWithdraw,
    setPendingWithdraw,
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
    visibilityOpen,
    setVisibilityOpen,
    dangerOpen,
    setDangerOpen,
    confirm,
    setConfirm,
    pendingWithdraw,
    setPendingWithdraw,
    setMembershipDirty,
    galleryPending,
    setGalleryPending,
    cover,
    coverUrl,
    crop: resolveEditorCrop(cover, form),
    lock,
    archived,
    readOnly,
    readOnlyReason,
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
      assets.parsingAssets > 0,
  };
}

export function ProjectEditor(props: ProjectEditorProps) {
  const {
    canAuthor = true,
    communityInviteUrl,
    entry,
    badges,
    collections = [],
    onBack,
    onPreview,
    onWithdrawAndEdit,
    onWithdrawOnly,
    visibilityRecovery,
    onNewVersion,
    onRefresh,
    checkCover,
    onReloadMemberships,
    onError,
    onNotice,
  } = props;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const topBarRef = useSyncStickyTopBarHeight(wrapperRef);
  const state = useProjectEditorState(props);
  const openArchiveManage = () => {
    state.setDangerOpen(true);
    state.issueFocus.focusTabField("manage", "editor-sec-danger");
  };

  return (
    <div ref={wrapperRef} className="flex flex-col gap-0">
      <EditorTopBar
        headerRef={topBarRef}
        title={state.form.title.trim() || entry.project.title}
        badges={badges}
        statusTone={state.status.tone}
        statusText={state.status.text}
        hasError={state.metadataInvalid}
        onLocateError={state.feedback.locate}
        subtitle={state.subtitle}
        activeTab={state.activeTab}
        dirtyTabs={state.dirtyTabs.all}
        tabBadge={state.tabBadge}
        canAuthor={canAuthor}
        readOnly={state.readOnly}
        workingVersionId={state.workingVersionId}
        anyBusy={state.anyBusy}
        saveDisabled={state.saveDisabled}
        hasUnsavedDraftChanges={
          state.metadataDirty || Boolean(state.cover.pending) || state.pendingFileLabels.length > 0
        }
        canCreateNewVersion={!state.archived && !isHiddenPublishedProject(entry.project) && Boolean(onNewVersion)}
        canSubmitAction={!state.anyBusy && !state.recovery && state.parsingAssets === 0 && !state.cover.checking}
        canCreateFirstVersion={!state.anyBusy && Boolean(state.form.projectType) && !state.metadataInvalid}
        missingProjectType={!state.form.projectType}
        showPreview={Boolean(entry.project.visibility === "public" && entry.project.publishedVersionId)}
        onBack={onBack}
        onPreview={onPreview}
        onSave={() => void state.save()}
        onNewVersion={onNewVersion}
        onCreateFirstVersion={() => void state.actions.createFirstVersion()}
        onSubmit={state.actions.submit}
        onSelectTab={state.selectTab}
      />

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]">
        <EditorSidebar
          activeTab={state.activeTab}
          dirtyTabs={state.dirtyTabs.all}
          tabBadge={state.tabBadge}
          publicStatusLabel={resolvePublicStatusLabel(entry.project)}
          isPublicLive={Boolean(entry.project.publishedVersionId && entry.project.visibility === "public")}
          draftVersionLabel={state.draftVersionLabel}
          onSelectTab={state.selectTab}
        />
        <div ref={state.feedback.root} className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          <ProjectStatusBanner
            entry={entry}
            busy={state.anyBusy}
            canAuthor={canAuthor}
            visibilityStale={visibilityRecovery.stale}
            onPublish={() => {
              state.setActiveTab("manage");
              state.setVisibilityOpen(true);
            }}
            onOpenArchiveManage={openArchiveManage}
            onWithdrawAndEdit={onWithdrawAndEdit}
            onWithdrawOnly={onWithdrawOnly}
          />
          <EditorTabContent
            activeTab={state.activeTab}
            form={state.form}
            feedback={state.feedback}
            setForm={state.setForm}
            anyBusy={state.anyBusy}
            readOnly={state.readOnly}
            readOnlyReason={state.readOnlyReason}
            archived={state.archived}
            canAuthor={canAuthor}
            entry={entry}
            collections={collections}
            rowVersion={state.rowVersion}
            workingVersionId={state.workingVersionId}
            inventory={state.inventory}
            dirty={state.dirty}
            assets={state.assets}
            check={state.check}
            variablePreview={state.variablePreview}
            onRetryVariables={state.inventory.refresh}
            previousEstimate={state.previousEstimate}
            liveTokenEstimate={state.liveTokenEstimate}
            liveWorldbookEntries={state.liveWorldbookEntries}
            tokenFocusRequest={state.issueFocus.tokenFocusRequest}
            requirementFocusRequest={state.issueFocus.requirementFocusRequest}
            onTokenFocusHandled={state.issueFocus.clearTokenFocus}
            onRequirementFocusHandled={state.issueFocus.clearRequirementFocus}
            cover={state.cover}
            coverUrl={state.coverUrl}
            crop={state.crop}
            checkCover={checkCover}
            readSavedCover={state.readSavedCover}
            visibilityRecovery={visibilityRecovery}
            visibilityOpen={state.visibilityOpen}
            setVisibilityOpen={state.setVisibilityOpen}
            dangerOpen={state.dangerOpen}
            setDangerOpen={state.setDangerOpen}
            submissions={state.submissions}
            submissionError={state.submissionError}
            setBusy={state.setBusy}
            setRowVersion={state.setRowVersion}
            setGalleryPending={state.setGalleryPending}
            setMembershipDirty={state.setMembershipDirty}
            setPendingWithdraw={state.setPendingWithdraw}
            actions={state.actions}
            onRefresh={onRefresh}
            onReloadMemberships={onReloadMemberships}
            onNotice={onNotice}
            onError={onError}
            onOpenVariables={() => state.issueFocus.focusTabField("advanced", "editor-sec-variables")}
            onSelectTab={state.selectTab}
          />
        </div>
      </div>

      <EditorOverlays
        recovery={state.recovery}
        writing={state.writing}
        canAuthor={canAuthor}
        readOnly={state.readOnly}
        check={state.check}
        anyBusy={state.anyBusy}
        busy={state.busy}
        metadataDirty={state.metadataDirty}
        metadataInvalid={state.metadataInvalid}
        metadataIssue={state.metadataIssue}
        feedback={state.feedback}
        form={state.form}
        inventory={state.inventory}
        checking={state.parsingAssets > 0 || state.cover.checking}
        pendingCover={Boolean(state.cover.pending)}
        pendingGallery={state.galleryPending}
        pendingFileLabels={state.pendingFileLabels}
        fileError={Boolean(state.assets.worldbookError || state.assets.regexError || state.assets.startError)}
        hasWorkingVersion={Boolean(state.workingVersionId)}
        replacementWarning={state.confirm ? replacementWarning(entry, state.form.versionLabel) : null}
        confirm={state.confirm}
        pendingWithdraw={state.pendingWithdraw}
        visibilityReload={visibilityRecovery.reload}
        onJumpToMetadataIssue={state.issueFocus.jumpToMetadataIssue}
        onSelectTab={state.selectTab}
        onConfirmSubmit={() => void state.actions.sendSubmission()}
        onCancelConfirm={() => state.setConfirm(null)}
        onConfirmWithdraw={state.actions.confirmWithdrawSubmission}
        onCancelWithdraw={() => state.setPendingWithdraw(null)}
      />
    </div>
  );
}

function EditorOverlays({
  recovery,
  writing,
  canAuthor,
  readOnly,
  check,
  anyBusy,
  busy,
  metadataDirty,
  metadataInvalid,
  metadataIssue,
  feedback,
  form,
  inventory,
  checking,
  pendingCover,
  pendingGallery,
  pendingFileLabels,
  fileError,
  hasWorkingVersion,
  replacementWarning: replaceNotice,
  confirm,
  pendingWithdraw,
  visibilityReload,
  onJumpToMetadataIssue,
  onSelectTab,
  onConfirmSubmit,
  onCancelConfirm,
  onConfirmWithdraw,
  onCancelWithdraw,
}: {
  recovery: Recovery | null;
  writing: boolean;
  canAuthor: boolean;
  readOnly: boolean;
  check: LocalCheck | null;
  anyBusy: boolean;
  busy: boolean;
  metadataDirty: boolean;
  metadataInvalid: boolean;
  metadataIssue: ReturnType<typeof findEditorMetadataIssue>;
  feedback: MetadataFeedback;
  form: ProjectForm;
  inventory: ReturnType<typeof useSavedEntries>;
  checking: boolean;
  pendingCover: boolean;
  pendingGallery: boolean;
  pendingFileLabels: string[];
  fileError: boolean;
  hasWorkingVersion: boolean;
  replacementWarning: string | null;
  confirm: null | { kind: "warn" | "block" | "missing" | "pass" };
  pendingWithdraw: AuthorSubmission | null;
  visibilityReload: () => Promise<boolean>;
  onJumpToMetadataIssue: (issue: ReturnType<typeof findEditorMetadataIssue>) => void;
  onSelectTab: (id: EditorTabId) => void;
  onConfirmSubmit: () => void;
  onCancelConfirm: () => void;
  onConfirmWithdraw: () => Promise<void>;
  onCancelWithdraw: () => void;
}) {
  return (
    <>
      {recovery ? (
        <RecoveryFooter recovery={recovery} writing={writing} retryAllowed={canAuthor && !readOnly} />
      ) : canAuthor ? (
        <ProjectSubmissionReview
          check={check}
          busy={anyBusy}
          metadataDirty={metadataDirty}
          metadataInvalid={metadataInvalid}
          metadataIssue={metadataIssue}
          metadataError={feedback.first}
          onLocate={feedback.locate}
          projectTypeMissing={!form.projectType}
          inventory={inventory}
          projectTitle={form.title}
          versionLabel={form.versionLabel}
          checking={checking}
          pendingCover={pendingCover}
          pendingGallery={pendingGallery}
          pendingFileLabels={pendingFileLabels}
          fileError={fileError}
          frozen={readOnly}
          hasWorkingVersion={hasWorkingVersion}
          replacementWarning={replaceNotice}
          confirm={confirm}
          onJumpToMetadataIssue={onJumpToMetadataIssue}
          onJumpToFiles={() => onSelectTab("release")}
          onJumpToVisuals={() => onSelectTab("visuals")}
          onConfirm={onConfirmSubmit}
          onCancel={onCancelConfirm}
        />
      ) : null}

      <WithdrawalDialog
        open={pendingWithdraw !== null}
        title="撤回审核提交"
        description="确定撤回本次提交吗？撤回后该版本不会发布，线上已发布版本保持不变。"
        confirmLabel="确认撤回"
        busy={busy}
        onReload={visibilityReload}
        onConfirm={onConfirmWithdraw}
        onCancel={onCancelWithdraw}
      />
    </>
  );
}

function EditorTabContent({
  activeTab,
  form,
  feedback,
  setForm,
  anyBusy,
  readOnly,
  readOnlyReason,
  archived,
  canAuthor,
  entry,
  collections,
  rowVersion,
  workingVersionId,
  inventory,
  dirty,
  assets,
  check,
  variablePreview,
  onRetryVariables,
  previousEstimate,
  liveTokenEstimate,
  liveWorldbookEntries,
  tokenFocusRequest,
  requirementFocusRequest,
  onTokenFocusHandled,
  onRequirementFocusHandled,
  cover,
  coverUrl,
  crop,
  checkCover,
  readSavedCover,
  visibilityRecovery,
  visibilityOpen,
  setVisibilityOpen,
  dangerOpen,
  setDangerOpen,
  submissions,
  submissionError,
  setBusy,
  setRowVersion,
  setGalleryPending,
  setMembershipDirty,
  setPendingWithdraw,
  actions,
  onRefresh,
  onReloadMemberships,
  onNotice,
  onError,
  onOpenVariables,
  onSelectTab,
}: {
  activeTab: EditorTabId;
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  anyBusy: boolean;
  readOnly: boolean;
  readOnlyReason: string | null;
  archived: boolean;
  canAuthor: boolean;
  entry: AuthorProject;
  collections: AuthorCollection[];
  rowVersion: number;
  workingVersionId: string | null;
  inventory: ReturnType<typeof useSavedEntries>;
  dirty: boolean;
  assets: ReturnType<typeof useDraftAssetSelection>;
  check: LocalCheck | null;
  variablePreview: VariableDeclarationPreview | null;
  onRetryVariables: () => void;
  previousEstimate: AuthorTokenEstimateContract | null;
  liveTokenEstimate: WorldbookTokenEstimate | null;
  liveWorldbookEntries: readonly WorldbookEntryTokenSummary[];
  tokenFocusRequest: { nonce: number; issue: TokenEstimateIssue } | null;
  requirementFocusRequest: { nonce: number; issue: RequirementIssue } | null;
  onTokenFocusHandled: (nonce: number) => void;
  onRequirementFocusHandled: (nonce: number) => void;
  cover: ReturnType<typeof usePendingCover>;
  coverUrl: string | null;
  crop: { coverPositionX: number; coverPositionY: number; coverZoom: number };
  checkCover: boolean;
  readSavedCover: () => Promise<void>;
  visibilityRecovery: VisibilityRecovery;
  visibilityOpen: boolean;
  setVisibilityOpen: (open: boolean) => void;
  dangerOpen: boolean;
  setDangerOpen: (open: boolean) => void;
  submissions: AuthorSubmission[];
  submissionError: string | null;
  setBusy: (busy: boolean) => void;
  setRowVersion: (version: number) => void;
  setGalleryPending: (pending: boolean) => void;
  setMembershipDirty: (dirty: boolean) => void;
  setPendingWithdraw: (submission: AuthorSubmission | null) => void;
  actions: ReturnType<typeof useDraftSubmissionActions>;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onOpenVariables: () => void;
  onSelectTab: (id: EditorTabId) => void;
}) {
  return (
    <>
      <div
        id="editor-panel-profile"
        role="tabpanel"
        aria-label="作品资料"
        aria-labelledby="editor-tab-profile"
        hidden={activeTab !== "profile"}
      >
        <ProjectProfileTab form={form} feedback={feedback} setForm={setForm} disabled={anyBusy || readOnly} />
      </div>

      <div
        id="editor-panel-release"
        role="tabpanel"
        aria-label="版本更新与文件"
        aria-labelledby="editor-tab-release"
        hidden={activeTab !== "release"}
      >
        <ProjectReleaseTab
          form={form}
          feedback={feedback}
          setForm={setForm}
          disabled={anyBusy || readOnly}
          inventory={workingVersionId ? inventory : null}
          metadataUnsaved={form.title !== entry.project.title || form.projectType !== entry.project.projectType}
          filesBusy={anyBusy || assets.parsingAssets > 0}
          frozen={readOnly}
          readOnlyReason={readOnlyReason}
          dirty={dirty}
          worldbook={assets.worldbook}
          regexAssets={assets.regexAssets}
          startAsset={assets.startAsset}
          worldbookError={assets.worldbookError}
          regexError={assets.regexError}
          startError={assets.startError}
          worldbookUploaded={assets.worldbookUploaded}
          regexUploaded={assets.regexUploaded}
          startUploaded={assets.startUploaded}
          check={check}
          onPickWorldbook={assets.pickWorldbook}
          onPickRegex={assets.pickRegex}
          onPickStart={assets.pickStart}
          onRemoveWorldbook={assets.removeWorldbook}
          onRemoveRegex={assets.removeRegex}
          onClearAllRegex={assets.clearAllRegex}
          onRemoveStart={assets.removeStart}
          onUploadWorldbook={() => void actions.uploadWorldbook()}
          onUploadRegex={() => void actions.uploadRegex()}
          onUploadStart={() => void actions.uploadStart()}
          onDelete={actions.deleteSavedEntry}
          onOpenVariables={onOpenVariables}
          onNotice={onNotice}
          onError={onError}
        />
      </div>

      <div
        id="editor-panel-visuals"
        role="tabpanel"
        aria-label="封面与展示图"
        aria-labelledby="editor-tab-visuals"
        hidden={activeTab !== "visuals"}
      >
        <ProjectVisualsSection
          onReadSavedCover={checkCover ? readSavedCover : undefined}
          canAuthor={canAuthor}
          projectId={entry.project.id}
          rowVersion={rowVersion}
          busy={anyBusy}
          frozen={readOnly}
          archived={archived}
          readOnlyReason={readOnlyReason}
          coverUrl={coverUrl}
          cover={cover}
          coverError={feedback.coverError}
          posX={crop.coverPositionX}
          posY={crop.coverPositionY}
          zoom={crop.coverZoom}
          onCropChange={({ posX, posY, zoom }) => {
            if (cover.pending) {
              cover.setCrop({ coverPositionX: posX, coverPositionY: posY, coverZoom: zoom });
              return;
            }
            setForm((prev) => ({
              ...prev,
              coverPositionX: String(posX),
              coverPositionY: String(posY),
              coverZoom: String(zoom),
            }));
          }}
          onUploadCover={() => void actions.uploadCover()}
          setBusy={setBusy}
          onRowVersionChange={setRowVersion}
          onRefresh={onRefresh}
          onNotice={onNotice}
          onError={onError}
          onPendingChange={setGalleryPending}
        />
      </div>

      <div
        id="editor-panel-advanced"
        role="tabpanel"
        aria-label="进阶声明"
        aria-labelledby="editor-tab-advanced"
        hidden={activeTab !== "advanced"}
      >
        <ProjectAdvancedTab
          form={form}
          feedback={feedback}
          setForm={setForm}
          disabled={anyBusy || readOnly}
          variablePreview={variablePreview}
          onRetryVariables={onRetryVariables}
          previousEstimate={previousEstimate}
          systemTokenEstimate={liveTokenEstimate}
          worldbookEntries={liveWorldbookEntries}
          worldbookPending={Boolean(assets.worldbook && !assets.worldbookUploaded)}
          tokenFocusRequest={tokenFocusRequest}
          requirementFocusRequest={requirementFocusRequest}
          onTokenFocusHandled={onTokenFocusHandled}
          onRequirementFocusHandled={onRequirementFocusHandled}
          onOpenFiles={() => onSelectTab("release")}
        />
      </div>

      <div
        id="editor-panel-manage"
        role="tabpanel"
        aria-label="合集、记录与管理"
        aria-labelledby="editor-tab-manage"
        hidden={activeTab !== "manage"}
      >
        <ProjectManageTab
          onMembershipDirtyChange={setMembershipDirty}
          canAuthor={canAuthor}
          entry={entry}
          collections={collections}
          rowVersion={rowVersion}
          busy={anyBusy}
          visibilityRecovery={visibilityRecovery}
          visibilityOpen={visibilityOpen}
          setVisibilityOpen={setVisibilityOpen}
          dangerOpen={dangerOpen}
          onDangerOpenChange={setDangerOpen}
          submissions={submissions}
          submissionError={submissionError}
          setBusy={setBusy}
          onRowVersionChange={setRowVersion}
          onRefresh={onRefresh}
          onReloadMemberships={onReloadMemberships}
          onNotice={onNotice}
          onError={onError}
          onWithdraw={(submission) => setPendingWithdraw(submission)}
        />
      </div>
    </>
  );
}

function RecoveryFooter({
  recovery,
  writing,
  retryAllowed,
}: {
  recovery: Recovery;
  writing: boolean;
  retryAllowed: boolean;
}) {
  return (
    <footer className="sticky bottom-0 z-30 -mx-[var(--workshop-main-px)] border-t border-[var(--warning)]/40 bg-[#14171e]/96 shadow-[0_-8px_24px_rgba(0,0,0,0.35)] backdrop-blur-[10px]">
      <div className="mx-auto flex w-full max-w-[calc(1220px_+_2_*_var(--workshop-main-px))] flex-wrap items-center justify-between gap-3 px-[var(--workshop-main-px)] py-3">
        <div role="status" className="flex min-w-0 items-center gap-2.5 text-[13px] text-[var(--warning)]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--warning)]" aria-hidden="true" />
          <span>{writing ? "正在处理…" : recovery.message}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={EDITOR_PRIMARY_BTN_CLASS}
            type="button"
            onClick={() => void recovery.verify()}
            disabled={writing}
          >
            {recovery.submit ? "核对送审结果" : "核对上传结果"}
          </button>
          {recovery.retry && retryAllowed ? (
            <button
              type="button"
              onClick={() => void recovery.retry?.()}
              disabled={writing}
              className="inline-flex h-9 items-center rounded-[7px] border border-white/[0.16] bg-[var(--surface-raised)] px-3.5 text-[13px] font-medium text-[var(--text)] transition-colors hover:border-white/[0.26] hover:bg-[#2a303f] disabled:opacity-50"
            >
              {recovery.submit ? "重试送审" : "重试上传"}
            </button>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
