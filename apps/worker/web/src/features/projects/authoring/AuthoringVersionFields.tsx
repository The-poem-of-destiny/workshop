import { clsx } from "clsx";
import type { Dispatch, SetStateAction } from "react";
import { Input } from "../../../components/ui/input";
import { MarkdownEditor } from "../../../components/ui/markdown-editor";
import { countCodePoints, MAX_CHANGELOG_LENGTH, type ProjectForm } from "../projectMetadata";
import { EDITOR_CARD_CLASS, EDITOR_INPUT_CLASS } from "./EditorWorkspaceChrome";
import type { MetadataFeedback } from "./useMetadataFeedback";

const VERSION_FIELDS = [
  { key: "versionLabel", createId: "create-version", label: "版本号（选填）", placeholder: "例如 1.0.0" },
  {
    key: "schemaVersion",
    createId: "create-schema",
    label: "适配卡版本（建议填写）",
    placeholder: "例如 v4.3，方便玩家确认兼容版本",
  },
] as const;

export function AuthoringVersionFields({
  form,
  setForm,
  feedback,
  disabled,
  creating = false,
}: {
  form: ProjectForm;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  feedback: MetadataFeedback;
  disabled: boolean;
  creating?: boolean;
}) {
  const changelogCount = countCodePoints(form.changelog);
  const changelogTooLong = changelogCount > MAX_CHANGELOG_LENGTH;
  const update = (field: "versionLabel" | "schemaVersion" | "changelog", value: string) =>
    setForm((previous) => ({ ...previous, [field]: value }));

  return (
    <section className={EDITOR_CARD_CLASS}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {VERSION_FIELDS.map(({ key, createId, label, placeholder }) => {
          const id = creating ? createId : `${key}-field`;
          const field = feedback.control(key);
          return (
            <label
              key={key}
              htmlFor={id}
              className={clsx(
                "flex flex-col gap-[7px] font-medium text-ink",
                creating ? "text-compact" : "text-[13px]",
              )}
            >
              <span>{label}</span>
              <Input
                {...field}
                id={id}
                className={clsx(EDITOR_INPUT_CLASS, !creating && field["aria-invalid"] && "border-danger")}
                placeholder={placeholder}
                disabled={disabled}
                value={form[key]}
                onChange={(event) => update(key, event.target.value)}
              />
              {feedback.message(key)}
            </label>
          );
        })}
      </div>

      <MarkdownEditor
        id={creating ? "create-changelog" : "changelog-field"}
        label="更新日志（选填，支持 Markdown）"
        hint={creating ? "说明首个版本的功能亮点或发布说明" : "说明本版本新增、调整或修复的内容"}
        labelMeta={
          <span
            className={`font-mono text-xs ${changelogTooLong ? "font-semibold text-danger" : "font-normal text-dim"}`}
          >
            {changelogCount} / {MAX_CHANGELOG_LENGTH} 字
          </span>
        }
        value={form.changelog}
        placeholder="说明本版本新增、调整或修复的内容…"
        disabled={disabled}
        invalid={changelogTooLong || Boolean(feedback.control("changelog")["aria-invalid"])}
        ariaDescribedBy={feedback.control("changelog")["aria-describedby"]}
        minHeightClass="min-h-[185px]"
        onChange={(next) => update("changelog", next)}
      />
      {feedback.message("changelog")}
    </section>
  );
}
