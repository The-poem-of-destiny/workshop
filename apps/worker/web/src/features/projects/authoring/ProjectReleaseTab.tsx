import type { Dispatch, SetStateAction } from "react";
import { Input } from "../../../components/ui/input";
import { MarkdownEditor } from "../../../components/ui/markdown-editor";
import { countCodePoints, MAX_CHANGELOG_LENGTH, type ProjectForm } from "../projectMetadata";
import type { useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import { EDITOR_CARD_CLASS, EDITOR_INPUT_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ProjectFilesSection } from "./ProjectFilesSection";
import type { useDraftAssetSelection } from "./useDraftAssetSelection";
import type { MetadataFeedback } from "./useMetadataFeedback";

type ReleaseTextField = "versionLabel" | "schemaVersion" | "changelog";

export function ProjectReleaseTab({
  form,
  feedback,
  setForm,
  disabled,
  inventory,
  metadataUnsaved,
  filesBusy,
  frozen,
  readOnlyReason,
  dirty,
  worldbook,
  regexAssets,
  startAsset,
  worldbookError,
  regexError,
  startError,
  worldbookUploaded,
  regexUploaded,
  startUploaded,
  check,
  onPickWorldbook,
  onPickRegex,
  onPickStart,
  onRemoveWorldbook,
  onRemoveRegex,
  onClearAllRegex,
  onRemoveStart,
  onUploadWorldbook,
  onUploadRegex,
  onUploadStart,
  onDelete,
  onOpenVariables,
  onNotice,
  onError,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
  inventory: ReturnType<typeof useSavedEntries> | null;
  metadataUnsaved: boolean;
  filesBusy: boolean;
  frozen: boolean;
  readOnlyReason?: string | null;
  dirty: boolean;
  worldbook: ReturnType<typeof useDraftAssetSelection>["worldbook"];
  regexAssets: ReturnType<typeof useDraftAssetSelection>["regexAssets"];
  startAsset: ReturnType<typeof useDraftAssetSelection>["startAsset"];
  worldbookError: string | null;
  regexError: string | null;
  startError: string | null;
  worldbookUploaded: boolean;
  regexUploaded: boolean;
  startUploaded: boolean;
  check: LocalCheck | null;
  onPickWorldbook: ReturnType<typeof useDraftAssetSelection>["pickWorldbook"];
  onPickRegex: ReturnType<typeof useDraftAssetSelection>["pickRegex"];
  onPickStart: ReturnType<typeof useDraftAssetSelection>["pickStart"];
  onRemoveWorldbook: () => void;
  onRemoveRegex: (index: number) => void;
  onClearAllRegex: () => void;
  onRemoveStart: () => void;
  onUploadWorldbook: () => void;
  onUploadRegex: () => void;
  onUploadStart: () => void;
  onDelete: (kind: "worldbook" | "regex" | "start", key: string) => Promise<void>;
  onOpenVariables: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  function update(key: ReleaseTextField, value: string): void {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  const changelogCount = countCodePoints(form.changelog);
  const changelogTooLong = changelogCount > MAX_CHANGELOG_LENGTH;

  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="版本更新与文件"
        scopeLabel="草稿 · 送审后生效"
        description="日常发新版都在这里完成：填版本号、写本版本更新日志、上传或替换世界书 / 正则 / 开局设定文件。"
      />

      <section className={EDITOR_CARD_CLASS}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label
            htmlFor="versionLabel-field"
            className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]"
          >
            <span>版本号（选填）</span>
            <Input
              {...feedback.control("versionLabel")}
              id="versionLabel-field"
              className={`${EDITOR_INPUT_CLASS}${feedback.control("versionLabel")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
              placeholder="例如 1.0.0"
              disabled={disabled}
              value={form.versionLabel}
              onChange={(event) => update("versionLabel", event.target.value)}
            />
            {feedback.message("versionLabel")}
          </label>
          <label
            htmlFor="schemaVersion-field"
            className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]"
          >
            <span>适配卡版本（建议填写）</span>
            <Input
              {...feedback.control("schemaVersion")}
              id="schemaVersion-field"
              className={`${EDITOR_INPUT_CLASS}${feedback.control("schemaVersion")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
              placeholder="例如 v4.3，方便玩家确认兼容版本"
              disabled={disabled}
              value={form.schemaVersion}
              onChange={(event) => update("schemaVersion", event.target.value)}
            />
            {feedback.message("schemaVersion")}
          </label>
        </div>

        <MarkdownEditor
          id="changelog-field"
          label="更新日志（选填，支持 Markdown）"
          hint="说明本版本新增、调整或修复的内容"
          labelMeta={
            <span
              className={`font-mono text-xs ${changelogTooLong ? "font-semibold text-[var(--danger)]" : "font-normal text-[var(--dim)]"}`}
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

      <ProjectFilesSection
        inventory={inventory}
        projectTitle={form.title}
        projectType={form.projectType}
        metadataUnsaved={metadataUnsaved}
        busy={filesBusy}
        frozen={frozen}
        readOnlyReason={readOnlyReason}
        dirty={dirty}
        worldbook={worldbook}
        regexAssets={regexAssets}
        startAsset={startAsset}
        worldbookError={worldbookError}
        regexError={regexError}
        startError={startError}
        worldbookUploaded={worldbookUploaded}
        regexUploaded={regexUploaded}
        startUploaded={startUploaded}
        check={check}
        onPickWorldbook={onPickWorldbook}
        onPickRegex={onPickRegex}
        onPickStart={onPickStart}
        onRemoveWorldbook={onRemoveWorldbook}
        onRemoveRegex={onRemoveRegex}
        onClearAllRegex={onClearAllRegex}
        onRemoveStart={onRemoveStart}
        onUploadWorldbook={onUploadWorldbook}
        onUploadRegex={onUploadRegex}
        onUploadStart={onUploadStart}
        onDelete={onDelete}
        onOpenVariables={onOpenVariables}
        onNotice={onNotice}
        onError={onError}
      />
    </div>
  );
}
