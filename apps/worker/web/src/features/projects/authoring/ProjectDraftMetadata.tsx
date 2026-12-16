import type { ExtractedVariableUsageSummary } from "@workshop/content";
import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import type { WorldbookEntryTokenSummary, WorldbookTokenEstimate } from "@workshop/domain";
import type { Dispatch, SetStateAction } from "react";
import { Input } from "../../../components/ui/input";
import { Textarea } from "../../../components/ui/textarea";
import { countCodePoints, MAX_CHANGELOG_LENGTH, MAX_SUMMARY_LENGTH, type ProjectForm } from "../projectMetadata";
import { ProjectClassification } from "./ProjectClassification";
import { RequirementsEditor } from "./RequirementsEditor";
import { TagPicker } from "./TagPicker";
import { TokenEstimateEditor } from "./TokenEstimateEditor";
import type { MetadataFeedback } from "./useMetadataFeedback";
import { VariableUsageEditor } from "./VariableUsageEditor";

type TextField = Exclude<
  keyof ProjectForm,
  "tags" | "requirements" | "variableUsage" | "authorTokenEstimate" | "projectType" | "includedTypes"
>;

export function ProjectDraftMetadata({
  form,
  feedback,
  setForm,
  disabled,
  extractedVariables,
  previousEstimate,
  systemTokenEstimate,
  worldbookEntries,
  worldbookPending,
  onOpenFiles,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
  extractedVariables?: ExtractedVariableUsageSummary | null;
  previousEstimate?: AuthorTokenEstimateContract | null;
  systemTokenEstimate?: WorldbookTokenEstimate | null;
  worldbookEntries?: readonly WorldbookEntryTokenSummary[];
  worldbookPending: boolean;
  onOpenFiles: () => void;
}) {
  function update(key: TextField, value: string): void {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  const summaryCount = countCodePoints(form.summary);
  const summaryTooLong = summaryCount > MAX_SUMMARY_LENGTH;
  const changelogCount = countCodePoints(form.changelog);
  const changelogTooLong = changelogCount > MAX_CHANGELOG_LENGTH;
  const reqCount = feedback.completed;

  return (
    <div ref={feedback.root} className="editor-metadata-stack">
      <section id="editor-sec-basics" className="workspace-section authoring-section authoring-card">
        <div className="authoring-card-head">
          <h3>① 基础资料与更新日志</h3>
          <p className="field-hint">作品名称、卡片简介、详细介绍与当前版本的更新记录。</p>
        </div>
        <div className="form-grid">
          <label htmlFor="title-field">
            <span>
              标题<span aria-hidden="true">（必填）</span>
            </span>
            <Input
              {...feedback.control("title")}
              id="title-field"
              disabled={disabled}
              value={form.title}
              onChange={(event) => update("title", event.target.value)}
            />
            {feedback.message("title")}
          </label>
          <label htmlFor="versionLabel-field">
            版本号（选填）
            <Input
              {...feedback.control("versionLabel")}
              id="versionLabel-field"
              placeholder="例如 1.0.0"
              disabled={disabled}
              value={form.versionLabel}
              onChange={(event) => update("versionLabel", event.target.value)}
            />
            {feedback.message("versionLabel")}
          </label>
        </div>

        <label htmlFor="summary-field">
          <span className="field-label-row">
            <span>卡片简介（选填）</span>
            <span className={`field-counter${summaryTooLong ? " is-error" : ""}`}>
              {summaryCount} / {MAX_SUMMARY_LENGTH} 字
            </span>
          </span>
          <Input
            id="summary-field"
            {...feedback.control("summary")}
            disabled={disabled}
            value={form.summary}
            placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
            onChange={(event) => update("summary", event.target.value)}
          />
          {feedback.message("summary")}
        </label>

        <label htmlFor="description-field">
          作品详细介绍（支持 Markdown）
          <Textarea
            {...feedback.control("description")}
            id="description-field"
            disabled={disabled}
            value={form.description}
            placeholder="介绍作品设定、使用方法或注意事项…"
            onChange={(event) => update("description", event.target.value)}
          />
          {feedback.message("description")}
        </label>

        <label htmlFor="changelog-field">
          <span className="field-label-row">
            <span>更新日志（选填，支持 Markdown）</span>
            <span className={`field-counter${changelogTooLong ? " is-error" : ""}`}>
              {changelogCount} / {MAX_CHANGELOG_LENGTH} 字
            </span>
          </span>
          <Textarea
            id="changelog-field"
            {...feedback.control("changelog")}
            disabled={disabled}
            value={form.changelog}
            placeholder="说明本版本新增、调整或修复的内容…"
            onChange={(event) => update("changelog", event.target.value)}
          />
          {feedback.message("changelog")}
        </label>
      </section>

      <section className="workspace-section authoring-section authoring-card">
        <div className="authoring-card-head">
          <h3>分类、标签与适配信息</h3>
          <p className="field-hint">选择准确分类与标签，并填写角色卡适配版本与社区讨论链接。</p>
        </div>
        <ProjectClassification
          idPrefix="project"
          projectType={form.projectType}
          includedTypes={form.includedTypes}
          disabled={disabled}
          onChange={(projectType, includedTypes) =>
            setForm((previous) => ({ ...previous, projectType, includedTypes }))
          }
        />
        {feedback.message("projectType")}
        {feedback.message("includedTypes")}

        <div className="editor-subsection">
          <span className="editor-subsection-label">作品标签（选填，最多 20 个）</span>
          {feedback.message("tags")}
          <TagPicker
            idPrefix="project"
            value={form.tags}
            projectType={form.projectType}
            disabled={disabled}
            onChange={(tags) => setForm((previous) => ({ ...previous, tags }))}
          />
        </div>

        <div className="form-grid">
          <label htmlFor="schemaVersion-field">
            适配卡版本（建议填写）
            <Input
              {...feedback.control("schemaVersion")}
              id="schemaVersion-field"
              placeholder="例如 v4.3，方便玩家确认兼容版本"
              disabled={disabled}
              value={form.schemaVersion}
              onChange={(event) => update("schemaVersion", event.target.value)}
            />
            {feedback.message("schemaVersion")}
          </label>
          <label htmlFor="discordThreadUrl-field">
            Discord 讨论链接（鼓励填写）
            <Input
              {...feedback.control("discordThreadUrl")}
              id="discordThreadUrl-field"
              placeholder="https://discord.com/channels/..."
              disabled={disabled}
              value={form.discordThreadUrl}
              onChange={(event) => update("discordThreadUrl", event.target.value)}
            />
            {feedback.message("discordThreadUrl")}
            <span className="field-hint">鼓励填写本作品在社区的讨论帖链接，注意：仅限填写本社区自有服务器的链接</span>
          </label>
        </div>
      </section>

      <section id="editor-sec-relations" className="workspace-section authoring-section authoring-card">
        <div className="authoring-card-head">
          <div className="authoring-card-title-row">
            <h3>② 前置依赖、冲突与推荐搭配</h3>
            {reqCount > 0 ? <span className="variable-badge">已填 {reqCount} 条</span> : null}
          </div>
        </div>
        {feedback.message("requirements")}
        <RequirementsEditor
          value={form.requirements}
          disabled={disabled}
          onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
        />
      </section>

      <section className="workspace-section authoring-section authoring-card">
        <div className="authoring-card-head">
          <div className="authoring-card-title-row">
            <h3>变量使用声明</h3>
            {form.variableUsage.entries.length > 0 ? (
              <span className="variable-badge">已声明 {form.variableUsage.entries.length} 条</span>
            ) : null}
            {extractedVariables && extractedVariables.entries.length > 0 ? (
              <span className="variable-badge variable-badge-custom">
                检测到 {extractedVariables.entries.length} 项
              </span>
            ) : null}
          </div>
        </div>
        {feedback.message("variableUsage")}
        <VariableUsageEditor
          value={form.variableUsage}
          disabled={disabled}
          extracted={extractedVariables}
          onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
        />
      </section>

      <section className="workspace-section authoring-section authoring-card">
        <div className="authoring-card-head">
          <h3>Token 占用标注（选填）</h3>
        </div>
        {feedback.message("authorTokenEstimate")}
        {worldbookPending ? (
          <>
            <p className="field-hint" role="status">
              请先上传所选世界书，再填写新条目的估算。要继续标注原来的内容，请清除所选文件。
            </p>
            <div className="asset-actions">
              <button type="button" data-metadata-error={feedback.tokenError ? "" : undefined} onClick={onOpenFiles}>
                前往内容文件
              </button>
            </div>
          </>
        ) : (
          <TokenEstimateEditor
            idPrefix="editor"
            value={form.authorTokenEstimate}
            disabled={disabled}
            previousEstimate={previousEstimate}
            systemEstimate={systemTokenEstimate}
            worldbookEntries={worldbookEntries}
            onChange={(authorTokenEstimate) => setForm((previous) => ({ ...previous, authorTokenEstimate }))}
          />
        )}
      </section>
      {feedback.coverError}
    </div>
  );
}
