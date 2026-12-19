import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { ProjectForm } from "../projectMetadata";
import { AuthoringVersionFields } from "./AuthoringVersionFields";
import { EditorSectionHeader } from "./EditorWorkspaceChrome";
import type { MetadataFeedback } from "./useMetadataFeedback";

export function ProjectReleaseTab({
  form,
  feedback,
  setForm,
  disabled,
  files,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
  files: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="版本更新与文件"
        scopeLabel="草稿 · 送审后生效"
        description="日常发新版都在这里完成：填版本号、写本版本更新日志、上传或替换世界书 / 正则 / 开局设定文件。"
      />

      <AuthoringVersionFields form={form} feedback={feedback} setForm={setForm} disabled={disabled} />

      {files}
    </div>
  );
}
