import { useRef } from "react";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { EditorTabContent } from "./authoring/EditorTabContent";
import {
  EditorSidebar,
  EditorTopBar,
  RecoveryFooter,
  useSyncStickyTopBarHeight,
} from "./authoring/EditorWorkspaceChrome";
import { resolvePublicStatusLabel } from "./authoring/editorState";
import { ProjectSubmissionReview } from "./authoring/ProjectSubmissionReview";
import { ProjectStatusBanner } from "./authoring/StatusBanner";
import { SubmissionReadinessDialog } from "./authoring/SubmissionReadinessDialog";
import { replacementWarning } from "./authoring/status";
import type { ReadinessAction } from "./authoring/submissionReadiness";
import {
  type ProjectEditorProps,
  type ProjectEditorState,
  useProjectEditorState,
} from "./authoring/useProjectEditorState";
import { WithdrawalDialog } from "./authoring/WithdrawalDialog";

export function ProjectEditor(props: ProjectEditorProps) {
  const {
    canAuthor = true,
    communityInviteUrl,
    entry,
    badges,
    onBack,
    onPreview,
    visibilityRecovery,
    confirmNewVersion,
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
        badges={state.refreshReason ? null : badges}
        statusTone={state.refreshReason ? "bg-warning" : state.status.tone}
        statusText={state.refreshReason?.title ?? state.status.text}
        hasError={state.metadataInvalid}
        onLocateError={state.feedback.locate}
        readiness={state.readiness}
        onOpenReadiness={() => state.setReadinessOpen(true)}
        subtitle={state.refreshReason ? "核对项目资料后即可查看最新版本和发布状态" : state.subtitle}
        activeTab={state.activeTab}
        dirtyTabs={state.dirtyTabs.all}
        tabBadge={state.tabBadge}
        readOnly={state.readOnly}
        anyBusy={state.writeState.disabled}
        actions={state.topActions}
        hasUnsavedDraftChanges={state.hasUnsavedDraftChanges}
        showPreview={
          !state.refreshReason && Boolean(entry.project.visibility === "public" && entry.project.publishedVersionId)
        }
        onBack={onBack}
        onPreview={onPreview}
        onSave={() => void state.actions.save()}
        onNewVersion={() => void state.actions.createVersion(confirmNewVersion)}
        onCreateFirstVersion={() => void state.actions.createVersion()}
        onSubmit={state.actions.submit}
        onSelectTab={state.selectTab}
      />

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]">
        <EditorSidebar
          activeTab={state.activeTab}
          dirtyTabs={state.dirtyTabs.all}
          tabBadge={state.tabBadge}
          publicStatusLabel={state.refreshReason ? null : resolvePublicStatusLabel(entry.project)}
          isPublicLive={Boolean(entry.project.publishedVersionId && entry.project.visibility === "public")}
          draftVersionLabel={state.draftVersionLabel}
          onSelectTab={state.selectTab}
        />
        <div ref={state.feedback.root} className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          <ProjectStatusBanner
            entry={entry}
            projectRefresh={
              state.refreshReason
                ? { ...state.refreshReason, loading: Boolean(props.refreshing), refresh: props.onRefresh }
                : undefined
            }
            busy={state.writeState.disabled}
            canAuthor={canAuthor}
            visibilityStale={visibilityRecovery.stale}
            onPublish={() => {
              state.setActiveTab("manage");
              state.setVisibilityOpen(true);
            }}
            onOpenArchiveManage={openArchiveManage}
            onWithdrawAndEdit={canAuthor ? () => state.actions.requestWithdrawal("edit") : undefined}
            onWithdrawOnly={() => state.actions.requestWithdrawal("only")}
          />
          <EditorTabContent state={state} inputs={props} />
        </div>
      </div>

      <EditorOverlays state={state} inputs={props} />
    </div>
  );
}

function EditorOverlays({ state, inputs }: { state: ProjectEditorState; inputs: ProjectEditorProps }) {
  const { canAuthor = true, entry, visibilityRecovery } = inputs;
  const { actions, assets, feedback, form, issueFocus, selectTab } = state;

  function handleReadinessAction(action: ReadinessAction): void {
    if (action === "metadata") {
      if (state.metadataIssue || !feedback.locate) issueFocus.jumpToMetadataIssue(state.metadataIssue);
      else feedback.locate();
      return;
    }
    if (action === "files") {
      selectTab("release");
      return;
    }
    if (action === "check") {
      issueFocus.focusTabField("release", "editor-sec-check");
      return;
    }
    if (action === "variables") {
      issueFocus.focusTabField("advanced", "editor-sec-variables");
      return;
    }
    if (action === "visuals") {
      selectTab("visuals");
      return;
    }
    state.refreshCheck();
  }

  return (
    <>
      {state.recovery ? (
        <RecoveryFooter
          recovery={state.recovery}
          writing={state.writing}
          retryAllowed={canAuthor && (!state.readOnly || state.recovery.resumeOnly)}
        />
      ) : canAuthor ? (
        <>
          {state.readiness ? (
            <SubmissionReadinessDialog
              open={state.readinessOpen}
              readiness={state.readiness}
              busy={state.writeState.disabled}
              onAction={handleReadinessAction}
              onRefreshCheck={() => state.refreshCheck()}
              onOpenSubmit={actions.submit}
              onClose={() => state.setReadinessOpen(false)}
            />
          ) : null}
          <ProjectSubmissionReview
            isFirstPublication={!entry.project.publishedVersionId}
            check={state.check}
            readiness={state.readiness}
            writeState={state.writeState}
            metadataDirty={state.metadataDirty}
            metadataInvalid={state.metadataInvalid}
            metadataIssue={state.metadataIssue}
            metadataError={feedback.first}
            onLocate={feedback.locate}
            projectTypeMissing={!form.projectType}
            inventory={state.inventory}
            projectTitle={form.title}
            versionLabel={form.versionLabel}
            pendingCover={Boolean(state.cover.pending)}
            pendingGallery={state.galleryPending}
            pendingFileLabels={state.pendingFileLabels}
            fileError={assets.fileError}
            replacementWarning={state.confirm ? replacementWarning(entry, form.versionLabel) : null}
            confirm={state.confirm}
            onJumpToMetadataIssue={issueFocus.jumpToMetadataIssue}
            onJumpToFiles={() => selectTab("release")}
            onJumpToCheck={() => issueFocus.focusTabField("release", "editor-sec-check")}
            onJumpToVariables={() => issueFocus.focusTabField("advanced", "editor-sec-variables")}
            onJumpToVisuals={() => selectTab("visuals")}
            onConfirm={() => {
              if (state.confirm) void actions.sendSubmission();
            }}
            onCancel={() => state.setConfirm(false)}
          />
        </>
      ) : null}

      <WithdrawalDialog
        action={actions.pendingWithdraw?.action}
        writeState={state.writeState}
        onReload={visibilityRecovery.reload}
        onConfirm={actions.confirmWithdrawSubmission}
        onCancel={actions.cancelWithdrawal}
      />
    </>
  );
}
