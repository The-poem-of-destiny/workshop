import type { Dispatch, SetStateAction } from "react";
import { Input } from "../../../components/ui/input";
import { MarkdownEditor } from "../../../components/ui/markdown-editor";
import { AuthorGuide } from "../../policy/AuthorGuide";
import { countCodePoints, MAX_SUMMARY_LENGTH, type ProjectForm } from "../projectMetadata";
import { EDITOR_CARD_CLASS, EDITOR_INPUT_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ClassificationGuideDetails, IncludedTypesField, PrimaryClassificationField } from "./ProjectClassification";
import { TagPicker } from "./TagPicker";
import type { MetadataFeedback } from "./useMetadataFeedback";

type ProfileTextField = "title" | "summary" | "description" | "discordThreadUrl";

export function ProjectProfileTab({
  form,
  feedback,
  setForm,
  disabled,
  creating = false,
  section = "all",
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
  creating?: boolean;
  section?: "all" | "profile" | "classification";
}) {
  function update(key: ProfileTextField, value: string): void {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  const idPrefix = creating ? "create" : "project";
  const ids = creating
    ? { title: "create-title", summary: "create-summary", description: "create-description", discord: "create-discord" }
    : {
        title: "title-field",
        summary: "summary-field",
        description: "description-field",
        discord: "discordThreadUrl-field",
      };
  const summaryCount = countCodePoints(form.summary);
  const summaryTooLong = summaryCount > MAX_SUMMARY_LENGTH;
  const projectTypeControl = feedback.control("projectType");

  const discordInput = (
    <>
      <span>Discord 讨论链接（鼓励填写）</span>
      <Input
        {...feedback.control("discordThreadUrl")}
        id={ids.discord}
        className={EDITOR_INPUT_CLASS}
        placeholder="https://discord.com/channels/..."
        disabled={disabled}
        value={form.discordThreadUrl}
        onChange={(event) => update("discordThreadUrl", event.target.value)}
      />
    </>
  );
  const discordHelp = (
    <span className="text-xs font-normal text-muted">
      鼓励填写本作品在社区的讨论帖链接，注意：仅限填写本社区自有服务器的链接
    </span>
  );

  const classification = (
    <div className="flex flex-col gap-1">
      <PrimaryClassificationField
        idPrefix={idPrefix}
        compact
        presentation={section === "classification" ? "chips" : "select"}
        projectType={form.projectType}
        includedTypes={form.includedTypes}
        disabled={disabled}
        invalid={Boolean(projectTypeControl["aria-invalid"])}
        ariaDescribedBy={projectTypeControl["aria-describedby"]}
        onChange={(projectType, includedTypes) => setForm((previous) => ({ ...previous, projectType, includedTypes }))}
      />
      {feedback.message("projectType")}
    </div>
  );
  return (
    <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
      {section !== "classification" ? (
        <>
          <EditorSectionHeader
            title={section === "profile" ? "基本资料" : "作品资料"}
            scopeLabel={creating ? "填完标题与主分类即可创建" : "草稿 · 送审后生效"}
            scopeTone={creating ? "accent" : undefined}
            description={
              creating
                ? "先填作品名称与分类；简介、详细介绍、标签和讨论帖可现在写，也可创建草稿后再补充。"
                : "填写标题、简介、详细介绍或社区讨论帖。"
            }
          />

          <details className="border-b border-border/60 pb-3 text-muted">
            <summary className="cursor-pointer text-xs font-medium text-muted hover:text-accent-strong">
              作者投稿指南与实用小贴士
            </summary>
            <div className="mt-3">
              <AuthorGuide />
            </div>
          </details>

          <section className={creating ? EDITOR_CARD_CLASS : "flex min-w-0 flex-col gap-5 lg:gap-6"}>
            <div className={section === "all" ? "grid grid-cols-1 gap-4 md:grid-cols-2" : "grid gap-4"}>
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.title} className="flex flex-col gap-[7px] text-compact font-medium text-ink">
                  <span>
                    标题<span aria-hidden="true">（必填）</span>
                  </span>
                  <Input
                    {...feedback.control("title")}
                    id={ids.title}
                    className={EDITOR_INPUT_CLASS}
                    disabled={disabled}
                    required={creating}
                    placeholder={creating ? "输入作品名称" : undefined}
                    value={form.title}
                    onChange={(event) => update("title", event.target.value)}
                  />
                </label>
                {feedback.message("title")}
              </div>

              {section === "all" ? classification : null}
            </div>

            {section === "all" ? <ClassificationGuideDetails /> : null}

            <div className="flex flex-col gap-1">
              <label htmlFor={ids.summary} className="flex flex-col gap-[7px] text-compact font-medium text-ink">
                <span className="flex items-baseline justify-between gap-2">
                  <span>卡片简介（选填）</span>
                  <span
                    className={`font-mono text-xs ${summaryTooLong ? "font-semibold text-danger" : "font-normal text-dim"}`}
                  >
                    {summaryCount} / {MAX_SUMMARY_LENGTH} 字
                  </span>
                </span>
                <Input
                  {...feedback.control("summary")}
                  id={ids.summary}
                  className={EDITOR_INPUT_CLASS}
                  disabled={disabled}
                  value={form.summary}
                  placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
                  onChange={(event) => update("summary", event.target.value)}
                />
              </label>
              {feedback.message("summary")}
            </div>

            <MarkdownEditor
              id={ids.description}
              label="作品详细介绍（支持 Markdown）"
              hint={
                <>
                  可点右上角<span className="hidden md:inline">「分栏」或</span>「预览」实时核对排版效果
                </>
              }
              value={form.description}
              placeholder={creating ? "介绍设定亮点、触发方式或游玩建议…" : "介绍作品设定、使用方法或注意事项…"}
              disabled={disabled}
              invalid={Boolean(feedback.control("description")["aria-invalid"])}
              ariaDescribedBy={feedback.control("description")["aria-describedby"]}
              minHeightClass="min-h-[240px] lg:min-h-[360px]"
              onChange={(next) => update("description", next)}
            />
            {feedback.message("description")}

            {creating ? (
              <label htmlFor={ids.discord} className="flex flex-col gap-[7px] text-compact font-medium text-ink">
                {discordInput}
                {feedback.message("discordThreadUrl")}
                {discordHelp}
              </label>
            ) : (
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.discord} className="flex flex-col gap-[7px] text-compact font-medium text-ink">
                  {discordInput}
                </label>
                {feedback.message("discordThreadUrl")}
                {discordHelp}
              </div>
            )}
          </section>
        </>
      ) : null}
      {section !== "profile" ? (
        <section className={section === "classification" ? "flex flex-col gap-4 lg:gap-5" : EDITOR_CARD_CLASS}>
          {section === "classification" ? (
            <>
              <EditorSectionHeader title="分类与标签" description="帮助玩家通过目录筛选找到你的作品。" />
              {classification}
              <ClassificationGuideDetails />
            </>
          ) : null}
          {section === "all" ? (
            <div className="flex flex-col gap-1">
              <h4 className="m-0 text-[15px] font-semibold text-ink">其他分类与作品标签</h4>
              <p className="m-0 text-xs text-muted">
                {creating ? "包含的其他类型与作品标签均可按需填写。" : "帮助玩家通过目录筛选找到你的作品。"}
              </p>
            </div>
          ) : null}

          <IncludedTypesField
            chips={section === "classification"}
            projectType={form.projectType}
            includedTypes={form.includedTypes}
            disabled={disabled}
            onChange={(projectType, includedTypes) =>
              setForm((previous) => ({ ...previous, projectType, includedTypes }))
            }
          />
          {feedback.message("includedTypes")}

          <div
            className={
              section === "classification"
                ? "flex min-w-0 flex-col gap-2 border-t border-border/70 pt-4 lg:pt-5"
                : "flex flex-col gap-1.5"
            }
          >
            <h4 className="m-0 text-[15px] font-semibold text-ink">
              作品标签 <span className="text-xs font-normal text-muted">（选填，最多 20 个）</span>
            </h4>
            {feedback.message("tags")}
            <TagPicker
              idPrefix={idPrefix}
              value={form.tags}
              projectType={form.projectType}
              disabled={disabled}
              onChange={(tags) => setForm((previous) => ({ ...previous, tags }))}
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}
