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
import { VariableUsageEditor } from "./VariableUsageEditor";

type TextField = Exclude<
  keyof ProjectForm,
  "tags" | "requirements" | "variableUsage" | "authorTokenEstimate" | "projectType" | "includedTypes"
>;

export function ProjectDraftMetadata({
  form,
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
  const reqCount =
    form.requirements.dependencies.length +
    form.requirements.conflicts.length +
    (form.requirements.recommended?.length ?? 0);

  return (
    <div className="editor-metadata-stack">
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
              id="title-field"
              disabled={disabled}
              value={form.title}
              onChange={(event) => update("title", event.target.value)}
            />
          </label>
          <label htmlFor="versionLabel-field">
            版本号（选填）
            <Input
              id="versionLabel-field"
              placeholder="例如 1.0.0"
              disabled={disabled}
              value={form.versionLabel}
              onChange={(event) => update("versionLabel", event.target.value)}
            />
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
            className={summaryTooLong ? "is-invalid" : undefined}
            aria-invalid={summaryTooLong}
            disabled={disabled}
            value={form.summary}
            placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
            onChange={(event) => update("summary", event.target.value)}
          />
          {summaryTooLong ? (
            <span className="field-error" role="alert">
              卡片简介超出 50 字，请精简后再继续
            </span>
          ) : null}
        </label>

        <label htmlFor="description-field">
          作品详细介绍（支持 Markdown）
          <Textarea
            id="description-field"
            disabled={disabled}
            value={form.description}
            placeholder="介绍作品设定、使用方法或注意事项…"
            onChange={(event) => update("description", event.target.value)}
          />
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
            className={changelogTooLong ? "is-invalid" : undefined}
            aria-invalid={changelogTooLong}
            disabled={disabled}
            value={form.changelog}
            placeholder="说明本版本新增、调整或修复的内容…"
            onChange={(event) => update("changelog", event.target.value)}
          />
          {changelogTooLong ? (
            <span className="field-error" role="alert">
              更新日志超出 {MAX_CHANGELOG_LENGTH} 字，请精简后再继续
            </span>
          ) : null}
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

        <div className="editor-subsection">
          <span className="editor-subsection-label">作品标签（选填，最多 20 个）</span>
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
              id="schemaVersion-field"
              placeholder="例如 v4.3，方便玩家确认兼容版本"
              disabled={disabled}
              value={form.schemaVersion}
              onChange={(event) => update("schemaVersion", event.target.value)}
            />
          </label>
          <label htmlFor="discordThreadUrl-field">
            Discord 讨论链接（鼓励填写）
            <Input
              id="discordThreadUrl-field"
              placeholder="https://discord.com/channels/..."
              disabled={disabled}
              value={form.discordThreadUrl}
              onChange={(event) => update("discordThreadUrl", event.target.value)}
            />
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
        {worldbookPending ? (
          <>
            <p className="field-hint" role="status">
              请先上传所选世界书，再填写新条目的估算。要继续标注原来的内容，请清除所选文件。
            </p>
            <div className="asset-actions">
              <button type="button" onClick={onOpenFiles}>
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
    </div>
  );
}
