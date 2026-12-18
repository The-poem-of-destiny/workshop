import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import {
  estimateWorldbookTokens,
  extractWorldbookEntryTokenSummaries,
  type WorldbookEntryTokenSummary,
  type WorldbookTokenEstimate,
} from "@workshop/domain";
import {
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { ProjectAdvancedTab } from "./authoring/ProjectAdvancedTab";
import type { VisibilityRecovery } from "./authoring/ProjectDangerZone";
import { ProjectManageTab } from "./authoring/ProjectManageTab";
import { ProjectProfileTab } from "./authoring/ProjectProfileTab";
import { ProjectReleaseTab } from "./authoring/ProjectReleaseTab";
import { ProjectSubmissionReview } from "./authoring/ProjectSubmissionReview";
import { ProjectVisualsSection } from "./authoring/ProjectVisualsSection";
import { ProjectStatusBanner } from "./authoring/StatusBanner";
import { replacementWarning } from "./authoring/status";
import { coverAssetUrl, type useCoverWrites } from "./authoring/useCoverWrites";
import { useDraftAssetSelection } from "./authoring/useDraftAssetSelection";
import { useDraftCoverAndHistory } from "./authoring/useDraftCoverAndHistory";
import { useDraftCoverRecovery } from "./authoring/useDraftCoverRecovery";
import { useDraftMetadataActions } from "./authoring/useDraftMetadataActions";
import { useDraftSubmissionActions } from "./authoring/useDraftSubmissionActions";
import type { MetadataFeedback } from "./authoring/useMetadataFeedback";
import { usePendingCover } from "./authoring/usePendingImage";
import { useVariableDeclarationPreview } from "./authoring/useVariableDeclarationPreview";
import type { VariableDeclarationPreview } from "./authoring/variableDeclarationPreview";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import {
  authorTokenEstimateToForm,
  findEditorMetadataIssue,
  type ProjectForm,
  parseAuthorTokenEstimateForm,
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
  const openVisibility = () => {
    setActiveTab("manage");
    setVisibilityOpen(true);
  };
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
        onSubmit={entry.project.visibility === "private" ? openVisibility : submit}
        submitLabel={entry.project.visibility === "private" ? "先设为公开" : "核对送审"}
        onSelectTab={selectTab}
      />

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]">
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
            onPublish={openVisibility}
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

function EditorTabContent({
  activeTab,
  form,
  feedback,
  setForm,
  anyBusy,
  readOnly,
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
  submissions,
  submissionError,
  setBusy,
  setRowVersion,
  setGalleryPending,
  setMembershipDirty,
  setPendingWithdraw,
  onUploadWorldbook,
  onUploadRegex,
  onUploadStart,
  onUploadCover,
  onDelete,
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
  submissions: AuthorSubmission[];
  submissionError: string | null;
  setBusy: (busy: boolean) => void;
  setRowVersion: (version: number) => void;
  setGalleryPending: (pending: boolean) => void;
  setMembershipDirty: (dirty: boolean) => void;
  setPendingWithdraw: (submission: AuthorSubmission | null) => void;
  onUploadWorldbook: () => void;
  onUploadRegex: () => void;
  onUploadStart: () => void;
  onUploadCover: () => void;
  onDelete: (kind: "worldbook" | "regex" | "start", key: string) => Promise<void>;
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
          onUploadWorldbook={onUploadWorldbook}
          onUploadRegex={onUploadRegex}
          onUploadStart={onUploadStart}
          onDelete={onDelete}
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
          onUploadCover={onUploadCover}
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

function useEditorProjectSync(input: {
  entry: AuthorProject;
  workingVersionId: string | null;
  rowVersion: number;
  localDeletion: { current: string | null };
  openedCoverUrl: { current: string | null };
  openedTokenEstimate: { current: string };
  resetAssets: () => void;
  clearCover: () => void;
  setCoverSource: Dispatch<SetStateAction<{ url: string | null; file?: File }>>;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  setSavedForm: Dispatch<SetStateAction<string>>;
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
}) {
  const {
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
  } = input;
  const resetIdentity = useRef<{ projectId: string; versionId: string | null } | null>(null);
  useEffect(() => {
    if (
      resetIdentity.current?.projectId === entry.project.id &&
      resetIdentity.current.versionId === entry.workingVersionId
    ) {
      return;
    }
    const localReceipt = Boolean(localDeletion.current && localDeletion.current === workingVersionId);
    if (localReceipt && entry.rowVersion < rowVersion && entry.workingVersionId !== workingVersionId) return;
    resetIdentity.current = { projectId: entry.project.id, versionId: entry.workingVersionId };
    localDeletion.current = null;
    if (localReceipt && workingVersionId === entry.workingVersionId && entry.rowVersion <= rowVersion) return;
    resetAssets();
    clearCover();
    openedCoverUrl.current = entry.project.coverUrl;
    openedTokenEstimate.current = JSON.stringify(entry.tokenEstimate ?? null);
    setCoverSource({ url: entry.project.coverUrl });
    setForm(projectForm(entry.project, entry));
    setSavedForm(JSON.stringify(projectForm(entry.project, entry)));
    setWorkingVersionId(entry.workingVersionId);
  }, [
    entry,
    clearCover,
    resetAssets,
    workingVersionId,
    rowVersion,
    openedCoverUrl,
    openedTokenEstimate,
    localDeletion,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  ]);
}

function useInvalidateAssetsOnClose(assetGeneration: RefObject<number>) {
  useEffect(
    () => () => {
      assetGeneration.current += 1;
    },
    [assetGeneration],
  );
}

function applyUploadedCover({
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

function applyWorldbookEstimate(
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

function readSavedMetadata(savedForm: string) {
  const savedFormObj = JSON.parse(savedForm) as ProjectForm;
  const savedEstimateForm = savedFormObj.authorTokenEstimate;
  return { savedFormObj, savedEstimateForm, previousEstimate: parseAuthorTokenEstimateForm(savedEstimateForm).value };
}

function useWorldbookTokenPreview(
  pendingText: string | undefined,
  savedWorldbookRaw: unknown,
  fallbackEstimate: AuthorProject["tokenEstimate"],
) {
  const liveWorldbookEntries = useMemo<WorldbookEntryTokenSummary[]>(() => {
    try {
      if (pendingText) return extractWorldbookEntryTokenSummaries(JSON.parse(pendingText));
      if (savedWorldbookRaw) return extractWorldbookEntryTokenSummaries(savedWorldbookRaw);
    } catch {
      return [];
    }
    return [];
  }, [pendingText, savedWorldbookRaw]);
  const liveTokenEstimate = useMemo(() => {
    if (!pendingText) return fallbackEstimate ?? null;
    try {
      return estimateWorldbookTokens(JSON.parse(pendingText));
    } catch {
      return fallbackEstimate ?? null;
    }
  }, [pendingText, fallbackEstimate]);
  return { liveWorldbookEntries, liveTokenEstimate };
}

function useEditorWriteVersion(
  entry: AuthorProject,
  workingVersionId: string | null,
  savedForm: string,
  hasPendingFiles: boolean,
  hasRecovery: boolean,
  acknowledgedRowVersion: number | null,
) {
  const [rowVersion, setRowVersion] = useState(entry.rowVersion);
  const rowVersionProjectId = useRef(entry.project.id);
  const openedCoverUrl = useRef(entry.project.coverUrl);
  const openedTokenEstimate = useRef(JSON.stringify(entry.tokenEstimate ?? null));
  useEffect(() => {
    if (rowVersionProjectId.current !== entry.project.id) {
      rowVersionProjectId.current = entry.project.id;
      openedTokenEstimate.current = JSON.stringify(entry.tokenEstimate ?? null);
      setRowVersion(entry.rowVersion);
      return;
    }
    if (hasRecovery) return;
    if (acknowledgedRowVersion !== null) {
      setRowVersion((current) => Math.max(current, acknowledgedRowVersion));
    }
    if (
      entry.workingVersionId !== workingVersionId ||
      (!hasPendingFiles &&
        entry.project.coverUrl === openedCoverUrl.current &&
        JSON.stringify(entry.tokenEstimate ?? null) === openedTokenEstimate.current &&
        JSON.stringify(projectForm(entry.project, entry)) === savedForm)
    ) {
      setRowVersion((current) => Math.max(current, entry.rowVersion));
    }
  }, [entry, workingVersionId, savedForm, hasPendingFiles, hasRecovery, acknowledgedRowVersion]);
  return { rowVersion, setRowVersion, openedCoverUrl, openedTokenEstimate };
}

function useUnsavedProtection(active: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(active);
    const protect = (event: BeforeUnloadEvent): void => {
      if (!active) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", protect);
    };
  }, [active, onDirtyChange]);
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
    <footer className="sticky bottom-0 z-20 -mx-[var(--workshop-main-px)] border-t border-[var(--warning)]/40 bg-[#14171e]/95 backdrop-blur-[10px]">
      <div className="mx-auto flex w-full max-w-[calc(1220px+2*var(--workshop-main-px))] flex-wrap items-center justify-between gap-3 px-[var(--workshop-main-px)] py-3">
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
