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
    onWithdrawAndEdit,
    onWithdrawOnly,
    visibilityRecovery,
    onNewVersion,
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
        readiness={state.readiness}
        onOpenReadiness={() => state.setReadinessOpen(true)}
        subtitle={state.subtitle}
        activeTab={state.activeTab}
        dirtyTabs={state.dirtyTabs.all}
        tabBadge={state.tabBadge}
        readOnly={state.readOnly}
        anyBusy={state.anyBusy}
        actions={state.topActions}
        hasUnsavedDraftChanges={state.hasUnsavedDraftChanges}
        showPreview={Boolean(entry.project.visibility === "public" && entry.project.publishedVersionId)}
        onBack={onBack}
        onPreview={onPreview}
        onSave={() => void state.save()}
        onNewVersion={onNewVersion}
        onCreateFirstVersion={() => void state.actions.createFirstVersion()}
        onSubmit={state.actions.submit}
        onSelectTab={state.selectTab}
        firstFileTab={state.form.projectType === "开局设定" ? "start" : "worldbook"}
      />

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-4 pb-12 pt-3 lg:gap-8 lg:pt-6 lg:grid-cols-[218px_minmax(0,1fr)]">
        <EditorSidebar
          activeTab={state.activeTab}
          dirtyTabs={state.dirtyTabs.all}
          tabBadge={state.tabBadge}
          publicStatusLabel={resolvePublicStatusLabel(entry.project)}
          isPublicLive={Boolean(entry.project.publishedVersionId && entry.project.visibility === "public")}
          draftVersionLabel={state.draftVersionLabel}
          onSelectTab={state.selectTab}
        />
        <div
          ref={state.feedback.root}
          className="flex min-w-0 flex-col gap-4 pb-20 lg:gap-5 lg:border-l lg:border-border/60 lg:pl-8 lg:pb-12"
        >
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
      selectTab(state.assets.regexError ? "regex" : state.assets.startError ? "start" : "worldbook");
      return;
    }
    if (action === "check") {
      issueFocus.focusTabField("check", "editor-sec-check");
      return;
    }
    if (action === "variables") {
      issueFocus.focusTabField("advanced", "editor-sec-variables");
      return;
    }
    if (action === "visuals") {
      selectTab("gallery");
      return;
    }
    state.refreshCheck();
  }

  return (
    <>
      {state.recovery ? (
        <RecoveryFooter recovery={state.recovery} writing={state.writing} retryAllowed={canAuthor && !state.readOnly} />
      ) : canAuthor ? (
        <>
          {state.readiness ? (
            <SubmissionReadinessDialog
              open={state.readinessOpen}
              readiness={state.readiness}
              busy={state.anyBusy}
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
            busy={state.anyBusy}
            metadataDirty={state.metadataDirty}
            metadataInvalid={state.metadataInvalid}
            metadataIssue={state.metadataIssue}
            metadataError={feedback.first}
            onLocate={feedback.locate}
            projectTypeMissing={!form.projectType}
            inventory={state.inventory}
            projectTitle={form.title}
            versionLabel={form.versionLabel}
            checking={state.checkingFiles || state.checkPending}
            pendingCover={Boolean(state.cover.pending)}
            pendingGallery={state.galleryPending}
            pendingFileLabels={state.pendingFileLabels}
            pendingEntryCounts={{
              worldbook: assets.worldbook && !assets.worldbookUploaded ? assets.worldbook.entries.length : undefined,
              regex:
                assets.regexAssets.length && !assets.regexUploaded
                  ? assets.regexAssets.reduce((n, a) => n + a.entries.length, 0)
                  : undefined,
              start: assets.startAsset && !assets.startUploaded ? assets.startAsset.entries.length : undefined,
            }}
            fileError={Boolean(assets.worldbookError || assets.regexError || assets.startError)}
            frozen={state.readOnly}
            hasWorkingVersion={Boolean(state.workingVersionId)}
            replacementWarning={state.confirm ? replacementWarning(entry, form.versionLabel) : null}
            confirm={state.confirm}
            onJumpToMetadataIssue={issueFocus.jumpToMetadataIssue}
            onJumpToFiles={() =>
              selectTab(state.assets.regexError ? "regex" : state.assets.startError ? "start" : "worldbook")
            }
            onJumpToCheck={() => issueFocus.focusTabField("check", "editor-sec-check")}
            onJumpToVariables={() => issueFocus.focusTabField("advanced", "editor-sec-variables")}
            onJumpToVisuals={() => selectTab("gallery")}
            onConfirm={() => void actions.sendSubmission()}
            onCancel={() => state.setConfirm(false)}
          />
        </>
      ) : null}

      <EditorWithdrawalDialog
        open={state.pendingWithdraw !== null}
        busy={state.busy}
        onReload={visibilityRecovery.reload}
        onConfirm={actions.confirmWithdrawSubmission}
        onCancel={() => state.setPendingWithdraw(null)}
      />
    </>
  );
}

function EditorWithdrawalDialog(props: {
  open: boolean;
  busy: boolean;
  onReload: () => Promise<boolean>;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  return (
    <WithdrawalDialog
      {...props}
      title="撤回审核提交"
      description="确定撤回本次提交吗？撤回后该版本不会发布，线上已发布版本保持不变。"
      confirmLabel="确认撤回"
    />
  );
}
