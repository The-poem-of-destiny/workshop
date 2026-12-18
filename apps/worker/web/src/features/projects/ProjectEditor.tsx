import { type ReactNode, useMemo, useRef, useState } from "react";
import type { AuthorCollection, AuthorProject, AuthorSubmission } from "../../api";
import { useBeforeUnload } from "../../hooks/useBeforeUnload";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { useSavedEntries } from "./authoring/CurrentVersionEntries";
import { runLocalCheck } from "./authoring/checker";
import { hasPendingDraftFiles } from "./authoring/draftFlush";
import type { EditorRefresh, Recovery } from "./authoring/draftWrite";
import { EditorTabContent } from "./authoring/EditorTabContent";
import {
  EDITOR_SHELL_GRID_CLASS,
  EditorSidebar,
  type EditorTabId,
  EditorTopBar,
  RecoveryFooter,
} from "./authoring/EditorWorkspaceChrome";
import {
  beforeLocateEditorField,
  collectDirtyTabs,
  collectPendingFileLabels,
  formatVersionBadge,
  hasAdvancedContent,
  isHiddenPublishedProject,
  resolveEditorCrop,
  resolveEditorStatus,
  resolvePublicStatusLabel,
  resolveTabBadge,
  useEditorIssueFocus,
} from "./authoring/editorState";
import type { VisibilityRecovery } from "./authoring/ProjectDangerZone";
import { ProjectSubmissionReview } from "./authoring/ProjectSubmissionReview";
import { ProjectStatusBanner } from "./authoring/StatusBanner";
import { replacementWarning } from "./authoring/status";
import type { useCoverWrites } from "./authoring/useCoverWrites";
import { useDraftAssetSelection } from "./authoring/useDraftAssetSelection";
import { useDraftCoverAndHistory } from "./authoring/useDraftCoverAndHistory";
import { useDraftCoverRecovery } from "./authoring/useDraftCoverRecovery";
import { useDraftMetadataActions } from "./authoring/useDraftMetadataActions";
import { useDraftSubmissionActions } from "./authoring/useDraftSubmissionActions";
import {
  applyUploadedCover,
  applyWorldbookEstimate,
  readSavedMetadata,
  useEditorProjectSync,
  useEditorWriteVersion,
  useInvalidateAssetsOnClose,
  useWorldbookTokenPreview,
} from "./authoring/useEditorSync";
import { usePendingCover } from "./authoring/usePendingImage";
import { useVariableDeclarationPreview } from "./authoring/useVariableDeclarationPreview";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import { findEditorMetadataIssue, type ProjectForm, projectForm } from "./projectMetadata";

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

export function ProjectEditor({
  canAuthor = true,
  communityInviteUrl,
  entry,
  initialTab = "profile",
  badges,
  collections = [],
  onBack,
  onPreview,
  onWithdrawAndEdit,
  onWithdrawOnly,
  visibilityRecovery,
  versionBusy = false,
  acknowledgedRowVersion = null,
  onNewVersion,
  onRefresh,
  uploadCoverFile,
  checkCover,
  onReloadMemberships,
  onError,
  onNotice,
  onDirtyChange,
}: ProjectEditorProps) {
  const [activeTab, setActiveTab] = useState<EditorTabId>(initialTab);
  const [form, setForm] = useState<ProjectForm>(() => projectForm(entry.project, entry));
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(projectForm(entry.project, entry)));
  const [workingVersionId, setWorkingVersionId] = useState(entry.workingVersionId);
  const [coverSource, setCoverSource] = useState<{ url: string | null; file?: File }>({ url: entry.project.coverUrl });
  const [writing, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const busy = writing || Boolean(recovery);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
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
  const archived = Boolean(entry.project.archivedAt);
  const readOnly = workingVersionFrozen || archived || isHiddenPublishedProject(entry.project) || !canAuthor;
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

  useBeforeUnload(dirty || membershipDirty || busy, onDirtyChange);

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

  const {
    tokenFocusRequest,
    requirementFocusRequest,
    clearTokenFocus,
    clearRequirementFocus,
    focusTabField,
    jumpToMetadataIssue,
  } = useEditorIssueFocus(setActiveTab, selectTab);

  const onCoverUploaded = (
    file: File,
    key: string,
    crop: { coverPositionX: number; coverPositionY: number; coverZoom: number },
  ) => applyUploadedCover({ file, key, crop, openedCoverUrl, setCoverSource, setForm, setSavedForm });

  const worldbookEstimateDirty =
    metadataDirty && JSON.stringify(form.authorTokenEstimate) !== JSON.stringify(savedEstimateForm);
  const handleWorldbookEstimate = (estimate: Exclude<AuthorProject["authorTokenEstimate"], undefined>) =>
    applyWorldbookEstimate(estimate, form.authorTokenEstimate, setForm, setSavedForm);
  const sharedDraftWrite = {
    entry,
    form,
    saved: savedFormObj,
    coverUrl: openedCoverUrl.current,
    metadataDirty,
    savedEstimateForm,
    previousEstimate,
    worldbookEstimateDirty,
    onWorldbookEstimate: handleWorldbookEstimate,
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
      beforeLocateEditorField(field, activeTab, metadataIssue, setActiveTab, jumpToMetadataIssue),
  });

  const {
    createFirstVersion,
    deleteSavedEntry,
    uploadWorldbook,
    uploadRegex,
    uploadStart,
    uploadCover,
    sendSubmission,
    confirmWithdrawSubmission,
    submit,
  } = useDraftSubmissionActions({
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
    apply: (fresh, fields) => {
      openedCoverUrl.current = fresh.project.coverUrl;
      setCoverSource({ url: fresh.project.coverUrl });
      clearCover();
      setForm((current) => ({ ...current, ...fields }));
      setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
      setRowVersion((current) => Math.max(current, fresh.rowVersion));
    },
    onNotice,
    onError,
  });

  const crop = resolveEditorCrop(cover, form);
  const anyBusy = busy || versionBusy;
  const metadataInvalid = Boolean(feedback.first);
  const status = resolveEditorStatus({
    anyBusy,
    recovering: Boolean(recovery),
    readOnly,
    archived,
    metadataError: feedback.first,
    metadataInvalid,
    dirtyCount: dirtyTabs.size,
  });
  const draftVersionLabel = formatVersionBadge(form.versionLabel, workingVersionId ? "编辑中" : "未建版本");
  const advancedFilled = hasAdvancedContent(form);
  const tabBadge = (id: EditorTabId) =>
    resolveTabBadge(id, inventory.loading, inventory.entries.length, advancedFilled);

  return (
    <div className="flex flex-col gap-0">
      <EditorTopBar
        title={form.title.trim() || entry.project.title}
        badges={badges}
        statusTone={status.tone}
        statusText={status.text}
        hasError={metadataInvalid}
        onLocateError={feedback.locate}
        draftVersionLabel={draftVersionLabel}
        activeTab={activeTab}
        dirtyTabs={dirtyTabs}
        canAuthor={canAuthor}
        readOnly={readOnly}
        workingVersionId={workingVersionId}
        anyBusy={anyBusy}
        saveDisabled={
          anyBusy ||
          Boolean(recovery) ||
          !workingVersionId ||
          readOnly ||
          metadataInvalid ||
          cover.checking ||
          assets.parsingAssets > 0
        }
        hasUnsavedDraftChanges={metadataDirty || Boolean(cover.pending) || pendingFileLabels.length > 0}
        canCreateNewVersion={!archived && !isHiddenPublishedProject(entry.project) && Boolean(onNewVersion)}
        canSubmitAction={!anyBusy && !recovery && parsingAssets === 0 && !cover.checking}
        canCreateFirstVersion={!anyBusy && Boolean(form.projectType) && !metadataInvalid}
        showPreview={Boolean(entry.project.visibility === "public" && entry.project.publishedVersionId)}
        onBack={onBack}
        onPreview={onPreview}
        onSave={() => void save()}
        onNewVersion={onNewVersion}
        onCreateFirstVersion={() => void createFirstVersion()}
        onSubmit={submit}
        onSelectTab={selectTab}
      />

      <div className={EDITOR_SHELL_GRID_CLASS}>
        <EditorSidebar
          activeTab={activeTab}
          dirtyTabs={dirtyTabs}
          tabBadge={tabBadge}
          publicStatusLabel={resolvePublicStatusLabel(entry.project)}
          isPublicLive={Boolean(entry.project.publishedVersionId && entry.project.visibility === "public")}
          draftVersionLabel={draftVersionLabel}
          onSelectTab={selectTab}
        />
        <div ref={feedback.root} className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          <ProjectStatusBanner
            entry={entry}
            busy={anyBusy}
            canAuthor={canAuthor}
            visibilityStale={visibilityRecovery.stale}
            onPublish={() => {
              setActiveTab("manage");
              setVisibilityOpen(true);
            }}
            onWithdrawAndEdit={onWithdrawAndEdit}
            onWithdrawOnly={onWithdrawOnly}
          />

          <EditorTabContent
            activeTab={activeTab}
            form={form}
            feedback={feedback}
            setForm={setForm}
            anyBusy={anyBusy}
            readOnly={readOnly}
            archived={archived}
            canAuthor={canAuthor}
            entry={entry}
            collections={collections}
            rowVersion={rowVersion}
            workingVersionId={workingVersionId}
            inventory={inventory}
            dirty={dirty}
            assets={assets}
            check={check}
            variablePreview={variablePreview}
            onRetryVariables={inventory.refresh}
            previousEstimate={previousEstimate}
            liveTokenEstimate={liveTokenEstimate}
            liveWorldbookEntries={liveWorldbookEntries}
            tokenFocusRequest={tokenFocusRequest}
            requirementFocusRequest={requirementFocusRequest}
            onTokenFocusHandled={clearTokenFocus}
            onRequirementFocusHandled={clearRequirementFocus}
            cover={cover}
            coverUrl={coverUrl}
            crop={crop}
            checkCover={checkCover}
            readSavedCover={readSavedCover}
            visibilityRecovery={visibilityRecovery}
            visibilityOpen={visibilityOpen}
            setVisibilityOpen={setVisibilityOpen}
            submissions={
              withdrawn ? submissions.map((item) => (item.id === withdrawn.id ? withdrawn : item)) : submissions
            }
            submissionError={submissionError}
            setBusy={setBusy}
            setRowVersion={setRowVersion}
            setGalleryPending={setGalleryPending}
            setMembershipDirty={setMembershipDirty}
            setPendingWithdraw={setPendingWithdraw}
            onUploadWorldbook={() => void uploadWorldbook()}
            onUploadRegex={() => void uploadRegex()}
            onUploadStart={() => void uploadStart()}
            onUploadCover={() => void uploadCover()}
            onDelete={deleteSavedEntry}
            onRefresh={onRefresh}
            onReloadMemberships={onReloadMemberships}
            onNotice={onNotice}
            onError={onError}
            onOpenVariables={() => focusTabField("advanced", "editor-sec-variables")}
            onSelectTab={selectTab}
          />
        </div>
      </div>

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
          checking={parsingAssets > 0 || cover.checking}
          pendingCover={Boolean(cover.pending)}
          pendingGallery={galleryPending}
          pendingFileLabels={pendingFileLabels}
          fileError={Boolean(assets.worldbookError || assets.regexError || assets.startError)}
          frozen={readOnly}
          hasWorkingVersion={Boolean(workingVersionId)}
          replacementWarning={confirm ? replacementWarning(entry, form.versionLabel) : null}
          confirm={confirm}
          onJumpToMetadataIssue={jumpToMetadataIssue}
          onJumpToFiles={() => selectTab("release")}
          onJumpToVisuals={() => selectTab("visuals")}
          onConfirm={() => void sendSubmission()}
          onCancel={() => setConfirm(null)}
        />
      ) : null}

      <WithdrawalDialog
        open={pendingWithdraw !== null}
        title="撤回审核提交"
        description="确定撤回本次提交吗？撤回后该版本不会发布，线上已发布版本保持不变。"
        confirmLabel="确认撤回"
        busy={busy}
        onReload={visibilityRecovery.reload}
        onConfirm={confirmWithdrawSubmission}
        onCancel={() => setPendingWithdraw(null)}
      />
    </div>
  );
}
