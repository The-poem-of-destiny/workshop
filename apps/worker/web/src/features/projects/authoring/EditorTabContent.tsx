import { useState } from "react";
import { ProjectAdvancedTab } from "./ProjectAdvancedTab";
import { ProjectFilesSection } from "./ProjectFilesSection";
import { ProjectManageTab } from "./ProjectManageTab";
import { ProjectProfileTab } from "./ProjectProfileTab";
import { ProjectReleaseTab } from "./ProjectReleaseTab";
import { ProjectVisualsSection } from "./ProjectVisualsSection";
import { SystemTokenEstimate } from "./TokenEstimateEditor";
import type { ProjectEditorProps, ProjectEditorState } from "./useProjectEditorState";

export function EditorTabContent({ state, inputs }: { state: ProjectEditorState; inputs: ProjectEditorProps }) {
  const {
    canAuthor = true,
    entry,
    collections = [],
    collectionsError = null,
    refreshing: collectionsLoading = false,
    checkCover,
    visibilityRecovery,
    onRefresh,
    onReloadMemberships,
    onNotice,
    onError,
  } = inputs;
  const {
    activeTab,
    form,
    feedback,
    setForm,
    writeState,
    readOnly,
    readOnlyReason,
    archived,
    rowVersion,
    workingVersionId,
    inventory,
    dirty,
    assets,
    actions,
    check,
    variablePreview,
    liveTokenEstimate,
    liveWorldbookEntries,
    issueFocus,
    cover,
    coverUrl,
    crop,
    readSavedCover,
    visibilityOpen,
    setVisibilityOpen,
    dangerOpen,
    setDangerOpen,
    submissions,
    submissionsLoading,
    submissionError,
    retrySubmissions,
    setBusy,
    setRowVersion,
    setGalleryPending,
    setMembershipDirty,
  } = state;
  const [inlineWholeEstimate, setInlineWholeEstimate] = useState<HTMLDivElement | null>(null);
  const disabled = writeState.disabled || readOnly;
  const pendingWorldbook = Boolean(assets.pending.worldbook);
  const hasEntryAnnotations = Object.keys(form.authorTokenEstimate.entries).length > 0;
  const hasWholeEstimate =
    !hasEntryAnnotations &&
    Object.values(form.authorTokenEstimate).some((value) => typeof value === "string" && value.trim());
  return (
    <>
      <div
        id="editor-panel-profile"
        role="tabpanel"
        aria-label="作品资料"
        aria-labelledby="editor-tab-profile"
        hidden={activeTab !== "profile"}
      >
        <ProjectProfileTab form={form} feedback={feedback} setForm={setForm} disabled={disabled} />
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
          disabled={disabled}
          files={
            <ProjectFilesSection
              inventory={workingVersionId ? inventory : null}
              projectTitle={form.title}
              projectType={form.projectType}
              metadataUnsaved={form.title !== entry.project.title || form.projectType !== entry.project.projectType}
              writeState={{ ...writeState, disabled: writeState.disabled || assets.parsingAssets > 0 }}
              frozen={readOnly}
              readOnlyReason={readOnlyReason}
              dirty={dirty}
              assets={assets}
              writes={actions}
              check={check}
              checkPending={state.checkPending}
              tokenPreview={
                <div className="flex flex-col gap-2">
                  <SystemTokenEstimate estimate={liveTokenEstimate} />
                  {assets.submitNotice ? (
                    <p role="status" className="m-0 text-xs text-warning">
                      {assets.submitNotice}
                    </p>
                  ) : null}
                  {pendingWorldbook ? (
                    <p id="editor-token-save-files-hint" tabIndex={-1} className="m-0 text-xs text-muted">
                      保存文件后可以补充实测值。
                    </p>
                  ) : !hasEntryAnnotations ? (
                    <details className="rounded-lg border border-border bg-surface-input">
                      <summary className="cursor-pointer select-none px-3 py-2.5 text-xs text-ink">
                        补充整包 Token 实测（选填）
                      </summary>
                      <div ref={setInlineWholeEstimate} className="border-t border-border p-3" />
                    </details>
                  ) : null}
                  {hasWholeEstimate && liveWorldbookEntries.length > 0 ? (
                    <p className="m-0 text-xs text-muted">如需逐条标注，请先清空整包实测值。</p>
                  ) : !pendingWorldbook && liveWorldbookEntries.length > 0 ? (
                    <button
                      type="button"
                      className="self-start rounded-md border border-border bg-surface-raised px-2.5 py-2 text-xs text-ink hover:border-accent"
                      onClick={() => issueFocus.focusTabField("advanced", "editor-sec-token-estimate")}
                    >
                      查看逐条 Token 标注
                    </button>
                  ) : null}
                </div>
              }
              onDelete={actions.deleteSavedEntry}
              onOpenVariables={() => issueFocus.focusTabField("advanced", "editor-sec-variables")}
              onOpenReadiness={() => state.setReadinessOpen(true)}
              onNotice={onNotice}
            />
          }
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
          writeState={writeState}
          frozen={readOnly}
          archived={archived}
          readOnlyReason={readOnlyReason}
          coverUrl={coverUrl}
          cover={cover}
          coverBlocked={state.coverBlocked}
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
          onRowVersionChange={(version) => setRowVersion((current) => Math.max(current, version))}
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
          disabled={disabled}
          variablePreview={variablePreview}
          onRetryVariables={inventory.refresh}
          systemTokenEstimate={liveTokenEstimate}
          worldbookEntries={liveWorldbookEntries}
          worldbookPending={pendingWorldbook}
          inlineWholeEstimate={inlineWholeEstimate}
          tokenFocusRequest={issueFocus.tokenFocusRequest}
          requirementFocusRequest={issueFocus.requirementFocusRequest}
          onTokenFocusHandled={issueFocus.clearTokenFocus}
          onRequirementFocusHandled={issueFocus.clearRequirementFocus}
          onOpenFiles={() => state.selectTab("release")}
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
          accountIsCurrent={inputs.accountIsCurrent}
          onMembershipDirtyChange={setMembershipDirty}
          canAuthor={canAuthor}
          entry={entry}
          collections={collections}
          collectionsError={collectionsError}
          collectionsLoading={collectionsLoading}
          rowVersion={rowVersion}
          writeState={writeState}
          visibilityRecovery={visibilityRecovery}
          visibilityOpen={visibilityOpen}
          setVisibilityOpen={setVisibilityOpen}
          dangerOpen={dangerOpen}
          onDangerOpenChange={setDangerOpen}
          submissions={submissions}
          submissionsLoading={submissionsLoading}
          submissionError={submissionError}
          onRetrySubmissions={retrySubmissions}
          setBusy={setBusy}
          onRowVersionChange={setRowVersion}
          onRefresh={onRefresh}
          onReloadMemberships={onReloadMemberships}
          onNotice={onNotice}
          onError={onError}
          onWithdraw={(submission) => actions.requestWithdrawal("history", submission)}
        />
      </div>
    </>
  );
}
