import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import type { WorldbookEntryTokenSummary, WorldbookTokenEstimate } from "@workshop/domain";
import type { Dispatch, SetStateAction } from "react";
import type { AuthorCollection, AuthorProject, AuthorSubmission } from "../../../api";
import type { ProjectForm, RequirementIssue, TokenEstimateIssue } from "../projectMetadata";
import type { useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import type { EditorRefresh } from "./draftWrite";
import type { EditorTabId } from "./EditorWorkspaceChrome";
import { ProjectAdvancedTab } from "./ProjectAdvancedTab";
import type { VisibilityRecovery } from "./ProjectDangerZone";
import { ProjectManageTab } from "./ProjectManageTab";
import { ProjectProfileTab } from "./ProjectProfileTab";
import { ProjectReleaseTab } from "./ProjectReleaseTab";
import { ProjectVisualsSection } from "./ProjectVisualsSection";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { useDraftSubmissionActions } from "./useDraftSubmissionActions";
import type { MetadataFeedback } from "./useMetadataFeedback";
import type { usePendingCover } from "./usePendingImage";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

export function EditorTabContent({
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
