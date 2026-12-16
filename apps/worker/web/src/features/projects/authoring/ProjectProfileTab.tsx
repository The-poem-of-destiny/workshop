import type { Dispatch, SetStateAction } from "react";
import { Input } from "../../../components/ui/input";
import { MarkdownEditor } from "../../../components/ui/markdown-editor";
import { countCodePoints, MAX_SUMMARY_LENGTH, type ProjectForm } from "../projectMetadata";
import { EDITOR_CARD_CLASS, EDITOR_INPUT_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ProjectClassification } from "./ProjectClassification";
import { TagPicker } from "./TagPicker";

type ProfileTextField = "title" | "summary" | "description" | "discordThreadUrl";

export function ProjectProfileTab({
  form,
  setForm,
  disabled,
}: {
  form: ProjectForm;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
}) {
  function update(key: ProfileTextField, value: string): void {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  const summaryCount = countCodePoints(form.summary);
  const summaryTooLong = summaryCount > MAX_SUMMARY_LENGTH;

  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="作品资料"
        scopeLabel="草稿 · 送审后生效"
        description="作品的门面信息：标题、介绍、分类、标签与社区讨论帖（通常建项目时填一次，日常发新版通常无需改动）。"
      />

      <section className={EDITOR_CARD_CLASS}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label htmlFor="title-field" className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]">
            <span>
              标题<span aria-hidden="true">（必填）</span>
            </span>
            <Input
              id="title-field"
              className={EDITOR_INPUT_CLASS}
              disabled={disabled}
              value={form.title}
              onChange={(event) => update("title", event.target.value)}
            />
          </label>

          <label htmlFor="summary-field" className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]">
            <span className="flex items-baseline justify-between gap-2">
              <span>卡片简介（选填）</span>
              <span
                className={`font-mono text-xs ${summaryTooLong ? "font-semibold text-[var(--danger)]" : "font-normal text-[var(--dim)]"}`}
              >
                {summaryCount} / {MAX_SUMMARY_LENGTH} 字
              </span>
            </span>
            <Input
              id="summary-field"
              className={`${EDITOR_INPUT_CLASS}${summaryTooLong ? " border-[var(--danger)]" : ""}`}
              aria-invalid={summaryTooLong}
              disabled={disabled}
              value={form.summary}
              placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
              onChange={(event) => update("summary", event.target.value)}
            />
            {summaryTooLong ? (
              <span className="text-xs text-[var(--danger)]" role="alert">
                卡片简介超出 50 字，请精简后再继续
              </span>
            ) : null}
          </label>
        </div>

        <MarkdownEditor
          id="description-field"
          label="作品详细介绍（支持 Markdown）"
          hint={
            <>
              可点右上角<span className="hidden md:inline">「分栏」或</span>「预览」实时核对排版效果
            </>
          }
          value={form.description}
          placeholder="介绍作品设定、使用方法或注意事项…"
          disabled={disabled}
          minHeightClass="min-h-[360px]"
          onChange={(next) => update("description", next)}
        />

        <label
          htmlFor="discordThreadUrl-field"
          className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]"
        >
          <span>Discord 讨论链接（鼓励填写）</span>
          <Input
            id="discordThreadUrl-field"
            className={EDITOR_INPUT_CLASS}
            placeholder="https://discord.com/channels/..."
            disabled={disabled}
            value={form.discordThreadUrl}
            onChange={(event) => update("discordThreadUrl", event.target.value)}
          />
          <span className="text-xs font-normal text-[var(--muted)]">
            鼓励填写本作品在社区的讨论帖链接，注意：仅限填写本社区自有服务器的链接
          </span>
        </label>
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-col gap-1">
          <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">分类与标签</h4>
          <p className="m-0 text-xs text-[var(--muted)]">帮助玩家通过目录筛选找到你的作品。</p>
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

        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-[var(--text)]">作品标签（选填，最多 20 个）</span>
          <TagPicker
            idPrefix="project"
            value={form.tags}
            projectType={form.projectType}
            disabled={disabled}
            onChange={(tags) => setForm((previous) => ({ ...previous, tags }))}
          />
        </div>
      </section>
    </div>
  );
}
