import { CheckPanel } from "./CheckPanel";
import { DRAFT_TABS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import type { EditorTabId } from "./editorState";
import { ProjectAdvancedTab } from "./ProjectAdvancedTab";
import { ProjectFilesSection } from "./ProjectFilesSection";
import { ProjectManageTab } from "./ProjectManageTab";
import { ProjectProfileTab } from "./ProjectProfileTab";
import { ProjectReleaseTab } from "./ProjectReleaseTab";
import { ProjectVisualsSection } from "./ProjectVisualsSection";
import type { ProjectEditorProps, ProjectEditorState } from "./useProjectEditorState";

export function EditorTabContent({ state, inputs }: { state: ProjectEditorState; inputs: ProjectEditorProps }) {
  const {
    canAuthor = true,
    entry,
    collections = [],
    collectionsError = null,
    collectionsLoading = false,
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
    anyBusy,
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
    previousEstimate,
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
    setPendingWithdraw,
  } = state;
  const pendingWorldbook = Boolean(assets.worldbook && !assets.worldbookUploaded);
  const fileTabs = ["worldbook", "regex", "start"] as const;
  const fileTab = fileTabs.find((kind) => kind === activeTab);
  const panelProps = (id: EditorTabId, label: string) => ({
    id: `editor-panel-${id}`,
    role: "tabpanel",
    "aria-label": label,
    hidden: activeTab !== id,
  });
  const nextTab = DRAFT_TABS[DRAFT_TABS.findIndex((tab) => tab.id === activeTab) + 1];
  return (
    <>
      <div {...panelProps("profile", "基本资料")}>
        <ProjectProfileTab
          section="profile"
          form={form}
          feedback={feedback}
          setForm={setForm}
          disabled={anyBusy || readOnly}
        />
      </div>
      <div {...panelProps("classification", "分类与标签")}>
        <ProjectProfileTab
          section="classification"
          form={form}
          feedback={feedback}
          setForm={setForm}
          disabled={anyBusy || readOnly}
        />
      </div>
      <div {...panelProps("release", "版本说明")}>
        <ProjectReleaseTab form={form} feedback={feedback} setForm={setForm} disabled={anyBusy || readOnly} />
      </div>
      <div hidden={!fileTab}>
        <fieldset aria-label="内容文件" className="m-0 mb-2 flex min-w-0 gap-1.5 border-0 p-0 lg:hidden">
          {fileTabs.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={activeTab === kind}
              onClick={() => state.selectTab(kind)}
              className={`min-w-0 flex-1 rounded-md border px-2 py-1.5 text-xs ${activeTab === kind ? "border-accent/50 bg-accent/10 text-accent-strong" : "border-border bg-surface text-muted"}`}
            >
              {{ worldbook: "世界书", regex: "正则", start: "开局设定" }[kind]}
              <span className="ml-1 inline text-[10px]">{state.tabBadge(kind)?.replace("未添加", "空")}</span>
            </button>
          ))}
        </fieldset>
        {fileTabs.map((kind) => (
          <div key={kind} {...panelProps(kind, { worldbook: "世界书", regex: "正则", start: "开局设定" }[kind])}>
            <ProjectFilesSection
              kind={kind}
              inventory={workingVersionId ? inventory : null}
              projectTitle={form.title}
              projectType={form.projectType}
              metadataUnsaved={form.title !== entry.project.title || form.projectType !== entry.project.projectType}
              busy={anyBusy || assets.parsingAssets > 0}
              frozen={readOnly}
              readOnlyReason={readOnlyReason}
              dirty={dirty}
              galleryPending={state.galleryPending}
              assets={assets}
              writes={actions}
              checkPending={state.checkPending}
              onDelete={actions.deleteSavedEntry}
            />
          </div>
        ))}
      </div>
      <div
        {...panelProps("check", "核对送审")}
        className="space-y-4"
        style={activeTab !== "check" ? { display: "none" } : undefined}
      >
        <EditorSectionHeader title="核对送审" description="核对当前草稿、检查结果和预计审核方式。" />
        {state.readiness ? (
          <section className="rounded-lg border border-border p-4">
            <h4 className="m-0 text-sm font-semibold">{state.readiness.headline}</h4>
            <p className="mt-2 text-xs text-muted">{state.readiness.summary}</p>
            <button
              type="button"
              className="rounded-md border border-border px-3 py-2 text-xs"
              onClick={() => state.setReadinessOpen(true)}
            >
              查看待处理项
            </button>
          </section>
        ) : null}
        {check ? (
          <CheckPanel
            check={check}
            onOpenVariables={() => issueFocus.focusTabField("advanced", "editor-sec-variables")}
            onOpenReadiness={() => state.setReadinessOpen(true)}
            onNotice={onNotice}
          />
        ) : null}
      </div>
      {(["visuals", "gallery"] as const).map((section) => (
        <div key={section} {...panelProps(section, section === "gallery" ? "详情展示图" : "作品封面")}>
          <ProjectVisualsSection
            section={section}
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
      ))}

      {(["requirements", "advanced"] as const).map((section) => (
        <div key={section} {...panelProps(section, section === "requirements" ? "搭配与冲突" : "变量与 Token")}>
          {section === "advanced" && assets.submitNotice ? (
            <p role="status" className="mb-3 text-xs text-warning">
              {assets.submitNotice}
            </p>
          ) : null}
          <ProjectAdvancedTab
            section={section}
            form={form}
            feedback={feedback}
            setForm={setForm}
            disabled={anyBusy || readOnly}
            variablePreview={variablePreview}
            onRetryVariables={inventory.refresh}
            previousEstimate={previousEstimate}
            systemTokenEstimate={liveTokenEstimate}
            worldbookEntries={liveWorldbookEntries}
            worldbookPending={pendingWorldbook}
            tokenFocusRequest={issueFocus.tokenFocusRequest}
            requirementFocusRequest={issueFocus.requirementFocusRequest}
            onTokenFocusHandled={issueFocus.clearTokenFocus}
            onRequirementFocusHandled={issueFocus.clearRequirementFocus}
            onOpenFiles={() => state.selectTab("worldbook")}
          />
        </div>
      ))}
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
          collectionsError={collectionsError}
          collectionsLoading={collectionsLoading}
          rowVersion={rowVersion}
          busy={anyBusy}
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
          onWithdraw={(submission) => setPendingWithdraw(submission)}
        />
      </div>
      {activeTab !== "check" && nextTab && DRAFT_TABS.some((tab) => tab.id === activeTab) ? (
        <div className="hidden justify-end border-t border-border pt-4 lg:flex">
          <button
            type="button"
            className="rounded-md border border-border px-4 py-2 text-sm text-ink hover:border-accent"
            onClick={() => state.selectTab(nextTab.id)}
          >
            下一项：{nextTab.label} ›
          </button>
        </div>
      ) : null}
    </>
  );
}
