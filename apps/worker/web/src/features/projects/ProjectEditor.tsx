import type { ExtractedVariableUsageSummary } from "@workshop/content";
import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import {
  estimateWorldbookTokens,
  extractWorldbookEntryTokenSummaries,
  type WorldbookEntryTokenSummary,
  type WorldbookTokenEstimate,
} from "@workshop/domain";
import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import type { AuthorCollection, AuthorProject, AuthorSubmission } from "../../api";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { useSavedEntries } from "./authoring/CurrentVersionEntries";
import { extractVariablesFromProjectSources, type LocalCheck, runLocalCheck } from "./authoring/checker";
import { EditorSidebar, type EditorTabId, EditorTopBar } from "./authoring/EditorWorkspaceChrome";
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
import { usePendingCover } from "./authoring/usePendingImage";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import {
  authorTokenEstimateToForm,
  hasMetadataLengthError,
  type ProjectForm,
  parseAuthorTokenEstimateForm,
  projectForm,
  tokenEstimateError,
} from "./projectMetadata";
import "../../styles/workspaces.css";

const PROFILE_KEYS: ReadonlyArray<keyof ProjectForm> = [
  "title",
  "summary",
  "description",
  "projectType",
  "includedTypes",
  "tags",
  "discordThreadUrl",
];
const RELEASE_KEYS: ReadonlyArray<keyof ProjectForm> = ["versionLabel", "schemaVersion", "changelog"];
const VISUALS_KEYS: ReadonlyArray<keyof ProjectForm> = ["coverPositionX", "coverPositionY", "coverZoom"];
const ADVANCED_KEYS: ReadonlyArray<keyof ProjectForm> = ["requirements", "variableUsage", "authorTokenEstimate"];

function fieldsChanged(form: ProjectForm, saved: ProjectForm, keys: ReadonlyArray<keyof ProjectForm>): boolean {
  return keys.some((key) => JSON.stringify(form[key]) !== JSON.stringify(saved[key]));
}

function collectDirtyTabs(input: {
  form: ProjectForm;
  saved: ProjectForm;
  coverPending: boolean;
  galleryPending: boolean;
  filesPending: boolean;
  membershipDirty: boolean;
}): ReadonlySet<EditorTabId> {
  const dirty = new Set<EditorTabId>();
  if (fieldsChanged(input.form, input.saved, PROFILE_KEYS)) dirty.add("profile");
  if (input.filesPending || fieldsChanged(input.form, input.saved, RELEASE_KEYS)) dirty.add("release");
  if (input.coverPending || input.galleryPending || fieldsChanged(input.form, input.saved, VISUALS_KEYS)) {
    dirty.add("visuals");
  }
  if (fieldsChanged(input.form, input.saved, ADVANCED_KEYS)) dirty.add("advanced");
  if (input.membershipDirty) dirty.add("manage");
  return dirty;
}

function isHiddenPublishedProject(project: AuthorProject["project"]): boolean {
  return Boolean(project.publishedVersionId && project.visibility !== "public");
}

function formatVersionBadge(label: string | null | undefined, fallback: string): string {
  const trimmed = (label ?? "").trim();
  if (!trimmed) return fallback;
  return /^v/i.test(trimmed) ? trimmed : `v${trimmed}`;
}

function resolveEditorStatus(input: {
  anyBusy: boolean;
  readOnly: boolean;
  archived: boolean;
  metadataInvalid: boolean;
  dirtyCount: number;
}): { tone: string; text: string } {
  if (input.anyBusy) return { tone: "bg-[var(--warning)]", text: "正在处理…" };
  if (input.readOnly) return { tone: "bg-[var(--dim)]", text: input.archived ? "项目已归档" : "当前版本已冻结" };
  if (input.metadataInvalid) return { tone: "bg-[var(--danger)]", text: "有待修正项" };
  if (input.dirtyCount > 0) return { tone: "bg-[var(--warning)]", text: `草稿未保存（${input.dirtyCount} 处）` };
  return { tone: "bg-[#79c985]", text: "草稿已保存" };
}

function resolvePublicStatusLabel(project: AuthorProject["project"]): string {
  if (!project.publishedVersionId) return "尚未发布";
  return project.visibility === "public" ? "公开展示中" : "已下架隐藏";
}

function hasAdvancedContent(form: ProjectForm): boolean {
  return (
    form.variableUsage.entries.length > 0 ||
    form.requirements.dependencies.length > 0 ||
    form.requirements.conflicts.length > 0 ||
    (form.requirements.recommended?.length ?? 0) > 0 ||
    form.requirements.notes.trim().length > 0 ||
    Boolean(parseAuthorTokenEstimateForm(form.authorTokenEstimate).value)
  );
}

function resolveEditorCrop(cover: ReturnType<typeof usePendingCover>, form: ProjectForm) {
  return cover.pending
    ? cover.crop
    : {
        coverPositionX: Number(form.coverPositionX),
        coverPositionY: Number(form.coverPositionY),
        coverZoom: Number(form.coverZoom),
      };
}

function resolveTabBadge(
  id: EditorTabId,
  loading: boolean,
  entryCount: number,
  advancedFilled: boolean,
): string | null {
  if (id === "release") return loading ? "…" : `${entryCount} 条`;
  if (id === "advanced") return advancedFilled ? "已填" : "选填";
  return null;
}

export function ProjectEditor({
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
  versionBusy = false,
  onNewVersion,
  onRefresh,
  uploadCoverFile,
  checkCover,
  onReloadMemberships,
  onError,
  onNotice,
  onDirtyChange,
}: {
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  entry: AuthorProject;
  badges?: ReactNode;
  collections?: AuthorCollection[];
  onBack: () => void;
  onPreview?: (opener: HTMLElement) => void;
  onWithdrawAndEdit?: () => void;
  onWithdrawOnly?: () => void;
  visibilityRecovery: VisibilityRecovery;
  versionBusy?: boolean;
  onNewVersion?: () => void;
  onRefresh: (change?: "publication" | "silent") => Promise<void>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  checkCover: boolean;
  onReloadMemberships: () => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [activeTab, setActiveTab] = useState<EditorTabId>("profile");
  const [form, setForm] = useState<ProjectForm>(() => projectForm(entry.project, entry));
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(projectForm(entry.project, entry)));
  const [workingVersionId, setWorkingVersionId] = useState(entry.workingVersionId);
  const [coverSource, setCoverSource] = useState<{ url: string | null; file?: File }>({ url: entry.project.coverUrl });
  const { rowVersion, setRowVersion, openedCoverUrl } = useEditorWriteVersion(entry, workingVersionId, savedForm);
  const [busy, setBusy] = useState(false);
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
  const {
    reset: resetAssets,
    worldbook,
    regexAssets,
    startAsset,
    worldbookError,
    regexError,
    startError,
    worldbookUploaded,
    regexUploaded,
    startUploaded,
    parsingAssets,
    assetGeneration,
  } = assets;
  const { coverUrl, submissions, submissionError, setHistoryNonce } = useDraftCoverAndHistory(
    entry.project.id,
    coverSource,
  );
  const withdrawn = entry.latestSubmission?.withdrawnAt ? entry.latestSubmission : null;
  const inventory = useSavedEntries(entry.project.id, workingVersionId, rowVersion);
  const check = useMemo(
    () => runLocalCheck(worldbook, regexAssets, startAsset, form.variableUsage),
    [worldbook, regexAssets, startAsset, form.variableUsage],
  );
  const extractedVariables = useMemo(
    () => extractVariablesFromProjectSources(worldbook, regexAssets, startAsset, inventory.rawAssets),
    [worldbook, regexAssets, startAsset, inventory.rawAssets],
  );
  const { liveWorldbookEntries, liveTokenEstimate } = useWorldbookTokenPreview(
    worldbook?.text,
    inventory.rawAssets.worldbook,
    entry.tokenEstimate,
  );
  const metadataDirty = JSON.stringify(form) !== savedForm;
  const { savedFormObj, savedEstimateForm, previousEstimate } = useMemo(() => {
    const savedFormObj = JSON.parse(savedForm) as ProjectForm;
    const savedEstimateForm = savedFormObj.authorTokenEstimate;
    return { savedFormObj, savedEstimateForm, previousEstimate: parseAuthorTokenEstimateForm(savedEstimateForm).value };
  }, [savedForm]);
  const tokenError = tokenEstimateError(form.authorTokenEstimate, previousEstimate);
  const metadataInvalid = Boolean(tokenError) || hasMetadataLengthError(form, previousEstimate);
  const pendingFileLabels = useMemo(() => {
    const labels: string[] = [];
    if (worldbook && !worldbookUploaded) labels.push("世界书");
    if (regexAssets.length > 0 && !regexUploaded) labels.push("正则");
    if (startAsset && !startUploaded) labels.push("开局设定");
    return labels;
  }, [worldbook, worldbookUploaded, regexAssets.length, regexUploaded, startAsset, startUploaded]);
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
    resetAssets,
    clearCover,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  });

  useEffect(
    () => () => {
      assetGeneration.current += 1;
    },
    [assetGeneration],
  );

  const onCoverUploaded = (
    file: File,
    key: string,
    crop: { coverPositionX: number; coverPositionY: number; coverZoom: number },
  ) => {
    const fields = {
      coverPositionX: String(crop.coverPositionX),
      coverPositionY: String(crop.coverPositionY),
      coverZoom: String(crop.coverZoom),
    };
    openedCoverUrl.current = coverAssetUrl(key);
    setCoverSource({ url: openedCoverUrl.current, file });
    setForm((current) => ({ ...current, ...fields }));
    setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
  };

  const { save } = useDraftMetadataActions({
    entry,
    form,
    metadataDirty,
    previousEstimate,
    workingVersionId,
    busy,
    workingVersionFrozen,
    setBusy,
    rowVersion,
    setRowVersion,
    setSavedForm,
    cover,
    uploadCoverFile,
    onCoverUploaded,
    assetGeneration,
    onRefresh,
    onNotice,
    onError,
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
    entry,
    form,
    savedEstimateForm,
    previousEstimate,
    workingVersionId,
    setWorkingVersionId,
    rowVersion,
    setRowVersion,
    setSavedForm,
    busy,
    setBusy,
    workingVersionFrozen,
    dirty,
    metadataDirty,
    galleryPending,
    worldbookEstimateDirty:
      metadataDirty && JSON.stringify(form.authorTokenEstimate) !== JSON.stringify(savedEstimateForm),
    onEntryDeleted: (versionId) => {
      localDeletion.current = versionId;
    },
    onWorldbookEstimate: (estimate) => {
      const authorTokenEstimate = authorTokenEstimateToForm(estimate);
      setForm((current) =>
        current.authorTokenEstimate === form.authorTokenEstimate ? { ...current, authorTokenEstimate } : current,
      );
      setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), authorTokenEstimate }));
    },
    cover,
    assets,
    check,
    uploadCoverFile,
    onCoverUploaded,
    setHistoryNonce,
    setSubmittedVersionId,
    setConfirm,
    pendingWithdraw,
    setPendingWithdraw,
    onRefresh,
    onNotice,
    onError,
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
  const status = resolveEditorStatus({
    anyBusy,
    readOnly,
    archived,
    metadataInvalid,
    dirtyCount: dirtyTabs.size,
  });
  const draftVersionLabel = formatVersionBadge(form.versionLabel, workingVersionId ? "编辑中" : "未建版本");
  const advancedFilled = hasAdvancedContent(form);
  const tabBadge = (id: EditorTabId) =>
    resolveTabBadge(id, inventory.loading, inventory.entries.length, advancedFilled);

  function selectTab(id: EditorTabId): void {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="flex flex-col gap-0">
      <EditorTopBar
        title={form.title.trim() || entry.project.title}
        badges={badges}
        statusTone={status.tone}
        statusText={status.text}
        draftVersionLabel={draftVersionLabel}
        activeTab={activeTab}
        dirtyTabs={dirtyTabs}
        canAuthor={canAuthor}
        readOnly={readOnly}
        workingVersionId={workingVersionId}
        anyBusy={anyBusy}
        saveDisabled={anyBusy || !workingVersionId || readOnly || metadataInvalid || cover.checking}
        hasUnsavedDraftChanges={metadataDirty || Boolean(cover.pending)}
        canCreateNewVersion={!archived && !isHiddenPublishedProject(entry.project) && Boolean(onNewVersion)}
        canSubmitAction={!anyBusy && parsingAssets === 0 && !cover.checking}
        canCreateFirstVersion={!anyBusy && Boolean(form.projectType)}
        showPreview={Boolean(entry.project.visibility === "public" && entry.project.publishedVersionId)}
        onBack={onBack}
        onPreview={onPreview}
        onSave={() => void save()}
        onNewVersion={onNewVersion}
        onCreateFirstVersion={() => void createFirstVersion()}
        onSubmit={submit}
        onSelectTab={selectTab}
      />

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]">
        <EditorSidebar
          activeTab={activeTab}
          dirtyTabs={dirtyTabs}
          tabBadge={tabBadge}
          publicStatusLabel={resolvePublicStatusLabel(entry.project)}
          draftVersionLabel={draftVersionLabel}
          onSelectTab={selectTab}
        />

        <div className="flex min-w-0 flex-col gap-5 pb-12">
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
            extractedVariables={extractedVariables}
            previousEstimate={previousEstimate}
            liveTokenEstimate={liveTokenEstimate}
            liveWorldbookEntries={liveWorldbookEntries}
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
            onSelectTab={selectTab}
          />
        </div>
      </div>

      {canAuthor ? (
        <ProjectSubmissionReview
          check={check}
          busy={anyBusy}
          metadataDirty={metadataDirty}
          metadataInvalid={metadataInvalid}
          metadataError={tokenError}
          projectTypeMissing={!form.projectType}
          inventory={inventory}
          projectTitle={form.title}
          versionLabel={form.versionLabel}
          checking={parsingAssets > 0 || cover.checking}
          pendingCover={Boolean(cover.pending)}
          pendingGallery={galleryPending}
          pendingFileLabels={pendingFileLabels}
          fileError={Boolean(worldbookError || regexError || startError)}
          frozen={readOnly}
          hasWorkingVersion={Boolean(workingVersionId)}
          replacementWarning={confirm ? replacementWarning(entry, form.versionLabel) : null}
          confirm={confirm}
          onJumpToProfile={() => selectTab("profile")}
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
        onConfirm={confirmWithdrawSubmission}
        onCancel={() => setPendingWithdraw(null)}
      />
    </div>
  );
}

function EditorTabContent({
  activeTab,
  form,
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
  extractedVariables,
  previousEstimate,
  liveTokenEstimate,
  liveWorldbookEntries,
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
  onSelectTab,
}: {
  activeTab: EditorTabId;
  form: ProjectForm;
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
  extractedVariables: ExtractedVariableUsageSummary | null;
  previousEstimate: AuthorTokenEstimateContract | null;
  liveTokenEstimate: WorldbookTokenEstimate | null;
  liveWorldbookEntries: readonly WorldbookEntryTokenSummary[];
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
  onRefresh: (change?: "publication") => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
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
        <ProjectProfileTab form={form} setForm={setForm} disabled={anyBusy || readOnly} />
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
          onRemoveStart={assets.removeStart}
          onUploadWorldbook={onUploadWorldbook}
          onUploadRegex={onUploadRegex}
          onUploadStart={onUploadStart}
          onDelete={onDelete}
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
          setForm={setForm}
          disabled={anyBusy || readOnly}
          extractedVariables={extractedVariables}
          previousEstimate={previousEstimate}
          systemTokenEstimate={liveTokenEstimate}
          worldbookEntries={liveWorldbookEntries}
          worldbookPending={Boolean(assets.worldbook && !assets.worldbookUploaded)}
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
    localDeletion,
    setCoverSource,
    setForm,
    setSavedForm,
    setWorkingVersionId,
  ]);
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

function useEditorWriteVersion(entry: AuthorProject, workingVersionId: string | null, savedForm: string) {
  const [rowVersion, setRowVersion] = useState(entry.rowVersion);
  const rowVersionProjectId = useRef(entry.project.id);
  const openedCoverUrl = useRef(entry.project.coverUrl);
  useEffect(() => {
    if (rowVersionProjectId.current !== entry.project.id) {
      rowVersionProjectId.current = entry.project.id;
      setRowVersion(entry.rowVersion);
      return;
    }
    if (
      entry.workingVersionId !== workingVersionId ||
      (entry.project.coverUrl === openedCoverUrl.current &&
        JSON.stringify(projectForm(entry.project, entry)) === savedForm)
    ) {
      setRowVersion((current) => Math.max(current, entry.rowVersion));
    }
  }, [entry, workingVersionId, savedForm]);
  return { rowVersion, setRowVersion, openedCoverUrl };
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
