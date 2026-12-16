import {
  estimateWorldbookTokens,
  extractWorldbookEntryTokenSummaries,
  type WorldbookEntryTokenSummary,
} from "@workshop/domain";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, type AuthorCollection, type AuthorProject, type AuthorSubmission, api } from "../../api";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { useSavedEntries } from "./authoring/CurrentVersionEntries";
import { runLocalCheck } from "./authoring/checker";
import type { EditorRefresh, Recovery } from "./authoring/draftWrite";
import { ProjectDangerZone, type VisibilityRecovery } from "./authoring/ProjectDangerZone";
import { ProjectDraftMetadata } from "./authoring/ProjectDraftMetadata";
import { ProjectFilesSection } from "./authoring/ProjectFilesSection";
import { ProjectSubmissionReview } from "./authoring/ProjectSubmissionReview";
import { ProjectVisualsSection } from "./authoring/ProjectVisualsSection";
import { ProjectStatusBanner } from "./authoring/StatusBanner";
import { SubmissionHistory } from "./authoring/SubmissionHistory";
import { replacementWarning } from "./authoring/status";
import { coverAssetUrl, type useCoverWrites } from "./authoring/useCoverWrites";
import { useDraftAssetSelection } from "./authoring/useDraftAssetSelection";
import { useDraftCoverAndHistory } from "./authoring/useDraftCoverAndHistory";
import { useDraftCoverRecovery } from "./authoring/useDraftCoverRecovery";
import { useDraftMetadataActions } from "./authoring/useDraftMetadataActions";
import { useDraftSubmissionActions } from "./authoring/useDraftSubmissionActions";
import { usePendingCover } from "./authoring/usePendingImage";
import { useVariableDeclarationPreview } from "./authoring/useVariableDeclarationPreview";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";
import { ProjectCollectionsField } from "./CollectionsManager";
import {
  authorTokenEstimateToForm,
  type ProjectForm,
  parseAuthorTokenEstimateForm,
  projectForm,
} from "./projectMetadata";
import "../../styles/workspaces.css";

const EDITOR_SECTIONS = [
  { id: "editor-sec-basics", label: "① 基础与日志" },
  { id: "editor-sec-relations", label: "② 依赖与变量" },
  { id: "editor-sec-visuals", label: "③ 封面与展示图" },
  { id: "editor-sec-files", label: "④ 内容文件" },
  { id: "editor-sec-collections", label: "⑤ 合集与记录" },
  { id: "editor-sec-danger", label: "⑥ 可见性与删除" },
] as const;

type EditorSectionId = (typeof EDITOR_SECTIONS)[number]["id"];

const BASICS_KEYS: ReadonlyArray<keyof ProjectForm> = [
  "title",
  "projectType",
  "includedTypes",
  "versionLabel",
  "summary",
  "description",
  "changelog",
  "tags",
  "schemaVersion",
  "discordThreadUrl",
];
const RELATIONS_KEYS: ReadonlyArray<keyof ProjectForm> = ["requirements", "variableUsage", "authorTokenEstimate"];
const VISUALS_KEYS: ReadonlyArray<keyof ProjectForm> = ["coverPositionX", "coverPositionY", "coverZoom"];

function fieldsChanged(form: ProjectForm, saved: ProjectForm, keys: ReadonlyArray<keyof ProjectForm>): boolean {
  return keys.some((key) => JSON.stringify(form[key]) !== JSON.stringify(saved[key]));
}

function collectDirtySections(input: {
  form: ProjectForm;
  saved: ProjectForm;
  coverPending: boolean;
  galleryPending: boolean;
  filesPending: boolean;
  membershipDirty: boolean;
}): ReadonlySet<EditorSectionId> {
  const dirty = new Set<EditorSectionId>();
  if (fieldsChanged(input.form, input.saved, BASICS_KEYS)) dirty.add("editor-sec-basics");
  if (fieldsChanged(input.form, input.saved, RELATIONS_KEYS)) dirty.add("editor-sec-relations");
  if (input.coverPending || input.galleryPending || fieldsChanged(input.form, input.saved, VISUALS_KEYS)) {
    dirty.add("editor-sec-visuals");
  }
  if (input.filesPending) dirty.add("editor-sec-files");
  if (input.membershipDirty) dirty.add("editor-sec-collections");
  return dirty;
}

function isHiddenPublishedProject(project: AuthorProject["project"]): boolean {
  return Boolean(project.publishedVersionId && project.visibility !== "public");
}

export function ProjectEditor({
  canAuthor = true,
  communityInviteUrl,
  entry,
  collections = [],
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
  collections?: AuthorCollection[];
  onWithdrawAndEdit?: () => void;
  onWithdrawOnly?: () => void;
  visibilityRecovery: VisibilityRecovery;
  versionBusy?: boolean;
  onNewVersion?: () => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  checkCover: boolean;
  onReloadMemberships: () => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [form, setForm] = useState<ProjectForm>(() => projectForm(entry.project, entry));
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(projectForm(entry.project, entry)));
  const [workingVersionId, setWorkingVersionId] = useState(entry.workingVersionId);
  const [coverSource, setCoverSource] = useState<{ url: string | null; file?: File }>({ url: entry.project.coverUrl });
  const { rowVersion, setRowVersion, openedCoverUrl } = useEditorWriteVersion(entry, workingVersionId, savedForm);
  const [writing, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const busy = writing || Boolean(recovery);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "warn" | "block" | "missing" | "pass" }>(null);
  const [pendingWithdraw, setPendingWithdraw] = useState<AuthorSubmission | null>(null);
  const [membershipDirty, setMembershipDirty] = useState(false);
  const [galleryPending, setGalleryPending] = useState(false);
  const [submittedVersionId, setSubmittedVersionId] = useState<string | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const cover = usePendingCover();
  const clearCover = cover.clear;
  const resetIdentity = useRef<{ projectId: string; versionId: string | null } | null>(null);
  const localDeletion = useRef<string | null>(null);
  const workingVersionFrozen = Boolean(
    (workingVersionId && entry.project.publishedVersionId === workingVersionId) ||
      (entry.latestSubmission && entry.latestSubmission.versionId === workingVersionId) ||
      (workingVersionId && submittedVersionId === workingVersionId),
  );
  const archived = Boolean(entry.project.archivedAt);
  const readOnly = workingVersionFrozen || archived || isHiddenPublishedProject(entry.project) || !canAuthor;
  const assets = useDraftAssetSelection(readOnly || busy, onNotice, entry.project.id);
  const { worldbook, regexAssets, startAsset } = assets;
  const {
    reset: resetAssets,
    worldbookError,
    regexError,
    startError,
    worldbookUploaded,
    regexUploaded,
    startUploaded,
    submitNotice,
    parsingAssets,
    assetGeneration,
    pickWorldbook,
    pickRegex,
    pickStart,
    removeWorldbook,
    removeRegex,
    removeStart,
  } = assets;
  const { coverUrl, submissions, submissionError, setHistoryNonce } = useDraftCoverAndHistory(
    entry.project.id,
    coverSource,
  );
  // Banner withdrawals update the project receipt, not the editor's history request.
  const withdrawn = entry.latestSubmission?.withdrawnAt ? entry.latestSubmission : null;
  const check = useMemo(
    () => runLocalCheck(worldbook, regexAssets, startAsset, form.variableUsage),
    [worldbook, regexAssets, startAsset, form.variableUsage],
  );
  const { liveWorldbookEntries, liveTokenEstimate } = useWorldbookTokenPreview(
    entry.project.id,
    workingVersionId,
    worldbook?.text,
    entry.tokenEstimate,
  );
  const metadataDirty = JSON.stringify(form) !== savedForm;
  const { savedFormObj, savedEstimateForm, previousEstimate } = useMemo(
    () => readSavedMetadata(savedForm),
    [savedForm],
  );
  const inventory = useSavedEntries(entry.project.id, workingVersionId, rowVersion, !readOnly);
  const variablePreview = useVariableDeclarationPreview(
    entry,
    { workingVersionId, rowVersion, readOnly },
    assets,
    inventory,
    form.variableUsage,
  );
  const hasPendingFiles =
    Boolean(cover.pending) ||
    galleryPending ||
    Boolean(worldbook && !worldbookUploaded) ||
    (regexAssets.length > 0 && !regexUploaded) ||
    Boolean(startAsset && !startUploaded);
  const dirty = metadataDirty || parsingAssets > 0 || cover.checking || hasPendingFiles;

  useUnsavedProtection(dirty || membershipDirty || busy, onDirtyChange);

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
    // A receipt already moved the editor. The list catching up must not reset newer local edits.
    if (localReceipt && workingVersionId === entry.workingVersionId && entry.rowVersion <= rowVersion) return;
    resetAssets();
    clearCover();
    openedCoverUrl.current = entry.project.coverUrl;
    setCoverSource({ url: entry.project.coverUrl });
    setForm(projectForm(entry.project, entry));
    setSavedForm(JSON.stringify(projectForm(entry.project, entry)));
    setWorkingVersionId(entry.workingVersionId);
    scrollBodyRef.current?.scrollTo({ top: 0 });
  }, [entry, clearCover, resetAssets, workingVersionId, rowVersion, openedCoverUrl]);

  useInvalidateAssetsOnClose(assetGeneration);

  const { save, feedback } = useDraftMetadataActions({
    entry,
    form,
    previousEstimate,
    workingVersionId,
    busy,
    workingVersionFrozen,
    setBusy,
    rowVersion,
    setRowVersion,
    setSavedForm,
    onRefresh,
    onNotice,
    onError,
  });

  const {
    pendingUpload,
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
    metadataFeedback: feedback,
    saved: savedFormObj,
    coverUrl: openedCoverUrl.current,
    setRecovery,
    entry,
    form,
    workingVersionId,
    setWorkingVersionId,
    rowVersion,
    setRowVersion,
    busy,
    setBusy,
    workingVersionFrozen,
    dirty,
    metadataDirty,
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
    onCoverUploaded: (file, key, crop) => {
      const fields = {
        coverPositionX: String(crop.coverPositionX),
        coverPositionY: String(crop.coverPositionY),
        coverZoom: String(crop.coverZoom),
      };
      openedCoverUrl.current = coverAssetUrl(key);
      setCoverSource({ url: openedCoverUrl.current, file });
      setForm((current) => ({ ...current, ...fields }));
      setSavedForm((previous) => JSON.stringify({ ...JSON.parse(previous), ...fields }));
    },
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

  const crop = cover.pending
    ? cover.crop
    : {
        coverPositionX: Number(form.coverPositionX),
        coverPositionY: Number(form.coverPositionY),
        coverZoom: Number(form.coverZoom),
      };

  return (
    <>
      <EditorJumpNav
        scrollBodyRef={scrollBodyRef}
        form={form}
        saved={savedFormObj}
        coverPending={Boolean(cover.pending)}
        galleryPending={galleryPending}
        filesPending={Boolean(pendingUpload)}
        membershipDirty={membershipDirty}
      />

      <div ref={scrollBodyRef} className="task-workspace-body">
        {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
        <ProjectStatusBanner
          entry={entry}
          busy={busy || versionBusy}
          canAuthor={canAuthor}
          visibilityStale={visibilityRecovery.stale}
          onPublish={() => setVisibilityOpen(true)}
          onWithdrawAndEdit={onWithdrawAndEdit}
          onWithdrawOnly={onWithdrawOnly}
        />
        <div className="panel editor">
          <ProjectDraftMetadata
            feedback={feedback}
            form={form}
            setForm={setForm}
            disabled={busy || readOnly}
            variablePreview={variablePreview}
            onRetryVariables={inventory.refresh}
            previousEstimate={previousEstimate}
            systemTokenEstimate={liveTokenEstimate}
            worldbookEntries={liveWorldbookEntries}
            worldbookPending={Boolean(worldbook && !worldbookUploaded)}
            onOpenFiles={() => focusEditorSection(scrollBodyRef, "editor-sec-files")}
          />

          <ProjectVisualsSection
            onReadSavedCover={checkCover ? readSavedCover : undefined}
            canAuthor={canAuthor}
            projectId={entry.project.id}
            rowVersion={rowVersion}
            busy={busy}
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
            onUploadCover={() => void uploadCover()}
            setBusy={setBusy}
            onRowVersionChange={setRowVersion}
            onRefresh={onRefresh}
            onNotice={onNotice}
            onError={onError}
            onPendingChange={setGalleryPending}
          />

          <ProjectFilesSection
            inventory={workingVersionId ? inventory : null}
            projectTitle={form.title}
            projectType={form.projectType}
            metadataUnsaved={form.title !== entry.project.title || form.projectType !== entry.project.projectType}
            busy={busy || parsingAssets > 0}
            frozen={readOnly || Boolean(recovery)}
            dirty={dirty}
            worldbook={worldbook}
            regexAssets={regexAssets}
            startAsset={startAsset}
            worldbookError={worldbookError}
            regexError={regexError}
            startError={startError}
            worldbookUploaded={worldbookUploaded}
            regexUploaded={regexUploaded}
            startUploaded={startUploaded}
            check={check}
            onPickWorldbook={pickWorldbook}
            onPickRegex={pickRegex}
            onPickStart={pickStart}
            onRemoveWorldbook={removeWorldbook}
            onRemoveRegex={removeRegex}
            onRemoveStart={removeStart}
            onUploadWorldbook={() => void uploadWorldbook()}
            onUploadRegex={() => void uploadRegex()}
            onUploadStart={() => void uploadStart()}
            onDelete={deleteSavedEntry}
            onOpenVariables={() => focusEditorSection(scrollBodyRef, "editor-sec-variables")}
            onNotice={onNotice}
            onError={onError}
          />

          <ProjectManagementSections
            onMembershipDirtyChange={setMembershipDirty}
            canAuthor={canAuthor}
            entry={entry}
            collections={collections}
            rowVersion={rowVersion}
            busy={busy}
            visibilityRecovery={visibilityRecovery}
            visibilityOpen={visibilityOpen}
            setVisibilityOpen={setVisibilityOpen}
            submissions={
              withdrawn ? submissions.map((item) => (item.id === withdrawn.id ? withdrawn : item)) : submissions
            }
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
      </div>

      {recovery ? (
        <RecoveryFooter recovery={recovery} writing={writing} retryAllowed={canAuthor && !readOnly} />
      ) : canAuthor ? (
        <ProjectSubmissionReview
          check={check}
          busy={busy || versionBusy}
          disabled={
            busy || parsingAssets > 0 || cover.checking || !workingVersionId || readOnly || Boolean(feedback.first)
          }
          saveDisabled={busy || !workingVersionId || readOnly || Boolean(feedback.first)}
          metadataDirty={metadataDirty}
          metadataError={feedback.first}
          onLocate={feedback.locate}
          inventory={inventory}
          projectTitle={form.title}
          checking={parsingAssets > 0 || cover.checking}
          pendingUpload={pendingUpload}
          pendingImages={Boolean(cover.pending) || galleryPending}
          fileError={Boolean(worldbookError || regexError || startError)}
          onChoose={() => focusEditorSection(scrollBodyRef, "editor-sec-files")}
          onImages={() => focusEditorSection(scrollBodyRef, "editor-sec-visuals")}
          frozen={readOnly}
          hasWorkingVersion={Boolean(workingVersionId)}
          submitNotice={submitNotice}
          replacementWarning={confirm ? replacementWarning(entry, form.versionLabel) : null}
          confirm={confirm}
          onSave={() => void save()}
          onCreateFirstVersion={() => void createFirstVersion()}
          onNewVersion={archived || isHiddenPublishedProject(entry.project) ? undefined : onNewVersion}
          onSubmit={submit}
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
    </>
  );
}

function useInvalidateAssetsOnClose(assetGeneration: RefObject<number>) {
  useEffect(
    () => () => {
      assetGeneration.current += 1;
    },
    [assetGeneration],
  );
}

function readSavedMetadata(savedForm: string) {
  const savedFormObj = JSON.parse(savedForm) as ProjectForm;
  const savedEstimateForm = savedFormObj.authorTokenEstimate;
  return { savedFormObj, savedEstimateForm, previousEstimate: parseAuthorTokenEstimateForm(savedEstimateForm).value };
}

function focusEditorSection(scrollBodyRef: RefObject<HTMLDivElement | null>, id: string): void {
  const target = scrollBodyRef.current?.querySelector<HTMLElement>("#" + id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

function useWorldbookTokenPreview(
  projectId: string,
  workingVersionId: string | null,
  pendingText: string | undefined,
  fallbackEstimate: AuthorProject["tokenEstimate"],
) {
  const savedWorldbookRaw = useSavedWorldbook(projectId, workingVersionId, pendingText);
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

function useSavedWorldbook(projectId: string, workingVersionId: string | null, pendingText: string | undefined) {
  const [savedWorldbook, setSavedWorldbook] = useState<{ versionId: string; raw: unknown } | null>(null);
  useEffect(() => {
    if (!workingVersionId || pendingText) return;
    let active = true;
    void api
      .authorAsset(projectId, workingVersionId, "worldbook")
      .then((raw) => {
        if (active) setSavedWorldbook({ versionId: workingVersionId, raw });
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof ApiError && reason.status === 404)
          setSavedWorldbook({ versionId: workingVersionId, raw: null });
      });
    return () => {
      active = false;
    };
  }, [projectId, workingVersionId, pendingText]);

  return savedWorldbook?.versionId === workingVersionId ? savedWorldbook?.raw : null;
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
    // An unsolicited list snapshot can advance the lock only if the editor
    // also holds its matching saved metadata, not just matching image bytes.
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

function EditorJumpNav({
  scrollBodyRef,
  form,
  saved,
  coverPending,
  galleryPending,
  filesPending,
  membershipDirty,
}: {
  scrollBodyRef: RefObject<HTMLDivElement | null>;
  form: ProjectForm;
  saved: ProjectForm;
  coverPending: boolean;
  galleryPending: boolean;
  filesPending: boolean;
  membershipDirty: boolean;
}) {
  const dirtySections = useMemo(
    () => collectDirtySections({ form, saved, coverPending, galleryPending, filesPending, membershipDirty }),
    [form, saved, coverPending, galleryPending, filesPending, membershipDirty],
  );
  return (
    <nav className="editor-jump-nav" aria-label="编辑分区快速跳转">
      {EDITOR_SECTIONS.map((sec) => {
        const isDirty = dirtySections.has(sec.id);
        return (
          <button
            key={sec.id}
            type="button"
            className={isDirty ? "is-dirty" : undefined}
            title={isDirty ? `${sec.label}（有未保存修改）` : sec.label}
            aria-label={isDirty ? `${sec.label}（有未保存修改）` : sec.label}
            onClick={() => {
              const container = scrollBodyRef.current;
              if (!container) return;
              const target = container.querySelector<HTMLElement>(`#${sec.id}`);
              if (!target) return;
              if (sec.id === "editor-sec-danger") {
                const details = target.querySelector<HTMLDetailsElement>("details");
                if (details) details.open = true;
              }
              const containerRect = container.getBoundingClientRect();
              const targetRect = target.getBoundingClientRect();
              const top = Math.max(0, container.scrollTop + (targetRect.top - containerRect.top) - 12);
              container.scrollTo({ top, behavior: "smooth" });
            }}
          >
            {isDirty ? <span className="editor-jump-dirty-dot" aria-hidden="true" /> : null}
            {sec.label}
          </button>
        );
      })}
    </nav>
  );
}

function ProjectManagementSections({
  onMembershipDirtyChange,
  canAuthor,
  entry,
  collections,
  rowVersion,
  busy,
  visibilityRecovery,
  visibilityOpen,
  setVisibilityOpen,
  submissions,
  submissionError,
  setBusy,
  onRowVersionChange,
  onRefresh,
  onReloadMemberships,
  onNotice,
  onError,
  onWithdraw,
}: {
  canAuthor: boolean;
  entry: AuthorProject;
  collections: AuthorCollection[];
  rowVersion: number;
  busy: boolean;
  visibilityRecovery: VisibilityRecovery;
  visibilityOpen: boolean;
  setVisibilityOpen: (open: boolean) => void;
  submissions: AuthorSubmission[];
  submissionError: string | null;
  setBusy: (busy: boolean) => void;
  onRowVersionChange: (version: number) => void;
  onRefresh: (change?: EditorRefresh) => Promise<void>;
  onReloadMemberships: () => Promise<void>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onMembershipDirtyChange: (dirty: boolean) => void;
  onWithdraw: (submission: AuthorSubmission) => void;
}) {
  return (
    <>
      <div id="editor-sec-collections" className="editor-collections-history-grid">
        <div className="authoring-card">
          <ProjectCollectionsField
            key={entry.project.id}
            onDirtyChange={onMembershipDirtyChange}
            canAuthor={canAuthor}
            projectId={entry.project.id}
            initialCollectionIds={entry.collectionIds ?? []}
            collections={collections}
            busy={busy}
            setBusy={setBusy}
            onSaved={onRefresh}
            onReloadMemberships={onReloadMemberships}
            onNotice={onNotice}
            onError={onError}
          />
        </div>
        <div className="authoring-card">
          <SubmissionHistory items={submissions} error={submissionError} busy={busy} onWithdraw={onWithdraw} />
        </div>
      </div>

      <div id="editor-sec-danger">
        <ProjectDangerZone
          visibilityRecovery={visibilityRecovery}
          visibilityOpen={visibilityOpen}
          setVisibilityOpen={setVisibilityOpen}
          canAuthor={canAuthor}
          entry={entry}
          rowVersion={rowVersion}
          busy={busy}
          setBusy={setBusy}
          onRowVersionChange={onRowVersionChange}
          onRefresh={onRefresh}
          onNotice={onNotice}
          onError={onError}
        />
      </div>
    </>
  );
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
    <footer className="editor-sticky-footer">
      <div role="status" className="editor-footer-status">
        <div className="editor-footer-copy">{writing ? "正在处理…" : recovery.message}</div>
      </div>
      <div className="editor-footer-actions">
        <button className="primary" type="button" onClick={() => void recovery.verify()} disabled={writing}>
          {recovery.submit ? "核对送审结果" : "核对上传结果"}
        </button>
        {recovery.retry && retryAllowed ? (
          <button type="button" onClick={() => void recovery.retry?.()} disabled={writing}>
            {recovery.submit ? "重试送审" : "重试上传"}
          </button>
        ) : null}
      </div>
    </footer>
  );
}
