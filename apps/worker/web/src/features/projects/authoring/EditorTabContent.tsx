import { AlertCircle, CheckCircle2, ChevronRight, Clock3 } from "lucide-react";
import { CheckPanel } from "./CheckPanel";
import { DRAFT_TABS, EDITOR_GROUPS, EditorSectionHeader, isOnlyMissingContent } from "./EditorWorkspaceChrome";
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
  const group = EDITOR_GROUPS.find((item) => item.tabs.some((tab) => tab.id === activeTab));
  const isManagement = group?.label === "项目管理";
  const needsFiles = isOnlyMissingContent(state.readiness);
  const missingContent =
    state.readiness?.requirements.some(
      (requirement) => requirement.kind === "cannot_submit" && requirement.id === "no-content",
    ) ?? false;

  return (
    <>
      <div aria-hidden="true" className="hidden items-center gap-1.5 text-[11px] text-dim lg:flex">
        {isManagement ? "项目管理" : "当前草稿"}
        {group && !isManagement ? (
          <>
            <ChevronRight size={11} /> <span className="text-muted">{group.label}</span>
          </>
        ) : null}
      </div>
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
        <fieldset
          aria-label="内容文件"
          className="m-0 mb-3 flex min-w-0 gap-1 border-0 border-b border-border p-0 lg:hidden"
        >
          {fileTabs.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={activeTab === kind}
              onClick={() => state.selectTab(kind)}
              className={`min-w-0 flex-1 border-b-2 px-1 pb-2 pt-0.5 text-xs ${activeTab === kind ? "border-accent font-medium text-accent-strong" : "border-transparent text-muted"}`}
            >
              {{ worldbook: "世界书", regex: "正则", start: "开局设定" }[kind]}
              <span className="ml-1 inline text-[10px] font-normal opacity-80">
                {state.tabBadge(kind) === "未添加" ? null : state.tabBadge(kind)}
              </span>
            </button>
          ))}
        </fieldset>
        {fileTabs.map((kind) => (
          <div key={kind} {...panelProps(kind, { worldbook: "世界书", regex: "正则", start: "开局设定" }[kind])}>
            <ProjectFilesSection
              kind={kind}
              needsFiles={needsFiles}
              missingContent={missingContent}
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
          <ReadinessOverview readiness={state.readiness} onOpen={() => state.setReadinessOpen(true)} />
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
        <div
          className={`items-center justify-end gap-4 border-t border-border/70 pt-4 lg:flex ${needsFiles && !fileTab ? "flex" : "hidden"}`}
        >
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-4 rounded-md border border-border bg-surface px-4 py-2.5 text-sm text-ink hover:border-accent/60 hover:text-accent-strong"
            onClick={() => state.selectTab(nextTab.id)}
          >
            <span className="text-xs text-muted">下一项</span>
            <span>{nextTab.label}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </>
  );
}

function ReadinessOverview({
  readiness,
  onOpen,
}: {
  readiness: NonNullable<ProjectEditorState["readiness"]>;
  onOpen: () => void;
}) {
  const status = readiness.outcome;
  const Icon = status === "loading" ? Clock3 : status === "auto_publish" ? CheckCircle2 : AlertCircle;
  const tone =
    status === "auto_publish"
      ? "text-[#97cda7]"
      : status === "cannot_submit"
        ? "text-danger"
        : status === "manual_review"
          ? "text-warning"
          : "text-muted";
  return (
    <section className="flex min-w-0 items-start gap-3 rounded-lg border border-border/70 bg-surface px-4 py-4 sm:px-5">
      <Icon size={21} className={`mt-0.5 shrink-0 ${tone}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h4 className={`m-0 text-base font-semibold leading-snug ${tone}`}>{readiness.headline}</h4>
        <p className="mb-0 mt-1.5 text-xs leading-relaxed text-muted sm:text-sm">{readiness.summary}</p>
        <button
          type="button"
          className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-accent-strong hover:underline"
          onClick={onOpen}
        >
          查看待处理项 <ChevronRight size={13} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
