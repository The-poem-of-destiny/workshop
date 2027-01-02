import type { Dispatch, SetStateAction } from "react";
import type { ProjectForm } from "../projectMetadata";
import { AuthoringVersionFields } from "./AuthoringVersionFields";
import { EditorSectionHeader } from "./EditorWorkspaceChrome";
import type { MetadataFeedback } from "./useMetadataFeedback";

export function ProjectReleaseTab({
  form,
  feedback,
  setForm,
  disabled,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="版本说明"
        scopeLabel="草稿 · 送审后生效"
        description="填写版本号、适配卡版本及本次更新日志。"
      />

      <AuthoringVersionFields form={form} feedback={feedback} setForm={setForm} disabled={disabled} />
    </div>
  );
}
